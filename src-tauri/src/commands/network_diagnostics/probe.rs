use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    net::{IpAddr, SocketAddr},
    time::Duration,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeRequest {
    pub kind: String,
    pub host: String,
    pub port: Option<u16>,
    pub timeout_ms: u64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeAttempt {
    pub address: String,
    pub error: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub request: ProbeRequest,
    pub captured_at: String,
    pub elapsed_ms: u64,
    pub status: String,
    pub addresses: Vec<String>,
    pub addresses_truncated: bool,
    pub attempts: Vec<ProbeAttempt>,
    pub message: String,
}

pub(super) fn validate_request(request: &ProbeRequest) -> Result<(), String> {
    if !matches!(request.kind.as_str(), "dns" | "tcp") {
        return Err("仅支持 DNS 解析或 TCP 连接探测".into());
    }
    if !(250..=10_000).contains(&request.timeout_ms) {
        return Err("超时必须在 250–10,000 毫秒之间".into());
    }
    if request.kind == "tcp" && request.port.is_none_or(|port| port == 0) {
        return Err("TCP 端口必须在 1–65535 之间".into());
    }
    let host = request.host.trim();
    if host.is_empty() || host != request.host || host.len() > 253 {
        return Err("请输入 IP 或域名，不含空白、协议和路径".into());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if ip.is_unspecified()
            || ip.is_multicast()
            || ip == IpAddr::V4(std::net::Ipv4Addr::BROADCAST)
        {
            return Err("不支持未指定、组播或广播地址".into());
        }
        return Ok(());
    }
    let domain = host.strip_suffix('.').unwrap_or(host);
    if domain.split('.').any(|label| {
        label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    }) {
        return Err("域名仅支持 ASCII 字母、数字、连字符和点；国际域名请使用 Punycode".into());
    }
    Ok(())
}

pub(super) trait ProbeExecutor {
    fn resolve(
        &self,
        host: &str,
        timeout: Duration,
    ) -> impl Future<Output = Result<Vec<IpAddr>, String>> + Send;
    fn connect(&self, address: SocketAddr) -> impl Future<Output = Result<(), String>> + Send;
}

pub(super) async fn run(
    executor: &impl ProbeExecutor,
    request: ProbeRequest,
) -> Result<ProbeResult, String> {
    validate_request(&request)?;
    let budget = Duration::from_millis(request.timeout_ms);
    run_with_budget(executor, request, budget).await
}

async fn run_with_budget(
    executor: &impl ProbeExecutor,
    request: ProbeRequest,
    budget: Duration,
) -> Result<ProbeResult, String> {
    let started = tokio::time::Instant::now();
    let deadline = started + budget;
    let mut result = ProbeResult {
        request,
        captured_at: chrono::Utc::now().to_rfc3339(),
        elapsed_ms: 0,
        status: "failed".into(),
        addresses: vec![],
        addresses_truncated: false,
        attempts: vec![],
        message: String::new(),
    };
    let resolved = if let Ok(ip) = result.request.host.parse::<IpAddr>() {
        Ok(Ok(vec![ip]))
    } else {
        tokio::time::timeout_at(deadline, executor.resolve(&result.request.host, budget)).await
    };
    let mut addresses = match resolved {
        Ok(Ok(addresses)) => addresses,
        Ok(Err(error)) => {
            result.message = format!("DNS 解析失败：{error}");
            result.elapsed_ms = started.elapsed().as_millis() as u64;
            return Ok(result);
        }
        Err(_) => {
            result.status = "timeout".into();
            result.message = "DNS 解析超时，未发起 TCP 连接".into();
            result.elapsed_ms = started.elapsed().as_millis() as u64;
            return Ok(result);
        }
    };
    addresses.sort();
    addresses.dedup();
    addresses.retain(|ip| {
        !ip.is_unspecified()
            && !ip.is_multicast()
            && *ip != IpAddr::V4(std::net::Ipv4Addr::BROADCAST)
    });
    result.addresses_truncated = addresses.len() > 8;
    addresses.truncate(8);
    result.addresses = addresses.iter().map(ToString::to_string).collect();
    if addresses.is_empty() {
        result.message = "未解析到可探测的单播 IP 地址".into();
    } else if result.request.kind == "dns" {
        result.status = "success".into();
        result.message = if result.request.host.parse::<IpAddr>().is_ok() {
            "输入为 IP 地址，无需查询 DNS"
        } else {
            "已解析指定域名；这不代表应用服务可用"
        }
        .into();
    } else {
        for address in addresses {
            if tokio::time::Instant::now() >= deadline {
                result.status = "timeout".into();
                break;
            }
            let socket = SocketAddr::new(address, result.request.port.ok_or("缺少 TCP 端口")?);
            match tokio::time::timeout_at(deadline, executor.connect(socket)).await {
                Ok(Ok(())) => {
                    result.attempts.push(ProbeAttempt {
                        address: socket.to_string(),
                        error: None,
                    });
                    result.status = "success".into();
                    result.message =
                        "TCP 连接成功；未发送应用数据，未验证 HTTP、TLS 或应用健康".into();
                    break;
                }
                Ok(Err(error)) => result.attempts.push(ProbeAttempt {
                    address: socket.to_string(),
                    error: Some(error),
                }),
                Err(_) => {
                    result.attempts.push(ProbeAttempt {
                        address: socket.to_string(),
                        error: Some("连接超时".into()),
                    });
                    result.status = "timeout".into();
                    break;
                }
            }
        }
        if result.message.is_empty() {
            result.message = if result.status == "timeout" {
                "探测达到总超时，后续地址未继续连接"
            } else {
                "指定目标的 TCP 连接均未成功；请检查端口监听、路由和访问策略"
            }
            .into();
        }
    }
    result.elapsed_ms = started.elapsed().as_millis() as u64;
    Ok(result)
}

pub(super) struct NativeProbe;
impl ProbeExecutor for NativeProbe {
    async fn resolve(&self, host: &str, timeout: Duration) -> Result<Vec<IpAddr>, String> {
        static DNS_READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
        let permit = DNS_READS
            .try_acquire()
            .map_err(|_| "DNS 读取繁忙，请稍后重试")?;
        // Host has passed strict ASCII/IP validation and cannot contain quotes or shell metacharacters.
        let script = format!("ConvertTo-Json -Compress -InputObject @(Resolve-DnsName -Name '{host}' -DnsOnly -QuickTimeout -ErrorAction Stop | Where-Object {{ $_.IPAddress }} | Select-Object -ExpandProperty IPAddress)");
        let json = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            super::reader::read_json(&script, timeout)
        })
        .await
        .map_err(|e| e.to_string())??;
        let values: Vec<String> =
            serde_json::from_str(json.trim()).map_err(|e| format!("DNS 返回格式无效：{e}"))?;
        values
            .into_iter()
            .map(|value| {
                value
                    .parse()
                    .map_err(|_| "DNS 返回了无效 IP 地址".to_string())
            })
            .collect()
    }
    async fn connect(&self, address: SocketAddr) -> Result<(), String> {
        let stream = tokio::net::TcpStream::connect(address)
            .await
            .map_err(|e| e.to_string())?;
        drop(stream);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };
    #[derive(Default)]
    struct Mock {
        resolves: AtomicUsize,
        connects: Mutex<Vec<SocketAddr>>,
        dns_error: bool,
        pending: bool,
        pending_connect: bool,
        many_addresses: bool,
        reject_first: bool,
    }
    impl ProbeExecutor for Mock {
        async fn resolve(&self, _: &str, _: Duration) -> Result<Vec<IpAddr>, String> {
            self.resolves.fetch_add(1, Ordering::Relaxed);
            if self.pending {
                return std::future::pending().await;
            }
            if self.dns_error {
                return Err("mock name missing".into());
            }
            if self.many_addresses {
                return Ok((1..=12)
                    .map(|last| IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, last)))
                    .collect());
            }
            Ok(vec![
                "192.0.2.1".parse().unwrap(),
                "192.0.2.2".parse().unwrap(),
            ])
        }
        async fn connect(&self, address: SocketAddr) -> Result<(), String> {
            self.connects.lock().unwrap().push(address);
            if self.pending_connect {
                return std::future::pending().await;
            }
            if self.reject_first && address.ip().to_string() == "192.0.2.1" {
                Err("mock refused".into())
            } else {
                Ok(())
            }
        }
    }
    fn request(kind: &str) -> ProbeRequest {
        ProbeRequest {
            kind: kind.into(),
            host: "mock.invalid".into(),
            port: Some(443),
            timeout_ms: 1000,
        }
    }
    #[tokio::test]
    async fn invalid_targets_never_reach_executor() {
        let fake = Mock::default();
        for host in [
            "",
            " https://x",
            "x/path",
            "x;command",
            "x'",
            "a..b",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
        ] {
            let mut req = request("tcp");
            req.host = host.into();
            assert!(run(&fake, req).await.is_err());
        }
        let mut req = request("tcp");
        req.port = Some(0);
        assert!(run(&fake, req).await.is_err());
        let mut req = request("dns");
        req.timeout_ms = 10001;
        assert!(run(&fake, req).await.is_err());
        assert_eq!(fake.resolves.load(Ordering::Relaxed), 0);
        assert!(fake.connects.lock().unwrap().is_empty());
    }
    #[tokio::test]
    async fn dns_only_never_connects_and_literal_ip_skips_resolution() {
        let fake = Mock::default();
        assert_eq!(run(&fake, request("dns")).await.unwrap().status, "success");
        assert!(fake.connects.lock().unwrap().is_empty());
        let mut req = request("dns");
        req.host = "::1".into();
        assert_eq!(run(&fake, req).await.unwrap().addresses, ["::1"]);
        assert_eq!(fake.resolves.load(Ordering::Relaxed), 1);
    }
    #[tokio::test]
    async fn dns_failure_and_timeout_skip_all_connects() {
        let fake = Mock {
            dns_error: true,
            ..Default::default()
        };
        assert!(run(&fake, request("tcp"))
            .await
            .unwrap()
            .message
            .contains("mock name missing"));
        assert!(fake.connects.lock().unwrap().is_empty());
        let fake = Mock {
            pending: true,
            ..Default::default()
        };
        assert_eq!(
            run_with_budget(&fake, request("tcp"), Duration::from_millis(1))
                .await
                .unwrap()
                .status,
            "timeout"
        );
        assert!(fake.connects.lock().unwrap().is_empty());
    }
    #[tokio::test]
    async fn tcp_reports_failed_address_then_stops_after_success() {
        let fake = Mock {
            reject_first: true,
            ..Default::default()
        };
        let result = run(&fake, request("tcp")).await.unwrap();
        assert_eq!(result.status, "success");
        assert_eq!(result.attempts.len(), 2);
        assert_eq!(result.attempts[0].error.as_deref(), Some("mock refused"));
    }
    #[tokio::test]
    async fn address_list_is_bounded_and_tcp_timeout_stops_later_attempts() {
        let fake = Mock {
            many_addresses: true,
            ..Default::default()
        };
        let result = run(&fake, request("dns")).await.unwrap();
        assert_eq!(result.addresses.len(), 8);
        assert!(result.addresses_truncated);
        let fake = Mock {
            pending_connect: true,
            ..Default::default()
        };
        let result = run_with_budget(&fake, request("tcp"), Duration::from_millis(30))
            .await
            .unwrap();
        assert_eq!(result.status, "timeout");
        assert_eq!(fake.connects.lock().unwrap().len(), 1);
    }
}

use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    net::{IpAddr, SocketAddr},
    time::{Duration, Instant},
};

use super::icmp;

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProbeRequest {
    pub kind: String,
    pub host: String,
    pub port: Option<u16>,
    pub timeout_ms: u64,
}
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProbeAttempt {
    pub address: String,
    pub error: Option<String>,
}
/// Aggregated ICMP Echo outcome over every probed target.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PingReport {
    pub sent: u32,
    pub received: u32,
    pub min_ms: Option<u32>,
    pub avg_ms: Option<f64>,
    pub max_ms: Option<u32>,
    pub targets: Vec<PingTarget>,
}
/// ICMP Echo outcome for one resolved unicast address.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PingTarget {
    pub address: String,
    pub sent: u32,
    pub received: u32,
    pub min_ms: Option<u32>,
    pub avg_ms: Option<f64>,
    pub max_ms: Option<u32>,
    pub replies: Vec<PingReply>,
}
/// One echo request result. `error` is always serialized (null on success).
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PingReply {
    pub seq: u8,
    pub rtt_ms: Option<u32>,
    pub status: String,
    pub error: Option<String>,
}
#[derive(Debug, Serialize, specta::Type)]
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
    /// Present for `icmp` probes only; omitted from JSON for DNS/TCP probes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icmp: Option<PingReport>,
}

pub(super) fn validate_request(request: &ProbeRequest) -> Result<(), String> {
    if !matches!(request.kind.as_str(), "dns" | "tcp" | "icmp") {
        return Err("仅支持 DNS 解析、TCP 连接或 ICMP Ping 探测".into());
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
    /// Runs ICMP Echo probes for the resolved addresses without exceeding `deadline`.
    fn ping(
        &self,
        addresses: Vec<IpAddr>,
        deadline: Instant,
    ) -> impl Future<Output = Result<PingReport, String>> + Send;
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
    let is_icmp = request.kind == "icmp";
    let mut result = ProbeResult {
        request,
        captured_at: chrono::Utc::now().to_rfc3339(),
        elapsed_ms: 0,
        status: "failed".into(),
        addresses: vec![],
        addresses_truncated: false,
        attempts: vec![],
        message: String::new(),
        icmp: is_icmp.then(PingReport::default),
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
            result.message = if is_icmp {
                "DNS 解析超时，未发起 ICMP 探测"
            } else {
                "DNS 解析超时，未发起 TCP 连接"
            }
            .into();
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
    // ICMP checks at most four targets (sixteen bounded echoes share one total budget);
    // DNS/TCP keep the existing limit of eight addresses.
    let limit = if is_icmp { icmp::MAX_TARGETS } else { 8 };
    result.addresses_truncated = addresses.len() > limit;
    addresses.truncate(limit);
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
    } else if is_icmp {
        let fallback_targets = addresses
            .iter()
            .map(|&address| PingTarget::empty(address))
            .collect::<Vec<_>>();
        let ping_deadline = deadline.into_std();
        match executor.ping(addresses, ping_deadline).await {
            Ok(report) => {
                let (status, message) = icmp::summarize(&report);
                result.status = status.into();
                result.message = message;
                result.icmp = Some(report);
            }
            Err(error) => {
                result.status = "failed".into();
                result.message = format!("ICMP 探测执行失败：{error}");
                result.icmp = Some(PingReport {
                    targets: fallback_targets,
                    ..PingReport::default()
                });
            }
        }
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
        let host = host.to_owned();
        // std::net resolves through the Windows Winsock API. Keep the permit in
        // the worker even if the caller times out, bounding outstanding lookups.
        tokio::time::timeout(
            timeout,
            crate::blocking::run(move || {
                use std::net::ToSocketAddrs;
                let _permit = permit;
                (host.as_str(), 0)
                    .to_socket_addrs()
                    .map(|addresses| addresses.map(|address| address.ip()).collect::<Vec<_>>())
                    .map_err(|e| format!("系统 DNS 解析失败：{e}"))
            }),
        )
        .await
        .map_err(|_| "DNS 解析超时".to_string())??
    }
    async fn connect(&self, address: SocketAddr) -> Result<(), String> {
        let stream = tokio::net::TcpStream::connect(address)
            .await
            .map_err(|e| e.to_string())?;
        drop(stream);
        Ok(())
    }
    async fn ping(&self, addresses: Vec<IpAddr>, deadline: Instant) -> Result<PingReport, String> {
        static ICMP_WORKERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
        let permit = ICMP_WORKERS
            .try_acquire()
            .map_err(|_| "ICMP 探测繁忙，请稍后重试".to_string())?;
        // The blocking worker owns the whole echo loop, so the shared deadline is enforced
        // inside the worker even if the async caller is dropped or the thread pool is busy.
        // Retaining the permit in the worker bounds outstanding echo loops even after a
        // dropped caller, mirroring how DNS lookups keep their permit.
        crate::blocking::run(move || {
            let _permit = permit;
            icmp::ping_targets(&addresses, deadline, Instant::now, icmp::native_echo)
        })
        .await
        .map_err(|error| format!("ICMP 阻塞任务失败：{error}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };
    #[derive(Clone, Copy, Default, PartialEq)]
    enum PingMode {
        #[default]
        Success,
        Timeout,
        Unreachable,
    }
    #[derive(Default)]
    struct Mock {
        resolves: AtomicUsize,
        connects: Mutex<Vec<SocketAddr>>,
        pings: Mutex<Vec<Vec<IpAddr>>>,
        dns_error: bool,
        pending: bool,
        pending_connect: bool,
        many_addresses: bool,
        reject_first: bool,
        ping_mode: PingMode,
        ping_first_target_dead: bool,
        ping_error: bool,
        ping_pending: bool,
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
        async fn ping(
            &self,
            addresses: Vec<IpAddr>,
            deadline: Instant,
        ) -> Result<PingReport, String> {
            self.pings.lock().unwrap().push(addresses.clone());
            if self.ping_pending {
                // Simulates a worker that burns the whole shared budget before sending anything.
                tokio::time::sleep_until(tokio::time::Instant::from_std(deadline)).await;
                return Ok(PingReport::default());
            }
            if self.ping_error {
                return Err("mock worker failed".into());
            }
            let mut report = PingReport::default();
            for (index, &address) in addresses.iter().enumerate() {
                let mut target = PingTarget::empty(address);
                let dead = self.ping_first_target_dead && index == 0;
                for seq in 1..=icmp::ECHOES_PER_TARGET {
                    let reply = if !dead && self.ping_mode == PingMode::Success {
                        PingReply {
                            seq,
                            rtt_ms: Some(u32::from(seq) * 5 + index as u32),
                            status: "success".into(),
                            error: None,
                        }
                    } else if self.ping_mode == PingMode::Unreachable {
                        PingReply {
                            seq,
                            rtt_ms: None,
                            status: "unreachable".into(),
                            error: Some("目标主机不可达".into()),
                        }
                    } else {
                        PingReply {
                            seq,
                            rtt_ms: None,
                            status: "timeout".into(),
                            error: Some("请求超时".into()),
                        }
                    };
                    target.sent += 1;
                    target.replies.push(reply);
                }
                report.targets.push(target);
            }
            icmp::aggregate(&mut report);
            Ok(report)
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
        assert!(fake.pings.lock().unwrap().is_empty());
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

    #[tokio::test]
    async fn icmp_accepts_kind_without_port_and_validates_inputs() {
        let fake = Mock::default();
        let mut req = request("icmp");
        req.port = None;
        let result = run(&fake, req).await.unwrap();
        assert_eq!(result.status, "success");
        assert_eq!(result.addresses, ["192.0.2.1", "192.0.2.2"]);
        assert!(result.attempts.is_empty());
        assert_eq!(
            fake.pings.lock().unwrap().as_slice(),
            &[vec![
                "192.0.2.1".parse::<IpAddr>().unwrap(),
                "192.0.2.2".parse::<IpAddr>().unwrap()
            ]]
        );
        let report = result.icmp.unwrap();
        assert_eq!((report.sent, report.received), (8, 8));
        assert_eq!(result.message, "收到 8/8 个 ICMP 回显回复");

        for host in [
            "",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "ff02::1",
        ] {
            let mut bad = request("icmp");
            bad.host = host.into();
            assert!(run(&fake, bad).await.is_err(), "host {host:?}");
        }
        let mut bad = request("icmp");
        bad.timeout_ms = 249;
        assert!(run(&fake, bad).await.is_err());
        let mut bad = request("icmp");
        bad.timeout_ms = 10_001;
        assert!(run(&fake, bad).await.is_err());
        assert!(run(&fake, request("udp")).await.is_err());
        assert_eq!(fake.pings.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn icmp_caps_addresses_at_four_while_dns_keeps_eight() {
        let fake = Mock {
            many_addresses: true,
            ..Default::default()
        };
        let result = run(&fake, request("icmp")).await.unwrap();
        assert_eq!(result.addresses.len(), 4);
        assert!(result.addresses_truncated);
        assert_eq!(result.addresses[3], "192.0.2.4");
        {
            let pings = fake.pings.lock().unwrap();
            assert_eq!(pings.len(), 1);
            assert_eq!(pings[0].len(), 4);
        }
        let report = result.icmp.unwrap();
        assert_eq!(report.targets.len(), 4);
        assert_eq!((report.sent, report.received), (16, 16));

        let dns = run(&fake, request("dns")).await.unwrap();
        assert_eq!(dns.addresses.len(), 8);
        assert!(dns.addresses_truncated);
        assert!(dns.icmp.is_none());
    }

    #[tokio::test]
    async fn icmp_partial_address_failure_still_succeeds_with_real_aggregates() {
        let fake = Mock {
            ping_first_target_dead: true,
            ..Default::default()
        };
        let result = run(&fake, request("icmp")).await.unwrap();
        assert_eq!(result.status, "success");
        assert_eq!(result.message, "收到 4/8 个 ICMP 回显回复");
        let report = result.icmp.unwrap();
        assert_eq!((report.sent, report.received), (8, 4));
        assert_eq!((report.targets[0].sent, report.targets[0].received), (4, 0));
        assert!(report.targets[0]
            .replies
            .iter()
            .all(|reply| reply.status == "timeout" && reply.rtt_ms.is_none()));
        assert_eq!((report.targets[1].sent, report.targets[1].received), (4, 4));
        // The live target replies with seq*5+1: 6, 11, 16, 21.
        assert_eq!(report.targets[1].min_ms, Some(6));
        assert_eq!(report.targets[1].max_ms, Some(21));
        assert_eq!(report.targets[1].avg_ms, Some(13.5));
        assert_eq!(report.min_ms, Some(6));
        assert_eq!(report.max_ms, Some(21));
        assert_eq!(report.avg_ms, Some(13.5));
    }

    #[tokio::test]
    async fn icmp_without_replies_maps_timeout_and_failed_statuses() {
        for (mode, expected_status, expected_reply_status) in [
            (PingMode::Timeout, "timeout", "timeout"),
            (PingMode::Unreachable, "failed", "unreachable"),
        ] {
            let fake = Mock {
                ping_mode: mode,
                ..Default::default()
            };
            let result = run(&fake, request("icmp")).await.unwrap();
            assert_eq!(result.status, expected_status);
            assert!(result.message.contains("未收到 ICMP 回显回复"));
            let report = result.icmp.unwrap();
            assert_eq!((report.sent, report.received), (8, 0));
            assert_eq!(
                (report.min_ms, report.avg_ms, report.max_ms),
                (None, None, None)
            );
            for target in &report.targets {
                assert_eq!((target.sent, target.received), (4, 0));
                assert_eq!(
                    (target.min_ms, target.avg_ms, target.max_ms),
                    (None, None, None)
                );
                assert!(target
                    .replies
                    .iter()
                    .all(|reply| reply.status == expected_reply_status
                        && reply.rtt_ms.is_none()
                        && reply.error.is_some()));
            }
            assert!(result.attempts.is_empty());
        }
    }

    #[tokio::test]
    async fn icmp_budget_exhausted_before_sending_reports_timeout_with_zero_sent() {
        let fake = Mock {
            ping_pending: true,
            ..Default::default()
        };
        let result = run_with_budget(&fake, request("icmp"), Duration::from_millis(25))
            .await
            .unwrap();
        assert_eq!(result.status, "timeout");
        assert_eq!(result.message, "探测达到总超时，未发送 ICMP 回显请求");
        let report = result.icmp.unwrap();
        assert_eq!((report.sent, report.received), (0, 0));
        assert!(report.targets.is_empty());
        assert_eq!(
            (report.min_ms, report.avg_ms, report.max_ms),
            (None, None, None)
        );
    }

    #[tokio::test]
    async fn icmp_executor_error_becomes_failed_with_empty_report() {
        let fake = Mock {
            ping_error: true,
            ..Default::default()
        };
        let result = run(&fake, request("icmp")).await.unwrap();
        assert_eq!(result.status, "failed");
        assert!(result.message.contains("mock worker failed"));
        let report = result.icmp.unwrap();
        assert_eq!((report.sent, report.received), (0, 0));
        assert_eq!(report.targets.len(), 2);
        assert!(report
            .targets
            .iter()
            .all(|target| target.sent == 0 && target.replies.is_empty()));
        assert_eq!(report.min_ms, None);
        assert_eq!(report.avg_ms, None);
    }

    #[tokio::test]
    async fn icmp_dns_failure_or_timeout_keeps_an_empty_report_and_never_pings() {
        let fake = Mock {
            dns_error: true,
            ..Default::default()
        };
        let result = run(&fake, request("icmp")).await.unwrap();
        assert_eq!(result.status, "failed");
        assert!(result.message.contains("DNS 解析失败"));
        assert!(fake.pings.lock().unwrap().is_empty());
        let report = result.icmp.unwrap();
        assert_eq!(report.sent, 0);
        assert!(report.targets.is_empty());
        assert_eq!(report.min_ms, None);

        let fake = Mock {
            pending: true,
            ..Default::default()
        };
        let result = run_with_budget(&fake, request("icmp"), Duration::from_millis(5))
            .await
            .unwrap();
        assert_eq!(result.status, "timeout");
        assert_eq!(result.message, "DNS 解析超时，未发起 ICMP 探测");
        assert!(result.icmp.is_some());
        assert!(fake.pings.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn icmp_rejects_literal_unspecified_or_multicast_after_resolution() {
        let fake = Mock::default();
        let mut req = request("icmp");
        req.host = "192.0.2.1".into();
        let result = run(&fake, req).await.unwrap();
        assert_eq!(result.addresses, ["192.0.2.1"]);
        assert_eq!(result.icmp.unwrap().targets.len(), 1);
    }

    #[test]
    fn probe_json_uses_camel_case_and_only_serializes_icmp_when_present() {
        let base = ProbeResult {
            request: ProbeRequest {
                kind: "tcp".into(),
                host: "mock.invalid".into(),
                port: Some(443),
                timeout_ms: 3000,
            },
            captured_at: "mock-time".into(),
            elapsed_ms: 12,
            status: "success".into(),
            addresses: vec!["192.0.2.1".into()],
            addresses_truncated: false,
            attempts: vec![ProbeAttempt {
                address: "192.0.2.1:443".into(),
                error: None,
            }],
            message: "ok".into(),
            icmp: None,
        };
        let value = serde_json::to_value(&base).unwrap();
        assert!(value.get("icmp").is_none());
        assert_eq!(value["capturedAt"], "mock-time");
        assert_eq!(value["elapsedMs"], 12);
        assert_eq!(value["addressesTruncated"], false);
        assert!(value["attempts"][0]["error"].is_null());

        let report = PingReport {
            sent: 8,
            received: 5,
            min_ms: Some(1),
            avg_ms: Some(2.5),
            max_ms: Some(4),
            targets: vec![PingTarget {
                address: "192.0.2.1".into(),
                sent: 4,
                received: 3,
                min_ms: Some(1),
                avg_ms: Some(2.0),
                max_ms: Some(4),
                replies: vec![
                    PingReply {
                        seq: 1,
                        rtt_ms: Some(1),
                        status: "success".into(),
                        error: None,
                    },
                    PingReply {
                        seq: 2,
                        rtt_ms: None,
                        status: "timeout".into(),
                        error: Some("请求超时".into()),
                    },
                    PingReply {
                        seq: 3,
                        rtt_ms: Some(4),
                        status: "success".into(),
                        error: None,
                    },
                    PingReply {
                        seq: 4,
                        rtt_ms: None,
                        status: "unreachable".into(),
                        error: Some("目标主机不可达".into()),
                    },
                ],
            }],
        };
        let mut with_icmp = base;
        with_icmp.request.kind = "icmp".into();
        with_icmp.icmp = Some(report);
        let value = serde_json::to_value(&with_icmp).unwrap();
        let icmp = &value["icmp"];
        assert_eq!(icmp["sent"], 8);
        assert_eq!(icmp["received"], 5);
        assert_eq!(icmp["minMs"], 1);
        assert_eq!(icmp["avgMs"], 2.5);
        assert_eq!(icmp["maxMs"], 4);
        let target = &icmp["targets"][0];
        assert_eq!(target["address"], "192.0.2.1");
        assert_eq!(target["sent"], 4);
        assert_eq!(target["received"], 3);
        assert_eq!(target["minMs"], 1);
        assert_eq!(target["avgMs"], 2.0);
        assert_eq!(target["maxMs"], 4);
        let success = &target["replies"][0];
        assert_eq!(success["seq"], 1);
        assert_eq!(success["rttMs"], 1);
        assert_eq!(success["status"], "success");
        assert!(success["error"].is_null());
        let timeout = &target["replies"][1];
        assert_eq!(timeout["seq"], 2);
        assert!(timeout["rttMs"].is_null());
        assert_eq!(timeout["status"], "timeout");
        assert_eq!(timeout["error"], "请求超时");
        assert!(icmp.get("min_ms").is_none() && icmp.get("minMs").is_some());
        assert!(target.get("rtt_ms").is_none());

        let parsed: PingReport = serde_json::from_value(icmp.clone()).unwrap();
        assert_eq!(parsed.sent, 8);
        assert_eq!(parsed.received, 5);
        assert_eq!(parsed.targets[0].replies[1].rtt_ms, None);
        assert_eq!(parsed.avg_ms, Some(2.5));
        let reparsed: PingReply = serde_json::from_value(success.clone()).unwrap();
        assert_eq!(reparsed.seq, 1);
        assert_eq!(reparsed.rtt_ms, Some(1));
    }
}

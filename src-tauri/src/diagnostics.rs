//! 远程诊断：经 ssh 非交互执行一条只读命令，把远端监听端口带回来。

use std::{
    io::Read,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_BYTES: u64 = 256 * 1024;
const PLATFORM_MARKER: &str = "___PLATFORM___";
const CONTAINERS_MARKER: &str = "___CONTAINERS___";
const DISKS_MARKER: &str = "___DISKS___";

/// 一次往返：端口、发行版、容器、磁盘各一段，用标记分隔。
const DIAGNOSTIC_SCRIPT: &str = "ss -ltnp 2>/dev/null; echo ___PLATFORM___; sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | head -n 1 | tr -d '\"'; echo ___CONTAINERS___; docker ps --format '{{json .}}' 2>/dev/null; echo ___DISKS___; df -hP 2>/dev/null";

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteListener {
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub process: String,
    pub pid: Option<u32>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteContainer {
    pub name: String,
    pub image: String,
    pub status: String,
    pub ports: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDisk {
    pub filesystem: String,
    pub size: String,
    pub used: String,
    pub avail: String,
    pub use_percent: String,
    pub mount: String,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub host_alias: String,
    pub fetched_at: u64,
    pub platform: Option<String>,
    pub duration_ms: u64,
    pub listeners: Vec<RemoteListener>,
    pub containers: Vec<RemoteContainer>,
    pub disks: Vec<RemoteDisk>,
    pub problems: Vec<String>,
}

pub(crate) fn run(alias: &str) -> Result<Diagnostics, String> {
    let alias = crate::ssh_session::validate_alias(alias)?;
    let ssh = crate::ssh_program::locate()?;
    let started = Instant::now();
    let mut command = Command::new(ssh);
    command
        .arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("ConnectTimeout=8")
        .arg("-o")
        .arg("ServerAliveInterval=30")
        .arg("-o")
        .arg("ServerAliveCountMax=1")
        .arg(alias)
        .arg(DIAGNOSTIC_SCRIPT)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("启动 ssh 失败：{error}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stdout_rx = stdout.map(|stdout| {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stdout.take(MAX_BYTES).read_to_end(&mut buffer);
            let _ = tx.send(buffer);
        });
        rx
    });
    let stderr_rx = stderr.map(|stderr| {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stderr.take(MAX_BYTES).read_to_end(&mut buffer);
            let _ = tx.send(buffer);
        });
        rx
    });

    let mut finished = None;
    while started.elapsed() < TIMEOUT {
        match child.try_wait() {
            Ok(Some(status)) => {
                finished = Some(status);
                break;
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(error) => return Err(format!("等待 ssh 失败：{error}")),
        }
    }
    let Some(status) = finished else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("8 秒内没有返回，已停止本次诊断".into());
    };

    let out = stdout_rx
        .and_then(|rx| rx.recv_timeout(Duration::from_secs(1)).ok())
        .unwrap_or_default();
    let err = stderr_rx
        .and_then(|rx| rx.recv_timeout(Duration::from_secs(1)).ok())
        .unwrap_or_default();
    let out = String::from_utf8_lossy(&out);
    let err = String::from_utf8_lossy(&err);

    let (ports_text, rest) = match out.split_once(PLATFORM_MARKER) {
        Some((ports, rest)) => (ports, rest),
        None => (out.as_ref(), ""),
    };
    let (platform_raw, rest) = match rest.split_once(CONTAINERS_MARKER) {
        Some((platform, rest)) => (platform, rest),
        None => (rest, ""),
    };
    let (containers_raw, disks_raw) = match rest.split_once(DISKS_MARKER) {
        Some((containers, disks)) => (containers, disks),
        None => (rest, ""),
    };
    let listeners = parse_listeners(ports_text);
    let containers = parse_containers(containers_raw);
    let disks = parse_disks(disks_raw);
    let platform = platform_raw.trim().trim_matches('"').trim().to_string();
    let platform = if platform.is_empty() {
        None
    } else {
        Some(platform)
    };

    if listeners.is_empty() && !status.success() {
        return Err(friendly_error(&err));
    }
    if listeners.is_empty() && !ports_text.contains("LISTEN") {
        // ss 不存在时退出码可能仍是 0（被 2>/dev/null 吞掉），这里用 stderr 兜底。
        if err.contains("ss: command not found") || err.contains("not found") {
            return Err("远端没有 ss 命令，无法读取端口监听（可能不是 Linux）".into());
        }
    }

    Ok(Diagnostics {
        host_alias: alias.to_string(),
        fetched_at: now_ms(),
        platform,
        duration_ms: started.elapsed().as_millis() as u64,
        listeners,
        containers,
        disks,
        problems: Vec::new(),
    })
}

fn friendly_error(stderr: &str) -> String {
    let text = stderr.trim();
    if text.contains("Permission denied") || text.contains("publickey") {
        return "认证失败：需要可用的密钥或 ssh-agent，口令登录请改用「打开终端」".into();
    }
    if text.contains("Connection timed out") || text.contains("Operation timed out") {
        return "连接超时：主机不可达，检查网络或安全组".into();
    }
    if text.contains("Connection refused") {
        return "连接被拒绝：sshd 可能没有运行或端口不对".into();
    }
    if text.contains("Host key verification failed") {
        return "主机指纹不匹配：请先到「打开终端」确认一次".into();
    }
    let tail = text.lines().last().unwrap_or("").trim();
    if tail.is_empty() {
        "诊断失败，ssh 没有返回可用信息".into()
    } else {
        format!("诊断失败：{tail}")
    }
}

/// 解析 `ss -ltnp` 的输出；只认 LISTEN 行。
pub(crate) fn parse_listeners(text: &str) -> Vec<RemoteListener> {
    let mut listeners: Vec<RemoteListener> = Vec::new();
    let mut in_table = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("State") && trimmed.contains("Local Address") {
            in_table = true;
            continue;
        }
        if !in_table || trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(state) = parts.next() else { continue };
        if !state.eq_ignore_ascii_case("LISTEN") {
            continue;
        }
        let (_recv, _send) = (parts.next(), parts.next());
        let Some(local) = parts.next() else { continue };
        let _peer = parts.next();
        let process_text = parts.collect::<Vec<_>>().join(" ");
        let Some((address, port)) = split_local(local) else {
            continue;
        };
        let (process, pid) = parse_process(&process_text);
        let protocol = if local.starts_with('[') {
            "TCP6"
        } else {
            "TCP"
        };
        listeners.push(RemoteListener {
            protocol: protocol.to_string(),
            address,
            port,
            process,
            pid,
        });
    }
    listeners.sort_by(|a, b| a.port.cmp(&b.port).then(a.address.cmp(&b.address)));
    listeners.dedup_by(|a, b| a.port == b.port && a.address == b.address && a.pid == b.pid);
    listeners
}

/// 解析 `docker ps --format {{json .}}` 的每行 JSON。
pub(crate) fn parse_containers(text: &str) -> Vec<RemoteContainer> {
    let mut items = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let field = |key: &str| {
            value
                .get(key)
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        let name = field("Names");
        if name.is_empty() {
            continue;
        }
        items.push(RemoteContainer {
            name,
            image: field("Image"),
            status: field("Status"),
            ports: field("Ports"),
        });
    }
    items.sort_by(|a, b| a.name.cmp(&b.name));
    items
}

/// 解析 `df -hP` 的表格（跳过表头，挂载点可能含空格）。
pub(crate) fn parse_disks(text: &str) -> Vec<RemoteDisk> {
    let mut items = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Filesystem") {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 6 {
            continue;
        }
        items.push(RemoteDisk {
            filesystem: parts[0].to_string(),
            size: parts[1].to_string(),
            used: parts[2].to_string(),
            avail: parts[3].to_string(),
            use_percent: parts[4].to_string(),
            mount: parts[5..].join(" "),
        });
    }
    items
}

fn split_local(local: &str) -> Option<(String, u16)> {
    let (address, port) = local.rsplit_once(':')?;
    let port: u16 = port.parse().ok()?;
    let address = address.trim_matches(['[', ']']).to_string();
    let address = if address == "*" {
        "0.0.0.0".to_string()
    } else {
        address
    };
    Some((address, port))
}

fn parse_process(text: &str) -> (String, Option<u32>) {
    let name = text
        .split("((\"")
        .nth(1)
        .and_then(|rest| rest.split('\"').next())
        .unwrap_or("")
        .to_string();
    let pid = text.split("pid=").nth(1).and_then(|rest| {
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        digits.parse().ok()
    });
    (name, pid)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process\nLISTEN 0      4096   0.0.0.0:22            0.0.0.0:*     users:((\"sshd\",pid=812,fd=3))\nLISTEN 0      511    127.0.0.1:3000        0.0.0.0:*     users:((\"grafana\",pid=2210,fd=7))\nLISTEN 0      128    [::]:5432             [::]:*        users:((\"postgres\",pid=3301,fd=5))\n";

    #[test]
    fn parses_listen_rows() {
        let listeners = parse_listeners(SAMPLE);
        assert_eq!(listeners.len(), 3);
        assert_eq!(listeners[0].port, 22);
        assert_eq!(listeners[0].process, "sshd");
        assert_eq!(listeners[0].pid, Some(812));
        assert_eq!(listeners[1].address, "127.0.0.1");
        assert_eq!(listeners[2].protocol, "TCP6");
        assert_eq!(listeners[2].address, "::");
    }

    #[test]
    fn skips_non_listen_and_garbage() {
        let text = "State Recv-Q Send-Q Local Address:Port Peer Address:Port\nESTAB 0 0 1.1.1.1:80 2.2.2.2:443\ngarbage\n";
        assert!(parse_listeners(text).is_empty());
    }

    #[test]
    fn parses_docker_json_lines() {
        let text = "{\"Names\":\"web\",\"Image\":\"nginx:1.27\",\"Status\":\"Up 3 days\",\"Ports\":\"0.0.0.0:80->80/tcp\"}\n{\"Names\":\"grafana\",\"Image\":\"grafana/grafana:11\",\"Status\":\"Up 2 days\",\"Ports\":\"127.0.0.1:3000->3000/tcp\"}\n";
        let containers = parse_containers(text);
        assert_eq!(containers.len(), 2);
        assert_eq!(containers[0].name, "grafana");
        assert_eq!(containers[1].image, "nginx:1.27");
    }

    #[test]
    fn parses_df_rows_and_skips_header() {
        let text = "Filesystem       Size  Used Avail Capacity  Mounted on\n/dev/nvme0n1p1  200G   86G  105G      45%  /\ntmpfs            16G     0   16G       0%  /dev/shm\n";
        let disks = parse_disks(text);
        assert_eq!(disks.len(), 2);
        assert_eq!(disks[0].mount, "/");
        assert_eq!(disks[0].use_percent, "45%");
        assert_eq!(disks[1].mount, "/dev/shm");
    }

    #[test]
    fn maps_common_ssh_errors() {
        assert!(friendly_error("Permission denied (publickey).").contains("密钥"));
        assert!(
            friendly_error("ssh: connect to host x port 22: Connection timed out").contains("超时")
        );
        assert!(friendly_error("Host key verification failed.").contains("指纹"));
    }
}

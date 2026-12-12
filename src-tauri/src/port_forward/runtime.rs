//! 隧道运行时：拉起 ssh、跟踪状态、收集日志、断线重连与退出清理。

use std::{
    collections::VecDeque,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, ChildStderr, Command, Stdio},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::port_forward::model::{
    command_line, ssh_args, to_config, Direction, LogEntry, Status, TunnelConfig, TunnelDraft,
};
use crate::port_forward::store;

pub const EVENT_NAME: &str = "port-forward-changed";
const LOG_CAPACITY: usize = 200;
const MONITOR_TICK: Duration = Duration::from_millis(300);
const REMOTE_READY_AFTER: Duration = Duration::from_millis(1500);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelDto {
    pub id: String,
    pub name: String,
    pub direction: Direction,
    pub host_alias: String,
    pub listen_address: String,
    pub listen_port: u16,
    pub target_host: String,
    pub target_port: u16,
    pub ephemeral: bool,
    pub auto_reconnect: bool,
    pub auto_start: bool,
    pub status: Status,
    pub message: Option<String>,
    pub pid: Option<u32>,
    pub started_at: Option<u64>,
    pub command: String,
    pub log: Vec<LogEntry>,
}

struct RuntimeTunnel {
    config: TunnelConfig,
    ephemeral: bool,
    status: Status,
    message: Option<String>,
    pid: Option<u32>,
    started_at: Option<u64>,
    log: VecDeque<LogEntry>,
    child: Option<Child>,
    run_id: u64,
    reconnect_attempt: u32,
}

impl RuntimeTunnel {
    fn new(config: TunnelConfig, ephemeral: bool) -> Self {
        Self {
            config,
            ephemeral,
            status: Status::Stopped,
            message: None,
            pid: None,
            started_at: None,
            log: VecDeque::new(),
            child: None,
            run_id: 0,
            reconnect_attempt: 0,
        }
    }
}

struct Data {
    tunnels: Vec<RuntimeTunnel>,
    next_run_id: u64,
    store_path: PathBuf,
}

struct Inner {
    app: AppHandle,
    data: Mutex<Data>,
    emit_gate: Mutex<Option<Instant>>,
}

#[derive(Clone)]
pub struct PortForwardState {
    inner: Arc<Inner>,
}

impl PortForwardState {
    pub fn new(app: AppHandle) -> Self {
        let store_path = store::default_path();
        let tunnels = store::load_from(&store_path)
            .into_iter()
            .map(|config| RuntimeTunnel::new(config, false))
            .collect();
        Self {
            inner: Arc::new(Inner {
                app,
                data: Mutex::new(Data {
                    tunnels,
                    next_run_id: 1,
                    store_path,
                }),
                emit_gate: Mutex::new(None),
            }),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Data> {
        self.inner
            .data
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn emit(&self, force: bool) {
        {
            let mut gate = self
                .inner
                .emit_gate
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if !force {
                if let Some(last) = *gate {
                    if last.elapsed() < Duration::from_millis(200) {
                        return;
                    }
                }
            }
            *gate = Some(Instant::now());
        }
        let _ = self.inner.app.emit(EVENT_NAME, ());
    }

    pub fn list(&self) -> Vec<TunnelDto> {
        let data = self.lock();
        data.tunnels.iter().map(dto_of).collect()
    }

    pub fn save(&self, draft: TunnelDraft) -> Result<TunnelDto, String> {
        let config = to_config(&draft)?;
        let mut data = self.lock();
        let existing = data.tunnels.iter().position(|t| t.config.id == config.id);
        if let Some(index) = existing {
            let was_busy = matches!(
                data.tunnels[index].status,
                Status::Running | Status::Connecting | Status::Reconnecting
            );
            stop_child(&mut data, index);
            let ephemeral = data.tunnels[index].ephemeral || draft.ephemeral;
            let tunnel = &mut data.tunnels[index];
            tunnel.config = config.clone();
            tunnel.ephemeral = ephemeral;
            tunnel.status = Status::Stopped;
            tunnel.started_at = None;
            tunnel.reconnect_attempt = 0;
            tunnel.message = if was_busy {
                Some("配置已更新，需要重新启动".to_string())
            } else {
                None
            };
            push_log(tunnel, "info", "配置已保存");
        } else {
            if draft
                .id
                .as_deref()
                .map(|id| !id.trim().is_empty())
                .unwrap_or(false)
            {
                return Err("隧道已不存在（可能已被删除），请新建一条".to_string());
            }
            let mut tunnel = RuntimeTunnel::new(config.clone(), draft.ephemeral);
            push_log(&mut tunnel, "info", "已创建隧道草稿");
            data.tunnels.push(tunnel);
        }
        persist(&data)?;
        let dto = data
            .tunnels
            .iter()
            .find(|t| t.config.id == config.id)
            .map(dto_of)
            .ok_or("保存后读取隧道失败")?;
        drop(data);
        self.emit(true);
        Ok(dto)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let mut data = self.lock();
        let index = data
            .tunnels
            .iter()
            .position(|t| t.config.id == id)
            .ok_or("隧道不存在")?;
        stop_child(&mut data, index);
        data.tunnels.remove(index);
        persist(&data)?;
        drop(data);
        self.emit(true);
        Ok(())
    }

    pub fn keep(&self, id: &str) -> Result<TunnelDto, String> {
        let mut data = self.lock();
        let index = data
            .tunnels
            .iter()
            .position(|t| t.config.id == id)
            .ok_or("隧道不存在")?;
        data.tunnels[index].ephemeral = false;
        persist(&data)?;
        let dto = dto_of(&data.tunnels[index]);
        drop(data);
        self.emit(true);
        Ok(dto)
    }

    pub fn start(&self, id: &str) -> Result<(), String> {
        {
            let data = self.lock();
            let tunnel = data
                .tunnels
                .iter()
                .find(|t| t.config.id == id)
                .ok_or("隧道不存在")?;
            if matches!(tunnel.status, Status::Connecting | Status::Running) {
                return Ok(());
            }
        }
        self.spawn_for(id, 0)
    }

    pub fn stop(&self, id: &str) -> Result<(), String> {
        let mut data = self.lock();
        let index = data
            .tunnels
            .iter()
            .position(|t| t.config.id == id)
            .ok_or("隧道不存在")?;
        stop_child(&mut data, index);
        let tunnel = &mut data.tunnels[index];
        tunnel.status = Status::Stopped;
        tunnel.message = None;
        tunnel.started_at = None;
        tunnel.reconnect_attempt = 0;
        push_log(tunnel, "warn", "已停止：关闭监听，SSH 连接结束");
        drop(data);
        self.emit(true);
        Ok(())
    }

    /// 应用启动后拉起标记了自启的常规隧道；临时隧道不参与。
    pub fn autostart(&self) {
        let ids: Vec<String> = {
            let data = self.lock();
            data.tunnels
                .iter()
                .filter(|t| t.config.auto_start && !t.ephemeral)
                .map(|t| t.config.id.clone())
                .collect()
        };
        for id in ids {
            let _ = self.start(&id);
        }
    }

    /// 主机地址变化后给相关隧道留一条说明：不重启、不改状态，只让详情里有据可查。
    pub fn note_host_changed(&self, host: &str, old: Option<&str>, new: &str) {
        let mut data = self.lock();
        let mut touched = false;
        for tunnel in data.tunnels.iter_mut().filter(|t| t.config.host_alias == host) {
            let message = match old {
                Some(old) => format!("SSH 主机地址已更新（{old} → {new}），下次启动生效"),
                None => format!("SSH 主机地址已更新为 {new}，下次启动生效"),
            };
            tunnel.message = Some(message.clone());
            push_log(tunnel, "info", message);
            touched = true;
        }
        drop(data);
        if touched {
            self.emit(true);
        }
    }

    pub fn shutdown(&self) {
        let mut data = self.lock();
        for index in 0..data.tunnels.len() {
            stop_child(&mut data, index);
            data.tunnels[index].status = Status::Stopped;
            data.tunnels[index].started_at = None;
        }
    }

    fn spawn_for(&self, id: &str, attempt: u32) -> Result<(), String> {
        // 端口占用判定只做一次快速试绑定；占用进程查询（netstat）可能几百毫秒，放到锁外，
        // 避免启动隧道时把列表/停止等命令一起卡住。
        let conflict = {
            let data = self.lock();
            let Some(tunnel) = data.tunnels.iter().find(|t| t.config.id == id) else {
                return Err("隧道不存在".into());
            };
            let config = &tunnel.config;
            if config.direction == Direction::L
                && !port_available(&config.listen_address, config.listen_port)
            {
                Some(config.clone())
            } else {
                None
            }
        };
        if let Some(config) = conflict {
            let owner = listener_owner(&config.listen_address, config.listen_port);
            let message = match owner {
                Some(owner) => format!("本地端口 {} 已被 {owner} 占用", config.listen_port),
                None => format!("本地端口 {} 已被占用", config.listen_port),
            };
            let mut data = self.lock();
            if let Some(tunnel) = data.tunnels.iter_mut().find(|t| t.config.id == id) {
                tunnel.status = Status::Error;
                tunnel.message = Some(message.clone());
                tunnel.pid = None;
                tunnel.child = None;
                push_log(tunnel, "error", message);
            }
            drop(data);
            self.emit(true);
            return Ok(());
        }

        let (config, run_id, stderr) = {
            let mut data = self.lock();
            let index = data
                .tunnels
                .iter()
                .position(|t| t.config.id == id)
                .ok_or("隧道不存在")?;
            let config = data.tunnels[index].config.clone();

            let ssh = match ssh_program() {
                Ok(path) => path,
                Err(message) => {
                    let tunnel = &mut data.tunnels[index];
                    tunnel.status = Status::Error;
                    tunnel.message = Some(message.clone());
                    push_log(tunnel, "error", message);
                    drop(data);
                    self.emit(true);
                    return Ok(());
                }
            };

            let mut command = Command::new(&ssh);
            command.args(ssh_args(&config));
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x0800_0000);
            }
            let mut child = match command.spawn() {
                Ok(child) => child,
                Err(error) => {
                    let message = format!("启动 ssh 失败：{error}");
                    let tunnel = &mut data.tunnels[index];
                    tunnel.status = Status::Error;
                    tunnel.message = Some(message.clone());
                    push_log(tunnel, "error", message);
                    drop(data);
                    self.emit(true);
                    return Ok(());
                }
            };
            let stderr = child.stderr.take();
            let pid = child.id();
            let run_id = data.next_run_id;
            data.next_run_id += 1;
            let tunnel = &mut data.tunnels[index];
            tunnel.status = Status::Connecting;
            tunnel.message = None;
            tunnel.pid = Some(pid);
            tunnel.started_at = None;
            tunnel.child = Some(child);
            tunnel.run_id = run_id;
            tunnel.reconnect_attempt = attempt;
            push_log(
                tunnel,
                "info",
                format!(
                    "正在连接 {} …（{}）",
                    config.host_alias,
                    command_line(&config)
                ),
            );
            (config, run_id, stderr)
        };

        if let Some(stderr) = stderr {
            self.spawn_stderr_reader(id.to_string(), run_id, stderr);
        }
        self.emit(true);
        self.spawn_monitor(id.to_string(), run_id, config);
        Ok(())
    }

    fn spawn_stderr_reader(&self, id: String, run_id: u64, stderr: ChildStderr) {
        let state = self.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut buffer = Vec::new();
            loop {
                buffer.clear();
                match reader.read_until(b'\n', &mut buffer) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(_) => break,
                }
                // ssh 的报错偶尔夹杂非 UTF-8 字节，丢整行会让后续日志一起消失。
                let line = String::from_utf8_lossy(&buffer);
                let text = line.trim().to_string();
                if text.is_empty() {
                    continue;
                }
                let kind = classify(&text);
                {
                    let mut data = state.lock();
                    let Some(index) = data.tunnels.iter().position(|t| t.config.id == id) else {
                        return;
                    };
                    if data.tunnels[index].run_id != run_id {
                        return;
                    }
                    let tunnel = &mut data.tunnels[index];
                    push_log(tunnel, kind, text.clone());
                    if text.contains("open failed") && text.contains("connect failed") {
                        tunnel.message = Some(
                            "远端未响应：目标端口拒绝连接；如果主机 IP 刚变过，重启隧道后生效"
                                .to_string(),
                        );
                    }
                }
                state.emit(false);
            }
        });
    }

    fn spawn_monitor(&self, id: String, run_id: u64, config: TunnelConfig) {
        let state = self.clone();
        thread::spawn(move || {
            let started = Instant::now();
            loop {
                thread::sleep(MONITOR_TICK);
                let mut data = state.lock();
                let Some(index) = data.tunnels.iter().position(|t| t.config.id == id) else {
                    return;
                };
                if data.tunnels[index].run_id != run_id {
                    return;
                }

                if data.tunnels[index].status == Status::Connecting {
                    let ready = match config.direction {
                        Direction::L => port_listening(&config.listen_address, config.listen_port),
                        Direction::R => started.elapsed() >= REMOTE_READY_AFTER,
                    };
                    if ready {
                        let tunnel = &mut data.tunnels[index];
                        tunnel.status = Status::Running;
                        tunnel.started_at = Some(now_ms());
                        tunnel.message = None;
                        tunnel.reconnect_attempt = 0;
                        push_log(tunnel, "ok", "隧道已建立，监听已就绪");
                        drop(data);
                        state.emit(true);
                        continue;
                    }
                }

                let exited = {
                    let tunnel = &mut data.tunnels[index];
                    match tunnel.child.as_mut().map(Child::try_wait) {
                        Some(Ok(Some(status))) => Some(status),
                        _ => None,
                    }
                };

                let Some(status) = exited else {
                    drop(data);
                    continue;
                };

                let code = status.code();
                let code_text = code.map(|c| c.to_string()).unwrap_or_else(|| "未知".into());
                let last_error = data.tunnels[index]
                    .log
                    .iter()
                    .rev()
                    .find(|entry| entry.kind == "error")
                    .map(|entry| entry.text.clone());
                let tunnel = &mut data.tunnels[index];
                tunnel.child = None;
                tunnel.pid = None;
                tunnel.started_at = None;

                if tunnel.config.auto_reconnect && code != Some(0) {
                    let attempt = tunnel.reconnect_attempt + 1;
                    let delay = backoff_seconds(attempt);
                    tunnel.status = Status::Reconnecting;
                    tunnel.message = Some(format!("连接中断，{delay} 秒后重试"));
                    tunnel.reconnect_attempt = attempt;
                    push_log(
                        tunnel,
                        "warn",
                        format!("ssh 已退出（退出码 {code_text}），{delay} 秒后自动重连"),
                    );
                    drop(data);
                    state.emit(true);
                    state.schedule_reconnect(id.clone(), run_id, attempt);
                    return;
                }

                let message =
                    last_error.unwrap_or_else(|| format!("ssh 已退出（退出码 {code_text}）"));
                tunnel.status = Status::Error;
                tunnel.message = Some(message.clone());
                push_log(tunnel, "error", message);
                drop(data);
                state.emit(true);
                return;
            }
        });
    }

    fn schedule_reconnect(&self, id: String, run_id: u64, attempt: u32) {
        let state = self.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(backoff_seconds(attempt)));
            let data = state.lock();
            let Some(index) = data.tunnels.iter().position(|t| t.config.id == id) else {
                return;
            };
            let tunnel = &data.tunnels[index];
            if tunnel.run_id != run_id || tunnel.status != Status::Reconnecting {
                return;
            }
            drop(data);
            let _ = state.spawn_for(&id, attempt);
        });
    }
}

fn dto_of(tunnel: &RuntimeTunnel) -> TunnelDto {
    TunnelDto {
        id: tunnel.config.id.clone(),
        name: tunnel.config.name.clone(),
        direction: tunnel.config.direction,
        host_alias: tunnel.config.host_alias.clone(),
        listen_address: tunnel.config.listen_address.clone(),
        listen_port: tunnel.config.listen_port,
        target_host: tunnel.config.target_host.clone(),
        target_port: tunnel.config.target_port,
        ephemeral: tunnel.ephemeral,
        auto_reconnect: tunnel.config.auto_reconnect,
        auto_start: tunnel.config.auto_start,
        status: tunnel.status,
        message: tunnel.message.clone(),
        pid: tunnel.pid,
        started_at: tunnel.started_at,
        command: command_line(&tunnel.config),
        log: tunnel.log.iter().cloned().collect(),
    }
}

fn persist(data: &Data) -> Result<(), String> {
    let configs: Vec<TunnelConfig> = data
        .tunnels
        .iter()
        .filter(|tunnel| !tunnel.ephemeral)
        .map(|tunnel| tunnel.config.clone())
        .collect();
    store::save_to(&data.store_path, &configs)
}

fn stop_child(data: &mut Data, index: usize) {
    if let Some(mut child) = data.tunnels[index].child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    data.next_run_id += 1;
    let run_id = data.next_run_id;
    data.tunnels[index].run_id = run_id;
    data.tunnels[index].pid = None;
}

fn push_log(tunnel: &mut RuntimeTunnel, kind: &str, text: impl Into<String>) {
    tunnel.log.push_back(LogEntry {
        at: now_ms(),
        kind: kind.to_string(),
        text: text.into(),
    });
    while tunnel.log.len() > LOG_CAPACITY {
        tunnel.log.pop_front();
    }
}

fn classify(line: &str) -> &'static str {
    let lower = line.to_ascii_lowercase();
    if lower.contains("warning") {
        return "warn";
    }
    if lower.contains("error")
        || lower.contains("fail")
        || lower.contains("denied")
        || lower.contains("refused")
        || lower.contains("not permitted")
        || lower.contains("permission")
    {
        return "error";
    }
    "info"
}

fn backoff_seconds(attempt: u32) -> u64 {
    match attempt {
        0 | 1 => 5,
        2 => 15,
        3 => 30,
        _ => 60,
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn port_available(addr: &str, port: u16) -> bool {
    let Ok(ip) = addr.parse::<std::net::IpAddr>() else {
        return false;
    };
    std::net::TcpListener::bind(std::net::SocketAddr::new(ip, port)).is_ok()
}

fn port_listening(addr: &str, port: u16) -> bool {
    let target = if addr == "0.0.0.0" { "127.0.0.1" } else { addr };
    let Ok(ip) = target.parse::<std::net::IpAddr>() else {
        return false;
    };
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::new(ip, port),
        Duration::from_millis(300),
    )
    .is_ok()
}

fn listener_owner(addr: &str, port: u16) -> Option<String> {
    let listeners = crate::ports::list_listeners().ok()?;
    let hit = listeners.into_iter().find(|listener| {
        listener.port == port
            && (listener.local_address == addr
                || addr == "0.0.0.0"
                || listener.local_address == "0.0.0.0")
    })?;
    if hit.process_name.trim().is_empty() {
        Some(format!("PID {}", hit.pid))
    } else {
        Some(format!("{}（PID {}）", hit.process_name, hit.pid))
    }
}

fn ssh_program() -> Result<PathBuf, String> {
    if let Ok(windir) = std::env::var("WINDIR") {
        let candidate = Path::new(&windir)
            .join("System32")
            .join("OpenSSH")
            .join("ssh.exe");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join("ssh.exe");
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err("未找到 ssh.exe：请在「设置 → 可选功能」安装 OpenSSH 客户端，或把 Git 自带的 ssh 加入 PATH。".into())
}

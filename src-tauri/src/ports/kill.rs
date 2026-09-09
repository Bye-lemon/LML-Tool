use crate::ports::dto::{KillProcessPreviewDto, KillProcessResultDto, PortListenerDto};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Identity {
    pub started: u64,
    pub path: String,
    pub critical: bool,
}
struct Pending {
    pid: u32,
    identity: Identity,
    listeners: Vec<PortListenerDto>,
    created: Instant,
}
fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    static PENDING: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}
fn protect(pid: u32, identity: &Identity, own_pid: u32, own_path: &str) -> Result<(), String> {
    let name = identity
        .path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if pid < 100
        || pid == own_pid
        || identity.critical
        || identity.path.eq_ignore_ascii_case(own_path)
        || matches!(
            name.as_str(),
            "system"
                | "registry"
                | "smss.exe"
                | "csrss.exe"
                | "wininit.exe"
                | "winlogon.exe"
                | "services.exe"
                | "lsass.exe"
                | "svchost.exe"
        )
    {
        return Err("拒绝结束系统关键进程或当前应用进程".into());
    }
    if identity.started == 0 || identity.path.is_empty() {
        return Err("无法验证进程身份，操作已阻止".into());
    }
    Ok(())
}
fn endpoints(rows: &[PortListenerDto], pid: u32) -> Vec<(String, String, u16)> {
    let mut result: Vec<_> = rows
        .iter()
        .filter(|r| r.pid == pid)
        .map(|r| (r.protocol.clone(), r.local_address.clone(), r.port))
        .collect();
    result.sort();
    result.dedup();
    result
}
pub(super) trait ProcessControl {
    type Handle;
    fn open(&mut self, pid: u32, force: bool) -> Result<Self::Handle, String>;
    fn identity(&mut self, handle: &Self::Handle) -> Result<Identity, String>;
    fn listeners(&mut self) -> Result<Vec<PortListenerDto>, String>;
    fn end(&mut self, handle: &Self::Handle, pid: u32, force: bool) -> Result<(), String>;
}
fn execute<C: ProcessControl>(
    control: &mut C,
    expected: &Pending,
    force: bool,
    own_pid: u32,
    own_path: &str,
) -> Result<(), String> {
    if expected.created.elapsed() > Duration::from_secs(60) {
        return Err("确认已过期，请重新预览进程影响范围".into());
    }
    let handle = control.open(expected.pid, force)?;
    let identity = control.identity(&handle)?;
    protect(expected.pid, &identity, own_pid, own_path)?;
    if identity != expected.identity {
        return Err("进程身份已变化（PID 可能被复用），请刷新后重新确认".into());
    }
    let current = endpoints(&control.listeners()?, expected.pid);
    if current.is_empty() || current != endpoints(&expected.listeners, expected.pid) {
        return Err("进程的监听端口已变化，请刷新后重新确认影响范围".into());
    }
    // Verify and act on the same process handle, never re-resolve a PID to terminate it.
    if control.identity(&handle)? != identity {
        return Err("进程已退出或身份发生变化，操作已取消".into());
    }
    control.end(&handle, expected.pid, force)
}
pub fn preview_kill_process(listener: PortListenerDto) -> Result<KillProcessPreviewDto, String> {
    let mut control = super::process_control::NativeControl;
    let handle = control.open(listener.pid, false)?;
    let identity = control.identity(&handle)?;
    let own_path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    protect(listener.pid, &identity, std::process::id(), &own_path)?;
    let listeners: Vec<_> = control
        .listeners()?
        .into_iter()
        .filter(|r| r.pid == listener.pid)
        .collect();
    let actual_name = identity
        .path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let known_name = listener.process_name.to_ascii_lowercase();
    if known_name.trim_end_matches(".exe") != actual_name.trim_end_matches(".exe")
        || !listeners.iter().any(|r| {
            r.protocol == listener.protocol
                && r.local_address == listener.local_address
                && r.port == listener.port
        })
    {
        return Err("进程或端口归属已变化，请刷新列表后重试".into());
    }
    let mut random = [0u8; 24];
    getrandom::getrandom(&mut random).map_err(|e| e.to_string())?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let result = KillProcessPreviewDto {
        confirm_token: token.clone(),
        pid: listener.pid,
        executable_path: identity.path.clone(),
        started_at: identity.started.to_string(),
        listeners: listeners.clone(),
    };
    let mut entries = pending().lock().map_err(|_| "进程确认锁不可用")?;
    entries.retain(|_, p| p.created.elapsed() < Duration::from_secs(60));
    if entries.len() >= 128 {
        return Err("待确认操作过多，请稍后重试".into());
    }
    entries.insert(
        token,
        Pending {
            pid: listener.pid,
            identity,
            listeners,
            created: Instant::now(),
        },
    );
    Ok(result)
}
fn consume_confirmation(
    entries: &mut HashMap<String, Pending>,
    pid: u32,
    token: &str,
) -> Result<Pending, String> {
    let expected = entries
        .remove(token)
        .ok_or("确认无效或已使用，请重新预览进程影响范围")?;
    if pid != expected.pid {
        return Err("确认的进程与请求不一致".into());
    }
    Ok(expected)
}
pub fn kill_process(
    pid: u32,
    force: bool,
    confirm_token: String,
) -> Result<KillProcessResultDto, String> {
    let expected = consume_confirmation(
        &mut *pending().lock().map_err(|_| "进程确认锁不可用")?,
        pid,
        &confirm_token,
    )?;
    let own_path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    execute(
        &mut super::process_control::NativeControl,
        &expected,
        force,
        std::process::id(),
        &own_path,
    )?;
    Ok(KillProcessResultDto {
        success: true,
        pid,
        message: format!("已结束已确认的进程 PID {pid}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fake {
        identity: Identity,
        listeners: Vec<PortListenerDto>,
        ended: bool,
        fail: bool,
        fail_open: bool,
        fail_listeners: bool,
        fail_identity_call: Option<usize>,
        identity_calls: usize,
        change_second_identity: bool,
        opens: usize,
    }
    impl ProcessControl for Fake {
        type Handle = ();
        fn open(&mut self, _: u32, _: bool) -> Result<(), String> {
            self.opens += 1;
            if self.fail_open {
                Err("mock open denied".into())
            } else {
                Ok(())
            }
        }
        fn identity(&mut self, _: &()) -> Result<Identity, String> {
            self.identity_calls += 1;
            if self.fail_identity_call == Some(self.identity_calls) {
                return Err("mock identity unavailable".into());
            }
            let mut identity = self.identity.clone();
            if self.change_second_identity && self.identity_calls == 2 {
                identity.started += 1;
            }
            Ok(identity)
        }
        fn listeners(&mut self) -> Result<Vec<PortListenerDto>, String> {
            if self.fail_listeners {
                Err("mock scan denied".into())
            } else {
                Ok(self.listeners.clone())
            }
        }
        fn end(&mut self, _: &(), _: u32, _: bool) -> Result<(), String> {
            self.ended = true;
            if self.fail {
                Err("mock access denied".into())
            } else {
                Ok(())
            }
        }
    }
    fn fixture() -> (Pending, Fake) {
        let identity = Identity {
            started: 100,
            path: "C:\\tools\\node.exe".into(),
            critical: false,
        };
        let listeners = vec![PortListenerDto {
            protocol: "TCP".into(),
            local_address: "127.0.0.1".into(),
            port: 5173,
            pid: 1234,
            process_name: "node.exe".into(),
            state: "LISTENING".into(),
            category: None,
            service_name: None,
            risk_level: None,
            risk_reason: None,
        }];
        (
            Pending {
                pid: 1234,
                identity: identity.clone(),
                listeners: listeners.clone(),
                created: Instant::now(),
            },
            Fake {
                identity,
                listeners,
                ended: false,
                fail: false,
                fail_open: false,
                fail_listeners: false,
                fail_identity_call: None,
                identity_calls: 0,
                change_second_identity: false,
                opens: 0,
            },
        )
    }
    #[test]
    fn rejects_reused_pid_without_ending_process() {
        let (p, mut f) = fixture();
        f.identity.started += 1;
        assert!(execute(&mut f, &p, true, 9000, "app.exe")
            .unwrap_err()
            .contains("身份"));
        assert!(!f.ended);
    }
    #[test]
    fn rejects_changed_endpoints_without_ending_process() {
        let (p, mut f) = fixture();
        f.listeners[0].port = 8080;
        assert!(execute(&mut f, &p, true, 9000, "app.exe")
            .unwrap_err()
            .contains("端口"));
        assert!(!f.ended);
    }
    #[test]
    fn rejects_critical_and_own_processes() {
        let (p, mut f) = fixture();
        f.identity.critical = true;
        assert!(execute(&mut f, &p, true, 9000, "app.exe").is_err());
        assert!(!f.ended);
        f.identity.critical = false;
        assert!(execute(&mut f, &p, true, 1234, "app.exe").is_err());
        assert!(!f.ended);
        assert!(execute(&mut f, &p, true, 9000, "C:\\tools\\node.exe").is_err());
        assert!(!f.ended);
    }
    #[test]
    fn expires_confirmation() {
        let (mut p, mut f) = fixture();
        p.created = Instant::now() - Duration::from_secs(61);
        assert!(execute(&mut f, &p, true, 9000, "app.exe").is_err());
        assert!(!f.ended);
    }
    #[test]
    fn propagates_mock_failure_and_allows_matching_identity() {
        let (p, mut f) = fixture();
        f.fail = true;
        assert_eq!(
            execute(&mut f, &p, true, 9000, "app.exe").unwrap_err(),
            "mock access denied"
        );
        f.fail = false;
        assert!(execute(&mut f, &p, true, 9000, "app.exe").is_ok());
    }

    #[test]
    fn second_identity_check_blocks_changes_and_read_failures() {
        for fail_read in [false, true] {
            let (p, mut f) = fixture();
            if fail_read {
                f.fail_identity_call = Some(2);
            } else {
                f.change_second_identity = true;
            }
            assert!(execute(&mut f, &p, true, 9000, "app.exe").is_err());
            assert_eq!(f.identity_calls, 2);
            assert!(!f.ended);
        }
    }

    #[test]
    fn failure_to_open_identify_or_scan_never_ends_process() {
        for failure in ["open", "identity", "scan"] {
            let (p, mut f) = fixture();
            f.fail_open = failure == "open";
            f.fail_identity_call = if failure == "identity" { Some(1) } else { None };
            f.fail_listeners = failure == "scan";
            assert!(execute(&mut f, &p, true, 9000, "app.exe").is_err());
            assert!(!f.ended, "{failure}");
        }
    }

    // The map and process controller are both isolated in-memory fakes.
    fn attempt(
        entries: &mut HashMap<String, Pending>,
        fake: &mut Fake,
        pid: u32,
    ) -> Result<(), String> {
        let expected = consume_confirmation(entries, pid, "token")?;
        execute(fake, &expected, true, 9000, "app.exe")
    }

    #[test]
    fn confirmation_reuse_and_pid_mismatch_cannot_open_process() {
        let (p, mut f) = fixture();
        let mut entries = HashMap::from([("token".into(), p)]);
        assert!(attempt(&mut entries, &mut f, 1234).is_ok());
        let opens = f.opens;
        assert!(attempt(&mut entries, &mut f, 1234).is_err());
        assert_eq!(f.opens, opens);

        let (p, mut f) = fixture();
        let mut entries = HashMap::from([("token".into(), p)]);
        assert!(attempt(&mut entries, &mut f, 5678).is_err());
        assert!(attempt(&mut entries, &mut f, 1234).is_err());
        assert_eq!(f.opens, 0);
        assert!(!f.ended);
    }

    #[test]
    fn failed_execution_also_consumes_confirmation() {
        let (p, mut f) = fixture();
        f.fail = true;
        let mut entries = HashMap::from([("token".into(), p)]);
        assert!(attempt(&mut entries, &mut f, 1234).is_err());
        f.fail = false;
        assert!(attempt(&mut entries, &mut f, 1234).is_err());
        assert_eq!(f.opens, 1);
    }
}

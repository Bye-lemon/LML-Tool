//! Bounded process execution. Each Windows job owns the launched process tree.
use std::io::Read;
use std::process::{Command, Output, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

const MAX_OUTPUT: usize = 4 * 1024 * 1024;

pub(crate) type OutputObserver = Arc<dyn Fn(&[u8], bool) + Send + Sync>;

fn drain(
    mut stream: impl Read,
    observer: Option<OutputObserver>,
    stderr: bool,
) -> std::io::Result<Vec<u8>> {
    let mut output = Vec::new();
    let mut buffer = [0; 8192];
    loop {
        let n = stream.read(&mut buffer)?;
        if n == 0 {
            return Ok(output);
        }
        let keep = n.min(MAX_OUTPUT.saturating_sub(output.len()));
        output.extend_from_slice(&buffer[..keep]);
        if let Some(callback) = &observer {
            callback(&buffer[..n], stderr);
        }
    }
}

#[cfg(windows)]
mod job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    #[derive(Default)]
    struct ThreadEntry {
        size: u32,
        usage: u32,
        thread_id: u32,
        process_id: u32,
        base_priority: i32,
        delta_priority: i32,
        flags: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> *mut c_void;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
        fn TerminateJobObject(job: *mut c_void, code: u32) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn CreateToolhelp32Snapshot(flags: u32, process: u32) -> *mut c_void;
        fn Thread32First(snapshot: *mut c_void, entry: *mut ThreadEntry) -> i32;
        fn Thread32Next(snapshot: *mut c_void, entry: *mut ThreadEntry) -> i32;
        fn OpenThread(access: u32, inherit: i32, id: u32) -> *mut c_void;
        fn ResumeThread(thread: *mut c_void) -> u32;
    }
    pub struct Job(*mut c_void);
    // SAFETY: A kernel job handle has no thread affinity; ownership remains exclusive.
    unsafe impl Send for Job {}
    impl Job {
        pub fn attach(child: &std::process::Child) -> std::io::Result<Self> {
            // SAFETY: null security/name arguments request an unnamed private job.
            let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if handle.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Self(handle);
            let mut limits =
                windows::Win32::System::JobObjects::JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags =
                windows::Win32::System::JobObjects::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: a live job handle and correctly sized initialized information buffer.
            unsafe {
                windows::Win32::System::JobObjects::SetInformationJobObject(
                    windows::Win32::Foundation::HANDLE(handle),
                    windows::Win32::System::JobObjects::JobObjectExtendedLimitInformation,
                    &limits as *const _ as *const c_void,
                    std::mem::size_of_val(&limits) as u32,
                )
                .map_err(std::io::Error::other)?;
            }
            // SAFETY: both handles are live and owned for the duration of this call.
            if unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle()) } == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(job)
        }

        pub fn resume(&self, child: &std::process::Child) -> std::io::Result<()> {
            // The command was created suspended, so it cannot exit or spawn an
            // untracked descendant before assignment. Resume only its primary thread.
            // SAFETY: THREADENTRY32 layout and size match ToolHelp; handles are closed below.
            unsafe {
                let snapshot = CreateToolhelp32Snapshot(4, 0); // TH32CS_SNAPTHREAD
                if snapshot == -1isize as *mut c_void {
                    return Err(std::io::Error::last_os_error());
                }
                let result = (|| {
                    let mut entry = ThreadEntry {
                        size: std::mem::size_of::<ThreadEntry>() as u32,
                        ..ThreadEntry::default()
                    };
                    let mut found = Thread32First(snapshot, &mut entry);
                    while found != 0 {
                        if entry.process_id == child.id() {
                            let thread = OpenThread(2, 0, entry.thread_id); // THREAD_SUSPEND_RESUME
                            if thread.is_null() {
                                return Err(std::io::Error::last_os_error());
                            }
                            let resumed = ResumeThread(thread);
                            let error = std::io::Error::last_os_error();
                            CloseHandle(thread);
                            return if resumed == u32::MAX {
                                Err(error)
                            } else {
                                Ok(())
                            };
                        }
                        found = Thread32Next(snapshot, &mut entry);
                    }
                    Err(std::io::Error::new(
                        std::io::ErrorKind::NotFound,
                        "找不到子进程主线程",
                    ))
                })();
                CloseHandle(snapshot);
                result
            }
        }
    }
    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: this job contains only descendants of our own command.
            unsafe {
                TerminateJobObject(self.0, 1);
                CloseHandle(self.0);
            }
        }
    }
}

pub(crate) struct ManagedProcess {
    pub child: std::process::Child,
    #[cfg(windows)]
    job: Option<job::Job>,
}
impl Drop for ManagedProcess {
    fn drop(&mut self) {
        #[cfg(windows)]
        drop(self.job.take());
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub(crate) fn spawn_managed(command: &mut Command) -> Result<ManagedProcess, String> {
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0004);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let job = match job::Job::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error.to_string());
            }
        };
        if let Err(error) = job.resume(&child) {
            drop(job);
            let _ = child.kill();
            let _ = child.wait();
            return Err(error.to_string());
        }
        Ok(ManagedProcess {
            child,
            job: Some(job),
        })
    }
    #[cfg(not(windows))]
    {
        Ok(ManagedProcess { child })
    }
}

pub(crate) fn hidden_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

pub(crate) fn run(command: &mut Command, timeout: Duration) -> Result<Output, String> {
    run_observed(command, timeout, None, None)
}

pub(crate) fn run_observed(
    command: &mut Command,
    timeout: Duration,
    cancelled: Option<&AtomicBool>,
    observer: Option<OutputObserver>,
) -> Result<Output, String> {
    if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
        return Err("任务已取消，未启动命令".into());
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0004); // CREATE_NO_WINDOW | CREATE_SUSPENDED
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("启动子进程失败: {e}"))?;
    #[cfg(windows)]
    let job = match job::Job::attach(&child) {
        Ok(job) => job,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("管理子进程失败: {error}"));
        }
    };
    #[cfg(windows)]
    if let Err(error) = job.resume(&child) {
        drop(job);
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("启动受管理子进程失败: {error}"));
    }
    let stdout = child.stdout.take().ok_or("缺少 stdout")?;
    let stderr = child.stderr.take().ok_or("缺少 stderr")?;
    let stdout_observer = observer.clone();
    let out = std::thread::spawn(move || drain(stdout, stdout_observer, false));
    let err = std::thread::spawn(move || drain(stderr, observer, true));
    let deadline = Instant::now() + timeout;
    let status = loop {
        if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            break Err(
                "任务已取消；已停止本次命令的进程树，已发生的安装或文件变更不自动回滚".into(),
            );
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Err(error) => break Err(error.to_string()),
            Ok(None) if Instant::now() >= deadline => {
                break Err(format!("子进程超时 ({}s)，已终止进程树", timeout.as_secs()))
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    #[cfg(windows)]
    drop(job);
    if status.is_err() {
        let _ = child.kill();
    }
    let _ = child.wait();
    let stdout = out
        .join()
        .map_err(|_| "stdout 读取线程失败")?
        .map_err(|e| e.to_string())?;
    let stderr = err
        .join()
        .map_err(|_| "stderr 读取线程失败")?
        .map_err(|e| e.to_string())?;
    Ok(Output {
        status: status?,
        stdout,
        stderr,
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn observed_output_can_cancel_a_running_command() {
        let cancelled = Arc::new(AtomicBool::new(false));
        let signal = cancelled.clone();
        let observed = Arc::new(std::sync::Mutex::new(Vec::new()));
        let captured = observed.clone();
        let cancelled_at = Arc::new(std::sync::Mutex::new(None));
        let observed_at = cancelled_at.clone();
        let observer: OutputObserver = Arc::new(move |bytes, _| {
            let mut output = captured.lock().unwrap();
            output.extend_from_slice(bytes);
            if String::from_utf8_lossy(&output).contains("fixture-ready") {
                observed_at.lock().unwrap().get_or_insert_with(Instant::now);
                signal.store(true, Ordering::Release);
            }
        });
        let error = run_observed(
            Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "process::tests::fixture_observed_output",
                    "--nocapture",
                ])
                .env("LML_PROCESS_FIXTURE", "observed"),
            Duration::from_secs(60),
            Some(&cancelled),
            Some(observer),
        )
        .unwrap_err();
        assert!(error.contains("取消"), "{error}");
        assert!(String::from_utf8_lossy(&observed.lock().unwrap()).contains("fixture-ready"));
        // Measure cancellation after output arrives, independent of Windows
        // executable startup or a PowerShell profile/loader delay.
        assert!(cancelled_at.lock().unwrap().unwrap().elapsed() < Duration::from_secs(10));
        assert!(run_observed(
            &mut Command::new("nonexistent-command"),
            Duration::from_secs(1),
            Some(&cancelled),
            None
        )
        .unwrap_err()
        .contains("未启动"));
    }

    #[test]
    fn fixture_observed_output() {
        if std::env::var("LML_PROCESS_FIXTURE").as_deref() != Ok("observed") {
            return;
        }
        use std::io::Write;
        println!("fixture-ready");
        std::io::stdout().flush().unwrap();
        std::thread::sleep(Duration::from_secs(120));
    }
    #[test]
    fn returns_output_and_reaps_timeout() {
        let output = run(
            Command::new("cmd").args(["/D", "/C", "echo hello"]),
            Duration::from_secs(5),
        )
        .unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout).contains("hello"));
        let started = Instant::now();
        let error = run(
            Command::new("powershell").args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Start-Sleep -Seconds 30",
            ]),
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert!(error.contains("超时"));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn timeout_stops_descendants_before_late_writes() {
        let directory =
            std::env::temp_dir().join(format!("lml-process-test-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&directory).unwrap();
        let marker = directory.join("late.txt");
        let ready = directory.join("ready.txt");
        let error = run(
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "process::tests::fixture_parent"])
                .env("LML_PROCESS_FIXTURE", "parent")
                .env("LML_CHILD_MARKER", &marker)
                .env("LML_CHILD_READY", &ready),
            // The test binary can have a cold Windows loader/antivirus startup.
            Duration::from_secs(20),
        )
        .unwrap_err();
        assert!(error.contains("超时"));
        assert!(
            ready.exists(),
            "fixture must launch the descendant before timeout"
        );
        let pid: u32 = std::fs::read_to_string(&ready).unwrap().parse().unwrap();
        use windows::Win32::{
            Foundation::{CloseHandle, WAIT_OBJECT_0},
            System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        };
        // Check the descendant directly rather than assuming a fixed startup
        // duration and waiting for a later write. An exited PID may be gone.
        // SAFETY: `OpenProcess` takes scalar flags/PID and the returned handle is closed before the test returns.
        unsafe {
            match OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                Ok(handle) => {
                    // TerminateJobObject initiates asynchronous termination;
                    // wait for the descendant's process object to be signaled.
                    let status = WaitForSingleObject(handle, 5000);
                    let _ = CloseHandle(handle);
                    assert_eq!(status, WAIT_OBJECT_0, "descendant survived timeout");
                }
                Err(error) => assert_eq!(error.code(), windows::core::WIN32_ERROR(87).to_hresult()),
            }
        }
        assert!(
            !marker.exists(),
            "descendant survived timeout and wrote a file"
        );
        std::fs::remove_file(ready).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn fixture_parent() {
        if std::env::var("LML_PROCESS_FIXTURE").as_deref() != Ok("parent") {
            return;
        }
        use std::os::windows::process::CommandExt;
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "process::tests::fixture_child"])
            .env("LML_PROCESS_FIXTURE", "child")
            .creation_flags(0x0800_0000)
            .spawn()
            .unwrap();
        assert!(child.wait().unwrap().success());
    }

    #[test]
    fn fixture_child() {
        if std::env::var("LML_PROCESS_FIXTURE").as_deref() != Ok("child") {
            return;
        }
        std::fs::write(
            std::env::var("LML_CHILD_READY").unwrap(),
            std::process::id().to_string(),
        )
        .unwrap();
        std::thread::sleep(Duration::from_secs(60));
        std::fs::write(std::env::var("LML_CHILD_MARKER").unwrap(), "unexpected").unwrap();
    }
}

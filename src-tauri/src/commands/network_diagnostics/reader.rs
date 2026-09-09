use std::{
    io::Read,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const MAX_OUTPUT_BYTES: u64 = 2 * 1024 * 1024;

/// Runs only the caller's fixed read-only script, never shell text supplied by the UI.
/// On timeout only this newly-created child is stopped; no existing user process is targeted.
pub(super) fn read_json(script: &str, timeout: Duration) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (script, timeout);
        return Err("仅支持 Windows".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = format!("$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); {script}");
        let mut child = Command::new("powershell")
            .creation_flags(0x08000000)
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法读取系统状态：{e}"))?;
        let output = child.stdout.take().ok_or("无法读取状态输出")?;
        let errors = child.stderr.take().ok_or("无法读取错误输出")?;
        let stdout = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            output
                .take(MAX_OUTPUT_BYTES + 1)
                .read_to_end(&mut bytes)
                .map(|_| bytes)
        });
        let stderr = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            errors
                .take(64 * 1024)
                .read_to_end(&mut bytes)
                .map(|_| bytes)
        });
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) if started.elapsed() < timeout => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Ok(None) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break Err("读取超时，已停止本次读取".to_string());
                }
                Err(error) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break Err(format!("读取状态失败：{error}"));
                }
            }
        };
        let bytes = stdout
            .join()
            .map_err(|_| "状态读取线程失败")?
            .map_err(|e| e.to_string())?;
        let error = stderr
            .join()
            .map_err(|_| "错误读取线程失败")?
            .map_err(|e| e.to_string())?;
        let status = status?;
        if bytes.len() > MAX_OUTPUT_BYTES as usize {
            return Err("状态输出过大，本次结果未采纳".into());
        }
        if !status.success() {
            return Err(format!(
                "读取失败：{}",
                String::from_utf8_lossy(&error).trim()
            ));
        }
        String::from_utf8(bytes).map_err(|e| format!("状态编码无效：{e}"))
    }
}

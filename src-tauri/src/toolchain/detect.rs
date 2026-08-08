//! 子进程封装：Windows 隐藏窗口、10s 超时。

use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[derive(Debug, Clone)]
pub struct CmdOutput {
    pub status_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

const TIMEOUT_SECS: u64 = 10;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn run_command(program: &str, args: &[&str]) -> Result<CmdOutput, String> {
    let mut cmd = Command::new(program);
    cmd.args(args).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(cmd.output());
    });

    let output = match rx.recv_timeout(Duration::from_secs(TIMEOUT_SECS)) {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => return Err(format!("执行 {program} 失败: {e}")),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            return Err(format!("{program} 超时 ({TIMEOUT_SECS}s)"));
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            return Err(format!("{program} 执行线程异常退出"));
        }
    };
    Ok(output_to_cmd(output))
}

pub fn run_shell_command(shell: &str, args: &[&str]) -> Result<CmdOutput, String> {
    run_command(shell, args)
}

/// nvm-windows 为 cmd 脚本，统一经 `cmd /C nvm ...` 调用。
#[cfg(windows)]
pub fn run_cmd_nvm(args: &[&str]) -> Result<CmdOutput, String> {
    let mut cmd_args = vec!["/C", "nvm"];
    cmd_args.extend_from_slice(args);
    run_command("cmd", &cmd_args)
}

#[cfg(not(windows))]
pub fn run_cmd_nvm(_args: &[&str]) -> Result<CmdOutput, String> {
    Err("nvm 仅支持 Windows nvm-windows".to_string())
}

pub fn where_exe(name: &str) -> Vec<String> {
    #[cfg(windows)]
    {
        match run_command("where", &[name]) {
            Ok(out) if out.success => out
                .stdout
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        }
    }
    #[cfg(not(windows))]
    {
        match run_command("which", &[name]) {
            Ok(out) if out.success => out
                .stdout
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_string)
                .collect(),
            _ => Vec::new(),
        }
    }
}

pub fn first_line(stdout: &str) -> Option<String> {
    stdout
        .lines()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim().to_string())
}

pub fn output_to_cmd(output: Output) -> CmdOutput {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    CmdOutput {
        status_code: output.status.code(),
        stdout,
        stderr,
        success: output.status.success(),
    }
}

/// 解析 `v1.2.3` / `1.2.3` 风格版本号，返回 (major, minor, patch) 或 None。
pub fn parse_semver_loose(raw: &str) -> Option<(u32, u32, u32)> {
    let s = raw.trim().trim_start_matches('v');
    let mut parts = s.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts
        .next()
        .unwrap_or("0")
        .split(|c: char| !c.is_ascii_digit())
        .next()
        .unwrap_or("0")
        .parse()
        .ok()?;
    Some((major, minor, patch))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_semver_variants() {
        assert_eq!(parse_semver_loose("v20.11.0"), Some((20, 11, 0)));
        assert_eq!(parse_semver_loose("3.12.1"), Some((3, 12, 1)));
        assert_eq!(parse_semver_loose("10.0.0-rc1"), Some((10, 0, 0)));
        assert!(parse_semver_loose("invalid").is_none());
    }
}

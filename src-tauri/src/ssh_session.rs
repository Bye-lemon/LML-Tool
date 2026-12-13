//! 打开一个交互式 SSH 终端窗口：不接管输入输出，认证与 known_hosts 提示都交给 ssh。

use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub(crate) fn validate_alias(alias: &str) -> Result<&str, String> {
    let alias = alias.trim();
    if alias.is_empty() {
        return Err("请先选择或填写 SSH 主机".into());
    }
    if alias.chars().count() > 200
        || !alias
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '@'))
    {
        return Err("SSH 主机只能使用字母、数字和 . _ - @".into());
    }
    Ok(alias)
}

pub(crate) fn open(alias: &str) -> Result<(), String> {
    let alias = validate_alias(alias)?;
    let ssh = crate::ssh_program::locate()?;
    // 终端里要能输入口令与确认指纹，所以不加 -N、不加 BatchMode。
    let mut command = match windows_terminal() {
        Some(terminal) => {
            let mut command = Command::new(terminal);
            command
                .arg("-w")
                .arg("0")
                .arg("new-tab")
                .arg("--title")
                .arg(format!("ssh {alias}"))
                .arg(&ssh)
                .arg(alias);
            command
        }
        None => {
            let mut command = Command::new("cmd");
            command.arg("/c").arg("start").arg("").arg(&ssh).arg(alias);
            command
        }
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
        .spawn()
        .map_err(|error| format!("打开终端失败：{error}"))?;
    Ok(())
}

/// Windows Terminal 优先；没有就退回 cmd start 开一个控制台窗口。
fn windows_terminal() -> Option<PathBuf> {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let candidate = Path::new(&local)
            .join("Microsoft")
            .join("WindowsApps")
            .join("wt.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join("wt.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_normal_aliases() {
        for alias in ["prod-web", "user@jump", "box_1", "10.0.0.8"] {
            assert!(validate_alias(alias).is_ok(), "{alias}");
        }
    }

    #[test]
    fn rejects_empty_and_shell_characters() {
        assert!(validate_alias("  ").is_err());
        assert!(validate_alias("prod;rm").is_err());
        assert!(validate_alias("a b").is_err());
        assert!(validate_alias("a|b").is_err());
    }
}

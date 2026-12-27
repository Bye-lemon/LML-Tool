//! 子进程封装：Windows 隐藏窗口、10s 超时。

use std::process::{Command, Output};
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct CmdOutput {
    pub status_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

const TIMEOUT_SECS: u64 = 10;

pub fn run_command(program: &str, args: &[&str]) -> Result<CmdOutput, String> {
    run_command_timeout(program, args, Duration::from_secs(TIMEOUT_SECS))
}

pub(super) fn run_command_timeout(
    program: &str,
    args: &[&str],
    timeout: Duration,
) -> Result<CmdOutput, String> {
    run_command_timeout_env(program, args, &[], timeout)
}

pub(super) fn run_command_timeout_env(
    program: &str,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Duration,
) -> Result<CmdOutput, String> {
    let mut command = Command::new(program);
    command.args(args);
    for (key, value) in envs {
        command.env(key, value);
    }
    crate::process::run(&mut command, timeout).map(output_to_cmd)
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
        let cwd = std::env::current_dir().unwrap_or_default();
        let path = std::env::var_os("PATH").unwrap_or_default();
        let extensions = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        find_windows_executables(name, &cwd, &path, &extensions)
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

/// Match current-directory/PATH ordering and PATHEXT without spawning where.exe.
#[cfg(windows)]
fn find_windows_executables(
    name: &str,
    cwd: &std::path::Path,
    path: &std::ffi::OsStr,
    extensions: &str,
) -> Vec<String> {
    use std::{collections::HashSet, path::Path};
    if name.is_empty() || name.contains(['*', '?', '\0']) {
        return Vec::new();
    }
    let requested = Path::new(name);
    let mut names = vec![requested.to_path_buf()];
    if requested.extension().is_none() {
        names.extend(
            extensions
                .split(';')
                .map(str::trim)
                .filter(|e| e.starts_with('.') && !e.contains(['/', '\\', ':']))
                .map(|e| Path::new(&format!("{name}{e}")).to_path_buf()),
        );
    }
    let explicit = requested.is_absolute() || requested.components().count() > 1;
    let mut directories = vec![cwd.to_path_buf()];
    if !explicit {
        directories.extend(std::env::split_paths(path).map(|p| {
            if p.is_absolute() {
                p
            } else {
                cwd.join(p)
            }
        }));
    }
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for dir in directories {
        for candidate in &names {
            let full = dir.join(candidate);
            if full.is_file() {
                let text = full.to_string_lossy().into_owned();
                if seen.insert(text.to_lowercase()) {
                    found.push(text);
                }
            }
        }
    }
    found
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
    if let Ok(ver) = semver::Version::parse(s) {
        return Some((
            u32::try_from(ver.major).ok()?,
            u32::try_from(ver.minor).ok()?,
            u32::try_from(ver.patch).ok()?,
        ));
    }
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

/// Parse the complete user-supplied version used by `cmd.exe`; never accept a
/// valid numeric prefix followed by shell metacharacters or other suffixes.
pub fn parse_semver_command(raw: &str) -> Option<(u32, u32, u32)> {
    let s = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let parts: Vec<_> = s.split('.').collect();
    if !(1..=3).contains(&parts.len())
        || parts
            .iter()
            .any(|part| part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    let major = parts[0].parse().ok()?;
    let minor = parts.get(1).map_or(Some(0), |part| part.parse().ok())?;
    let patch = parts.get(2).map_or(Some(0), |part| part.parse().ok())?;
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

    #[test]
    fn command_semver_rejects_suffixes_and_canonicalizes_supported_forms() {
        assert_eq!(parse_semver_command("v20.11.0"), Some((20, 11, 0)));
        assert_eq!(parse_semver_command("22.11"), Some((22, 11, 0)));
        assert_eq!(parse_semver_command("18"), Some((18, 0, 0)));
        for value in ["20.1.2&whoami", "20.1.2.4", "20.1.-2", "20.1.2\nwhoami"] {
            assert_eq!(parse_semver_command(value), None, "{value}");
        }
    }
}

#[cfg(all(test, windows))]
mod path_tests {
    use super::*;
    #[test]
    fn finds_all_matches_with_pathext_and_deduplicates_paths() {
        let root = std::env::temp_dir().join(format!(
            "lml-path-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let a = root.join("中文 tools");
        let b = root.join("second");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        for p in [a.join("tool.exe"), b.join("tool.cmd")] {
            std::fs::write(p, b"").unwrap();
        }
        let path = std::env::join_paths([&a, &b, &a]).unwrap();
        let result = find_windows_executables("tool", &root, &path, ".EXE;.CMD");
        assert_eq!(
            result,
            vec![
                a.join("tool.EXE").to_string_lossy().into_owned(),
                b.join("tool.CMD").to_string_lossy().into_owned()
            ]
        );
        assert_eq!(
            find_windows_executables("tool.exe", &root, &path, ".EXE;.CMD").len(),
            1
        );
        assert!(find_windows_executables("missing", &root, &path, ".EXE;.CMD").is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}

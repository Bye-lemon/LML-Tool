//! nvm-windows 检测与受控 `nvm use`（不执行 install）。

use std::path::PathBuf;

use super::detect::{first_line, parse_semver_loose, run_cmd_nvm, run_command, where_exe};
use super::dto::{InstallResultDto, NvmStatusDto, NvmVersionDto};
use super::install::assert_install_confirmed;
use crate::env::read_effective_env;

pub fn detect_nvm_status() -> NvmStatusDto {
    #[cfg(not(windows))]
    {
        return NvmStatusDto {
            detected: false,
            manager: "none".to_string(),
            home: None,
            symlink: None,
            current: None,
            versions: Vec::new(),
            node_from_nvm: false,
        };
    }

    #[cfg(windows)]
    detect_nvm_status_windows()
}

#[cfg(windows)]
fn detect_nvm_status_windows() -> NvmStatusDto {
    let home = read_effective_env("NVM_HOME");
    let symlink = read_effective_env("NVM_SYMLINK");

    let nvm_exe = resolve_nvm_exe(home.as_deref());
    if nvm_exe.is_none() && where_exe("nvm").is_empty() {
        return NvmStatusDto {
            detected: false,
            manager: "none".to_string(),
            home,
            symlink,
            current: None,
            versions: Vec::new(),
            node_from_nvm: false,
        };
    }

    let version_ok = run_cmd_nvm(&["version"])
        .ok()
        .is_some_and(|o| o.success || !o.stdout.is_empty());

    if !version_ok {
        return NvmStatusDto {
            detected: false,
            manager: "none".to_string(),
            home,
            symlink,
            current: None,
            versions: Vec::new(),
            node_from_nvm: false,
        };
    }

    let node_from_nvm = node_path_under_nvm_symlink(symlink.as_deref());

    let (current, versions) = match run_cmd_nvm(&["list"]) {
        Ok(out) => parse_nvm_list_output(&out.stdout),
        Err(_) => (None, Vec::new()),
    };

    NvmStatusDto {
        detected: true,
        manager: "nvm-windows".to_string(),
        home,
        symlink,
        current,
        versions,
        node_from_nvm,
    }
}

#[cfg(windows)]
fn resolve_nvm_exe(home: Option<&str>) -> Option<PathBuf> {
    if let Some(h) = home {
        let exe = PathBuf::from(h).join("nvm.exe");
        if exe.is_file() {
            return Some(exe);
        }
    }
    where_exe("nvm").into_iter().next().map(PathBuf::from)
}

#[cfg(windows)]
fn node_path_under_nvm_symlink(symlink: Option<&str>) -> bool {
    let Some(symlink_dir) = symlink.filter(|s| !s.is_empty()) else {
        return false;
    };
    let symlink_norm = normalize_path(symlink_dir);
    where_exe("node")
        .into_iter()
        .any(|p| normalize_path(&p).starts_with(&symlink_norm))
}

fn normalize_path(p: &str) -> String {
    super::path_util::normalize_path_key(p)
}

/// 解析 `nvm list` 输出：行首 `*` 或 `(Currently using ...)` 标记当前版本。
pub fn parse_nvm_list_output(stdout: &str) -> (Option<String>, Vec<NvmVersionDto>) {
    let mut versions = Vec::new();
    let mut current: Option<String> = None;

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if lower.starts_with("currently using") && !lower.contains('.') {
            continue;
        }

        let mut active = false;
        let mut rest = trimmed;
        if rest.starts_with('*') {
            active = true;
            rest = rest.trim_start_matches('*').trim();
        }
        if lower.contains("currently using") {
            active = true;
        }

        let version = extract_version_token(rest);
        let Some(version) = version else {
            continue;
        };

        if active {
            current = Some(version.clone());
        }
        if versions
            .iter()
            .any(|v: &NvmVersionDto| v.version == version)
        {
            if active {
                if let Some(entry) = versions.iter_mut().find(|v| v.version == version) {
                    entry.active = true;
                }
            }
            continue;
        }
        versions.push(NvmVersionDto { version, active });
    }

    if current.is_none() {
        current = versions
            .iter()
            .find(|v| v.active)
            .map(|v| v.version.clone());
    }

    (current, versions)
}

fn extract_version_token(line: &str) -> Option<String> {
    for token in line.split_whitespace() {
        let cleaned = token
            .trim_start_matches('v')
            .trim_end_matches(',')
            .trim_end_matches(')');
        if parse_semver_loose(cleaned).is_some() {
            return Some(format_version(cleaned));
        }
        if token.starts_with('v') {
            let v = token.trim_start_matches('v').trim_end_matches(',');
            if parse_semver_loose(v).is_some() {
                return Some(format_version(v));
            }
        }
    }
    None
}

fn format_version(raw: &str) -> String {
    let s = raw.trim().trim_start_matches('v');
    if s.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        s.to_string()
    } else {
        raw.trim().to_string()
    }
}

pub fn nvm_list_status() -> NvmStatusDto {
    detect_nvm_status()
}

pub fn nvm_use(
    version: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<InstallResultDto, String> {
    let tool_id = format!("nvm-use-{version}");
    assert_install_confirmed(&tool_id, confirm_token, force_yes)?;

    #[cfg(not(windows))]
    {
        return Err("nvm use 仅支持 Windows nvm-windows".to_string());
    }

    #[cfg(windows)]
    {
        let status = detect_nvm_status();
        if !status.detected {
            return Err("未检测到 nvm-windows".to_string());
        }

        let Some((major, minor, patch)) = super::detect::parse_semver_command(version) else {
            return Err(format!("无效的 Node 版本号: {version}"));
        };
        let ver = format!("{major}.{minor}.{patch}");

        let out = run_cmd_nvm(&["use", &ver])?;
        let success = out.success;
        let message = if success {
            format!(
                "已执行 nvm use {ver}。请在新终端中运行 node -v 验证（当前进程 PATH 可能未更新）。"
            )
        } else {
            format!("nvm use {ver} 失败 (exit {:?})", out.status_code)
        };

        Ok(InstallResultDto {
            tool: tool_id,
            success,
            message,
            stdout: out.stdout,
            stderr: out.stderr,
        })
    }
}

/// 供 Node 生态检测附加 nvm 相关 warnings。
pub fn nvm_detection_warnings(status: &NvmStatusDto) -> Vec<String> {
    let mut warnings = Vec::new();
    if !status.detected {
        return warnings;
    }
    if status.versions.is_empty() {
        warnings.push("nvm 已检测到，但未能解析已安装版本列表".to_string());
    }
    if !status.node_from_nvm {
        if let Some(node_path) = where_exe("node").into_iter().next() {
            let lower = node_path.to_lowercase();
            if lower.contains("program files") {
                warnings.push(format!(
                    "node 路径 ({node_path}) 不在 NVM_SYMLINK 下，可能与 nvm 管理的版本冲突"
                ));
            }
        }
    }
    if let (Some(cur), Some(node_ver)) = (
        status.current.as_deref(),
        where_exe("node")
            .into_iter()
            .next()
            .and_then(|_| run_command("node", &["-v"]).ok())
            .filter(|o| o.success)
            .and_then(|o| first_line(&o.stdout)),
    ) {
        let node_clean = node_ver.trim().trim_start_matches('v');
        let cur_clean = cur.trim().trim_start_matches('v');
        if node_clean != cur_clean && status.node_from_nvm {
            warnings.push(format!(
                "nvm 当前版本 ({cur_clean}) 与 node -v ({node_clean}) 不一致，可能需新开终端"
            ));
        }
    }
    warnings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_nvm_list_standard() {
        let stdout = r"
  * 20.11.0 (Currently using 64-bit executable)
    22.11.0
    18.19.0
";
        let (current, versions) = parse_nvm_list_output(stdout);
        assert_eq!(current.as_deref(), Some("20.11.0"));
        assert_eq!(versions.len(), 3);
        assert!(versions.iter().any(|v| v.version == "20.11.0" && v.active));
    }

    #[test]
    fn parse_nvm_list_v_prefix() {
        let stdout = "    v22.11.0\n  * v20.11.0\n";
        let (current, versions) = parse_nvm_list_output(stdout);
        assert_eq!(current.as_deref(), Some("20.11.0"));
        assert_eq!(versions.len(), 2);
    }

    #[test]
    fn parse_nvm_list_currently_using_header() {
        let stdout = "Currently using 64-bit executable\n    22.11.0\n  * 20.11.0\n";
        let (current, _) = parse_nvm_list_output(stdout);
        assert_eq!(current.as_deref(), Some("20.11.0"));
    }

    #[test]
    fn parse_nvm_list_empty() {
        let (current, versions) = parse_nvm_list_output("");
        assert!(current.is_none());
        assert!(versions.is_empty());
    }
}

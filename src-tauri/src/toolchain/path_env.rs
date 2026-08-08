//! 将探测到的工具 bin 目录追加到用户 PATH（HKCU）。

use std::path::{Path, PathBuf};

use super::discovery::discover_all_tools;
use super::dto::PathAppendResultDto;
use super::install::{assert_install_confirmed, generate_install_confirm_token};
use crate::env::{read_process_env, read_user_env, set_user_env};

use super::path_util::{path_entries, paths_same};

fn dir_for_off_path_tool(tool_name: &str) -> Result<String, String> {
    let tools = discover_all_tools();
    let tool = tools
        .iter()
        .find(|t| t.name == tool_name)
        .ok_or_else(|| format!("未识别的工具: {tool_name}"))?;

    if tool.visibility != "off_path" {
        return Err(format!(
            "{} 当前不在「未进 PATH」状态，无需追加 PATH",
            tool_name
        ));
    }

    tool.path_dir_hint
        .clone()
        .filter(|s| !s.is_empty())
        .or_else(|| {
            tool.path_off_path
                .as_ref()
                .and_then(|p| Path::new(p).parent().map(|d| d.display().to_string()))
        })
        .ok_or_else(|| format!("无法解析 {} 的 bin 目录", tool_name))
}

pub fn append_user_path_for_tool(
    tool_name: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<PathAppendResultDto, String> {
    let token_key = format!("path-{tool_name}");
    assert_install_confirmed(&token_key, confirm_token, force_yes)?;

    let dir = dir_for_off_path_tool(tool_name)?;
    append_dir_to_user_path(&dir)
}

fn append_dir_to_user_path(dir: &str) -> Result<PathAppendResultDto, String> {
    let path = PathBuf::from(dir);
    if !path.is_dir() {
        return Err(format!("目录不存在或不是文件夹: {dir}"));
    }

    let canonical = std::fs::canonicalize(&path)
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| dir.to_string());

    let user_path = read_user_env("PATH").unwrap_or_default();
    let entries = path_entries(&user_path);

    if entries.iter().any(|e| paths_same(e, &canonical)) {
        return Ok(PathAppendResultDto {
            success: true,
            message: format!("用户 PATH 中已包含：{canonical}"),
            path_dir: Some(canonical),
            already_present: true,
        });
    }

    let new_path = if user_path.trim().is_empty() {
        canonical.clone()
    } else {
        format!("{};{}", user_path.trim_end_matches(';'), canonical)
    };

    set_user_env("PATH", Some(&new_path))?;

    if let Some(proc_path) = read_process_env("PATH") {
        let merged = if path_entries(&proc_path)
            .iter()
            .any(|e| paths_same(e, &canonical))
        {
            proc_path
        } else if proc_path.trim().is_empty() {
            canonical.clone()
        } else {
            format!("{};{}", proc_path.trim_end_matches(';'), canonical)
        };
        std::env::set_var("PATH", merged);
    } else {
        std::env::set_var("PATH", &new_path);
    }

    Ok(PathAppendResultDto {
        success: true,
        message: format!("已将 {canonical} 追加到用户 PATH。请新开终端验证，或点击「重新检测」。"),
        path_dir: Some(canonical),
        already_present: false,
    })
}

#[allow(dead_code)] // CLI/confirm helper API (parallel to preferred_python_confirm_token)
pub fn path_append_confirm_token(tool_name: &str) -> String {
    generate_install_confirm_token(&format!("path-{tool_name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_same_normalizes() {
        assert!(paths_same("C:\\foo\\bin", "c:/foo/bin"));
        assert!(!paths_same("C:\\foo\\bin", "C:\\bar\\bin"));
    }

    #[test]
    fn path_entries_splits() {
        let entries = path_entries("C:\\a;C:\\b; ;");
        assert_eq!(entries.len(), 2);
    }
}

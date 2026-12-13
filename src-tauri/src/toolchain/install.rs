//! 白名单工具安装（Phase 4）。

use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use super::detect::run_command_timeout;
use super::dto::InstallResultDto;

const CONFIRM_BUCKET_SECS: u64 = 300;

pub fn generate_install_confirm_token(tool: &str) -> String {
    let bucket = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        / CONFIRM_BUCKET_SECS;
    let payload = format!("lml-tool-install-{tool}-{bucket}");
    let hash = Sha256::digest(payload.as_bytes());
    format!("{:x}", crate::hash::hexd(hash))
}

pub fn verify_install_confirm_token(tool: &str, token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    let current = generate_install_confirm_token(tool);
    if token == current {
        return true;
    }
    let bucket = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        / CONFIRM_BUCKET_SECS;
    let prev_payload = format!("lml-tool-install-{tool}-{}", bucket.saturating_sub(1));
    let prev_hash = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(prev_payload.as_bytes()))
    );
    token == prev_hash
}

pub fn assert_install_confirmed(
    tool: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<(), String> {
    if force_yes {
        return Ok(());
    }
    let token = confirm_token
        .ok_or_else(|| "缺少确认：请传入 confirm_token 或使用 CLI --yes".to_string())?;
    if verify_install_confirm_token(tool, token) {
        Ok(())
    } else {
        Err("确认 token 无效或已过期".to_string())
    }
}

pub fn install_node_tool(
    tool: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<InstallResultDto, String> {
    assert_install_confirmed(tool, confirm_token, force_yes)?;
    match tool {
        "pnpm" => run_install("npm", &["install", "-g", "pnpm@latest"], tool),
        "corepack" => run_install("corepack", &["enable"], tool),
        _ => Err(format!(
            "不支持的 Node 工具: {tool}（白名单: pnpm, corepack）"
        )),
    }
}

pub fn install_python_tool(
    tool: &str,
    confirm_token: Option<&str>,
    force_yes: bool,
) -> Result<InstallResultDto, String> {
    assert_install_confirmed(tool, confirm_token, force_yes)?;
    match tool {
        "uv" => {
            let python = super::python::effective_python_executable()
                .ok_or_else(|| "未找到 python，无法安装 uv".to_string())?;
            run_install(&python, &["-m", "pip", "install", "uv"], tool)
        }
        _ => Err(format!("不支持的 Python 工具: {tool}（白名单: uv）")),
    }
}

fn run_install(program: &str, args: &[&str], tool: &str) -> Result<InstallResultDto, String> {
    let out = run_command_timeout(program, args, std::time::Duration::from_secs(600))?;
    let success = out.success;
    let message = if success {
        format!("{tool} 安装完成")
    } else {
        format!("{tool} 安装失败 (exit {:?})", out.status_code)
    };
    Ok(InstallResultDto {
        tool: tool.to_string(),
        success,
        message,
        stdout: out.stdout,
        stderr: out.stderr,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirm_token_roundtrip() {
        let token = generate_install_confirm_token("pnpm");
        assert!(verify_install_confirm_token("pnpm", &token));
        assert!(!verify_install_confirm_token("pnpm", "bad"));
    }

    #[test]
    fn reject_without_confirm() {
        let err = assert_install_confirmed("uv", None, false).unwrap_err();
        assert!(err.contains("确认"));
    }
}

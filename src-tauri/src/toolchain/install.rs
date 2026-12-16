//! 白名单工具安装（Phase 4）。

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use super::detect::{run_command_timeout, run_command_timeout_env};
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
        // npm 与 corepack 都是 cmd 脚本，CreateProcess 不能直接执行，统一经 cmd /C 调用。
        "pnpm" => run_install("cmd", &["/C", "npm", "install", "-g", "pnpm@latest"], tool),
        "corepack" => install_corepack(),
        _ => Err(format!(
            "不支持的 Node 工具: {tool}（白名单: pnpm, corepack）"
        )),
    }
}

/// corepack enable 只写 shim，pnpm 本体要等首次运行才下载；这里一次做到可用。
fn install_corepack() -> Result<InstallResultDto, String> {
    let enable = run_command_timeout_env(
        "cmd",
        &["/C", "corepack", "enable"],
        &[],
        Duration::from_secs(120),
    )?;
    if !enable.success {
        return Ok(InstallResultDto {
            tool: "corepack".into(),
            success: false,
            message: format!("corepack enable 失败 (exit {:?})", enable.status_code),
            stdout: enable.stdout,
            stderr: enable.stderr,
        });
    }
    // 探测阶段故意禁网，所以这里主动跑一次 pnpm，让本体进缓存后离线也能读出版本。
    let prepare = run_command_timeout_env(
        "cmd",
        &["/C", "pnpm", "--version"],
        &[("COREPACK_ENABLE_NETWORK", "1")],
        Duration::from_secs(300),
    )?;
    let version = prepare.stdout.trim().to_string();
    let success = prepare.success && !version.is_empty();
    let message = if success {
        format!("corepack 已启用，pnpm {version} 已下载并验证可用")
    } else {
        "corepack 已启用，但 pnpm 本体没有下载成功；请检查网络，或在软件源里给 Corepack 换一个可用镜像后再试".to_string()
    };
    Ok(InstallResultDto {
        tool: "corepack".into(),
        success,
        message,
        stdout: format!(
            "{}\n{}",
            enable.stdout.trim_end(),
            prepare.stdout.trim_end()
        ),
        stderr: format!(
            "{}\n{}",
            enable.stderr.trim_end(),
            prepare.stderr.trim_end()
        ),
    })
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

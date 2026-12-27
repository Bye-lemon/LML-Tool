use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::toolchain::{
    self, apply_preferred_python_path, generate_install_confirm_token, install_node_tool,
    install_python_tool, nvm_list_status, nvm_use, preferred_python_confirm_token, BunEcosystemDto,
    DevEnvironmentDto, GitEcosystemDto, InstallResultDto, NodeEcosystemDto, NvmStatusDto,
    PathAppendResultDto, PathCleanResultDto, PythonEcosystemDto, PythonPathApplyResultDto,
};

#[tauri::command]
pub fn append_user_path_cmd(
    tool: String,
    confirm_token: String,
) -> Result<PathAppendResultDto, crate::error::AppError> {
    append_user_path_cmd_cmd_inner(tool, confirm_token).map_err(crate::error::AppError::Internal)
}
fn append_user_path_cmd_cmd_inner(
    tool: String,
    confirm_token: String,
) -> Result<PathAppendResultDto, String> {
    let res = toolchain::append_user_path_for_tool(&tool, Some(&confirm_token), false);
    match &res {
        Ok(dto) if dto.success => audit_command_ok(
            "append_user_path",
            serde_json::json!({ "tool": tool, "path_dir": dto.path_dir, "already_present": dto.already_present }),
        ),
        Ok(dto) => audit_command_err(
            "append_user_path",
            serde_json::json!({ "tool": tool }),
            &dto.message,
        ),
        Err(e) => audit_command_err("append_user_path", serde_json::json!({ "tool": tool }), e),
    }
    res
}

#[tauri::command]
pub fn clean_user_path_cmd(
    mode: String,
    confirm_token: String,
) -> Result<PathCleanResultDto, crate::error::AppError> {
    clean_user_path_cmd_cmd_inner(mode, confirm_token).map_err(crate::error::AppError::Internal)
}
fn clean_user_path_cmd_cmd_inner(
    mode: String,
    confirm_token: String,
) -> Result<PathCleanResultDto, String> {
    let res = toolchain::clean_user_path(&mode, Some(&confirm_token), false);
    match &res {
        Ok(dto) if dto.success => audit_command_ok(
            "clean_user_path",
            json!({
                "mode": mode,
                "removed_duplicates": dto.removed_duplicates,
                "removed_missing": dto.removed_missing,
                "remaining_count": dto.remaining_count,
            }),
        ),
        Ok(dto) => audit_command_err("clean_user_path", json!({ "mode": mode }), &dto.message),
        Err(e) => audit_command_err("clean_user_path", json!({ "mode": mode }), e),
    }
    res
}

#[tauri::command]
pub fn reveal_path_in_explorer_cmd(raw: String) -> Result<(), crate::error::AppError> {
    reveal_path_in_explorer_cmd_cmd_inner(raw).map_err(crate::error::AppError::Internal)
}
fn reveal_path_in_explorer_cmd_cmd_inner(raw: String) -> Result<(), String> {
    let res = toolchain::reveal_path_in_explorer(&raw);
    match &res {
        Ok(()) => audit_command_ok("reveal_path_in_explorer", json!({ "raw": raw })),
        Err(e) => audit_command_err("reveal_path_in_explorer", json!({ "raw": raw }), e),
    }
    res
}

#[tauri::command]
pub fn detect_dev_environment_cmd() -> Result<DevEnvironmentDto, crate::error::AppError> {
    detect_dev_environment_cmd_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn detect_dev_environment_cmd_cmd_inner() -> Result<DevEnvironmentDto, String> {
    Ok(toolchain::detect_dev_environment())
}

#[tauri::command]
pub fn detect_node_ecosystem(
    project_dir: Option<String>,
) -> Result<NodeEcosystemDto, crate::error::AppError> {
    detect_node_ecosystem_cmd_inner(project_dir).map_err(crate::error::AppError::Internal)
}
fn detect_node_ecosystem_cmd_inner(
    project_dir: Option<String>,
) -> Result<NodeEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_node_ecosystem(dir.as_deref()))
}

#[tauri::command]
pub fn detect_python_ecosystem(
    project_dir: Option<String>,
) -> Result<PythonEcosystemDto, crate::error::AppError> {
    detect_python_ecosystem_cmd_inner(project_dir).map_err(crate::error::AppError::Internal)
}
fn detect_python_ecosystem_cmd_inner(
    project_dir: Option<String>,
) -> Result<PythonEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_python_ecosystem(dir.as_deref()))
}

#[tauri::command]
pub fn detect_bun_ecosystem(
    project_dir: Option<String>,
) -> Result<BunEcosystemDto, crate::error::AppError> {
    detect_bun_ecosystem_cmd_inner(project_dir).map_err(crate::error::AppError::Internal)
}
fn detect_bun_ecosystem_cmd_inner(project_dir: Option<String>) -> Result<BunEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_bun_ecosystem(dir.as_deref()))
}

#[tauri::command]
pub fn detect_git_ecosystem() -> Result<GitEcosystemDto, crate::error::AppError> {
    detect_git_ecosystem_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn detect_git_ecosystem_cmd_inner() -> Result<GitEcosystemDto, String> {
    Ok(toolchain::detect_git_ecosystem())
}

#[tauri::command]
pub fn get_install_confirm_token(tool: String) -> Result<String, crate::error::AppError> {
    get_install_confirm_token_cmd_inner(tool).map_err(crate::error::AppError::Internal)
}
fn get_install_confirm_token_cmd_inner(tool: String) -> Result<String, String> {
    Ok(generate_install_confirm_token(&tool))
}

#[tauri::command]
pub async fn install_node_tool_cmd(
    tool: String,
    confirm_token: String,
) -> Result<InstallResultDto, crate::error::AppError> {
    install_node_tool_cmd_cmd_inner(tool, confirm_token)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn install_node_tool_cmd_cmd_inner(
    tool: String,
    confirm_token: String,
) -> Result<InstallResultDto, String> {
    let task_tool = tool.clone();
    let res =
        crate::blocking::run(move || install_node_tool(&task_tool, Some(&confirm_token), false))
            .await?;
    audit_install("toolchain_install", &tool, &res);
    res
}

#[tauri::command]
pub async fn install_python_tool_cmd(
    tool: String,
    confirm_token: String,
) -> Result<InstallResultDto, crate::error::AppError> {
    install_python_tool_cmd_cmd_inner(tool, confirm_token)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn install_python_tool_cmd_cmd_inner(
    tool: String,
    confirm_token: String,
) -> Result<InstallResultDto, String> {
    let task_tool = tool.clone();
    let res =
        crate::blocking::run(move || install_python_tool(&task_tool, Some(&confirm_token), false))
            .await?;
    audit_install("toolchain_install", &tool, &res);
    res
}

#[tauri::command]
pub fn nvm_use_cmd(
    version: String,
    confirm_token: String,
) -> Result<InstallResultDto, crate::error::AppError> {
    nvm_use_cmd_cmd_inner(version, confirm_token).map_err(crate::error::AppError::Internal)
}
fn nvm_use_cmd_cmd_inner(
    version: String,
    confirm_token: String,
) -> Result<InstallResultDto, String> {
    let res = nvm_use(&version, Some(&confirm_token), false);
    audit_install("toolchain_nvm_use", &format!("nvm-use-{version}"), &res);
    res
}

#[tauri::command]
pub fn get_preferred_python_confirm_token(path: String) -> Result<String, crate::error::AppError> {
    get_preferred_python_confirm_token_cmd_inner(path).map_err(crate::error::AppError::Internal)
}
fn get_preferred_python_confirm_token_cmd_inner(path: String) -> Result<String, String> {
    Ok(preferred_python_confirm_token(&path))
}

#[tauri::command]
pub fn apply_preferred_python_cmd(
    path: String,
    confirm_token: String,
) -> Result<PythonPathApplyResultDto, crate::error::AppError> {
    apply_preferred_python_cmd_cmd_inner(path, confirm_token)
        .map_err(crate::error::AppError::Internal)
}
fn apply_preferred_python_cmd_cmd_inner(
    path: String,
    confirm_token: String,
) -> Result<PythonPathApplyResultDto, String> {
    let res = apply_preferred_python_path(&path, Some(&confirm_token), false);
    match &res {
        Ok(dto) if dto.success => audit_command_ok(
            "apply_preferred_python",
            json!({ "path": path, "prepended_dirs": dto.prepended_dirs }),
        ),
        Ok(dto) => audit_command_err(
            "apply_preferred_python",
            json!({ "path": path }),
            &dto.message,
        ),
        Err(e) => audit_command_err("apply_preferred_python", json!({ "path": path }), e),
    }
    res
}

#[tauri::command]
pub fn get_nvm_status() -> Result<NvmStatusDto, crate::error::AppError> {
    get_nvm_status_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn get_nvm_status_cmd_inner() -> Result<NvmStatusDto, String> {
    Ok(nvm_list_status())
}

fn audit_install(kind: &str, tool: &str, res: &Result<InstallResultDto, String>) {
    match res {
        Ok(dto) if dto.success => {
            audit_command_ok(kind, json!({ "tool": tool, "message": dto.message }))
        }
        Ok(dto) => audit_command_err(kind, json!({ "tool": tool }), &dto.message),
        Err(e) => audit_command_err(kind, json!({ "tool": tool }), e),
    }
}

#[allow(dead_code)] // intentional CLI API; not yet wired into pub lib exports
pub fn cli_detect_dev_environment() -> Result<DevEnvironmentDto, String> {
    Ok(toolchain::detect_dev_environment())
}

pub fn cli_detect_node_ecosystem(project_dir: Option<String>) -> Result<NodeEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_node_ecosystem(dir.as_deref()))
}

pub fn cli_detect_python_ecosystem(
    project_dir: Option<String>,
) -> Result<PythonEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_python_ecosystem(dir.as_deref()))
}

pub fn cli_detect_bun_ecosystem(project_dir: Option<String>) -> Result<BunEcosystemDto, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    Ok(toolchain::detect_bun_ecosystem(dir.as_deref()))
}

pub fn cli_detect_git_ecosystem() -> Result<GitEcosystemDto, String> {
    Ok(toolchain::detect_git_ecosystem())
}

pub fn cli_install_node_tool(tool: String, yes: bool) -> Result<InstallResultDto, String> {
    install_node_tool(&tool, None, yes)
}

pub fn cli_install_python_tool(tool: String, yes: bool) -> Result<InstallResultDto, String> {
    install_python_tool(&tool, None, yes)
}

pub fn cli_nvm_list() -> Result<NvmStatusDto, String> {
    Ok(nvm_list_status())
}

pub fn cli_apply_preferred_python(
    path: String,
    yes: bool,
) -> Result<PythonPathApplyResultDto, String> {
    apply_preferred_python_path(&path, None, yes)
}

pub fn cli_nvm_use(version: String, yes: bool) -> Result<InstallResultDto, String> {
    nvm_use(&version, None, yes)
}

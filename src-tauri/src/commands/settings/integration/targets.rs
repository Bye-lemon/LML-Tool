use std::path::PathBuf;

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::IntegrationTargetDto;
use crate::error::AppError;
use crate::general_settings::load_general_settings;

use super::formats::{
    integration_apply_to_path, integration_check, integration_remove_from_path, IntegrationFormat,
};

pub(crate) fn integration_targets(_port: u16) -> Vec<(String, String, PathBuf, IntegrationFormat)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        out.push((
            "cursor".to_string(),
            "Cursor".to_string(),
            home.join(".cursor").join("mcp.json"),
            IntegrationFormat::Json,
        ));
        out.push((
            "codex".to_string(),
            "Codex".to_string(),
            home.join(".codex").join("config.toml"),
            IntegrationFormat::Toml,
        ));
        out.push((
            "hermes".to_string(),
            "Hermes".to_string(),
            home.join(".hermes").join("config.yaml"),
            IntegrationFormat::Yaml,
        ));
        out.push((
            "claude_code".to_string(),
            "Claude Code".to_string(),
            home.join(".claude.json"),
            IntegrationFormat::JsonClaudeCode,
        ));
    }
    #[cfg(target_os = "windows")]
    if let Some(config) = dirs::config_dir() {
        out.push((
            "claude_desktop".to_string(),
            "Claude Desktop".to_string(),
            config.join("Claude").join("claude_desktop_config.json"),
            IntegrationFormat::Json,
        ));
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        out.push((
            "claude_desktop".to_string(),
            "Claude Desktop".to_string(),
            home.join("Library")
                .join("Application Support")
                .join("Claude")
                .join("claude_desktop_config.json"),
            IntegrationFormat::Json,
        ));
    }
    out
}

#[tauri::command]
pub fn get_integration_targets() -> Result<Vec<IntegrationTargetDto>, AppError> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let targets = integration_targets(port);
    let mut out = Vec::new();
    for (id, name, path, format) in targets {
        let integrated = integration_check(&path, format);
        out.push(IntegrationTargetDto {
            config_path: path.to_string_lossy().to_string(),
            id,
            name,
            integrated,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn integration_apply(agent_id: String) -> Result<(), AppError> {
    let settings = load_general_settings();
    let port = settings.mcp_port;
    let auth_token = settings.mcp_auth_token.as_deref();
    let targets = integration_targets(port);
    let path = targets
        .into_iter()
        .find(|(id, _, _, _)| *id == agent_id)
        .map(|(_, _, p, format)| (p, format))
        .ok_or_else(|| AppError::NotFound("未知智能体".to_string()))?;
    let (path, format) = path;
    let res = integration_apply_to_path(&path, port, auth_token, format);
    match &res {
        Ok(()) => audit_command_ok(
            "integration_apply",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "integration_apply",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
            err,
        ),
    }
    res.map_err(AppError::Io)
}

#[tauri::command]
pub fn integration_remove(agent_id: String) -> Result<(), AppError> {
    let settings = load_general_settings();
    let _ = settings;
    let targets = integration_targets(0);
    let path = targets
        .into_iter()
        .find(|(id, _, _, _)| *id == agent_id)
        .map(|(_, _, p, format)| (p, format))
        .ok_or_else(|| AppError::NotFound("未知智能体".to_string()))?;
    let (path, format) = path;
    let res = integration_remove_from_path(&path, format);
    match &res {
        Ok(()) => audit_command_ok(
            "integration_remove",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
        ),
        Err(err) => audit_command_err(
            "integration_remove",
            json!({
                "agent_id": agent_id,
                "config_path": path,
            }),
            err,
        ),
    }
    res.map_err(AppError::Io)
}

pub mod integration;

use serde_json::json;
use tauri::Manager;

use crate::app_state::McpState;
use crate::audit::{audit_command_err, audit_command_ok, audit_log};
use crate::dto::McpToolCategory;
use crate::general_settings::{
    load_general_settings_checked, save_general_settings, GeneralSettings,
};

pub fn do_restart_mcp_server(state: &McpState) -> Result<(), String> {
    let settings = load_general_settings_checked()?;

    {
        let mut guard = state.shutdown_tx.lock().map_err(|e| e.to_string())?;
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }

    if settings.mcp_enabled {
        let (tx, rx) = tokio::sync::oneshot::channel();
        {
            let mut guard = state.shutdown_tx.lock().map_err(|e| e.to_string())?;
            *guard = Some(tx);
        }
        let s = settings.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            if let Err(e) = crate::mcp::run_server(s, rx).await {
                crate::logging::error("mcp", format!("MCP server error: {e}"));
            }
        });
    }

    Ok(())
}

#[tauri::command]
pub fn get_general_settings() -> Result<GeneralSettings, crate::error::AppError> {
    get_general_settings_cmd_inner().map_err(crate::error::AppError::InvalidInput)
}
fn get_general_settings_cmd_inner() -> Result<GeneralSettings, String> {
    load_general_settings_checked()
}

#[tauri::command]
pub fn update_general_settings(cfg: GeneralSettings) -> Result<(), crate::error::AppError> {
    update_general_settings_cmd_inner(cfg).map_err(crate::error::AppError::InvalidInput)
}
fn update_general_settings_cmd_inner(cfg: GeneralSettings) -> Result<(), String> {
    let res = save_general_settings(&cfg);
    match &res {
        Ok(()) => audit_command_ok("update_general_settings", json!({})),
        Err(err) => audit_command_err("update_general_settings", json!({}), err),
    }
    res
}

#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    audit_log("quit_app", json!({ "reason": "user_initiated" }));
    app.exit(0);
}

#[tauri::command]
pub fn restart_mcp_server(state: tauri::State<McpState>) -> Result<(), crate::error::AppError> {
    let res = do_restart_mcp_server(&state);
    match &res {
        Ok(()) => audit_command_ok("restart_mcp_server", json!({})),
        Err(err) => audit_command_err("restart_mcp_server", json!({}), err),
    }
    res.map_err(crate::error::AppError::Internal)
}

#[tauri::command]
pub async fn save_mcp_settings_and_restart(
    state: tauri::State<'_, McpState>,
    cfg: GeneralSettings,
) -> Result<(), crate::error::AppError> {
    save_mcp_settings_and_restart_cmd_inner(state, cfg)
        .await
        .map_err(crate::error::AppError::InvalidInput)
}
async fn save_mcp_settings_and_restart_cmd_inner(
    state: tauri::State<'_, McpState>,
    cfg: GeneralSettings,
) -> Result<(), String> {
    let cfg = std::sync::Arc::new(cfg);
    let cfg_clone = std::sync::Arc::clone(&cfg);
    let save_res = crate::blocking::run(move || save_general_settings(cfg_clone.as_ref()))
        .await?
        .map_err(|e| e.to_string());
    if let Err(err) = &save_res {
        audit_command_err("save_mcp_settings", json!({}), err);
        return save_res;
    }
    let restart_res = do_restart_mcp_server(&state);
    match &restart_res {
        Ok(()) => audit_command_ok("save_mcp_settings_and_restart", json!({})),
        Err(err) => audit_command_err("save_mcp_settings_and_restart", json!({}), err),
    }
    restart_res
}

#[tauri::command]
pub fn get_mcp_enabled() -> Result<bool, crate::error::AppError> {
    get_mcp_enabled_cmd_inner().map_err(crate::error::AppError::InvalidInput)
}
fn get_mcp_enabled_cmd_inner() -> Result<bool, String> {
    Ok(load_general_settings_checked()?.mcp_enabled)
}

#[tauri::command]
pub fn toggle_mcp_server(state: tauri::State<McpState>) -> Result<bool, crate::error::AppError> {
    toggle_mcp_server_cmd_inner(state).map_err(crate::error::AppError::InvalidInput)
}
fn toggle_mcp_server_cmd_inner(state: tauri::State<McpState>) -> Result<bool, String> {
    let mut settings = load_general_settings_checked()?;
    settings.mcp_enabled = !settings.mcp_enabled;
    if let Err(err) = save_general_settings(&settings).map_err(|e| e.to_string()) {
        audit_command_err(
            "toggle_mcp_server",
            json!({ "enabled": settings.mcp_enabled }),
            &err,
        );
        return Err(err);
    }
    let enabled = settings.mcp_enabled;
    let restart_res = restart_mcp_server(state).map_err(String::from);
    match &restart_res {
        Ok(()) => audit_command_ok("toggle_mcp_server", json!({ "enabled": enabled })),
        Err(err) => audit_command_err("toggle_mcp_server", json!({ "enabled": enabled }), err),
    }
    restart_res.map(|_| enabled)
}

#[tauri::command]
pub fn generate_mcp_auth_token() -> Result<String, crate::error::AppError> {
    generate_mcp_auth_token_cmd_inner().map_err(crate::error::AppError::InvalidInput)
}
fn generate_mcp_auth_token_cmd_inner() -> Result<String, String> {
    use base64::Engine;
    let mut buf = [0u8; 24];
    getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
    let token = base64::engine::general_purpose::STANDARD.encode(buf);
    let mut settings = load_general_settings_checked()?;
    settings.mcp_auth_token = Some(token.clone());
    let res = save_general_settings(&settings).map_err(|e| e.to_string());
    match &res {
        Ok(()) => {
            audit_command_ok("generate_mcp_auth_token", json!({}));
            Ok(token)
        }
        Err(err) => {
            audit_command_err("generate_mcp_auth_token", json!({}), err);
            Err(err.clone())
        }
    }
}

#[tauri::command]
pub fn get_mcp_tool_categories() -> Vec<McpToolCategory> {
    crate::mcp::catalog::tool_categories_for_ui()
}

#[tauri::command]
pub fn show_main_window(app: tauri::AppHandle) -> Result<(), crate::error::AppError> {
    let result: Result<(), String> = (|| {
        let win = app
            .get_webview_window("main")
            .ok_or_else(|| "主窗口不存在".to_string())?;
        win.unminimize()
            .map_err(|e| format!("恢复主窗口失败：{e}"))?;
        win.show().map_err(|e| format!("显示主窗口失败：{e}"))?;
        win.set_focus()
            .map_err(|e| format!("聚焦主窗口失败：{e}"))?;
        let visible = win
            .is_visible()
            .map_err(|e| format!("检查主窗口可见性失败：{e}"))?;
        let minimized = win
            .is_minimized()
            .map_err(|e| format!("检查主窗口状态失败：{e}"))?;
        if !visible || minimized {
            return Err(format!(
                "主窗口未恢复：visible={visible}, minimized={minimized}"
            ));
        }
        Ok(())
    })();
    match &result {
        Ok(()) => audit_command_ok("show_main_window", json!({ "window": "main" })),
        Err(error) => audit_command_err("show_main_window", json!({ "window": "main" }), error),
    }
    result.map_err(crate::error::AppError::Internal)
}

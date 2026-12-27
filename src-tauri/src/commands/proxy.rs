use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::paths::proxy_config_path;
use crate::proxy;

#[tauri::command]
pub fn load_proxy_config() -> Result<proxy::ProxyConfigDto, crate::error::AppError> {
    load_proxy_config_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn load_proxy_config_cmd_inner() -> Result<proxy::ProxyConfigDto, String> {
    proxy::load_proxy_config(&proxy_config_path()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apply_proxy(
    server_profile_id: String,
    bypass_profile_ids: Vec<String>,
    bypass_local: bool,
    settings: Option<proxy::ProxyApplySettings>,
) -> Result<String, crate::error::AppError> {
    apply_proxy_cmd_inner(
        server_profile_id,
        bypass_profile_ids,
        bypass_local,
        settings,
    )
    .map_err(crate::error::AppError::Internal)
}
fn apply_proxy_cmd_inner(
    server_profile_id: String,
    bypass_profile_ids: Vec<String>,
    bypass_local: bool,
    settings: Option<proxy::ProxyApplySettings>,
) -> Result<String, String> {
    let bypass_ids_for_audit = bypass_profile_ids.clone();
    let res = if let Some(settings) = &settings {
        proxy::apply_proxy_settings(
            &proxy_config_path(),
            &server_profile_id,
            bypass_profile_ids,
            bypass_local,
            settings,
        )
    } else {
        proxy::apply_proxy(
            &proxy_config_path(),
            &server_profile_id,
            bypass_profile_ids,
            bypass_local,
        )
    };
    match &res {
        Ok(msg) => audit_command_ok(
            "apply_proxy",
            json!({
                "server_profile_id": server_profile_id,
                "bypass_profile_ids": bypass_ids_for_audit,
                "bypass_local": bypass_local,
                "manual_enabled": settings.as_ref().map(|s| s.enabled),
                "use_setup_script": settings.as_ref().map(|s| s.use_setup_script),
                "message": msg,
            }),
        ),
        Err(err) => audit_command_err(
            "apply_proxy",
            json!({
                "server_profile_id": server_profile_id,
                "bypass_local": bypass_local,
                "manual_enabled": settings.as_ref().map(|s| s.enabled),
                "use_setup_script": settings.as_ref().map(|s| s.use_setup_script),
            }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn apply_proxy_profile(profile_id: String) -> Result<String, crate::error::AppError> {
    apply_proxy_profile_cmd_inner(profile_id).map_err(crate::error::AppError::Internal)
}
fn apply_proxy_profile_cmd_inner(profile_id: String) -> Result<String, String> {
    let res = proxy::apply_proxy_profile(&proxy_config_path(), &profile_id);
    match &res {
        Ok(msg) => audit_command_ok(
            "apply_proxy_profile",
            json!({
                "profile_id": profile_id,
                "message": msg,
            }),
        ),
        Err(err) => audit_command_err(
            "apply_proxy_profile",
            json!({ "profile_id": profile_id }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub fn disable_proxy() -> Result<String, crate::error::AppError> {
    disable_proxy_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn disable_proxy_cmd_inner() -> Result<String, String> {
    let res = proxy::disable_proxy();
    match &res {
        Ok(msg) => audit_command_ok("disable_proxy", json!({ "message": msg })),
        Err(err) => audit_command_err("disable_proxy", json!({}), err),
    }
    res
}

#[tauri::command]
pub fn get_current_proxy_state() -> Result<proxy::CurrentProxyStateDto, crate::error::AppError> {
    get_current_proxy_state_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn get_current_proxy_state_cmd_inner() -> Result<proxy::CurrentProxyStateDto, String> {
    proxy::get_current_proxy_state()
}

pub fn cli_list_proxy_profiles() -> Result<proxy::ProxyConfigDto, String> {
    proxy::load_proxy_config(&proxy_config_path()).map_err(|e| e.to_string())
}

pub fn cli_apply_proxy(
    server_profile_id: String,
    bypass_profile_ids: Vec<String>,
    bypass_local: bool,
) -> Result<String, String> {
    proxy::apply_proxy(
        &proxy_config_path(),
        &server_profile_id,
        bypass_profile_ids,
        bypass_local,
    )
}

pub fn cli_apply_proxy_profile(profile_id: String) -> Result<String, String> {
    proxy::apply_proxy_profile(&proxy_config_path(), &profile_id)
}

pub fn cli_disable_proxy() -> Result<String, String> {
    proxy::disable_proxy()
}

pub fn cli_proxy_state() -> Result<proxy::CurrentProxyStateDto, String> {
    proxy::get_current_proxy_state()
}

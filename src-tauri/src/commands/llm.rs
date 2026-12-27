use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::error::AppError;
use crate::llm;
use crate::unified_config;

#[tauri::command]
pub fn get_llm_settings() -> Result<llm::LlmSettings, AppError> {
    llm::load_settings().map_err(AppError::Io)
}

#[tauri::command]
pub fn save_llm_settings(cfg: llm::LlmSettings) -> Result<(), AppError> {
    let res = llm::save_settings(&cfg);
    match &res {
        Ok(()) => audit_command_ok(
            "save_llm_settings",
            json!({ "path": unified_config::config_path() }),
        ),
        Err(err) => audit_command_err(
            "save_llm_settings",
            json!({ "path": unified_config::config_path() }),
            err,
        ),
    }
    res.map_err(AppError::InvalidInput)
}

#[tauri::command]
pub fn get_llm_registry() -> Result<llm::LlmRegistry, AppError> {
    llm::load_registry().map_err(AppError::Io)
}

#[tauri::command]
pub fn save_llm_registry(cfg: llm::LlmRegistry) -> Result<(), AppError> {
    let res = llm::save_registry(&cfg);
    match &res {
        Ok(()) => audit_command_ok(
            "save_llm_registry",
            json!({
                "path": unified_config::config_path(),
                "count": cfg.services.len(),
                "active": cfg.active,
            }),
        ),
        Err(err) => audit_command_err(
            "save_llm_registry",
            json!({ "path": unified_config::config_path() }),
            err,
        ),
    }
    res.map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn llm_test_connection(
    cfg: llm::LlmSettings,
) -> Result<llm::LlmConnectionTestResult, AppError> {
    llm::test_connection(&cfg).await.map_err(AppError::Network)
}

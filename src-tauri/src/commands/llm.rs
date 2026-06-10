use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::llm;
use crate::unified_config;

#[tauri::command]
pub fn get_llm_settings() -> Result<llm::LlmSettings, String> {
    llm::load_settings()
}

#[tauri::command]
pub fn save_llm_settings(cfg: llm::LlmSettings) -> Result<(), String> {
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
    res
}

#[tauri::command]
pub async fn llm_test_connection(
    cfg: llm::LlmSettings,
) -> Result<llm::LlmConnectionTestResult, String> {
    llm::test_connection(&cfg).await
}

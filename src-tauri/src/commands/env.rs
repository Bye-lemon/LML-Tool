use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::env;
use crate::error::AppError;
use crate::paths::env_config_path;

fn env_config_path_resolved() -> std::path::PathBuf {
    env_config_path()
}

#[tauri::command]
pub fn load_env_config() -> Result<env::EnvConfigDto, AppError> {
    env::load_env_config(&env_config_path_resolved()).map_err(AppError::Io)
}

#[tauri::command]
pub fn get_env_states() -> Result<Vec<env::ManagerEnvStateDto>, AppError> {
    env::get_env_states(&env_config_path_resolved()).map_err(AppError::Internal)
}

#[tauri::command]
pub fn apply_env_profile(manager: String, profile_id: String) -> Result<String, AppError> {
    let res = env::apply_env_profile(&env_config_path_resolved(), &manager, &profile_id);
    match &res {
        Ok(msg) => audit_command_ok(
            "apply_env_profile",
            json!({
                "manager": manager,
                "profile_id": profile_id,
                "message": msg,
            }),
        ),
        Err(err) => audit_command_err(
            "apply_env_profile",
            json!({
                "manager": manager,
                "profile_id": profile_id,
            }),
            err,
        ),
    }
    res.map_err(AppError::Internal)
}

pub fn cli_load_env_config() -> Result<env::EnvConfigDto, String> {
    env::load_env_config(&env_config_path_resolved())
}

pub fn cli_get_env_states(manager: Option<String>) -> Result<Vec<env::ManagerEnvStateDto>, String> {
    let states = env::get_env_states(&env_config_path_resolved())?;
    if let Some(m) = manager {
        Ok(states.into_iter().filter(|s| s.manager == m).collect())
    } else {
        Ok(states)
    }
}

pub fn cli_apply_env_profile(manager: String, profile_id: String) -> Result<String, String> {
    env::apply_env_profile(&env_config_path_resolved(), &manager, &profile_id)
}

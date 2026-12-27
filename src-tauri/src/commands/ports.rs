use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::error::AppError;
use crate::ports::{
    kill_process, list_listeners, lookup_port, KillProcessResultDto, PortKillState,
    PortListenerDto, PortLookupDto,
};

#[tauri::command]
pub async fn list_port_listeners_cmd() -> Result<Vec<PortListenerDto>, AppError> {
    crate::blocking::run(list_listeners)
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::Internal)
}

#[tauri::command]
pub fn lookup_port_cmd(port: u16) -> Result<PortLookupDto, AppError> {
    lookup_port(port).map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn preview_kill_port_process_cmd(
    state: tauri::State<'_, PortKillState>,
    listener: PortListenerDto,
) -> Result<crate::ports::KillProcessPreviewDto, AppError> {
    let state = state.inner().clone();
    crate::blocking::run(move || crate::ports::preview_kill_process(&state, listener))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn kill_port_process_cmd(
    state: tauri::State<'_, PortKillState>,
    pid: u32,
    force: bool,
    confirm_token: String,
) -> Result<KillProcessResultDto, AppError> {
    let state = state.inner().clone();
    let res = crate::blocking::run(move || kill_process(&state, pid, force, confirm_token))
        .await
        .map_err(AppError::Internal)?;
    match &res {
        Ok(dto) => audit_command_ok(
            "kill_port_process",
            json!({ "pid": pid, "force": force, "message": dto.message }),
        ),
        Err(err) => audit_command_err(
            "kill_port_process",
            json!({ "pid": pid, "force": force }),
            err,
        ),
    }
    res.map_err(AppError::Conflict)
}

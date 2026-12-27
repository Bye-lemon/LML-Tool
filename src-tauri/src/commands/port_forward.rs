use tauri::State;

use crate::error::AppError;
use crate::port_forward::{PortForwardState, TunnelDraft, TunnelDto};

#[tauri::command]
pub async fn port_forward_list(
    state: State<'_, PortForwardState>,
) -> Result<Vec<TunnelDto>, AppError> {
    Ok(state.list())
}

#[tauri::command]
pub async fn port_forward_save(
    state: State<'_, PortForwardState>,
    draft: TunnelDraft,
) -> Result<TunnelDto, AppError> {
    state.save(draft).map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn port_forward_delete(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), AppError> {
    state.delete(&id).map_err(AppError::NotFound)
}

#[tauri::command]
pub async fn port_forward_start(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), AppError> {
    state.start(&id).map_err(AppError::Conflict)
}

#[tauri::command]
pub async fn port_forward_stop(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), AppError> {
    state.stop(&id).map_err(AppError::Conflict)
}

#[tauri::command]
pub async fn port_forward_keep(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<TunnelDto, AppError> {
    state.keep(&id).map_err(AppError::Conflict)
}

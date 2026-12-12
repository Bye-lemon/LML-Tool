use tauri::State;

use crate::port_forward::{PortForwardState, TunnelDraft, TunnelDto};

#[tauri::command]
pub async fn port_forward_list(
    state: State<'_, PortForwardState>,
) -> Result<Vec<TunnelDto>, String> {
    Ok(state.list())
}

#[tauri::command]
pub async fn port_forward_save(
    state: State<'_, PortForwardState>,
    draft: TunnelDraft,
) -> Result<TunnelDto, String> {
    state.save(draft)
}

#[tauri::command]
pub async fn port_forward_delete(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), String> {
    state.delete(&id)
}

#[tauri::command]
pub async fn port_forward_start(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), String> {
    state.start(&id)
}

#[tauri::command]
pub async fn port_forward_stop(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<(), String> {
    state.stop(&id)
}

#[tauri::command]
pub async fn port_forward_keep(
    state: State<'_, PortForwardState>,
    id: String,
) -> Result<TunnelDto, String> {
    state.keep(&id)
}

use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::ports::{
    kill_process, list_listeners, lookup_port, KillProcessResultDto, PortListenerDto, PortLookupDto,
};

#[tauri::command]
pub fn list_port_listeners_cmd() -> Result<Vec<PortListenerDto>, String> {
    list_listeners()
}

#[tauri::command]
pub fn lookup_port_cmd(port: u16) -> Result<PortLookupDto, String> {
    lookup_port(port)
}

#[tauri::command]
pub async fn preview_kill_port_process_cmd(
    listener: PortListenerDto,
) -> Result<crate::ports::KillProcessPreviewDto, String> {
    tauri::async_runtime::spawn_blocking(move || crate::ports::preview_kill_process(listener))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn kill_port_process_cmd(
    pid: u32,
    force: bool,
    confirm_token: String,
) -> Result<KillProcessResultDto, String> {
    let res = tauri::async_runtime::spawn_blocking(move || kill_process(pid, force, confirm_token))
        .await
        .map_err(|e| e.to_string())?;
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
    res
}

use crate::project_session::{self, SessionPreview, SessionProfile, SessionStarted};
#[tauri::command]
pub fn list_project_sessions() -> Result<Vec<SessionProfile>, String> {
    project_session::list()
}
#[tauri::command]
pub fn save_project_session(profile: SessionProfile) -> Result<Vec<SessionProfile>, String> {
    project_session::save(profile)
}
#[tauri::command]
pub async fn preview_project_session(profile: SessionProfile) -> Result<SessionPreview, String> {
    tauri::async_runtime::spawn_blocking(move || project_session::preview(profile))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn start_project_session(token: String) -> Result<SessionStarted, String> {
    tauri::async_runtime::spawn_blocking(move || project_session::start(token))
        .await
        .map_err(|e| e.to_string())?
}

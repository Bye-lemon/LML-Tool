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
    crate::blocking::run(move || project_session::preview(profile)).await?
}
#[tauri::command]
pub async fn start_project_session(token: String) -> Result<SessionStarted, String> {
    crate::blocking::run(move || project_session::start(token)).await?
}

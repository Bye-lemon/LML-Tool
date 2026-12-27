use crate::error::AppError;

#[tauri::command]
pub fn open_ssh_session(alias: String) -> Result<(), AppError> {
    crate::ssh_session::open(&alias).map_err(AppError::Internal)
}

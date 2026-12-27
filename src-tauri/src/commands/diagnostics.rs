use crate::diagnostics::{self, Diagnostics};
use crate::error::AppError;

#[tauri::command]
pub fn diagnostics_run(alias: String) -> Result<Diagnostics, AppError> {
    diagnostics::run(&alias).map_err(AppError::Internal)
}

use crate::diagnostics::{self, Diagnostics};

#[tauri::command]
pub fn diagnostics_run(alias: String) -> Result<Diagnostics, String> {
    diagnostics::run(&alias)
}

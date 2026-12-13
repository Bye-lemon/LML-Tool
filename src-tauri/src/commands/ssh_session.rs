#[tauri::command]
pub fn open_ssh_session(alias: String) -> Result<(), String> {
    crate::ssh_session::open(&alias)
}

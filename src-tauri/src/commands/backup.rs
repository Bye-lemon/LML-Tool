use std::path::Path;

use crate::backup::{
    self, all_section_ids, export_backup_to_path, import_backup_from_path, preview_backup,
    ConfigBackupImportMode, ConfigBackupImportResult, ConfigBackupPreview,
};

#[tauri::command]
pub fn list_config_backup_sections() -> Vec<serde_json::Value> {
    backup::SECTIONS
        .iter()
        .map(|s| {
            serde_json::json!({
                "id": s.id,
                "label": s.label,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn export_config_backup(
    path: String,
    password: String,
    sections: Vec<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        export_backup_to_path(Path::new(&path), &password, &sections)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_config_backup(
    path: String,
    password: String,
) -> Result<ConfigBackupPreview, String> {
    tauri::async_runtime::spawn_blocking(move || preview_backup(Path::new(&path), &password))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_config_backup(
    path: String,
    password: String,
    mode: String,
    sections: Vec<String>,
) -> Result<ConfigBackupImportResult, String> {
    let import_mode = match mode.trim().to_lowercase().as_str() {
        "replace" => ConfigBackupImportMode::Replace,
        _ => ConfigBackupImportMode::Merge,
    };
    tauri::async_runtime::spawn_blocking(move || {
        import_backup_from_path(Path::new(&path), &password, import_mode, &sections)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn cli_export_config_backup(
    path: &str,
    password: &str,
    sections: &[String],
) -> Result<(), String> {
    export_backup_to_path(Path::new(path), password, sections)
}

pub fn cli_preview_config_backup(
    path: &str,
    password: &str,
) -> Result<ConfigBackupPreview, String> {
    preview_backup(Path::new(path), password)
}

pub fn cli_import_config_backup(
    path: &str,
    password: &str,
    mode: &str,
    sections: &[String],
) -> Result<ConfigBackupImportResult, String> {
    let import_mode = match mode.trim().to_lowercase().as_str() {
        "replace" => ConfigBackupImportMode::Replace,
        _ => ConfigBackupImportMode::Merge,
    };
    import_backup_from_path(Path::new(path), password, import_mode, sections)
}

pub fn cli_all_backup_section_ids() -> Vec<String> {
    all_section_ids()
}

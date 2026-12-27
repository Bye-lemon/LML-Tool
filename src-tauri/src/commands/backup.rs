use std::collections::BTreeMap;
use std::path::Path;

use crate::backup::{
    self, all_section_ids, export_backup_to_path, export_backup_with_frontend_prefs,
    import_backup_from_path, preview_backup, ConfigBackupImportMode, ConfigBackupImportResult,
    ConfigBackupPreview,
};
use crate::error::AppError;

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
    frontend_prefs: Option<BTreeMap<String, String>>,
) -> Result<(), AppError> {
    crate::blocking::run(move || {
        export_backup_with_frontend_prefs(
            Path::new(&path),
            &password,
            &sections,
            frontend_prefs.as_ref(),
        )
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Io)
}

#[tauri::command]
pub async fn preview_config_backup(
    path: String,
    password: String,
) -> Result<ConfigBackupPreview, AppError> {
    crate::blocking::run(move || preview_backup(Path::new(&path), &password))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn import_config_backup(
    path: String,
    password: String,
    mode: String,
    sections: Vec<String>,
) -> Result<ConfigBackupImportResult, AppError> {
    let import_mode = match mode.trim().to_lowercase().as_str() {
        "replace" => ConfigBackupImportMode::Replace,
        _ => ConfigBackupImportMode::Merge,
    };
    crate::blocking::run(move || {
        import_backup_from_path(Path::new(&path), &password, import_mode, &sections)
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Io)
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
    let mut result = import_backup_from_path(Path::new(path), password, import_mode, sections)?;
    // CLI 导入时前端 ui_preferences 段可能未被选中（imported_frontend_prefs 为空），
    // 因此直接读取备份中的 frontend_prefs 数量来生成提示；仅 CLI 路径使用该文案，
    // GUI 路径已通过 imported_frontend_prefs 当场应用。
    let prefs_in_backup = backup::count_frontend_prefs_in_backup(Path::new(path), password)?;
    if prefs_in_backup > 0 {
        result.message.push_str(&format!(
            "；备份含 {} 项前端偏好（请在桌面端导入后生效）",
            prefs_in_backup
        ));
    }
    Ok(result)
}

pub fn cli_all_backup_section_ids() -> Vec<String> {
    all_section_ids()
}

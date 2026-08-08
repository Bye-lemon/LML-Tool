use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::mirrors::{
    apply_mirror_preset, check_mirrors_config, list_mirror_backups, restore_mirror_backup,
    scan_all_mirrors, ApplyReportDto, ApplyScope, BackupEntryDto, MirrorSnapshotDto,
    MirrorsConfigStatusDto,
};

#[tauri::command]
pub fn get_mirrors_config_status() -> Result<MirrorsConfigStatusDto, String> {
    check_mirrors_config()
}

#[tauri::command]
pub fn scan_all_mirrors_cmd(project_dir: Option<String>) -> Result<Vec<MirrorSnapshotDto>, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    scan_all_mirrors(dir)
}

#[tauri::command]
pub fn list_mirror_backups_cmd(ecosystem: Option<String>) -> Result<Vec<BackupEntryDto>, String> {
    list_mirror_backups(ecosystem.as_deref())
}

#[tauri::command]
pub fn apply_mirror_preset_cmd(
    ecosystem: String,
    preset_id: String,
    scope: String,
) -> Result<ApplyReportDto, String> {
    let scope = parse_scope(&scope)?;
    apply_mirror_preset(&ecosystem, &preset_id, scope)
}

#[tauri::command]
pub fn restore_mirror_backup_cmd(backup_id: String) -> Result<String, String> {
    let res = restore_mirror_backup(&backup_id);
    match &res {
        Ok(msg) => audit_command_ok(
            "mirrors_restore_backup",
            json!({ "backup_id": backup_id, "message": msg }),
        ),
        Err(err) => audit_command_err(
            "mirrors_restore_backup",
            json!({ "backup_id": backup_id }),
            err,
        ),
    }
    res
}

fn parse_scope(raw: &str) -> Result<ApplyScope, String> {
    match raw.to_lowercase().as_str() {
        "env" => Ok(ApplyScope::Env),
        "file" => Ok(ApplyScope::File),
        "both" => Ok(ApplyScope::Both),
        other => Err(format!("未知 scope: {other}（可选 env|file|both）")),
    }
}

pub fn cli_scan_all_mirrors(project_dir: Option<String>) -> Result<Vec<MirrorSnapshotDto>, String> {
    let dir = project_dir.map(std::path::PathBuf::from);
    scan_all_mirrors(dir)
}

pub fn cli_apply_mirror_preset(
    ecosystem: String,
    preset_id: String,
    scope: String,
) -> Result<ApplyReportDto, String> {
    apply_mirror_preset(&ecosystem, &preset_id, parse_scope(&scope)?)
}

pub fn cli_list_mirror_backups(ecosystem: Option<String>) -> Result<Vec<BackupEntryDto>, String> {
    list_mirror_backups(ecosystem.as_deref())
}

pub fn cli_restore_mirror_backup(backup_id: String) -> Result<String, String> {
    restore_mirror_backup(&backup_id)
}

pub fn cli_get_mirrors_config_status() -> Result<MirrorsConfigStatusDto, String> {
    check_mirrors_config()
}

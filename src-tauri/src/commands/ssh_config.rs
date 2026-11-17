use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::ssh_config::{SshConfigSaveResult, SshConfigSnapshot};

#[tauri::command]
pub async fn load_ssh_config(path: Option<String>) -> Result<SshConfigSnapshot, String> {
    crate::blocking::run(move || crate::ssh_config::load(path.as_deref())).await?
}

#[tauri::command]
pub async fn save_ssh_config(
    path: Option<String>,
    content: String,
    expected_revision: String,
    force: bool,
) -> Result<SshConfigSaveResult, String> {
    let audit_revision = expected_revision.clone();
    let audit_path = path.clone();
    let result = crate::blocking::run(move || {
        crate::ssh_config::save(path.as_deref(), &content, &expected_revision, force)
    })
    .await?;

    match &result {
        Ok(outcome) if outcome.status == "saved" => audit_command_ok(
            "save_ssh_config",
            json!({
                "path": audit_path,
                "bytes": outcome.bytes,
                "created": outcome.created,
                "backup": outcome.backup_path,
            }),
        ),
        Ok(outcome) => audit_command_ok(
            "save_ssh_config_conflict",
            json!({ "path": audit_path, "bytes": outcome.bytes }),
        ),
        Err(error) => audit_command_err(
            "save_ssh_config",
            json!({ "path": audit_path, "expectedRevision": audit_revision }),
            error,
        ),
    }

    result
}

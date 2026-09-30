//! 加密配置备份包（`.lml-backup`）导出 / 预览 / 导入。

mod crypto;
mod sections;

use std::fs;
use std::io::Read;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use toml::value::Table;
use toml::Value;

use crate::unified_config;

pub use sections::{all_section_ids, section_label, SECTIONS};

const MAX_BACKUP_FILE_BYTES: u64 = 6 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConfigBackupImportMode {
    Merge,
    Replace,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ConfigBackupEnvelope {
    pub format: String,
    pub version: u32,
    pub app_version: String,
    pub created_at: String,
    #[serde(default)]
    pub machine_hint: String,
    pub kdf: String,
    pub cipher: String,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct ConfigBackupPayload {
    exported_sections: Vec<String>,
    config: Value,
}

#[derive(Debug, Serialize)]
pub struct ConfigBackupSectionPreview {
    pub id: String,
    pub label: String,
    pub included: bool,
    pub secret_hints: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ConfigBackupPreview {
    pub format_version: u32,
    pub app_version: String,
    pub created_at: String,
    pub machine_hint: String,
    pub exported_sections: Vec<String>,
    pub sections: Vec<ConfigBackupSectionPreview>,
}

#[derive(Debug, Serialize)]
pub struct ConfigBackupImportResult {
    pub mode: String,
    pub sections: Vec<String>,
    pub pre_import_backup: Option<String>,
    pub message: String,
}

pub fn export_backup_to_path(
    path: &Path,
    password: &str,
    section_ids: &[String],
) -> Result<(), String> {
    if password.is_empty() {
        return Err("备份密码不能为空".to_string());
    }
    let sections = sections::normalize_section_ids(section_ids)?;
    unified_config::migrate_application_settings()?;
    let config = unified_config::read_full_value()?;
    export_value(path, password, &config, &sections)
}

fn export_value(
    path: &Path,
    password: &str,
    config: &Value,
    sections: &[String],
) -> Result<(), String> {
    let config = filter_config_by_sections(config, sections);

    let payload = ConfigBackupPayload {
        exported_sections: sections.to_vec(),
        config,
    };
    let plaintext = serde_json::to_vec(&payload).map_err(|e| format!("序列化备份内容失败: {e}"))?;
    let (salt, nonce, ciphertext) = crypto::encrypt(&plaintext, password)?;

    let envelope = ConfigBackupEnvelope {
        format: sections::FORMAT.to_string(),
        version: sections::FORMAT_VERSION,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: Utc::now().to_rfc3339(),
        machine_hint: machine_hint(),
        kdf: "argon2id".to_string(),
        cipher: "aes-256-gcm".to_string(),
        salt,
        nonce,
        ciphertext,
    };

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(&envelope).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| format!("写入备份文件失败: {e}"))?;
    Ok(())
}

pub fn preview_backup(path: &Path, password: &str) -> Result<ConfigBackupPreview, String> {
    preview_backup_envelope(path, password)
}

pub fn import_backup_from_path(
    path: &Path,
    password: &str,
    mode: ConfigBackupImportMode,
    section_ids: &[String],
) -> Result<ConfigBackupImportResult, String> {
    if password.is_empty() {
        return Err("备份密码不能为空".to_string());
    }
    let payload = decrypt_payload(path, password)?;
    let import_sections = sections::normalize_section_ids(section_ids)?;
    let effective_sections = if import_sections.is_empty() {
        payload.exported_sections.clone()
    } else {
        import_sections
            .into_iter()
            .filter(|id| payload.exported_sections.iter().any(|x| x == id))
            .collect()
    };
    if effective_sections.is_empty() {
        return Err("备份中不包含所选配置段".to_string());
    }

    let pre_import = unified_config::update_config(|current| {
        let backup = create_pre_import_backup(password, current)?;
        let mut next = match mode {
            ConfigBackupImportMode::Merge => current.clone(),
            ConfigBackupImportMode::Replace => Value::Table(Table::new()),
        };
        apply_sections(&mut next, &payload.config, &effective_sections);
        *current = next;
        Ok(backup)
    })?;

    let mode_label = match mode {
        ConfigBackupImportMode::Merge => "merge",
        ConfigBackupImportMode::Replace => "replace",
    };
    Ok(ConfigBackupImportResult {
        mode: mode_label.to_string(),
        sections: effective_sections.clone(),
        pre_import_backup: pre_import,
        message: format!(
            "已导入 {} 个配置段（{}）",
            effective_sections.len(),
            effective_sections
                .iter()
                .map(|s| section_label(s))
                .collect::<Vec<_>>()
                .join("、")
        ),
    })
}

fn read_backup_envelope(path: &Path) -> Result<ConfigBackupEnvelope, String> {
    let file = fs::File::open(path).map_err(|e| format!("读取备份文件失败: {e}"))?;
    let length = file
        .metadata()
        .map_err(|e| format!("读取备份文件信息失败: {e}"))?
        .len();
    if length > MAX_BACKUP_FILE_BYTES {
        return Err(format!(
            "备份文件超过 {} MiB 上限",
            MAX_BACKUP_FILE_BYTES / 1024 / 1024
        ));
    }
    let mut raw = String::with_capacity(length as usize);
    file.take(MAX_BACKUP_FILE_BYTES + 1)
        .read_to_string(&mut raw)
        .map_err(|e| format!("读取备份文件失败: {e}"))?;
    if raw.len() as u64 > MAX_BACKUP_FILE_BYTES {
        return Err(format!(
            "备份文件超过 {} MiB 上限",
            MAX_BACKUP_FILE_BYTES / 1024 / 1024
        ));
    }
    serde_json::from_str(&raw).map_err(|e| format!("备份文件格式无效: {e}"))
}

fn decrypt_envelope(
    envelope: &ConfigBackupEnvelope,
    password: &str,
) -> Result<ConfigBackupPayload, String> {
    if envelope.format != sections::FORMAT {
        return Err(format!(
            "不支持的备份格式: {}（期望 {}）",
            envelope.format,
            sections::FORMAT
        ));
    }
    if envelope.version != sections::FORMAT_VERSION {
        return Err(format!(
            "不支持的备份版本: {}（当前 {}）",
            envelope.version,
            sections::FORMAT_VERSION
        ));
    }
    let plaintext = crypto::decrypt(
        &envelope.salt,
        &envelope.nonce,
        &envelope.ciphertext,
        password,
    )?;
    let payload: ConfigBackupPayload =
        serde_json::from_slice(&plaintext).map_err(|e| format!("备份内容解析失败: {e}"))?;
    Ok(payload)
}

fn decrypt_payload(path: &Path, password: &str) -> Result<ConfigBackupPayload, String> {
    decrypt_envelope(&read_backup_envelope(path)?, password)
}

fn selected_root_keys(root: &Value, ids: &[String]) -> Vec<String> {
    let mut keys = sections::root_keys_for_sections(ids);
    if ids.iter().any(|id| id == "other") {
        let known = sections::root_keys_for_sections(&sections::all_section_ids());
        if let Some(table) = root.as_table() {
            keys.extend(table.keys().filter(|key| !known.contains(key)).cloned());
        }
    }
    keys
}

fn filter_config_by_sections(root: &Value, section_ids: &[String]) -> Value {
    let keys = selected_root_keys(root, section_ids);
    let root_table = root.as_table().cloned().unwrap_or_default();
    let mut out = Table::new();
    for key in keys {
        if let Some(v) = root_table.get(&key) {
            out.insert(key, v.clone());
        }
    }
    Value::Table(out)
}

fn apply_sections(current: &mut Value, incoming: &Value, section_ids: &[String]) {
    let keys = selected_root_keys(incoming, section_ids);
    let current_table = current.as_table_mut().expect("config root must be table");
    let incoming_table = incoming.as_table().cloned().unwrap_or_default();
    for key in keys {
        if let Some(v) = incoming_table.get(&key) {
            current_table.insert(key, v.clone());
        }
    }
}

fn build_preview(payload: &ConfigBackupPayload) -> ConfigBackupPreview {
    let secret_hints = collect_secret_hints(&payload.config);
    let sections = sections::SECTIONS
        .iter()
        .map(|def| {
            let included = payload.exported_sections.iter().any(|id| id == def.id);
            let hints: Vec<String> = secret_hints
                .iter()
                .filter(|(section, _)| section == def.id)
                .map(|(_, hint)| hint.clone())
                .collect();
            ConfigBackupSectionPreview {
                id: def.id.to_string(),
                label: def.label.to_string(),
                included,
                secret_hints: hints,
            }
        })
        .collect();

    ConfigBackupPreview {
        format_version: sections::FORMAT_VERSION,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: String::new(),
        machine_hint: String::new(),
        exported_sections: payload.exported_sections.clone(),
        sections,
    }
}

fn build_preview_from_envelope(
    envelope: &ConfigBackupEnvelope,
    payload: &ConfigBackupPayload,
) -> ConfigBackupPreview {
    let mut preview = build_preview(payload);
    preview.created_at = envelope.created_at.clone();
    preview.machine_hint = envelope.machine_hint.clone();
    preview.app_version = envelope.app_version.clone();
    preview
}

pub fn preview_backup_envelope(path: &Path, password: &str) -> Result<ConfigBackupPreview, String> {
    let envelope = read_backup_envelope(path)?;
    let payload = decrypt_envelope(&envelope, password)?;
    Ok(build_preview_from_envelope(&envelope, &payload))
}

fn create_pre_import_backup(password: &str, current: &Value) -> Result<Option<String>, String> {
    let dir = unified_config::config_path()
        .parent()
        .ok_or("配置目录无效")?
        .join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = Utc::now().format("%Y%m%d-%H%M%S");
    let path = dir.join(format!(
        "pre-import-{stamp}-{:032x}.lml-backup",
        rand::random::<u128>()
    ));
    if unified_config::config_path().exists() {
        export_value(&path, password, current, &sections::all_section_ids())?;
        Ok(Some(path.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

fn machine_hint() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".to_string())
}

fn mask_secret(value: &str) -> String {
    if value.trim().is_empty() {
        return "（空）".into();
    }
    crate::text::mask(value.trim(), 3, 2)
}

fn collect_secret_hints(root: &Value) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let root_table = root.as_table().cloned().unwrap_or_default();

    if let Some(llm) = root_table.get("llm").and_then(|v| v.as_table()) {
        if let Some(key) = llm.get("api_key").and_then(|v| v.as_str()) {
            if !key.trim().is_empty() {
                out.push(("llm".into(), format!("api_key: {}", mask_secret(key))));
            }
        }
    }
    if let Some(general) = root_table.get("general").and_then(|v| v.as_table()) {
        if let Some(token) = general.get("mcp_auth_token").and_then(|v| v.as_str()) {
            if !token.trim().is_empty() {
                out.push((
                    "general".into(),
                    format!("mcp_auth_token: {}", mask_secret(token)),
                ));
            }
        }
    }
    if let Some(tenants) = root_table.get("tenants").and_then(|v| v.as_table()) {
        for (tid, tenant) in tenants {
            if let Some(aws) = tenant.get("aws").and_then(|v| v.as_table()) {
                if let Some(sk) = aws.get("secret_access_key").and_then(|v| v.as_str()) {
                    if !sk.trim().is_empty() {
                        out.push((
                            "ec2".into(),
                            format!("{tid}/secret_access_key: {}", mask_secret(sk)),
                        ));
                    }
                }
            }
        }
    }
    if let Some(env) = root_table.get("env").and_then(|v| v.as_table()) {
        for (project_id, section_val) in env {
            let Some(section) = crate::env::normalize_env_project(project_id, section_val) else {
                continue;
            };
            let secret_vars = crate::env::project_secret_vars(&section);
            let Some(profiles) = section_val
                .as_table()
                .and_then(|t| t.get("profiles"))
                .and_then(|v| v.as_table())
            else {
                continue;
            };
            for (pid, profile) in profiles {
                for var in &secret_vars {
                    if let Some(val) = profile.get(var).and_then(|v| v.as_str()) {
                        if !val.trim().is_empty() {
                            out.push((
                                "env".into(),
                                format!("{project_id}/{pid}/{var}: {}", mask_secret(val)),
                            ));
                        }
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_decrypt_roundtrip() {
        let plain = br#"{"exported_sections":["llm"],"config":{"llm":{"api_key":"sk-test"}}}"#;
        let (salt, nonce, ct) = crypto::encrypt(plain, "pw").unwrap();
        let out = crypto::decrypt(&salt, &nonce, &ct, "pw").unwrap();
        assert_eq!(out, plain);
    }

    #[test]
    fn merge_preserves_other_sections() {
        let mut current: Value = toml::from_str(
            r#"[network.profiles.dhcp]
name = "DHCP"
mode = "dhcp"
dns = "auto"

[llm]
model = "old"
api_key = ""
"#,
        )
        .unwrap();
        let incoming: Value = toml::from_str(
            r#"[llm]
model = "new"
api_key = "sk-new"
"#,
        )
        .unwrap();
        apply_sections(&mut current, &incoming, &["llm".to_string()]);
        assert_eq!(current["llm"]["model"].as_str().unwrap(), "new");
        assert_eq!(current["llm"]["api_key"].as_str().unwrap(), "sk-new");
        assert!(current.get("network").is_some());
    }
}

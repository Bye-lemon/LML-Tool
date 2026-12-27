//! 加密配置备份包（`.lml-backup`）导出 / 预览 / 导入。

mod crypto;
mod sections;

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use toml::value::Table;
use toml::Value;

use crate::unified_config;

pub use sections::{all_section_ids, section_label, SECTIONS};

/// 导出与导入共用的备份文件上限（6 MiB）。
const MAX_BACKUP_FILE_BYTES: u64 = 6 * 1024 * 1024;

fn max_backup_file_error() -> String {
    format!(
        "备份文件超过 {} MiB 上限",
        MAX_BACKUP_FILE_BYTES / 1024 / 1024
    )
}

/// 前端 localStorage 偏好白名单；导出只采白名单键，导入只返回白名单键。
const FRONTEND_PREF_KEYS: &[&str] = &[
    "lml-tool-enabled-tools",
    "lml-pinned-tools",
    "lml-always-show-table-actions",
    "lml-tool-theme",
    "lml-windows-accent",
    "lml-tool-todo-inbox",
    "doc-lint-disabled-rules",
    "doc-lint-rule-presets",
    "doc-lint-unified-fonts",
    "lml-tool.image-gen.models.v1",
    "lml-nlp-source",
    "model-memory:params",
];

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
    /// 独立配置文件名 → 原始文件内容（只允许 sections::extra_file_for_section 的固定映射）。
    #[serde(default)]
    extra_files: BTreeMap<String, String>,
    /// localStorage 白名单键 → 原始值（只在桌面端导出/写入）。
    #[serde(default)]
    frontend_prefs: BTreeMap<String, String>,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct ConfigBackupSectionPreview {
    pub id: String,
    pub label: String,
    pub included: bool,
    pub secret_hints: Vec<String>,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct ConfigBackupPreview {
    pub format_version: u32,
    pub app_version: String,
    pub created_at: String,
    pub machine_hint: String,
    pub exported_sections: Vec<String>,
    pub sections: Vec<ConfigBackupSectionPreview>,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct ConfigBackupImportResult {
    pub mode: String,
    pub sections: Vec<String>,
    pub pre_import_backup: Option<String>,
    pub message: String,
    /// 仅当 ui_preferences 被选中导入时返回；由桌面端写回 localStorage。
    pub imported_frontend_prefs: BTreeMap<String, String>,
    /// 当 general 段导入且含有效 theme_mode 时返回，供前端同步主题缓存。
    pub imported_theme_mode: Option<String>,
}

pub fn export_backup_to_path(
    path: &Path,
    password: &str,
    section_ids: &[String],
) -> Result<(), String> {
    export_backup(path, password, section_ids, None)
}

/// 桌面端导出入口：携带 GUI 采集的白名单前端偏好。
pub fn export_backup_with_frontend_prefs(
    path: &Path,
    password: &str,
    section_ids: &[String],
    frontend_prefs: Option<&BTreeMap<String, String>>,
) -> Result<(), String> {
    export_backup(path, password, section_ids, frontend_prefs)
}

fn export_backup(
    path: &Path,
    password: &str,
    section_ids: &[String],
    frontend_prefs: Option<&BTreeMap<String, String>>,
) -> Result<(), String> {
    if password.is_empty() {
        return Err("备份密码不能为空".to_string());
    }
    let sections = sections::normalize_section_ids(section_ids)?;
    unified_config::migrate_application_settings()?;
    let config = unified_config::read_full_value()?;
    let extra_files = read_extra_files(&sections)?;
    export_value_with_extras(
        path,
        password,
        &config,
        &sections,
        &extra_files,
        &filter_frontend_prefs(frontend_prefs),
    )
}

/// 兼容旧调用方的导出入口（无 extra_files / frontend_prefs）。
#[cfg(test)]
fn export_value(
    path: &Path,
    password: &str,
    config: &Value,
    sections: &[String],
) -> Result<(), String> {
    export_value_with_extras(
        path,
        password,
        config,
        sections,
        &BTreeMap::new(),
        &BTreeMap::new(),
    )
}

fn export_value_with_extras(
    path: &Path,
    password: &str,
    config: &Value,
    sections: &[String],
    extra_files: &BTreeMap<String, String>,
    frontend_prefs: &BTreeMap<String, String>,
) -> Result<(), String> {
    let config = filter_config_by_sections(config, sections);
    let payload = ConfigBackupPayload {
        exported_sections: sections.to_vec(),
        config,
        extra_files: extra_files.clone(),
        frontend_prefs: frontend_prefs.clone(),
    };
    let plaintext = serde_json::to_vec(&payload).map_err(|e| format!("序列化备份内容失败: {e}"))?;
    let plaintext_limit_mib = crypto::MAX_PLAINTEXT / 1024 / 1024;
    if plaintext.len() > crypto::MAX_PLAINTEXT {
        return Err(format!(
            "备份明文内容超过 {plaintext_limit_mib} MiB 上限（当前 {} 字节），无法打包为不超过 {} MiB 的备份文件",
            plaintext.len(),
            MAX_BACKUP_FILE_BYTES / 1024 / 1024
        ));
    }
    let (salt, nonce, ciphertext) = crypto::encrypt(&plaintext, password).map_err(|e| {
        if e.contains("备份内容过大") {
            format!(
                "备份明文内容超过 {plaintext_limit_mib} MiB 上限（当前 {} 字节），无法打包为不超过 {} MiB 的备份文件",
                plaintext.len(),
                MAX_BACKUP_FILE_BYTES / 1024 / 1024
            )
        } else {
            e
        }
    })?;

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

    let json = serde_json::to_string_pretty(&envelope).map_err(|e| e.to_string())?;
    if json.len() as u64 > MAX_BACKUP_FILE_BYTES {
        return Err(max_backup_file_error());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, json).map_err(|e| format!("写入备份文件失败: {e}"))?;
    Ok(())
}

/// 统计备份中携带的前端偏好项数（白名单键、非空值）；供 CLI 导入提示使用。
pub fn count_frontend_prefs_in_backup(path: &Path, password: &str) -> Result<usize, String> {
    let payload = decrypt_payload(path, password)?;
    Ok(filter_frontend_prefs(Some(&payload.frontend_prefs)).len())
}

/// 只保留白名单键；值为空白的键忽略。
fn filter_frontend_prefs(prefs: Option<&BTreeMap<String, String>>) -> BTreeMap<String, String> {
    let Some(prefs) = prefs else {
        return BTreeMap::new();
    };
    prefs
        .iter()
        .filter(|(key, _)| FRONTEND_PREF_KEYS.contains(&key.as_str()))
        .filter(|(_, value)| !value.is_empty())
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

/// 按所选段读取配置目录中的独立配置文件；不存在的文件跳过（不伪造内容）。
fn read_extra_files(sections: &[String]) -> Result<BTreeMap<String, String>, String> {
    let dir = config_dir()?;
    let mut out = BTreeMap::new();
    for id in sections {
        let Some(file) = sections::extra_file_for_section(id) else {
            continue;
        };
        let path = dir.join(file);
        match fs::read_to_string(&path) {
            Ok(text) => {
                out.insert(file.to_string(), text);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("读取 {file} 失败: {error}")),
        }
    }
    Ok(out)
}

fn config_dir() -> Result<std::path::PathBuf, String> {
    unified_config::config_path()
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "配置目录无效".to_string())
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

    let replace = matches!(mode, ConfigBackupImportMode::Replace);
    let extra_to_write = extra_files_to_write(&payload.extra_files, &effective_sections, replace);

    let (pre_import, imported_theme_mode) = unified_config::update_config(|current| {
        let backup = create_pre_import_backup(password, current)?;
        let mut next = match mode {
            ConfigBackupImportMode::Merge => current.clone(),
            ConfigBackupImportMode::Replace => Value::Table(Table::new()),
        };
        apply_sections(&mut next, &payload.config, &effective_sections, replace);
        *current = next;
        let theme_mode = imported_theme_mode(&payload.config, &effective_sections);
        Ok((backup, theme_mode))
    })?;

    write_extra_files(&extra_to_write, replace)?;
    // Replace 模式下 extra_files 只覆盖备份中存在的文件；备份未包含的独立配置文件保留不动，
    // 不删除本机已有文件（pre-import 备份仍保留导入前状态）。

    let mode_label = match mode {
        ConfigBackupImportMode::Merge => "merge",
        ConfigBackupImportMode::Replace => "replace",
    };
    let selected_frontend_prefs = if effective_sections
        .iter()
        .any(|id| id == sections::UI_PREFERENCES_SECTION)
    {
        payload
            .frontend_prefs
            .clone()
            .into_iter()
            .filter(|(key, _)| FRONTEND_PREF_KEYS.contains(&key.as_str()))
            .collect()
    } else {
        BTreeMap::new()
    };
    // 桌面端项目前前后端不再镜像 localStorage：原样返回备份中的白名单键，
    // 由前端 applyImportedFrontendPrefs 按导入模式完成 Merge/Replace 写回。
    let imported_frontend_prefs = selected_frontend_prefs;
    let mut message = format!(
        "已导入 {} 个配置段（{}）",
        effective_sections.len(),
        effective_sections
            .iter()
            .map(|s| section_label(s))
            .collect::<Vec<_>>()
            .join("、")
    );
    if !extra_to_write.is_empty() {
        message.push_str(&format!("；已写入 {} 个独立配置文件", extra_to_write.len()));
    }
    Ok(ConfigBackupImportResult {
        mode: mode_label.to_string(),
        sections: effective_sections.clone(),
        pre_import_backup: pre_import,
        message,
        imported_frontend_prefs,
        imported_theme_mode,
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
    if !matches!(envelope.version, 1 | 2) {
        return Err(format!(
            "不支持的备份版本: {}（支持 1 与 2）",
            envelope.version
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

/// 按段应用配置：Merge 递归深合并表、保留 current 独有键；Replace 整段替换。
fn apply_sections(current: &mut Value, incoming: &Value, section_ids: &[String], replace: bool) {
    let keys = selected_root_keys(incoming, section_ids);
    let current_table = current.as_table_mut().expect("config root must be table");
    let incoming_table = incoming.as_table().cloned().unwrap_or_default();
    for key in keys {
        let Some(incoming_value) = incoming_table.get(&key) else {
            continue;
        };
        if replace {
            current_table.insert(key, incoming_value.clone());
        } else {
            let merged = match current_table.get(&key) {
                Some(current_value) => merge_toml_value(current_value, incoming_value),
                None => incoming_value.clone(),
            };
            current_table.insert(key, merged);
        }
    }
}

/// TOML 值深合并：同键均为表时递归合并（incoming 覆盖同名叶子键，current 独有子键保留）；
/// 数组、标量与类型不一致时整体替换。
fn merge_toml_value(current: &Value, incoming: &Value) -> Value {
    match (current, incoming) {
        (Value::Table(current_table), Value::Table(incoming_table)) => {
            let mut merged = current_table.clone();
            for (key, incoming_value) in incoming_table {
                let value = match merged.get(key) {
                    Some(current_value) => merge_toml_value(current_value, incoming_value),
                    None => incoming_value.clone(),
                };
                merged.insert(key.clone(), value);
            }
            Value::Table(merged)
        }
        _ => incoming.clone(),
    }
}

/// JSON 值深合并：对象递归合并（incoming 覆盖同名叶子键，current 独有键保留）；
/// 数组、标量与类型不一致时整体替换。
fn merge_json_value(
    current: &serde_json::Value,
    incoming: &serde_json::Value,
) -> serde_json::Value {
    match (current, incoming) {
        (serde_json::Value::Object(current_map), serde_json::Value::Object(incoming_map)) => {
            let mut merged = current_map.clone();
            for (key, incoming_value) in incoming_map {
                let value = match merged.get(key) {
                    Some(current_value) => merge_json_value(current_value, incoming_value),
                    None => incoming_value.clone(),
                };
                merged.insert(key.clone(), value);
            }
            serde_json::Value::Object(merged)
        }
        _ => incoming.clone(),
    }
}

/// 待写入的独立配置文件：Merge 只包含被选中段且备份中存在的文件；Replace 用备份内容覆盖。
fn extra_files_to_write(
    extra_files: &BTreeMap<String, String>,
    effective_sections: &[String],
    replace: bool,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for (name, content) in extra_files {
        let Some(section_id) = sections::section_for_extra_file(name) else {
            continue;
        };
        if !effective_sections.iter().any(|id| id == section_id) {
            continue;
        }
        if replace {
            out.insert(name.clone(), content.clone());
            continue;
        }
        out.insert(name.clone(), content.clone());
    }
    out
}

fn write_extra_files(files: &BTreeMap<String, String>, replace: bool) -> Result<(), String> {
    if files.is_empty() {
        return Ok(());
    }
    let dir = config_dir()?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
    for (name, incoming) in files {
        if sections::section_for_extra_file(name).is_none() {
            return Err(format!("不允许写入未知的独立配置文件: {name}"));
        }
        let path = dir.join(name);
        let content = if replace {
            incoming.clone()
        } else {
            let existing = fs::read_to_string(&path).unwrap_or_default();
            merge_extra_file(name, &existing, incoming)
        };
        crate::atomic_file::write(&path, content.as_bytes())?;
    }
    Ok(())
}

/// 备注：Replace 模式不删除备份中不存在的独立配置文件；extra_files_to_write 只覆盖备份存在的文件。
fn merge_extra_file(name: &str, current: &str, incoming: &str) -> String {
    if name.ends_with(".json") {
        let merged = serde_json::from_str::<serde_json::Value>(incoming)
            .ok()
            .and_then(|incoming_value| {
                let current_value = if current.trim().is_empty() {
                    None
                } else {
                    serde_json::from_str::<serde_json::Value>(current).ok()
                };
                match current_value {
                    Some(current_value) => {
                        let merged = merge_json_value(&current_value, &incoming_value);
                        serde_json::to_string_pretty(&merged).ok()
                    }
                    None => Some(incoming.to_string()),
                }
            });
        return merged.unwrap_or_else(|| incoming.to_string());
    }
    if name.ends_with(".toml") {
        let merged = toml::from_str::<Value>(incoming)
            .ok()
            .and_then(|incoming_value| {
                let current_value = if current.trim().is_empty() {
                    None
                } else {
                    toml::from_str::<Value>(current).ok()
                };
                match current_value {
                    Some(current_value) => {
                        let merged = merge_toml_value(&current_value, &incoming_value);
                        toml::to_string_pretty(&merged).ok()
                    }
                    None => Some(incoming.to_string()),
                }
            });
        return merged.unwrap_or_else(|| incoming.to_string());
    }
    incoming.to_string()
}

fn imported_theme_mode(config: &Value, effective_sections: &[String]) -> Option<String> {
    if !effective_sections.iter().any(|id| id == "general") {
        return None;
    }
    let mode = config
        .get("general")
        .and_then(|general| general.get("theme_mode"))
        .and_then(|value| value.as_str())
        .map(str::trim)?;
    if matches!(mode, "light" | "dark" | "system") {
        Some(mode.to_string())
    } else {
        None
    }
}

fn build_preview(payload: &ConfigBackupPayload) -> ConfigBackupPreview {
    let secret_hints = collect_secret_hints(&payload.config);
    let sections = sections::SECTIONS
        .iter()
        .map(|def| {
            let selected = payload.exported_sections.iter().any(|id| id == def.id);
            let included = if sections::extra_file_for_section(def.id).is_some() {
                selected
                    && payload
                        .extra_files
                        .keys()
                        .any(|name| sections::section_for_extra_file(name) == Some(def.id))
            } else {
                selected
            };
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
    let extra_files = read_extra_files(&sections::all_section_ids())?;
    if unified_config::config_path().exists() || !extra_files.is_empty() {
        export_value_with_extras(
            &path,
            password,
            current,
            &sections::all_section_ids(),
            &extra_files,
            &BTreeMap::new(),
        )?;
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
#[path = "backup_coverage_acceptance.rs"]
mod backup_coverage_acceptance;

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
        apply_sections(&mut current, &incoming, &["llm".to_string()], false);
        assert_eq!(current["llm"]["model"].as_str().unwrap(), "new");
        assert_eq!(current["llm"]["api_key"].as_str().unwrap(), "sk-new");
        assert!(current.get("network").is_some());
    }

    #[test]
    fn merge_toml_value_deep_merges_tables_and_replaces_arrays_and_scalars() {
        let current: Value = toml::from_str(
            r#"[general]
a = 1
arr = [1, 2]
[general.nested]
x = 10
y = 20
"#,
        )
        .unwrap();
        let incoming: Value = toml::from_str(
            r#"[general]
b = 2
arr = [3]
[general.nested]
y = 200
z = 300
"#,
        )
        .unwrap();
        let merged = merge_toml_value(&current, &incoming);
        assert_eq!(merged["general"]["a"].as_integer(), Some(1));
        assert_eq!(merged["general"]["b"].as_integer(), Some(2));
        assert_eq!(
            merged["general"]["arr"].as_array().cloned(),
            Some(vec![Value::Integer(3)])
        );
        assert_eq!(merged["general"]["nested"]["x"].as_integer(), Some(10));
        assert_eq!(merged["general"]["nested"]["y"].as_integer(), Some(200));
        assert_eq!(merged["general"]["nested"]["z"].as_integer(), Some(300));
        // 类型不一致时整体替换
        let replaced = merge_toml_value(
            &Value::Table([("k".to_string(), Value::Integer(1))].into_iter().collect()),
            &Value::Table(
                [(
                    "k".to_string(),
                    Value::Table(
                        [("deep".to_string(), Value::Integer(2))]
                            .into_iter()
                            .collect(),
                    ),
                )]
                .into_iter()
                .collect(),
            ),
        );
        assert_eq!(replaced["k"]["deep"].as_integer(), Some(2));
    }

    #[test]
    fn merge_json_value_deep_merges_objects_and_replaces_arrays() {
        let current = serde_json::json!({"a": 1, "arr": [1, 2], "nested": {"x": 10, "y": 20}});
        let incoming = serde_json::json!({"b": 2, "arr": [3], "nested": {"y": 200, "z": 300}});
        let merged = merge_json_value(&current, &incoming);
        assert_eq!(merged["a"], serde_json::json!(1));
        assert_eq!(merged["b"], serde_json::json!(2));
        assert_eq!(merged["arr"], serde_json::json!([3]));
        assert_eq!(merged["nested"]["x"], serde_json::json!(10));
        assert_eq!(merged["nested"]["y"], serde_json::json!(200));
        assert_eq!(merged["nested"]["z"], serde_json::json!(300));
    }

    #[test]
    fn replace_mode_replaces_sections_instead_of_merging() {
        let mut current: Value = toml::from_str("[llm]\nmodel = \"old\"\nextra = true\n").unwrap();
        let incoming: Value = toml::from_str("[llm]\nmodel = \"new\"\n").unwrap();
        apply_sections(&mut current, &incoming, &["llm".to_string()], true);
        assert_eq!(current["llm"]["model"].as_str(), Some("new"));
        assert!(current["llm"].get("extra").is_none());
    }

    #[test]
    fn filter_frontend_prefs_keeps_only_whitelist_keys() {
        let mut prefs = BTreeMap::new();
        prefs.insert("lml-tool-theme".to_string(), "dark".to_string());
        prefs.insert("lml-tool-temp-history".to_string(), "x".to_string());
        let filtered = filter_frontend_prefs(Some(&prefs));
        assert_eq!(filtered.len(), 1);
        assert_eq!(
            filtered.get("lml-tool-theme").map(String::as_str),
            Some("dark")
        );
        assert!(filter_frontend_prefs(None).is_empty());
    }

    #[test]
    fn imported_theme_mode_requires_general_section_and_valid_mode() {
        let config: Value = toml::from_str("[general]\ntheme_mode = \"dark\"\n").unwrap();
        assert_eq!(
            imported_theme_mode(&config, &["general".to_string()]).as_deref(),
            Some("dark")
        );
        assert!(imported_theme_mode(&config, &["llm".to_string()]).is_none());
        let invalid: Value = toml::from_str("[general]\ntheme_mode = \"neon\"\n").unwrap();
        assert!(imported_theme_mode(&invalid, &["general".to_string()]).is_none());
    }

    #[test]
    fn replace_mode_overwrites_present_extra_files_without_deleting_missing_ones() {
        let handle = backup_coverage_acceptance::test_config_dir_handle();
        let dir_path = handle.dir.clone();
        // 备份含 ec2-ssh.json，不含 port-forward.json；两者都在 effective_sections 中。
        let backup_extra: BTreeMap<String, String> = [(
            "ec2-ssh.json".to_string(),
            "{\"bindings\":[\"from-backup\"]}".to_string(),
        )]
        .into_iter()
        .collect();
        let effective = vec!["ec2_ssh".to_string(), "port_forward".to_string()];
        let ec2 = dir_path.join("ec2-ssh.json");
        let port = dir_path.join("port-forward.json");
        fs::write(&ec2, "{\"bindings\":[]}").unwrap();
        fs::write(&port, "{\"tunnels\":[{\"id\":\"local\"}]}").unwrap();

        let to_write = extra_files_to_write(&backup_extra, &effective, true);
        assert_eq!(to_write.len(), 1, "Replace 只写入备份中存在的文件");
        assert_eq!(
            to_write.get("ec2-ssh.json").map(String::as_str),
            Some("{\"bindings\":[\"from-backup\"]}")
        );
        write_extra_files(&to_write, true).unwrap();

        assert_eq!(
            fs::read_to_string(&ec2).unwrap(),
            "{\"bindings\":[\"from-backup\"]}",
            "备份中存在的 ec2-ssh.json 应被覆盖为备份内容"
        );
        assert_eq!(
            fs::read_to_string(&port).unwrap(),
            "{\"tunnels\":[{\"id\":\"local\"}]}",
            "备份未包含的 port-forward.json 保留不变"
        );
    }

    #[test]
    fn preview_does_not_fabricate_extra_file_sections() {
        let payload = ConfigBackupPayload {
            exported_sections: vec!["port_forward".to_string(), "ec2_ssh".to_string()],
            config: Value::Table(Table::new()),
            extra_files: [("port-forward.json".to_string(), "{}".to_string())]
                .into_iter()
                .collect(),
            frontend_prefs: BTreeMap::new(),
        };
        let preview = build_preview(&payload);
        let port = preview
            .sections
            .iter()
            .find(|s| s.id == "port_forward")
            .unwrap();
        let ec2 = preview.sections.iter().find(|s| s.id == "ec2_ssh").unwrap();
        assert!(port.included);
        assert!(!ec2.included);
    }
}

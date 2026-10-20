//! 统一配置文件 ~/.lml-tool/config.toml：整文件读写、分模块片段合并写入。

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use toml::value::Table;
use toml::Value;

use crate::general_settings::{DEFAULT_MCP_PORT, DEFAULT_WEBSTACK_MIRROR_URL};

#[path = "unified_config/env_projects.rs"]
mod env_projects;
use env_projects::{env_projects_fragment, merge_env_projects};

/// 串行化 config.toml 写入，避免 GUI/CLI 并发 read-modify-write 损坏文件。
#[cfg(test)]
static FAIL_FILE_WRITE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

static WRITE_MUTEX: Mutex<()> = Mutex::new(());

struct ConfigGuard {
    _thread: std::sync::MutexGuard<'static, ()>,
    _file: std::fs::File,
}

fn lock_config() -> Result<ConfigGuard, String> {
    let thread = WRITE_MUTEX.lock().map_err(|_| "配置写入锁失败")?;
    let dir = effective_config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("config.lock"))
        .map_err(|e| e.to_string())?;
    file.lock()
        .map_err(|e| format!("获取跨进程配置锁失败: {e}"))?;
    Ok(ConfigGuard {
        _thread: thread,
        _file: file,
    })
}

/// Hold the same cross-process lock across read, mutation, credentials and disk.
pub fn update_config<T>(change: impl FnOnce(&mut Value) -> Result<T, String>) -> Result<T, String> {
    let _guard = lock_config()?;
    let mut root = read_full_value_unlocked()?;
    let result = change(&mut root)?;
    persist_root(&root)?;
    Ok(result)
}

/// A typed application section, with a one-time, non-destructive legacy JSON import.
/// All reads, migration decisions and changes share the config.toml transaction lock.
pub fn read_settings<T>(
    section: &str,
    legacy_file: &str,
    validate: impl Fn(&T) -> Result<(), String>,
) -> Result<Option<T>, String>
where
    T: serde::Serialize + serde::de::DeserializeOwned,
{
    let _guard = lock_config()?;
    let mut root = read_full_value_unlocked()?;
    let (settings, migrated) = settings_from_root(&root, section, legacy_file, &validate)?;
    if migrated {
        if let Some(settings) = &settings {
            put_settings(&mut root, section, settings)?;
            persist_root(&root)?;
        }
    }
    Ok(settings)
}

pub fn update_settings<T, R>(
    section: &str,
    legacy_file: &str,
    validate: impl Fn(&T) -> Result<(), String>,
    change: impl FnOnce(Option<T>) -> Result<(T, R), String>,
) -> Result<R, String>
where
    T: serde::Serialize + serde::de::DeserializeOwned,
{
    let _guard = lock_config()?;
    let mut root = read_full_value_unlocked()?;
    let (settings, _) = settings_from_root(&root, section, legacy_file, &validate)?;
    let (settings, result) = change(settings)?;
    validate(&settings)?;
    put_settings(&mut root, section, &settings)?;
    persist_root(&root)?;
    Ok(result)
}

fn settings_from_root<T: serde::de::DeserializeOwned>(
    root: &Value,
    section: &str,
    legacy_file: &str,
    validate: &impl Fn(&T) -> Result<(), String>,
) -> Result<(Option<T>, bool), String> {
    if let Some(value) = root.get(section) {
        let settings: T = value
            .clone()
            .try_into()
            .map_err(|_| format!("config.toml 中的 {section} 格式无效，未覆盖配置"))?;
        validate(&settings)?;
        return Ok((Some(settings), false));
    }
    let migrations = root.get("config_migrations");
    if migrations.is_some_and(|value| !value.is_table()) {
        return Err("config.toml 中的 config_migrations 必须为表".into());
    }
    if migrations
        .and_then(|value| value.get(section))
        .and_then(Value::as_bool)
        == Some(true)
    {
        return Ok((None, false));
    }
    let path = effective_config_dir().join(legacy_file);
    let metadata = match std::fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((None, false)),
        Err(error) => return Err(format!("读取旧配置 {legacy_file} 失败：{error}")),
    };
    if metadata.len() > 8 * 1024 * 1024 {
        return Err(format!("旧配置 {legacy_file} 超过 8 MiB，未迁移或覆盖"));
    }
    let settings: T = serde_json::from_slice(&std::fs::read(&path).map_err(|e| e.to_string())?)
        .map_err(|_| format!("旧配置 {legacy_file} 格式无效，未迁移或覆盖"))?;
    validate(&settings)?;
    Ok((Some(settings), true))
}

fn put_settings<T: serde::Serialize>(
    root: &mut Value,
    section: &str,
    settings: &T,
) -> Result<(), String> {
    let table = root.as_table_mut().ok_or("config.toml 根节点必须为表")?;
    let migrations = table
        .entry("config_migrations".to_string())
        .or_insert_with(|| Value::Table(Table::new()))
        .as_table_mut()
        .ok_or("config_migrations 必须为表")?;
    migrations.insert(section.to_owned(), Value::Boolean(true));
    table.insert(
        section.to_owned(),
        Value::try_from(settings).map_err(|e| e.to_string())?,
    );
    Ok(())
}

pub const CONFIG_FILE_NAME: &str = "config.toml";

/// Populate all application sections before whole-file editing or backup export.
/// Legacy files remain untouched; each validated section is imported at most once.
pub fn migrate_application_settings() -> Result<(), String> {
    crate::commands::get_network_proxy()?;
    crate::commands::nlp_cache_settings()?;
    crate::project_session::list()?;
    crate::toolchain::workbench::custom_sources::list()?;
    Ok(())
}

/// 单元测试用：覆盖配置根目录（`~/.lml-tool` 的父路径为用户 home）。
#[cfg(test)]
static TEST_HOME_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

fn effective_home_dir() -> PathBuf {
    #[cfg(test)]
    if let Ok(guard) = TEST_HOME_DIR.lock() {
        if let Some(home) = guard.as_ref() {
            return home.clone();
        }
    }
    crate::paths::config_dir()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn effective_config_dir() -> PathBuf {
    effective_home_dir().join(".lml-tool")
}

#[cfg(test)]
fn set_test_home(home: PathBuf) {
    let mut guard = TEST_HOME_DIR.lock().expect("test home lock");
    *guard = Some(home);
}

#[cfg(test)]
fn clear_test_home() {
    let mut guard = TEST_HOME_DIR.lock().expect("test home lock");
    *guard = None;
}

/// 虚拟配置文件名（设置页分模块编辑）
pub const SECTION_VIRTUAL_FILES: &[&str] = &[
    "general.toml",
    "llm.toml",
    "ec2.toml",
    "nav.toml",
    "network.toml",
    "proxy.toml",
    "env.toml",
    "env-projects.toml",
    "mirrors.toml",
    "image-gen.toml",
    CONFIG_FILE_NAME,
];

pub fn config_path() -> PathBuf {
    effective_config_dir().join(CONFIG_FILE_NAME)
}

fn empty_table() -> Table {
    Table::new()
}

pub fn read_full_value() -> Result<Value, String> {
    let _guard = lock_config()?;
    read_full_value_unlocked()
}

/// Runtime consumers must read file contents and credentials under the same lock.
pub(crate) fn read_config_value(path: &Path) -> Result<Value, String> {
    if path == config_path() {
        return read_full_value();
    }
    let content = match std::fs::read_to_string(path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Value::Table(empty_table()))
        }
        Err(error) => return Err(error.to_string()),
    };
    let mut value: Value = toml::from_str(&content).map_err(|e| e.to_string())?;
    crate::secrets::hydrate_root(&mut value)?;
    Ok(value)
}

fn read_full_value_unlocked() -> Result<Value, String> {
    let path = config_path();
    if !path.exists() {
        return Ok(Value::Table(empty_table()));
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if s.trim().is_empty() {
        return Ok(Value::Table(empty_table()));
    }
    let mut val: Value = toml::from_str(&s).map_err(|e| format!("解析 config.toml 失败: {e}"))?;
    crate::secrets::hydrate_root(&mut val)?;
    Ok(val)
}

pub fn read_full() -> Result<String, String> {
    let _guard = lock_config()?;
    let content = match std::fs::read_to_string(config_path()) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(error) => return Err(error.to_string()),
    };
    // Preserve invalid syntax for the full Raw editor to repair; credential errors still fail.
    let mut val: Value = match toml::from_str(&content) {
        Ok(value) => value,
        Err(_) => return Ok(content),
    };
    crate::secrets::hydrate_root(&mut val)?;
    if val.as_table().is_none_or(|t| t.is_empty()) {
        return Ok(String::new());
    }
    toml::to_string_pretty(&val).map_err(|e| e.to_string())
}

fn tmp_path_for(path: &Path) -> PathBuf {
    let file_name = path
        .file_name()
        .map(|s| s.to_os_string())
        .unwrap_or_default();
    let mut tmp_name = file_name;
    tmp_name.push(format!(".{:032x}.tmp", rand::random::<u128>()));
    path.with_file_name(tmp_name)
}

fn atomic_write_file(path: &Path, content: &str) -> Result<(), String> {
    #[cfg(test)]
    if FAIL_FILE_WRITE.swap(false, std::sync::atomic::Ordering::SeqCst) {
        return Err("injected file write failure".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp_path = tmp_path_for(path);
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp_path)
        .map_err(|e| e.to_string())?;
    if let Err(error) = file
        .write_all(content.as_bytes())
        .and_then(|_| file.sync_all())
    {
        drop(file);
        let _ = std::fs::remove_file(&tmp_path);
        return Err(error.to_string());
    }
    drop(file);
    if !content.trim().is_empty() {
        let written = std::fs::read_to_string(&tmp_path).map_err(|e| e.to_string())?;
        let _: Value = toml::from_str(&written).map_err(|e| {
            let _ = std::fs::remove_file(&tmp_path);
            format!("TOML 无效: {e}")
        })?;
    }
    std::fs::rename(&tmp_path, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        format!("写入 {} 失败: {e}", path.display())
    })
}

pub fn write_full(content: &str) -> Result<(), String> {
    let _guard = lock_config()?;
    let val: Value = toml::from_str(content).map_err(|e| format!("TOML 无效: {e}"))?;
    persist_root(&val)
}

/// 写入已 redact 的 config.toml 内容（不再二次 redact）。
#[allow(dead_code)] // used by tests; kept for redact-then-write without re-redact
pub fn write_redacted_disk(content: &str) -> Result<(), String> {
    let _guard = lock_config()?;
    atomic_write_file(&config_path(), content)
}

#[cfg(test)]
pub fn write_full_value(root: &mut Value) -> Result<(), String> {
    let _guard = lock_config()?;
    persist_root(root)
}

// Caller holds WRITE_MUTEX for the complete read/merge/credential/file transaction.
fn persist_root(root: &Value) -> Result<(), String> {
    // Full-file editing must still be able to repair a syntactically invalid file.
    let previous = match std::fs::read_to_string(config_path()) {
        Ok(content) => toml::from_str(&content).unwrap_or(Value::Table(empty_table())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Value::Table(empty_table()),
        Err(error) => return Err(error.to_string()),
    };
    let mut old_keys = crate::secrets::credential_keys(&previous);
    if previous
        .get("_env_credentials_version")
        .and_then(Value::as_integer)
        != Some(2)
    {
        old_keys.extend(crate::secrets::env_credential_keys(&previous, true));
    }
    let new_keys = crate::secrets::credential_keys(root);
    let snapshot: Vec<_> = old_keys
        .union(&new_keys)
        .map(|key| crate::secrets::get_checked(key).map(|value| (key.clone(), value)))
        .collect::<Result<_, _>>()?;
    let mut owned = root.clone();
    let result = (|| {
        crate::secrets::redact_root(&mut owned)?;
        for key in old_keys.difference(&new_keys) {
            crate::secrets::delete(key)?;
        }
        let content = toml::to_string_pretty(&owned).map_err(|e| e.to_string())?;
        atomic_write_file(&config_path(), &content)
    })();
    if let Err(error) = result {
        let mut failures = Vec::new();
        for (key, value) in snapshot {
            let restored = if let Some(value) = value {
                crate::secrets::set(&key, &value)
            } else {
                crate::secrets::delete(&key)
            };
            if let Err(restore_error) = restored {
                failures.push(restore_error);
            }
        }
        if !failures.is_empty() {
            return Err(format!("{error}; 凭据回滚失败: {}", failures.join("; ")));
        }
        return Err(error);
    }
    if ["webstack_mirror_url", "webstack_sync_interval_minutes"]
        .iter()
        .any(|key| {
            previous
                .get("general")
                .and_then(|general| general.get(*key))
                != root.get("general").and_then(|general| general.get(*key))
        })
    {
        crate::webstack_scheduler::settings_changed();
    }
    Ok(())
}

fn serialize_fragment(table: Table) -> Result<String, String> {
    let v = Value::Table(table);
    toml::to_string_pretty(&v).map_err(|e| e.to_string())
}

fn section_key(name: &str) -> Result<&str, String> {
    match name {
        "ec2.toml" => Ok("tenants"),
        "image-gen.toml" => Ok("image_gen"),
        "network.toml" | "proxy.toml" | "env.toml" | "mirrors.toml" | "general.toml"
        | "llm.toml" => Ok(name.strip_suffix(".toml").expect("matched TOML filename")),
        _ => Err(format!("未知配置片段: {name}")),
    }
}

/// 从完整配置提取分模块片段（供设置页 Raw/Editor 使用）
pub fn read_section(virtual_name: &str) -> Result<String, String> {
    if virtual_name == CONFIG_FILE_NAME {
        return read_full();
    }
    let root = read_full_value()?;
    let root_table = root.as_table().cloned().unwrap_or_default();

    let fragment = match virtual_name {
        "nav.toml" => {
            let mut t = empty_table();
            let groups = root_table
                .get("nav")
                .and_then(|v| v.as_table())
                .and_then(|nav| nav.get("groups"))
                .cloned()
                .unwrap_or(Value::Array(vec![]));
            t.insert("groups".to_string(), groups);
            t
        }
        "env-projects.toml" => env_projects_fragment(&root_table),
        name => {
            let key = section_key(name)?;
            root_table
                .get(key)
                .map(|value| (key.to_owned(), value.clone()))
                .into_iter()
                .collect()
        }
    };

    serialize_fragment(fragment)
}

/// 将分模块片段合并写入 config.toml（read-modify-write）
pub fn write_section(virtual_name: &str, snippet: &str) -> Result<(), String> {
    if virtual_name == CONFIG_FILE_NAME {
        return write_full(snippet);
    }
    let _guard = lock_config()?;

    let parsed: Value = toml::from_str(snippet).map_err(|e| format!("解析配置片段失败: {e}"))?;
    let parsed_table = parsed.as_table().cloned().unwrap_or_default();

    let mut root = read_full_value_unlocked()?;
    let root_table = root
        .as_table_mut()
        .ok_or_else(|| "config.toml 根节点须为表".to_string())?;

    match virtual_name {
        "nav.toml" => {
            let groups = parsed_table
                .get("groups")
                .cloned()
                .unwrap_or(Value::Array(vec![]));
            let mut nav = root_table
                .get("nav")
                .and_then(|v| v.as_table().cloned())
                .unwrap_or_else(empty_table);
            nav.insert("groups".to_string(), groups);
            root_table.insert("nav".to_string(), Value::Table(nav));
        }
        "env-projects.toml" => {
            let projects = parsed_table
                .get("projects")
                .and_then(|v| v.as_table())
                .cloned()
                .ok_or("环境变量项目片段必须包含 projects 表")?;
            merge_env_projects(root_table, &projects)?;
        }
        name => {
            let key = section_key(name)?;
            let value = parsed_table.get(key).cloned().or_else(|| {
                matches!(name, "general.toml" | "llm.toml" | "image-gen.toml")
                    .then(|| Value::Table(parsed_table))
            });
            match value {
                Some(value) => {
                    root_table.insert(key.to_owned(), value);
                }
                None => {
                    root_table.remove(key);
                }
            }
        }
    }

    persist_root(&root)
}

pub fn default_config_content() -> String {
    format!(
        r#"# lml-tool 统一配置（~/.lml-tool/config.toml）

[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
theme_mode = "system"
mcp_enabled = false
mcp_port = {mcp_port}
webstack_mirror_url = "{webstack_mirror_url}"
webstack_sync_interval_minutes = 0

[llm]
base_url = ""
api_key = ""
model = ""

# GPT-Image 生图（参见 docs/配置/image-gen.md）
# [image_gen]
# active = "openai"
# [image_gen.services.openai]
# label = "OpenAI 官方"
# base_url = "https://api.openai.com/v1"
# api_key = ""
# model = "gpt-image-2"

# EC2 租户与机器（参见 docs/配置/ec2.md）
# [tenants.default]
# [tenants.default.aws]
# alias = "默认"
# region = "us-east-1"
# access_key_id = "YOUR_ACCESS_KEY"
# secret_access_key = "YOUR_SECRET_KEY"

# 网页导航（参见 docs/配置/nav.md）
# [[nav.groups]]
# name = "常用"
# [[nav.groups.links]]
# label = "Google"
# url = "https://www.google.com"

{network}

{proxy}

{env}

{mirrors}
"#,
        network = include_str!("samples/network_full.toml"),
        proxy = include_str!("samples/proxy_full.toml"),
        env = include_str!("samples/env_full.toml"),
        mirrors = include_str!("samples/mirrors.toml"),
        mcp_port = DEFAULT_MCP_PORT,
        webstack_mirror_url = DEFAULT_WEBSTACK_MIRROR_URL,
    )
}

pub fn is_allowed_config_file(name: &str) -> bool {
    SECTION_VIRTUAL_FILES.contains(&name)
}

#[cfg(test)]
pub(crate) mod tests;

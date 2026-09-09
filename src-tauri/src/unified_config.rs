//! 统一配置文件 ~/.lml-tool/config.toml：整文件读写、分模块片段合并写入。

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use toml::value::Table;
use toml::Value;

use crate::env::{normalize_env_project, parse_env_projects};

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

fn env_projects_fragment(root_table: &Table) -> Table {
    let mut projects = empty_table();
    let Some(env) = root_table.get("env").and_then(|v| v.as_table()) else {
        let mut fragment = empty_table();
        fragment.insert("projects".to_string(), Value::Table(projects));
        return fragment;
    };
    for (id, section_val) in parse_env_projects(env) {
        let mut project = empty_table();
        if let Some(label) = section_val.label {
            project.insert("label".to_string(), Value::String(label));
        }
        if let Some(vars) = section_val.vars {
            project.insert(
                "vars".to_string(),
                Value::Array(vars.into_iter().map(Value::String).collect()),
            );
        }
        if let Some(secret_vars) = section_val.secret_vars {
            project.insert(
                "secret_vars".to_string(),
                Value::Array(secret_vars.into_iter().map(Value::String).collect()),
            );
        }
        projects.insert(id, Value::Table(project));
    }
    let mut fragment = empty_table();
    fragment.insert("projects".to_string(), Value::Table(projects));
    fragment
}

fn sync_custom_profile_keys(section: &mut Table, vars: &[String]) {
    let profiles = section.entry("profiles".to_string()).or_insert_with(|| {
        let mut default_profile = empty_table();
        for var in vars {
            default_profile.insert(var.clone(), Value::String(String::new()));
        }
        let mut profiles = empty_table();
        profiles.insert("default".to_string(), Value::Table(default_profile));
        Value::Table(profiles)
    });
    let Some(profiles_table) = profiles.as_table_mut() else {
        return;
    };
    for (_, profile) in profiles_table.iter_mut() {
        let Some(table) = profile.as_table_mut() else {
            continue;
        };
        table.retain(|k, _| k == "name" || vars.iter().any(|v| v == k));
        for var in vars {
            table
                .entry(var.clone())
                .or_insert_with(|| Value::String(String::new()));
        }
    }
}

fn merge_env_projects(root_table: &mut Table, projects: &Table) -> Result<(), String> {
    let previous = root_table
        .get("env")
        .and_then(Value::as_table)
        .cloned()
        .unwrap_or_default();
    let mut next = previous.clone();
    next.retain(|id, value| normalize_env_project(id, value).is_none());
    let mut sources = std::collections::HashSet::new();
    for (id, value) in projects {
        if id.trim().is_empty() {
            return Err("项目 ID 不能为空".into());
        }
        let project = value.as_table().ok_or("项目定义须为表")?;
        let vars: Vec<String> = project
            .get("vars")
            .and_then(Value::as_array)
            .ok_or("项目必须定义变量")?
            .iter()
            .map(|v| v.as_str().map(str::to_string).ok_or("变量名须为字符串"))
            .collect::<Result<_, _>>()?;
        let mut unique = std::collections::HashSet::new();
        for var in &vars {
            let valid = !var.is_empty()
                && var.bytes().enumerate().all(|(i, c)| {
                    c == b'_' || c.is_ascii_alphabetic() || (i > 0 && c.is_ascii_digit())
                });
            if !valid || !unique.insert(var.to_ascii_uppercase()) {
                return Err("变量名不能为空、重复或包含非法字符".into());
            }
        }
        if vars.is_empty() {
            return Err("至少定义一个环境变量".into());
        }
        let source = project
            .get("__source_id")
            .and_then(Value::as_str)
            .unwrap_or(id);
        let is_new = source.is_empty();
        if !is_new && !sources.insert(source.to_string()) {
            return Err("同一项目不能迁移到多个目标".into());
        }
        if !is_new && source != id && !previous.contains_key(source) {
            return Err(format!("待迁移项目 {source} 不存在，请重新加载配置"));
        }
        if source != id
            && previous.contains_key(id)
            && !projects
                .values()
                .any(|p| p.get("__source_id").and_then(Value::as_str) == Some(id))
        {
            return Err(format!("目标项目 {id} 已存在"));
        }
        let mut section = previous
            .get(if is_new { "" } else { source })
            .and_then(Value::as_table)
            .cloned()
            .unwrap_or_default();
        let renames = project.get("__var_renames").and_then(Value::as_table);
        if let Some(renames) = renames {
            let old_vars = section
                .get("vars")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut used = std::collections::HashSet::new();
            for (new, old) in renames {
                let old = old.as_str().ok_or("变量迁移来源须为字符串")?;
                if !vars.contains(new)
                    || !old_vars.iter().any(|v| v.as_str() == Some(old))
                    || !used.insert(old.to_ascii_uppercase())
                {
                    return Err("变量迁移来源无效或重复，请重新加载配置".into());
                }
            }
        }
        if let Some(profiles) = section.get_mut("profiles").and_then(Value::as_table_mut) {
            for (_, profile) in profiles.iter_mut() {
                let table = profile.as_table_mut().ok_or("Profile 须为表")?;
                let old = table.clone();
                let mut consumed = std::collections::HashSet::new();
                table.retain(|k, _| k == "name");
                for var in &vars {
                    let source_var = renames
                        .and_then(|r| r.get(var))
                        .and_then(Value::as_str)
                        .unwrap_or(var);
                    let matches: Vec<_> = old
                        .iter()
                        .filter(|(k, _)| *k != "name" && k.eq_ignore_ascii_case(source_var))
                        .collect();
                    if matches.len() > 1
                        || (!matches.is_empty()
                            && !consumed.insert(source_var.to_ascii_uppercase()))
                    {
                        return Err(format!("变量 {source_var} 存在大小写或迁移冲突"));
                    }
                    table.insert(
                        var.clone(),
                        matches
                            .first()
                            .map(|(_, v)| (*v).clone())
                            .unwrap_or(Value::String(String::new())),
                    );
                }
            }
        }
        section.insert(
            "label".into(),
            project
                .get("label")
                .cloned()
                .unwrap_or(Value::String(id.clone())),
        );
        section.insert(
            "vars".into(),
            Value::Array(vars.iter().cloned().map(Value::String).collect()),
        );
        if let Some(secrets) = project.get("secret_vars") {
            let entries = secrets.as_array().ok_or("secret_vars 须为数组")?;
            if entries
                .iter()
                .any(|v| v.as_str().is_none_or(|s| !vars.iter().any(|var| var == s)))
            {
                return Err("凭据变量必须包含在 vars 中".into());
            }
            section.insert("secret_vars".into(), secrets.clone());
        } else {
            section.remove("secret_vars");
        }
        sync_custom_profile_keys(&mut section, &vars);
        next.insert(id.clone(), Value::Table(section));
    }
    root_table.insert("env".into(), Value::Table(next));
    Ok(())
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
    Ok(())
}

fn serialize_fragment(table: Table) -> Result<String, String> {
    let v = Value::Table(table);
    toml::to_string_pretty(&v).map_err(|e| e.to_string())
}

/// 从完整配置提取分模块片段（供设置页 Raw/Editor 使用）
pub fn read_section(virtual_name: &str) -> Result<String, String> {
    if virtual_name == CONFIG_FILE_NAME {
        return read_full();
    }
    let root = read_full_value()?;
    let root_table = root.as_table().cloned().unwrap_or_default();

    let fragment = match virtual_name {
        "ec2.toml" => {
            let mut t = empty_table();
            if let Some(tenants) = root_table.get("tenants") {
                t.insert("tenants".to_string(), tenants.clone());
            }
            t
        }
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
        "network.toml" => {
            let mut t = empty_table();
            if let Some(network) = root_table.get("network") {
                t.insert("network".to_string(), network.clone());
            }
            t
        }
        "proxy.toml" => {
            let mut t = empty_table();
            if let Some(proxy) = root_table.get("proxy") {
                t.insert("proxy".to_string(), proxy.clone());
            }
            t
        }
        "env.toml" => {
            let mut t = empty_table();
            if let Some(env) = root_table.get("env") {
                t.insert("env".to_string(), env.clone());
            }
            t
        }
        "env-projects.toml" => env_projects_fragment(&root_table),
        "mirrors.toml" => {
            let mut t = empty_table();
            if let Some(mirrors) = root_table.get("mirrors") {
                t.insert("mirrors".to_string(), mirrors.clone());
            }
            t
        }
        "general.toml" => {
            let mut t = empty_table();
            if let Some(general) = root_table.get("general") {
                t.insert("general".to_string(), general.clone());
            }
            t
        }
        "llm.toml" => {
            let mut t = empty_table();
            if let Some(llm) = root_table.get("llm") {
                t.insert("llm".to_string(), llm.clone());
            }
            t
        }
        "image-gen.toml" => {
            let mut t = empty_table();
            if let Some(image_gen) = root_table.get("image_gen") {
                t.insert("image_gen".to_string(), image_gen.clone());
            }
            t
        }
        _ => return Err(format!("未知配置片段: {virtual_name}")),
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
        "ec2.toml" => {
            if let Some(tenants) = parsed_table.get("tenants") {
                root_table.insert("tenants".to_string(), tenants.clone());
            } else {
                root_table.remove("tenants");
            }
        }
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
        "network.toml" => {
            if let Some(network) = parsed_table.get("network") {
                root_table.insert("network".to_string(), network.clone());
            } else {
                root_table.remove("network");
            }
        }
        "proxy.toml" => {
            if let Some(proxy) = parsed_table.get("proxy") {
                root_table.insert("proxy".to_string(), proxy.clone());
            } else {
                root_table.remove("proxy");
            }
        }
        "env.toml" => {
            if let Some(env) = parsed_table.get("env") {
                root_table.insert("env".to_string(), env.clone());
            } else {
                root_table.remove("env");
            }
        }
        "env-projects.toml" => {
            let projects = parsed_table
                .get("projects")
                .and_then(|v| v.as_table())
                .cloned()
                .ok_or("环境变量项目片段必须包含 projects 表")?;
            merge_env_projects(root_table, &projects)?;
        }
        "mirrors.toml" => {
            if let Some(mirrors) = parsed_table.get("mirrors") {
                root_table.insert("mirrors".to_string(), mirrors.clone());
            } else {
                root_table.remove("mirrors");
            }
        }
        "general.toml" => {
            let general = parsed_table
                .get("general")
                .cloned()
                .unwrap_or(Value::Table(parsed_table));
            root_table.insert("general".to_string(), general);
        }
        "llm.toml" => {
            let llm = parsed_table
                .get("llm")
                .cloned()
                .unwrap_or(Value::Table(parsed_table));
            root_table.insert("llm".to_string(), llm);
        }
        "image-gen.toml" => {
            let image_gen = parsed_table
                .get("image_gen")
                .cloned()
                .unwrap_or(Value::Table(parsed_table));
            root_table.insert("image_gen".to_string(), image_gen);
        }
        _ => return Err(format!("未知配置片段: {virtual_name}")),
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
mcp_port = 12806
webstack_mirror_url = "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml"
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
    )
}

pub fn is_allowed_config_file(name: &str) -> bool {
    SECTION_VIRTUAL_FILES.contains(&name)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::secrets::TEST_SERIAL;
    use std::fs;
    use std::sync::MutexGuard;

    pub(crate) struct TestConfigDir {
        _serial: MutexGuard<'static, ()>,
        home: PathBuf,
    }

    impl TestConfigDir {
        pub(crate) fn new() -> Self {
            let serial = TEST_SERIAL.lock().expect("test serial lock");
            let home = std::env::temp_dir().join(format!(
                "lml-unified-config-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&home).unwrap();
            set_test_home(home.clone());
            Self {
                _serial: serial,
                home,
            }
        }
    }

    impl Drop for TestConfigDir {
        fn drop(&mut self) {
            clear_test_home();
            let _ = fs::remove_dir_all(&self.home);
        }
    }

    fn test_config_dir() -> PathBuf {
        effective_config_dir()
    }

    #[test]
    fn application_json_settings_migrate_once_and_keep_other_sections() {
        let _config = TestConfigDir::new();
        write_full("[extension]\nkeep = 'unchanged'\n").unwrap();
        let dir = test_config_dir();
        let fixtures = [
            (
                "network-proxy.json",
                serde_json::json!({"mode": "direct", "address": ""}),
            ),
            (
                "nlp-cache.json",
                serde_json::json!({"directory": dir.join("cache").to_string_lossy()}),
            ),
            ("project-sessions.json", serde_json::json!([])),
            (
                "development-sources.json",
                serde_json::json!({"schema": 1, "items": []}),
            ),
        ];
        for (name, value) in &fixtures {
            fs::write(dir.join(name), serde_json::to_vec(value).unwrap()).unwrap();
        }
        assert!(matches!(
            crate::commands::get_network_proxy().unwrap().mode,
            crate::commands::ProxyMode::Direct
        ));
        assert_eq!(
            crate::commands::nlp_cache_settings().unwrap().directory,
            dir.join("cache").to_string_lossy()
        );
        assert!(crate::project_session::list().unwrap().is_empty());
        assert!(crate::toolchain::workbench::custom_sources::list()
            .unwrap()
            .is_empty());
        let root = read_full_value().unwrap();
        assert_eq!(root["extension"]["keep"].as_str(), Some("unchanged"));
        for section in [
            "network_proxy",
            "nlp_cache",
            "project_sessions",
            "development_sources",
        ] {
            assert!(root.get(section).is_some());
            assert_eq!(root["config_migrations"][section].as_bool(), Some(true));
        }
        for (name, value) in &fixtures {
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&fs::read(dir.join(name)).unwrap())
                    .unwrap(),
                *value
            );
        }
        // A retained old file cannot replace the current section or resurrect a removed one.
        fs::write(dir.join("network-proxy.json"), "broken legacy JSON").unwrap();
        assert!(crate::commands::get_network_proxy().is_ok());
        update_config(|root| {
            root.as_table_mut().unwrap().remove("network_proxy");
            Ok(())
        })
        .unwrap();
        assert!(matches!(
            crate::commands::get_network_proxy().unwrap().mode,
            crate::commands::ProxyMode::System
        ));
    }

    #[test]
    fn settings_migration_rejects_invalid_input_and_rolls_back_failed_writes() {
        let _config = TestConfigDir::new();
        write_full("[extension]\nkeep = 'unchanged'\n").unwrap();
        let old = fs::read(config_path()).unwrap();
        let legacy = test_config_dir().join("network-proxy.json");
        fs::write(&legacy, r#"{"mode":"custom","address":"file:///invalid"}"#).unwrap();
        assert!(crate::commands::get_network_proxy().is_err());
        assert_eq!(fs::read(config_path()).unwrap(), old);
        fs::write(&legacy, "broken JSON").unwrap();
        assert!(crate::commands::get_network_proxy().is_err());
        assert_eq!(fs::read(config_path()).unwrap(), old);
        fs::write(&legacy, r#"{"mode":"direct","address":""}"#).unwrap();
        FAIL_FILE_WRITE.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(crate::commands::get_network_proxy().is_err());
        assert_eq!(fs::read(config_path()).unwrap(), old);
        assert!(legacy.is_file());
        assert!(crate::commands::get_network_proxy().is_ok());
    }

    #[test]
    fn redact_clears_toml_and_keeps_secrets_in_store() {
        let _t = TestConfigDir::new();
        let dir = test_config_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            config_path(),
            r#"[llm]
api_key = "sk-redact-test"
"#,
        )
        .unwrap();

        let mut root: Value = toml::from_str(
            r#"[llm]
api_key = "sk-redact-test"
"#,
        )
        .unwrap();
        crate::secrets::redact_root(&mut root).expect("redact");
        let pretty = toml::to_string_pretty(&root).unwrap();
        crate::unified_config::write_redacted_disk(&pretty).expect("write");

        let on_disk = fs::read_to_string(config_path()).unwrap();
        assert!(!on_disk.contains("sk-redact-test"), "toml: {on_disk}");

        let mut loaded: Value = toml::from_str(&on_disk).unwrap();
        crate::secrets::hydrate_root(&mut loaded).unwrap();
        assert_eq!(loaded["llm"]["api_key"].as_str().unwrap(), "sk-redact-test");
    }

    #[test]
    fn section_roundtrip_preserves_other_sections() {
        let _t = TestConfigDir::new();
        let dir = test_config_dir();
        fs::create_dir_all(&dir).unwrap();
        write_full(
            r#"[general]
close_behavior = "to_tray"

[llm]
model = "gpt-4"

[network.profiles.dhcp]
name = "DHCP"
mode = "dhcp"
dns = "auto"
"#,
        )
        .unwrap();

        write_section(
            "ec2.toml",
            r#"[tenants.t1.aws]
alias = "T1"
region = "us-east-1"
access_key_id = "k"
secret_access_key = "s"
"#,
        )
        .unwrap();

        let ec2 = read_section("ec2.toml").unwrap();
        assert!(ec2.contains("[tenants.t1"));

        let full = read_full().unwrap();
        assert!(full.contains("[general]"));
        assert!(full.contains("[llm]"));
        assert!(full.contains("[network.profiles.dhcp]"));
        assert!(full.contains("[tenants.t1"));
    }

    #[test]
    fn nav_section_read_write() {
        let _t = TestConfigDir::new();
        let dir = test_config_dir();
        fs::create_dir_all(&dir).unwrap();
        write_full("").unwrap();

        write_section(
            "nav.toml",
            r#"[[groups]]
name = "G1"
[[groups.links]]
label = "L1"
url = "https://example.com"
"#,
        )
        .unwrap();

        let nav_snippet = read_section("nav.toml").unwrap();
        assert!(
            nav_snippet.contains("groups") && nav_snippet.contains("G1"),
            "nav snippet: {nav_snippet}"
        );

        let full = read_full().unwrap();
        assert!(full.contains("[[nav.groups]]"));
    }

    #[test]
    fn invalid_toml_does_not_corrupt_existing_config() {
        let _t = TestConfigDir::new();
        let dir = test_config_dir();
        fs::create_dir_all(&dir).unwrap();
        write_full("[general]\nclose_behavior = \"to_tray\"\n").expect("seed config");

        let err = write_full("[general]\nclose_behavior = \n").unwrap_err();
        assert!(err.contains("TOML"), "expected parse error, got: {err}");

        let full = read_full().unwrap();
        assert!(
            full.contains("to_tray"),
            "original config should be preserved: {full}"
        );
        assert!(
            !full.contains(".tmp"),
            "temp file should not remain in config content"
        );
    }

    #[test]
    fn sequential_section_writes_merge_both_changes() {
        let _t = TestConfigDir::new();
        let dir = test_config_dir();
        fs::create_dir_all(&dir).unwrap();
        write_full("[general]\nclose_behavior = \"to_tray\"\n").expect("seed config");

        write_section(
            "network.toml",
            r#"[network.profiles.dhcp]
name = "DHCP"
mode = "dhcp"
dns = "auto"
"#,
        )
        .expect("write network");

        write_section(
            "llm.toml",
            r#"[llm]
model = "gpt-4"
"#,
        )
        .expect("write llm");

        let full = read_full().unwrap();
        assert!(full.contains("[general]"));
        assert!(full.contains("[network.profiles.dhcp]"));
        assert!(full.contains("[llm]"));
        assert!(full.contains("gpt-4"));
    }
    #[test]
    fn env_rename_preserves_profiles_active_and_credentials() {
        let _t = TestConfigDir::new();
        write_full(
            r#"
[env.rename_source]
vars = ["api_key", "host"]
secret_vars = ["api_key"]
active = "one"
[env.rename_source.profiles.one]
name = "One"
api_key = "test-rename-secret"
host = "localhost"
[env.rename_source.profiles.two]
api_key = "second-test-secret"
host = "remote"
"#,
        )
        .unwrap();
        write_section(
            "env-projects.toml",
            r#"
[projects.rename_target]
__source_id = "rename_source"
vars = ["NEW_KEY", "HOST"]
secret_vars = ["NEW_KEY"]
[projects.rename_target.__var_renames]
NEW_KEY = "api_key"
HOST = "host"
"#,
        )
        .unwrap();
        let root = read_full_value().unwrap();
        assert!(root["env"].get("rename_source").is_none());
        let project = &root["env"]["rename_target"];
        assert_eq!(project["active"].as_str(), Some("one"));
        assert_eq!(project["profiles"]["one"]["name"].as_str(), Some("One"));
        assert_eq!(
            project["profiles"]["one"]["NEW_KEY"].as_str(),
            Some("test-rename-secret")
        );
        assert_eq!(
            project["profiles"]["two"]["NEW_KEY"].as_str(),
            Some("second-test-secret")
        );
        assert_eq!(
            project["profiles"]["one"]["HOST"].as_str(),
            Some("localhost")
        );
        assert!(crate::secrets::get("env/rename_source/one/api_key").is_none());
        let disk = fs::read_to_string(config_path()).unwrap();
        assert!(!disk.contains("test-rename-secret"));
        assert!(!disk.contains("__source_id"));
        let definitions = read_section("env-projects.toml").unwrap();
        write_section("env-projects.toml", &definitions).unwrap();
        assert_eq!(read_full_value().unwrap(), root);
    }

    #[test]
    fn env_credential_ids_do_not_collide_and_legacy_keys_migrate() {
        let _t = TestConfigDir::new();
        crate::secrets::set("env/legacy/part/one/API_KEY", "legacy-test-value").unwrap();
        crate::secrets::set("env/legacy%2Fpart/one/API_KEY", "other-legacy-value").unwrap();
        fs::create_dir_all(test_config_dir()).unwrap();
        fs::write(
            config_path(),
            r#"
[env."legacy/part"]
vars = ["API_KEY"]
[env."legacy/part".profiles.one]
API_KEY = ""
[env."legacy%2Fpart"]
vars = ["API_KEY"]
[env."legacy%2Fpart".profiles.one]
API_KEY = ""
"#,
        )
        .unwrap();
        let mut old = read_full_value().unwrap();
        assert_eq!(
            old["env"]["legacy%2Fpart"]["profiles"]["one"]["API_KEY"].as_str(),
            Some("other-legacy-value")
        );
        assert_eq!(
            old["env"]["legacy/part"]["profiles"]["one"]["API_KEY"].as_str(),
            Some("legacy-test-value")
        );
        write_full_value(&mut old).unwrap();
        assert!(crate::secrets::get("env/legacy/part/one/API_KEY").is_none());
        assert_eq!(
            crate::secrets::get("env/legacy%252Fpart/one/API_KEY").as_deref(),
            Some("other-legacy-value")
        );
        assert_eq!(
            crate::secrets::get("env/legacy%2Fpart/one/API_KEY").as_deref(),
            Some("legacy-test-value")
        );
        write_full(
            r#"
[env."collision/a"]
vars = ["API_KEY"]
[env."collision/a".profiles.b]
API_KEY = "first-test"
[env.collision]
vars = ["API_KEY"]
[env.collision.profiles."a/b"]
API_KEY = "second-test"
[env."collision%2Fa"]
vars = ["API_KEY"]
[env."collision%2Fa".profiles.b]
API_KEY = ""
"#,
        )
        .unwrap();
        let mut loaded = read_full_value().unwrap();
        assert_eq!(
            loaded["env"]["collision%2Fa"]["profiles"]["b"]["API_KEY"].as_str(),
            Some("")
        );
        assert_eq!(
            loaded["env"]["collision/a"]["profiles"]["b"]["API_KEY"].as_str(),
            Some("first-test")
        );
        assert_eq!(
            loaded["env"]["collision"]["profiles"]["a/b"]["API_KEY"].as_str(),
            Some("second-test")
        );
        loaded["env"]["collision/a"]["profiles"]["b"]["API_KEY"] = Value::String(String::new());
        write_full_value(&mut loaded).unwrap();
        assert_eq!(
            read_full_value().unwrap()["env"]["collision"]["profiles"]["a/b"]["API_KEY"].as_str(),
            Some("second-test")
        );
    }

    #[test]
    fn full_save_can_repair_invalid_existing_toml() {
        let _t = TestConfigDir::new();
        fs::create_dir_all(test_config_dir()).unwrap();
        fs::write(config_path(), "[broken").unwrap();
        assert_eq!(read_full().unwrap(), "[broken");
        write_full("[general]\nclose_behavior = \"exit\"").unwrap();
        assert_eq!(
            read_full_value().unwrap()["general"]["close_behavior"].as_str(),
            Some("exit")
        );
        write_section(
            "env-projects.toml",
            "[projects.fresh]\n__source_id = \"\"\nvars = [\"HOST\"]\nsecret_vars = []",
        )
        .unwrap();
        assert_eq!(
            read_full_value().unwrap()["env"]["fresh"]["profiles"]["default"]["HOST"].as_str(),
            Some("")
        );
        write_section("env-projects.toml", "[projects]").unwrap();
        assert!(read_full_value().unwrap()["env"]
            .as_table()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn blank_env_secret_stays_blank_after_save_and_reload() {
        let _t = TestConfigDir::new();
        let content = r#"
[env.clear_test]
vars = ["API_KEY"]
secret_vars = ["API_KEY"]
[env.clear_test.profiles.one]
API_KEY = " test-clear-secret "
"#;
        write_full(content).unwrap();
        assert_eq!(
            read_full_value().unwrap()["env"]["clear_test"]["profiles"]["one"]["API_KEY"].as_str(),
            Some(" test-clear-secret ")
        );
        assert!(crate::secrets::get("env/clear_test/one/API_KEY").is_some());
        write_section("env.toml", &content.replace("test-clear-secret", "")).unwrap();
        assert!(crate::secrets::get("env/clear_test/one/API_KEY").is_none());
        assert_eq!(
            read_full_value().unwrap()["env"]["clear_test"]["profiles"]["one"]["API_KEY"].as_str(),
            Some("")
        );
    }

    #[test]
    fn explicit_empty_secrets_and_failed_write_preserve_values() {
        let _t = TestConfigDir::new();
        write_full(
            r#"
[env.rollback_test]
vars = ["API_KEY"]
secret_vars = ["API_KEY"]
[env.rollback_test.profiles.one]
API_KEY = "test-rollback-secret"
"#,
        )
        .unwrap();
        let original = read_full_value().unwrap();
        // A directory at the temporary-file path reliably makes the file write fail.
        FAIL_FILE_WRITE.store(true, std::sync::atomic::Ordering::SeqCst);
        let mut blank = original.clone();
        blank["env"]["rollback_test"]["profiles"]["one"]["API_KEY"] = Value::String(String::new());
        assert!(write_full_value(&mut blank).is_err());
        assert_eq!(read_full_value().unwrap(), original);

        write_section(
            "env-projects.toml",
            r#"
[projects.rollback_test]
vars = ["API_KEY"]
secret_vars = []
"#,
        )
        .unwrap();
        let loaded = read_full_value().unwrap();
        assert_eq!(
            loaded["env"]["rollback_test"]["profiles"]["one"]["API_KEY"].as_str(),
            Some("test-rollback-secret")
        );
        assert!(crate::secrets::get("env/rollback_test/one/API_KEY").is_none());
        let parsed =
            normalize_env_project("rollback_test", &loaded["env"]["rollback_test"]).unwrap();
        assert!(crate::env::project_secret_vars(&parsed).is_empty());
    }

    #[test]
    fn invalid_project_definitions_do_not_modify_existing_config() {
        let _t = TestConfigDir::new();
        write_full(
            "[env.valid]\nvars = [\"HOST\"]\n[env.valid.profiles.one]\nHOST = \"localhost\"",
        )
        .unwrap();
        let original = read_full_value().unwrap();
        for snippet in [
            "[projects.valid]\nvars = [\"\"]",
            "[projects.valid]\nvars = [\"HOST\", \"host\"]",
            "[wrong]\nvars = [\"HOST\"]",
        ] {
            assert!(write_section("env-projects.toml", snippet).is_err());
            assert_eq!(read_full_value().unwrap(), original);
        }
    }

    #[test]
    fn rollback_covers_every_credential_family() {
        let _t = TestConfigDir::new();
        write_full(
            r#"
[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
mcp_enabled = true
mcp_auth_token = "old-mcp"
[llm]
api_key = "old-llm"
[tenants.review.aws]
secret_access_key = "old-aws"
session_token = "old-session"
[image_gen.services.review]
api_key = "old-image"
"#,
        )
        .unwrap();
        let original = read_full_value().unwrap();
        let disk = fs::read(config_path()).unwrap();
        let changed = toml::to_string(&original).unwrap().replace("old-", "new-");
        FAIL_FILE_WRITE.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(write_full(&changed).is_err());
        assert_eq!(fs::read(config_path()).unwrap(), disk);
        assert_eq!(read_full_value().unwrap(), original);
        crate::secrets::fail_once("set", "image_gen/services/review/api_key");
        assert!(write_full(&changed).is_err());
        assert_eq!(read_full_value().unwrap(), original);
    }

    #[test]
    fn explicit_clear_and_auth_failure_are_distinct() {
        let _t = TestConfigDir::new();
        write_full("[llm]\nmodel = 'test'").unwrap();
        assert!(
            !crate::general_settings::load_general_settings_checked()
                .unwrap()
                .mcp_enabled
        );
        write_full(
            r#"
[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
mcp_enabled = true
mcp_auth_token = "review-token"
[llm]
api_key = "review-key"
"#,
        )
        .unwrap();
        crate::secrets::fail_once("get", "general/mcp_auth_token");
        assert!(crate::general_settings::load_general_settings_checked().is_err());
        crate::secrets::fail_once("get", "general/mcp_auth_token");
        assert!(!crate::general_settings::load_general_settings().mcp_enabled);
        crate::secrets::delete("general/mcp_auth_token").unwrap();
        assert!(crate::general_settings::load_general_settings_checked().is_err());
        assert!(!crate::general_settings::load_general_settings().mcp_enabled);
        crate::secrets::set("general/mcp_auth_token", "review-token").unwrap();
        let mut general = crate::general_settings::load_general_settings_checked().unwrap();
        general.mcp_auth_token = None;
        crate::general_settings::save_general_settings(&general).unwrap();
        assert!(crate::secrets::get_checked("general/mcp_auth_token")
            .unwrap()
            .is_none());
        assert!(crate::general_settings::load_general_settings_checked()
            .unwrap()
            .mcp_auth_token
            .is_none());
        write_section("llm.toml", "[llm]\napi_key = \"\"").unwrap();
        assert_eq!(
            read_full_value().unwrap()["llm"]["api_key"].as_str(),
            Some("")
        );
        assert!(crate::secrets::get_checked("llm/api_key")
            .unwrap()
            .is_none());
    }

    #[test]
    fn backup_roundtrip_includes_extensions_and_safety_snapshot() {
        let _t = TestConfigDir::new();
        write_full(
            r#"
[llm]
api_key = "backup-key"
[image_gen.services.backup]
api_key = "image-backup-key"
[mirrors]
enabled = true
[toolchain.python]
preferred_path = "C:/Python/python.exe"
[future_extension]
answer = 42
"#,
        )
        .unwrap();
        let original = read_full_value().unwrap();
        let path = _t.home.join("roundtrip.lml-backup");
        crate::backup::export_backup_to_path(&path, "review-password", &[]).unwrap();
        update_config(|root| {
            root["future_extension"]["answer"] = Value::Integer(99);
            Ok(())
        })
        .unwrap();
        let result = crate::backup::import_backup_from_path(
            &path,
            "review-password",
            crate::backup::ConfigBackupImportMode::Replace,
            &[],
        )
        .unwrap();
        assert_eq!(read_full_value().unwrap(), original);
        crate::backup::import_backup_from_path(
            Path::new(result.pre_import_backup.as_ref().unwrap()),
            "review-password",
            crate::backup::ConfigBackupImportMode::Replace,
            &[],
        )
        .unwrap();
        assert_eq!(
            read_full_value().unwrap()["future_extension"]["answer"].as_integer(),
            Some(99)
        );
        assert_eq!(
            read_full_value().unwrap()["image_gen"],
            original["image_gen"]
        );
    }

    #[test]
    fn concurrent_process_writer() {
        let Ok(home) = std::env::var("LML_REVIEW_TEST_HOME") else {
            return;
        };
        set_test_home(PathBuf::from(home));
        for _ in 0..12 {
            update_config(|root| {
                let count = root.get("count").and_then(Value::as_integer).unwrap_or(0);
                root.as_table_mut()
                    .unwrap()
                    .insert("count".into(), Value::Integer(count + 1));
                Ok(())
            })
            .unwrap();
        }
    }

    #[test]
    fn separate_processes_do_not_lose_updates() {
        let t = TestConfigDir::new();
        write_full("count = 0").unwrap();
        let workers: Vec<_> = (0..3)
            .map(|_| {
                let home = t.home.clone();
                std::thread::spawn(move || {
                    crate::process::run(
                        std::process::Command::new(std::env::current_exe().unwrap())
                            .args([
                                "--exact",
                                "unified_config::tests::concurrent_process_writer",
                            ])
                            .env("LML_REVIEW_TEST_HOME", home),
                        std::time::Duration::from_secs(30),
                    )
                    .unwrap()
                })
            })
            .collect();
        for worker in workers {
            assert!(worker.join().unwrap().status.success());
        }
        assert_eq!(read_full_value().unwrap()["count"].as_integer(), Some(36));
    }
}

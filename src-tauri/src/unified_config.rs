//! 统一配置文件 ~/.lml-tool/config.toml：整文件读写、分模块片段合并写入。

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use toml::value::Table;
use toml::Value;

use crate::env::{normalize_env_project, parse_env_projects};

/// 串行化 config.toml 写入，避免 GUI/CLI 并发 read-modify-write 损坏文件。
static WRITE_MUTEX: Mutex<()> = Mutex::new(());

pub const CONFIG_FILE_NAME: &str = "config.toml";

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

fn merge_env_projects(root_table: &mut Table, projects: &Table) {
    let env = root_table
        .entry("env".to_string())
        .or_insert_with(|| Value::Table(empty_table()));
    let Some(env_table) = env.as_table_mut() else {
        return;
    };

    let new_ids: std::collections::HashSet<String> = projects.keys().cloned().collect();
    env_table.retain(|k, v| new_ids.contains(k) || normalize_env_project(k, v).is_none());

    for (id, project_val) in projects {
        let Some(project) = project_val.as_table() else {
            continue;
        };
        let vars: Vec<String> = project
            .get("vars")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        if vars.is_empty() {
            continue;
        }

        let section = env_table
            .entry(id.clone())
            .or_insert_with(|| Value::Table(empty_table()));
        let Some(section_table) = section.as_table_mut() else {
            continue;
        };

        if let Some(label) = project.get("label") {
            section_table.insert("label".to_string(), label.clone());
        } else {
            section_table.insert("label".to_string(), Value::String(id.clone()));
        }
        section_table.insert(
            "vars".to_string(),
            Value::Array(vars.iter().cloned().map(Value::String).collect()),
        );
        if let Some(secret_vars) = project.get("secret_vars") {
            section_table.insert("secret_vars".to_string(), secret_vars.clone());
        } else {
            section_table.remove("secret_vars");
        }
        sync_custom_profile_keys(section_table, &vars);
    }
}

pub fn read_full_value() -> Result<Value, String> {
    let path = config_path();
    if !path.exists() {
        return Ok(Value::Table(empty_table()));
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if s.trim().is_empty() {
        return Ok(Value::Table(empty_table()));
    }
    let mut val: Value = toml::from_str(&s).map_err(|e| format!("解析 config.toml 失败: {e}"))?;
    crate::secrets::hydrate_root(&mut val);
    Ok(val)
}

pub fn read_full() -> Result<String, String> {
    let val = read_full_value()?;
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
    tmp_name.push(".tmp");
    path.with_file_name(tmp_name)
}

fn atomic_write_file(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp_path = tmp_path_for(path);
    std::fs::write(&tmp_path, content).map_err(|e| e.to_string())?;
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
    let _guard = WRITE_MUTEX
        .lock()
        .map_err(|_| "配置写入锁失败".to_string())?;
    if content.trim().is_empty() {
        return atomic_write_file(&config_path(), content);
    }
    let mut val: Value = toml::from_str(content).map_err(|e| format!("TOML 无效: {e}"))?;
    crate::secrets::redact_root(&mut val)?;
    let redacted = toml::to_string_pretty(&val).map_err(|e| e.to_string())?;
    atomic_write_file(&config_path(), &redacted)
}

/// 写入已 redact 的 config.toml 内容（不再二次 redact）。
#[allow(dead_code)] // used by tests; kept for redact-then-write without re-redact
pub fn write_redacted_disk(content: &str) -> Result<(), String> {
    let _guard = WRITE_MUTEX
        .lock()
        .map_err(|_| "配置写入锁失败".to_string())?;
    atomic_write_file(&config_path(), content)
}

pub fn write_full_value(root: &mut Value) -> Result<(), String> {
    let mut owned = root.clone();
    crate::secrets::redact_root(&mut owned)?;
    let s = toml::to_string_pretty(&owned).map_err(|e| e.to_string())?;
    let _guard = WRITE_MUTEX
        .lock()
        .map_err(|_| "配置写入锁失败".to_string())?;
    atomic_write_file(&config_path(), &s)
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

    let parsed: Value = toml::from_str(snippet).map_err(|e| format!("解析配置片段失败: {e}"))?;
    let parsed_table = parsed.as_table().cloned().unwrap_or_default();

    let mut root = read_full_value()?;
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
                .unwrap_or_default();
            merge_env_projects(root_table, &projects);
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

    write_full_value(&mut root)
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
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Mutex, MutexGuard};

    static TEST_SERIAL: Mutex<()> = Mutex::new(());

    struct TestConfigDir {
        _serial: MutexGuard<'static, ()>,
        home: PathBuf,
    }

    impl TestConfigDir {
        fn new() -> Self {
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
        crate::secrets::hydrate_root(&mut loaded);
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
}

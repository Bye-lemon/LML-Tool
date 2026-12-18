use super::*;
use crate::env::normalize_env_project;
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
    assert!(crate::toolchain::workbench::custom_sources::list()
        .unwrap()
        .is_empty());
    let root = read_full_value().unwrap();
    assert_eq!(root["extension"]["keep"].as_str(), Some("unchanged"));
    for section in ["network_proxy", "nlp_cache", "development_sources"] {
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
    let parsed = normalize_env_project("rollback_test", &loaded["env"]["rollback_test"]).unwrap();
    assert!(crate::env::project_secret_vars(&parsed).is_empty());
}

#[test]
fn invalid_project_definitions_do_not_modify_existing_config() {
    let _t = TestConfigDir::new();
    write_full("[env.valid]\nvars = [\"HOST\"]\n[env.valid.profiles.one]\nHOST = \"localhost\"")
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
    assert!(
        !crate::general_settings::load_general_settings_checked()
            .unwrap()
            .mcp_enabled
    );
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
fn disabled_mcp_with_missing_token_does_not_block_other_settings() {
    let _t = TestConfigDir::new();
    crate::secrets::delete("general/mcp_auth_token").unwrap();
    let dir = test_config_dir();
    fs::create_dir_all(&dir).unwrap();
    // Older saves could leave the auth-required flag set after the matching
    // credential was removed, even though the MCP server was already off.
    fs::write(
        config_path(),
        r#"[general]
close_behavior = "to_tray"
autostart_enabled = false
start_minimized = false
mcp_enabled = false
mcp_auth_required = true
mcp_auth_token = ""
[llm]
base_url = "https://api.deepseek.com"
api_key = "review-key"
model = "review-model"
"#,
    )
    .unwrap();

    let root = read_full_value().expect("disabled MCP must not block config reads");
    assert_eq!(root["general"]["mcp_enabled"].as_bool(), Some(false));
    assert_eq!(root["llm"]["model"].as_str(), Some("review-model"));
    let general = crate::general_settings::load_general_settings_checked().unwrap();
    assert!(!general.mcp_enabled);
    assert!(general.mcp_auth_token.as_deref().is_none_or(str::is_empty));

    // Saving any section rewrites the stale flag from the missing token.
    write_section("llm.toml", "[llm]\nmodel = \"review-model-2\"").unwrap();
    let repaired = fs::read_to_string(config_path()).unwrap();
    assert!(repaired.contains("mcp_auth_required = false"));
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

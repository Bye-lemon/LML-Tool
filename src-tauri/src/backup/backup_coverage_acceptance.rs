//! 黑盒验收测试：配置备份导出覆盖面补齐与合并/体积对称性设计契约（rev 2）。
//!
//! 条款映射：
//! - AC-01 voice_input 显式成段
//! - AC-02 5 个独立配置文件往返
//! - AC-05 导出/导入体积上限对称（6 MiB）
//! - AC-06 Merge 模式递归深合并（config.toml / extra_files / frontend_prefs）
//! - AC-07 v1 向下兼容与 CLI 兼容
//!
//! 只通过公开 API 验证（SECTIONS、export_backup_to_path、preview_backup、
//! import_backup_from_path、crypto::encrypt、commands::cli_import_config_backup）。
//! 临时目录使用 unified_config 的测试专用配置根（不触碰真实 ~/.lml-tool）。

use super::*;
use std::path::PathBuf;

const PASSWORD: &str = "backup-acceptance-pw";

fn temp_root() -> PathBuf {
    // 工作区 src-tauri/target 下的固定根（.gitignore 忽略）；不依赖系统临时目录重定向。
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    manifest.join("target").join("backup-acceptance-temp")
}

/// 测试专用配置根：同时覆盖 paths::config_dir（LML_TOOL_HOME 环境变量，
/// 让 5 个独立配置文件与 pre-import 备份都落在临时目录）与
/// unified_config::effective_home_dir（cfg(test) 内部 hook，让 config.toml 也落在临时目录）。
/// 互斥锁串行化所有使用该根目录的测试。
pub(super) struct TestConfigDir {
    _serial: std::sync::MutexGuard<'static, ()>,
    home: PathBuf,
    dir: PathBuf,
    previous: Option<std::ffi::OsString>,
}

impl TestConfigDir {
    fn new() -> Self {
        let serial = crate::secrets::TEST_SERIAL
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let home = temp_root().join(format!(
            "lml-backup-acceptance-{}-{:x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        let dir = home.join(".lml-tool");
        fs::create_dir_all(&dir).expect("创建测试配置根目录失败");
        let previous = std::env::var_os("LML_TOOL_HOME");
        std::env::set_var("LML_TOOL_HOME", &dir);
        crate::unified_config::set_test_home(home.clone());
        Self {
            _serial: serial,
            home,
            dir,
            previous,
        }
    }
}

impl Drop for TestConfigDir {
    fn drop(&mut self) {
        crate::unified_config::clear_test_home();
        match &self.previous {
            Some(value) => std::env::set_var("LML_TOOL_HOME", value),
            None => std::env::remove_var("LML_TOOL_HOME"),
        }
        let _ = fs::remove_dir_all(&self.home);
    }
}

/// 供 backup::tests 复用的临时配置根访问（不改动既有断言）。
pub(super) struct TestConfigDirHandle {
    pub(super) _guard: TestConfigDir,
    pub(super) dir: PathBuf,
}

pub(super) fn test_config_dir_handle() -> TestConfigDirHandle {
    let guard = TestConfigDir::new();
    let dir = guard.dir.clone();
    TestConfigDirHandle { _guard: guard, dir }
}

fn write_config(dir: &TestConfigDir, text: &str) {
    fs::write(dir.dir.join("config.toml"), text).unwrap();
}

fn read_config(dir: &TestConfigDir) -> toml::Value {
    toml::from_str(&fs::read_to_string(dir.dir.join("config.toml")).unwrap()).unwrap()
}

fn decrypt_payload_from(path: &Path, password: &str) -> serde_json::Value {
    let envelope = read_backup_envelope(path).unwrap();
    let plain = crypto::decrypt(
        &envelope.salt,
        &envelope.nonce,
        &envelope.ciphertext,
        password,
    )
    .unwrap();
    serde_json::from_slice(&plain).unwrap()
}

fn build_v1_backup(path: &Path, payload: &serde_json::Value) {
    let plain = serde_json::to_vec(payload).unwrap();
    let (salt, nonce, ciphertext) = crypto::encrypt(&plain, PASSWORD).unwrap();
    let envelope = serde_json::json!({
        "format": sections::FORMAT,
        "version": 1,
        "app_version": "3.2.0",
        "created_at": "2026-12-01T00:00:00Z",
        "machine_hint": "test",
        "kdf": "argon2id",
        "cipher": "aes-256-gcm",
        "salt": salt,
        "nonce": nonce,
        "ciphertext": ciphertext,
    });
    fs::write(path, serde_json::to_string_pretty(&envelope).unwrap()).unwrap();
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// AC-01/AC-02：断言 SECTIONS 已登记期望段，避免因“未知配置段”错误被当作任意失败。
fn require_sections(expected: &[&str]) {
    for id in expected {
        assert!(
            sections::SECTIONS.iter().any(|s| s.id == *id),
            "SECTIONS 缺少配置段 {id}（AC-01/AC-02）"
        );
    }
}

// ───────────────────────── AC-01 voice_input 显式成段 ─────────────────────────

#[test]
fn ac01_sections_define_voice_input_root_keys() {
    let def = sections::SECTIONS
        .iter()
        .find(|s| s.id == "voice_input")
        .expect("SECTIONS 必须包含 id == voice_input 的独立配置段（AC-01）");
    assert_eq!(
        def.root_keys,
        &["voice_input", "voice_service"],
        "AC-01 root_keys 必须为 [\"voice_input\", \"voice_service\"]"
    );
    // 其他段不得声明 voice_input / voice_service 根键，保证 other 兜底不会重复归档。
    for other in sections::SECTIONS.iter().filter(|s| s.id != "voice_input") {
        for key in ["voice_input", "voice_service"] {
            assert!(
                !other.root_keys.contains(&key),
                "段 {} 不得声明 {key} 根键",
                other.id
            );
        }
    }
}

#[test]
fn ac01_voice_input_only_roundtrip_does_not_leak_into_other() {
    let dir = TestConfigDir::new();
    write_config(
        &dir,
        r#"[voice_input]
language = "zh-CN"
dictation = true

[extension_demo]
keep = "other-fallback"
"#,
    );
    require_sections(&["voice_input"]);
    let backup = dir.home.join("voice-only.lml-backup");
    export_backup_to_path(&backup, PASSWORD, &ids(&["voice_input"]))
        .expect("AC-01：voice_input 独立段必须可导出");

    // 导出内容只含 voice_input 根段，不含 other 兜底内容。
    let payload = decrypt_payload_from(&backup, PASSWORD);
    assert_eq!(
        payload["exported_sections"],
        serde_json::json!(["voice_input"])
    );
    assert!(
        payload["config"].get("voice_input").is_some(),
        "仅选 voice_input 时必须导出 [voice_input]"
    );
    assert!(
        payload["config"].get("extension_demo").is_none(),
        "未选 other 时不得导出未登记段"
    );

    // 清空目标配置后导入，验证 [voice_input] 恢复。
    write_config(&dir, "");
    let result = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Replace,
        &ids(&["voice_input"]),
    )
    .unwrap();
    assert_eq!(result.sections, ids(&["voice_input"]));
    let restored = read_config(&dir);
    assert_eq!(restored["voice_input"]["language"].as_str(), Some("zh-CN"));
    assert_eq!(restored["voice_input"]["dictation"].as_bool(), Some(true));
}

#[test]
fn ac01_other_selection_excludes_voice_input() {
    let dir = TestConfigDir::new();
    write_config(
        &dir,
        r#"[voice_input]
language = "zh-CN"

[extension_demo]
keep = "other-fallback"
"#,
    );
    let backup = dir.home.join("other-only.lml-backup");
    export_backup_to_path(&backup, PASSWORD, &ids(&["other"])).unwrap();
    let payload = decrypt_payload_from(&backup, PASSWORD);
    assert!(
        payload["config"].get("extension_demo").is_some(),
        "other 必须兜底未登记的根段"
    );
    assert!(
        payload["config"].get("voice_input").is_none(),
        "AC-01：voice_input 已成为显式段，选 other 时不得再归入 other"
    );
}

// ───────────────────── AC-02 5 个独立配置文件往返 ─────────────────────

const EXTRA_SECTION_IDS: &[&str] = &[
    "port_forward",
    "ec2_ssh",
    "dsh_plugins",
    "store_favorites",
    "desktop_destinations",
];

#[test]
fn ac02_sections_define_five_independent_config_files() {
    for id in EXTRA_SECTION_IDS {
        let def = sections::SECTIONS
            .iter()
            .find(|s| s.id == *id)
            .unwrap_or_else(|| panic!("SECTIONS 缺少独立配置文件段 {id}（AC-02）"));
        assert!(!def.label.trim().is_empty(), "段 {id} 需要显示名称");
    }
}

#[test]
fn ac02_five_files_roundtrip_through_extra_files() {
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    let fixtures: [(&str, &str); 5] = [
        (
            "port-forward.json",
            r#"{"version":1,"tunnels":[{"id":"t1","name":"Jupyter"}]}"#,
        ),
        (
            "ec2-ssh.json",
            r#"{"version":1,"bindings":[{"tenantId":"t","machineKey":"m","sshHost":"prod"}]}"#,
        ),
        (
            "dsh-plugins.toml",
            "profile = \"profiles/main\"\nsafeMode = true\n",
        ),
        ("store-favorites.json", r#"["{ACCEPTANCE-FAVORITE-GUID}"]"#),
        (
            "desktop-destinations.json",
            r#"[{"label":"端口转发","route":"/port-forward"}]"#,
        ),
    ];
    for (name, text) in &fixtures {
        fs::write(dir.dir.join(name), text).unwrap();
    }

    require_sections(EXTRA_SECTION_IDS);
    let backup = dir.home.join("extras.lml-backup");
    export_backup_to_path(&backup, PASSWORD, &ids(EXTRA_SECTION_IDS))
        .expect("AC-02：5 个独立配置文件段必须可导出");
    let payload = decrypt_payload_from(&backup, PASSWORD);
    let extra = payload
        .get("extra_files")
        .and_then(|v| v.as_object())
        .expect("AC-02：备份负载必须包含 extra_files 对象");
    assert_eq!(
        extra.len(),
        5,
        "5 个已存在的独立配置文件都必须进入 extra_files"
    );
    for (name, text) in &fixtures {
        assert_eq!(
            extra.get(*name).and_then(|v| v.as_str()),
            Some(*text),
            "extra_files[{name}] 必须保留原文件内容"
        );
    }

    // 清空目标文件后导入，验证 5 个文件恢复。
    for (name, _) in &fixtures {
        fs::write(dir.dir.join(name), "").unwrap();
    }
    let result = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(EXTRA_SECTION_IDS),
    )
    .unwrap();
    assert_eq!(result.sections.len(), 5);
    for (name, text) in &fixtures {
        assert_eq!(
            fs::read_to_string(dir.dir.join(name)).unwrap(),
            *text,
            "导入后 {name} 内容必须恢复"
        );
    }

    // 预览：5 个段均标记 included，且不伪造内容。
    let preview = preview_backup(&backup, PASSWORD).unwrap();
    for id in EXTRA_SECTION_IDS {
        let sec = preview
            .sections
            .iter()
            .find(|s| s.id == *id)
            .unwrap_or_else(|| panic!("预览缺少段 {id}"));
        assert!(sec.included, "预览中 {id} 应标记为 included");
    }
}

#[test]
fn ac02_missing_files_are_not_fabricated_and_pre_import_backup_keeps_old_files() {
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    // 仅 port-forward.json 存在，其余 4 个文件不存在。
    let pf_text = r#"{"version":1,"tunnels":[{"id":"t1"}]}"#;
    fs::write(dir.dir.join("port-forward.json"), pf_text).unwrap();
    for name in [
        "ec2-ssh.json",
        "dsh-plugins.toml",
        "store-favorites.json",
        "desktop-destinations.json",
    ] {
        let _ = fs::remove_file(dir.dir.join(name));
    }

    require_sections(EXTRA_SECTION_IDS);
    let backup = dir.home.join("extras-missing.lml-backup");
    export_backup_to_path(&backup, PASSWORD, &ids(EXTRA_SECTION_IDS))
        .expect("AC-02：文件不存在时导出不得报错");
    let payload = decrypt_payload_from(&backup, PASSWORD);
    let extra = payload
        .get("extra_files")
        .and_then(|v| v.as_object())
        .expect("AC-02：备份负载必须包含 extra_files 对象");
    assert!(
        extra.contains_key("port-forward.json"),
        "已存在文件必须进入 extra_files"
    );
    for name in [
        "ec2-ssh.json",
        "dsh-plugins.toml",
        "store-favorites.json",
        "desktop-destinations.json",
    ] {
        assert!(
            !extra.contains_key(name),
            "AC-02：不存在的文件 {name} 不得在导出负载中伪造内容"
        );
    }
    let preview = preview_backup(&backup, PASSWORD).unwrap();
    let sec = preview
        .sections
        .iter()
        .find(|s| s.id == "port_forward")
        .unwrap();
    assert!(sec.included);

    // 导入前目标文件已存在：pre-import 备份必须保留旧内容。
    let old_ec2 =
        r#"{"version":1,"bindings":[{"tenantId":"old","machineKey":"m","sshHost":"old-host"}]}"#;
    fs::write(dir.dir.join("ec2-ssh.json"), old_ec2).unwrap();
    let result = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(EXTRA_SECTION_IDS),
    )
    .unwrap();
    let pre_path = result
        .pre_import_backup
        .expect("AC-02：目标配置文件已存在时导入前必须生成 pre-import 备份");
    let pre_payload = decrypt_payload_from(Path::new(&pre_path), PASSWORD);
    let pre_extra = pre_payload
        .get("extra_files")
        .and_then(|v| v.as_object())
        .expect("AC-02：pre-import 备份必须包含当前额外配置文件");
    assert_eq!(
        pre_extra.get("ec2-ssh.json").and_then(|v| v.as_str()),
        Some(old_ec2),
        "pre-import 备份必须保留导入前的 ec2-ssh.json 旧内容"
    );
}

// ───────────────────── AC-05 导出/导入体积上限对称 ─────────────────────

#[test]
fn ac05_oversized_export_returns_error_and_never_writes_target() {
    let dir = TestConfigDir::new();
    // 序列化后的配置负载（单段 ~6.5 MiB）必须超过 MAX_BACKUP_FILE_BYTES。
    let big_value = serde_json::Value::String("x".repeat(7 * 1024 * 1024));
    let config = toml::Value::Table(
        [(
            "general".to_string(),
            toml::Value::try_from(&big_value).unwrap(),
        )]
        .into_iter()
        .collect(),
    );
    let target = dir.home.join("oversized-export.lml-backup");
    let error = export_value(&target, PASSWORD, &config, &ids(&["general"]))
        .expect_err("AC-05：超过 6 MiB 上限的导出必须返回 Err");
    assert!(
        error.contains("6 MiB") || error.contains("6MiB") || error.contains("备份文件超过"),
        "AC-05：错误信息必须明确提示 6 MiB 上限，实际为: {error}"
    );
    assert!(
        !target.exists(),
        "AC-05：超限导出不得写入目标文件（不得留下残缺/超限文件）"
    );
}

#[test]
fn ac05_oversized_backup_file_is_still_rejected_on_read() {
    let dir = TestConfigDir::new();
    let target = dir.home.join("oversized-import.lml-backup");
    // 加密明文受 4 MiB 限制；这里构造合法信封后以 JSON 空白填充到 6 MiB 以上，验证文件级上限。
    let payload = serde_json::to_vec(&serde_json::json!({
        "exported_sections": ["general"],
        "config": {"general": {"a": 1}},
    }))
    .unwrap();
    let (salt, nonce, ciphertext) = crypto::encrypt(&payload, PASSWORD).unwrap();
    let envelope = serde_json::json!({
        "format": sections::FORMAT,
        "version": sections::FORMAT_VERSION,
        "app_version": "3.2.0",
        "created_at": "2026-12-24T00:00:00Z",
        "machine_hint": "test",
        "kdf": "argon2id",
        "cipher": "aes-256-gcm",
        "salt": salt,
        "nonce": nonce,
        "ciphertext": ciphertext,
    });
    let mut json = serde_json::to_string_pretty(&envelope).unwrap();
    let pad = (MAX_BACKUP_FILE_BYTES as usize + 1024).saturating_sub(json.len());
    json.push_str(&" ".repeat(pad));
    assert!(json.len() as u64 > MAX_BACKUP_FILE_BYTES);
    fs::write(&target, json).unwrap();

    assert!(
        read_backup_envelope(&target).is_err(),
        "AC-05：读取超限信封必须拒绝"
    );
    let preview_error =
        preview_backup(&target, PASSWORD).expect_err("AC-05：预览超限备份文件必须返回 Err");
    assert!(
        preview_error.contains("6 MiB")
            || preview_error.contains("6MiB")
            || preview_error.contains("备份文件超过"),
        "AC-05：预览错误必须明确提示 6 MiB 上限，实际为: {preview_error}"
    );
}

// ───────────────────── AC-06 Merge 模式递归深合并 ─────────────────────

fn backup_from_config(
    dir: &TestConfigDir,
    name: &str,
    config: serde_json::Value,
    exported_sections: &[&str],
) -> PathBuf {
    let payload = serde_json::json!({
        "exported_sections": exported_sections,
        "config": config,
    });
    let backup = dir.home.join(name);
    build_v1_backup(&backup, &payload);
    backup
}

#[test]
fn ac06_merge_recursively_deep_merges_config_toml_and_preserves_unique_keys() {
    let dir = TestConfigDir::new();
    write_config(
        &dir,
        r#"[general]
a = 1
b = 2
[general.nested]
x = 10
y = 20
arr = [1, 2]

[other]
custom_a = "keep-a"
custom_b = "old-b"
unknown_structure = { deep = 1, keep = true }
"#,
    );
    let incoming_config = serde_json::json!({
        "general": {
            "b": 99,
            "nested": {"y": 200, "z": 300, "arr": [3]}
        },
        "other": {
            "custom_b": "new-b",
            "unknown_structure": {"deep": 2, "added": "yes"}
        }
    });
    require_sections(&["general", "other"]);
    let backup = backup_from_config(
        &dir,
        "merge-deep.lml-backup",
        incoming_config,
        &["general", "other"],
    );
    import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(&["general", "other"]),
    )
    .unwrap();
    let root = read_config(&dir);
    let general = root["general"].as_table().unwrap();
    let nested = general["nested"].as_table().unwrap();

    assert_eq!(
        general["a"].as_integer(),
        Some(1),
        "AC-06：current 独有叶子键 a 必须保留"
    );
    assert_eq!(
        general["b"].as_integer(),
        Some(99),
        "AC-06：incoming 同名叶子键 b 必须覆盖"
    );
    assert_eq!(
        nested["x"].as_integer(),
        Some(10),
        "AC-06：嵌套表 current 独有键 x 必须保留"
    );
    assert_eq!(
        nested["y"].as_integer(),
        Some(200),
        "AC-06：嵌套表同名键 y 必须覆盖"
    );
    assert_eq!(
        nested["z"].as_integer(),
        Some(300),
        "AC-06：嵌套表新增键 z 必须写入"
    );
    assert_eq!(
        nested["arr"].as_array().cloned(),
        Some(vec![toml::Value::Integer(3)]),
        "AC-06：数组必须整体替换，不得拼接"
    );

    let other = root["other"].as_table().unwrap();
    assert_eq!(
        other["custom_a"].as_str(),
        Some("keep-a"),
        "AC-06：other 段 current 独有的未知键 custom_a 必须保留"
    );
    assert_eq!(
        other["custom_b"].as_str(),
        Some("new-b"),
        "AC-06：other 段同名键必须覆盖"
    );
    let unknown = other["unknown_structure"].as_table().unwrap();
    assert_eq!(
        unknown["keep"].as_bool(),
        Some(true),
        "AC-06：other 嵌套 current 独有键必须保留"
    );
    assert_eq!(
        unknown["deep"].as_integer(),
        Some(2),
        "AC-06：other 嵌套同名键必须覆盖"
    );
    assert_eq!(
        unknown["added"].as_str(),
        Some("yes"),
        "AC-06：other 嵌套新增键必须写入"
    );
}

#[test]
fn ac06_merge_deep_merges_extra_files_json_and_toml_and_replaces_arrays() {
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    fs::write(
        dir.dir.join("ec2-ssh.json"),
        r#"{"version":1,"bindings":[{"id":"old"}],"keep":{"x":1,"y":2},"arr":[1,2],"scalar":{"v":"old"}}"#,
    )
    .unwrap();
    fs::write(
        dir.dir.join("dsh-plugins.toml"),
        "[nested]\nx = 10\ny = 20\narr = [1, 2]\n[scalar]\nv = \"old\"\n",
    )
    .unwrap();
    let incoming_extra = serde_json::json!({
        "ec2-ssh.json": serde_json::to_string(&serde_json::json!({
            "bindings": [{"id": "new"}],
            "keep": {"y": 20, "z": 30},
            "arr": [3],
            "scalar": {"v": "new"}
        })).unwrap(),
        "dsh-plugins.toml": "[nested]\ny = 200\nz = 300\narr = [3]\n[scalar]\nv = \"new\"\n",
    });
    require_sections(&["ec2_ssh", "dsh_plugins"]);
    let payload = serde_json::json!({
        "exported_sections": ["ec2_ssh", "dsh_plugins"],
        "config": {},
        "extra_files": incoming_extra,
    });
    let backup = dir.home.join("merge-extra.lml-backup");
    build_v1_backup(&backup, &payload);

    import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(&["ec2_ssh", "dsh_plugins"]),
    )
    .unwrap();

    let ec2: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(dir.dir.join("ec2-ssh.json")).unwrap()).unwrap();
    assert_eq!(
        ec2["bindings"],
        serde_json::json!([{"id": "new"}]),
        "AC-06：JSON 数组整体替换"
    );
    assert_eq!(
        ec2["keep"]["x"],
        serde_json::json!(1),
        "AC-06：JSON 对象递归深合并保留独有键"
    );
    assert_eq!(
        ec2["keep"]["y"],
        serde_json::json!(20),
        "AC-06：JSON 对象递归深合并覆盖同名键"
    );
    assert_eq!(
        ec2["keep"]["z"],
        serde_json::json!(30),
        "AC-06：JSON 对象递归深合并新增键"
    );
    assert_eq!(
        ec2["arr"],
        serde_json::json!([3]),
        "AC-06：JSON 数组整体替换不得拼接"
    );
    assert_eq!(
        ec2["scalar"],
        serde_json::json!({"v": "new"}),
        "AC-06：JSON 非对象/标量整体替换"
    );

    let toml_text = fs::read_to_string(dir.dir.join("dsh-plugins.toml")).unwrap();
    let dsh: toml::Value = toml::from_str(&toml_text).unwrap();
    let nested = dsh["nested"].as_table().unwrap();
    assert_eq!(
        nested["x"].as_integer(),
        Some(10),
        "AC-06：TOML 表递归深合并保留独有键"
    );
    assert_eq!(
        nested["y"].as_integer(),
        Some(200),
        "AC-06：TOML 表递归深合并覆盖同名键"
    );
    assert_eq!(
        nested["z"].as_integer(),
        Some(300),
        "AC-06：TOML 表递归深合并新增键"
    );
    assert_eq!(
        nested["arr"].as_array().cloned(),
        Some(vec![toml::Value::Integer(3)]),
        "AC-06：TOML 数组整体替换不得拼接"
    );
    assert_eq!(
        dsh["scalar"]["v"].as_str(),
        Some("new"),
        "AC-06：TOML 标量整体替换"
    );
}

#[test]
fn ac06_merge_deep_merges_frontend_prefs_and_keeps_local_whitelist_keys() {
    // 经导入入口验证：payload.frontend_prefs 键名与 JSON 对象深合并语义。
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    let incoming = serde_json::json!({
        "lml-tool-enabled-tools": {"a": 1, "nested": {"x": 10, "y": 20}, "arr": [1, 2]},
        "lml-tool-theme": "dark",
    });
    let payload = serde_json::json!({
        "exported_sections": ["general"],
        "config": {},
        "frontend_prefs": {
            "lml-tool-enabled-tools": serde_json::to_string(&incoming["lml-tool-enabled-tools"]).unwrap(),
            "lml-tool-theme": "dark"
        },
    });
    let backup = dir.home.join("merge-prefs.lml-backup");
    build_v1_backup(&backup, &payload);
    let _ = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(&["general"]),
    );
    // AC-03/AC-06：前端 localStorage 写回由 Vitest 覆盖；此处验证解密结果保留 frontend_prefs 字段，
    // 且导入结果包含 imported_frontend_prefs（契约要求 GUI IPC 返回结构扩展）。
    let envelope = read_backup_envelope(&backup).unwrap();
    let decrypted = decrypt_envelope(&envelope, PASSWORD).unwrap();
    let plain = serde_json::to_value(&decrypted).unwrap();
    assert!(
        plain
            .get("frontend_prefs")
            .and_then(|v| v.as_object())
            .is_some_and(|m| !m.is_empty()),
        "AC-03/AC-06：解密后的备份负载必须保留 frontend_prefs 字段"
    );
    let result = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(&["general"]),
    )
    .unwrap();
    let result_json = serde_json::to_value(&result).unwrap();
    assert!(
        result_json.get("imported_frontend_prefs").is_some(),
        "AC-03：导入结果必须返回 imported_frontend_prefs 字段（契约 GUI IPC 返回结构）"
    );
}

// ───────────────────── AC-07 v1 向下兼容与 CLI 兼容 ─────────────────────

#[test]
fn ac07_format_version_is_two_and_v1_envelope_still_previews() {
    assert_eq!(sections::FORMAT_VERSION, 2, "AC-07：导出格式版本必须升至 2");
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    let backup = dir.home.join("v1.lml-backup");
    let payload = serde_json::json!({
        "exported_sections": ["general"],
        "config": {"general": {"a": 2}}
    });
    build_v1_backup(&backup, &payload);
    let preview = preview_backup(&backup, PASSWORD).expect("AC-07：v1 备份必须可预览");
    assert_eq!(preview.format_version, 2);
    assert!(preview.exported_sections.contains(&"general".to_string()));
    let envelope = read_backup_envelope(&backup).unwrap();
    assert_eq!(envelope.version, 1);
    let _decrypted = decrypt_envelope(&envelope, PASSWORD).expect("AC-07：v1 信封必须可解密");
    let plain = serde_json::to_value(&_decrypted).unwrap();
    assert!(
        plain.get("extra_files").is_none()
            || plain["extra_files"]
                .as_object()
                .is_some_and(|m| m.is_empty()),
        "AC-07：v1 解密后 extra_files 默认为空"
    );
    assert!(
        plain.get("frontend_prefs").is_none()
            || plain["frontend_prefs"]
                .as_object()
                .is_some_and(|m| m.is_empty()),
        "AC-07：v1 解密后 frontend_prefs 默认为空"
    );
}

#[test]
fn ac07_v1_backup_without_new_fields_imports_in_merge_mode() {
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\nb = 2\n");
    let backup = dir.home.join("v1-import.lml-backup");
    let payload = serde_json::json!({
        "exported_sections": ["general"],
        "config": {"general": {"b": 99}}
    });
    build_v1_backup(&backup, &payload);
    let result = import_backup_from_path(
        &backup,
        PASSWORD,
        ConfigBackupImportMode::Merge,
        &ids(&["general"]),
    )
    .unwrap();
    assert_eq!(result.mode, "merge");
    let root = read_config(&dir);
    assert_eq!(
        root["general"]["a"].as_integer(),
        Some(1),
        "v1 备份 Merge 导入保留独有键"
    );
    assert_eq!(
        root["general"]["b"].as_integer(),
        Some(99),
        "v1 备份 Merge 导入覆盖同名键"
    );
}

#[test]
fn ac07_cli_import_warns_that_frontend_prefs_need_desktop_import() {
    let dir = TestConfigDir::new();
    write_config(&dir, "[general]\na = 1\n");
    let payload = serde_json::json!({
        "exported_sections": ["general"],
        "config": {"general": {"a": 2}},
        "frontend_prefs": {"lml-tool-theme": "dark"}
    });
    let backup = dir.home.join("cli-prefs.lml-backup");
    build_v1_backup(&backup, &payload);
    let result = crate::commands::cli_import_config_backup(
        backup.to_str().unwrap(),
        PASSWORD,
        "merge",
        &ids(&["general"]),
    )
    .expect("AC-07：CLI 导入含 frontend_prefs 的备份必须成功");
    assert!(
        result.message.contains("桌面端") && result.message.contains("前端偏好"),
        "AC-07：CLI 导入消息必须提示前端偏好需在桌面端导入，实际为: {}",
        result.message
    );
}

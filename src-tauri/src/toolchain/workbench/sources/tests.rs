use super::formats::configured_file_value;
use super::*;

#[test]
fn uv_pyproject_reads_nested_tables_without_inline_toml_reparse() {
    let path = Path::new("pyproject.toml");
    for body in [
            "[tool.uv]\nindex-url = 'https://example.com/simple'",
            "[[tool.uv.index]]\nurl = 'https://ignored.example/simple'\n[[tool.uv.index]]\nurl = 'https://example.com/simple'\ndefault = true",
        ] {
            assert_eq!(configured_file_value("uv", path, body).unwrap().as_deref(), Some("https://example.com/simple"));
        }
    assert_eq!(
        configured_file_value("uv", path, "[project]\nname = 'demo'").unwrap(),
        None
    );
    assert!(configured_file_value("uv", path, "[tool.uv").is_err());
    assert_eq!(
        configured_file_value(
            "uv",
            Path::new("uv.toml"),
            "index-url = 'https://example.com/simple'"
        )
        .unwrap()
        .as_deref(),
        Some("https://example.com/simple")
    );
}
#[test]
fn file_change_backs_up_exact_content_and_refuses_concurrent_edits() {
    let directory = std::env::temp_dir().join(format!("lml-workbench-config-{}", token()));
    std::fs::create_dir_all(&directory).unwrap();
    let target = directory.join(".npmrc");
    let backup_file = directory.join("backup.json");
    let original = "# keep\nregistry=https://old.example/\n//host/:_authToken=private\n";
    std::fs::write(&target, original).unwrap();
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: "npm".into(),
            target: target.display().to_string(),
            created_at_ms: 1,
            restored: false,
        },
        scope: "file".into(),
        before: Some(original.into()),
        after: Some(rewrite("npm", original, "https://new.example/").unwrap()),
    };
    persist_change(&backup, &backup_file).unwrap();
    let stored: Backup = serde_json::from_slice(&std::fs::read(&backup_file).unwrap()).unwrap();
    assert_eq!(stored.before.as_deref(), Some(original));
    assert_eq!(
        std::fs::read_to_string(&target).unwrap(),
        backup.after.clone().unwrap()
    );
    std::fs::write(&target, "registry=https://user-edit.example/\n").unwrap();
    assert!(persist_change(&backup, &backup_file)
        .unwrap_err()
        .contains("变化"));
    assert!(std::fs::read_to_string(&target)
        .unwrap()
        .contains("user-edit"));
    std::fs::remove_file(&target).unwrap();
    std::fs::remove_file(&backup_file).unwrap();
    std::fs::remove_dir(&directory).unwrap();
}
#[test]
fn layered_preview_rejects_empty_duplicate_or_unknown_layers_before_touching_files() {
    let value = "https://registry.npmjs.org/".to_string();
    assert!(preview_config_layers("npm".into(), vec![], value.clone())
        .unwrap_err()
        .contains("至少一个"));
    assert!(preview_config_layers(
        "npm".into(),
        vec!["file".into(), "file".into()],
        value.clone()
    )
    .unwrap_err()
    .contains("重复"));
    assert!(
        preview_config_layers("npm".into(), vec!["both".into()], value.clone())
            .unwrap_err()
            .contains("用户配置文件")
    );
    assert!(preview_config("npm".into(), "both".into(), value)
        .unwrap_err()
        .contains("按层预览"));
}
#[test]
fn rollback_layer_writes_the_original_value_back_and_is_idempotent() {
    let directory = std::env::temp_dir().join(format!("lml-workbench-layers-{}", token()));
    std::fs::create_dir_all(&directory).unwrap();
    let target = directory.join(".npmrc");
    let original = "registry=https://old.example/\n";
    std::fs::write(&target, original).unwrap();
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: "npm".into(),
            target: target.display().to_string(),
            created_at_ms: 1,
            restored: false,
        },
        scope: "file".into(),
        before: Some(original.into()),
        after: Some("registry=https://new.example/\n".into()),
    };
    persist_change(&backup, &directory.join("applied.json")).unwrap();
    rollback_layer_to(&backup, &directory).unwrap();
    assert_eq!(std::fs::read_to_string(&target).unwrap(), original);
    rollback_layer_to(&backup, &directory).unwrap();
    assert_eq!(std::fs::read_to_string(&target).unwrap(), original);
    assert_eq!(restore_applied("写入失败", &[]), "写入失败");
    let _ = std::fs::remove_dir_all(&directory);
}
#[test]
fn backup_failure_keeps_configuration_unchanged() {
    let directory = std::env::temp_dir().join(format!("lml-workbench-backup-{}", token()));
    std::fs::create_dir_all(&directory).unwrap();
    let target = directory.join("config");
    std::fs::write(&target, "before").unwrap();
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: "npm".into(),
            target: target.display().to_string(),
            created_at_ms: 1,
            restored: false,
        },
        scope: "file".into(),
        before: Some("before".into()),
        after: Some("after".into()),
    };
    assert!(persist_change(&backup, &target.join("impossible.json"))
        .unwrap_err()
        .contains("备份失败"));
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "before");
    std::fs::remove_file(&target).unwrap();
    std::fs::remove_dir(&directory).unwrap();
}
#[test]
fn ini_rewrite_preserves_other_sections_and_handles_spaces_and_duplicates() {
    let body =
        "; token stays\r\n[global]\r\nindex-url = old\r\n[install]\r\nindex-url = private\r\n";
    let new = rewrite("pip", body, "https://pypi.org/simple/").unwrap();
    assert!(new.contains("[install]\r\nindex-url = private"));
    assert_eq!(
        configured_value("pip", &new).unwrap().as_deref(),
        Some("https://pypi.org/simple/")
    );
    let npm = rewrite(
        "npm",
        "registry = one\nregistry=two\n//host/:_authToken=secret\n",
        "https://registry.npmjs.org/",
    )
    .unwrap();
    assert!(npm.contains("_authToken=secret"));
    assert!(!npm.contains("two"));
}
#[test]
fn toml_modifications_preserve_comments_and_reject_external_cargo_replacements() {
    let updated = rewrite(
        "bun",
        "# keep\n[install]\ncache = true\n",
        "https://registry.npmjs.org/",
    )
    .unwrap();
    assert!(updated.contains("# keep"));
    assert!(updated.contains("cache = true"));
    assert!(rewrite(
        "cargo",
        "[source.crates-io]\nreplace-with = 'corporate'\n",
        "sparse+https://mirror.example/"
    )
    .is_err());
    assert!(rewrite(
        "bun",
        "[install]\nregistry = { url='https://private', token='secret' }",
        "https://public.example/"
    )
    .is_err());
    let uv = rewrite(
        "uv",
        "# keep\n[[index]]\nname='private'\nurl='https://private'\n",
        "https://pypi.org/simple/",
    )
    .unwrap();
    assert!(uv.contains("private"));
    assert_eq!(
        configured_value("uv", &uv).unwrap().as_deref(),
        Some("https://pypi.org/simple/")
    );
}
#[test]
fn network_targets_cannot_carry_credentials_or_non_http_schemes() {
    for value in [
        "file:///C:/Windows",
        "https://user:secret@example.com",
        "https://example.com/?token=secret",
        "https://example.com/#secret",
    ] {
        assert!(validated_url(value).is_err());
    }
    assert!(validated_url("https://registry.npmjs.org/-/ping").is_ok());
    assert!(backup_path("../../other").is_err());
    assert!(apply_config("fabricated-plan".into()).is_err());
}

#[test]
fn nvm_settings_rewrite_keeps_other_keys_and_refuses_env_layer() {
    let original = "root: C:/nvm\r\npath: C:/nvm/nodejs\r\narch: 64\r\nproxy: none\r\nnode_mirror: https://npmmirror.com/mirrors/node\r\nnpm_mirror: https://registry.npmmirror.com/\r\n";
    assert_eq!(
        configured_value("nvm", original).unwrap().as_deref(),
        Some("https://npmmirror.com/mirrors/node")
    );
    assert_eq!(configured_value("nvm", "root: C:/nvm\n").unwrap(), None);
    let updated = rewrite(
        "nvm",
        original,
        "https://mirrors.tuna.tsinghua.edu.cn/nodejs-release",
    )
    .unwrap();
    assert!(updated.contains("root: C:/nvm"));
    assert!(updated.contains("proxy: none"));
    assert!(updated.contains("npm_mirror: https://registry.npmmirror.com/"));
    assert!(updated.contains("\r\n"));
    assert_eq!(
        configured_value("nvm", &updated).unwrap().as_deref(),
        Some("https://mirrors.tuna.tsinghua.edu.cn/nodejs-release")
    );
    let appended = rewrite("nvm", "root: C:/nvm\n", "https://nodejs.org/dist").unwrap();
    assert!(appended.contains("node_mirror: https://nodejs.org/dist"));
    assert!(preview_config_layers(
        "nvm".into(),
        vec!["env".into()],
        "https://nodejs.org/dist".into()
    )
    .unwrap_err()
    .contains("环境变量"));
}

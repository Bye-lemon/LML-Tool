//! Composite changes use preflight snapshots; all tests use injected in-memory steps.
use serde::{Deserialize, Serialize};
#[path = "system_write_lock.rs"]
mod system_write_lock;
pub(crate) use system_write_lock::SYSTEM_WRITE_LOCK;
#[path = "environment_scene_state.rs"]
pub mod state;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Scene {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub environment: Vec<EnvSelection>,
    #[serde(default)]
    pub mirrors: Vec<MirrorSelection>,
    pub proxy: Option<ProxySelection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup_script: Option<SetupScriptSelection>,
    pub network: Option<NetworkSelection>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct MirrorSelection {
    pub source: String,
    pub scope: String,
    pub value: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct EnvSelection {
    pub manager: String,
    pub profile_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProxySelection {
    pub enabled: bool,
    pub server_profile_id: String,
    pub bypass_profile_ids: Vec<String>,
    pub bypass_local: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SetupScriptSelection {
    pub enabled: bool,
    #[serde(default)]
    pub url: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct NetworkSelection {
    pub profile_id: String,
    pub interface: String,
}
/// 写入层按集合理解：`both` 表示同一地址同时写入配置文件与用户环境变量。
pub(crate) fn wants_env(scope: &str) -> bool {
    matches!(scope, "env" | "both")
}
pub(crate) fn wants_file(scope: &str) -> bool {
    matches!(scope, "file" | "both")
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Scenes {
    #[serde(default)]
    pub scenes: Vec<Scene>,
    #[serde(default)]
    pub approvals: std::collections::BTreeMap<String, String>,
}

pub fn validate(scene: &Scene) -> Result<(), String> {
    if scene.id.is_empty()
        || scene.id.len() > 80
        || !scene
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("场景标识无效".into());
    }
    if scene.name.trim().is_empty() || scene.name.chars().count() > 80 {
        return Err("场景名称须为 1–80 个字符".into());
    }
    if scene.environment.len() > 32 {
        return Err("一个场景最多包含 32 个环境项目".into());
    }
    if scene.environment.is_empty()
        && scene.mirrors.is_empty()
        && scene.proxy.is_none()
        && scene.setup_script.is_none()
        && scene.network.is_none()
    {
        return Err("请选择至少一项变更".into());
    }
    let mut seen = std::collections::HashSet::new();
    for item in &scene.environment {
        if item.manager.is_empty() || item.profile_id.is_empty() || !seen.insert(&item.manager) {
            return Err("环境项目重复或未选择 Profile".into());
        }
    }
    if scene.mirrors.len() > 7 {
        return Err("一个模式最多配置七类软件源".into());
    }
    let mut sources = std::collections::HashSet::new();
    for mirror in &scene.mirrors {
        if !sources.insert(&mirror.source)
            || !["env", "file", "both"].contains(&mirror.scope.as_str())
        {
            return Err("软件源重复或写入层无效".into());
        }
        if wants_file(&mirror.scope) && ["rustup", "go"].contains(&mirror.source.as_str()) {
            return Err("Rust 工具链与 Go 模块源只能写用户环境变量".into());
        }
        crate::toolchain::workbench::sources::validate_source_value(&mirror.source, &mirror.value)?;
    }
    if let Some(proxy) = &scene.proxy {
        if proxy.enabled && proxy.server_profile_id.is_empty() {
            return Err("启用手动代理需要选择服务器".into());
        }
    }
    if let Some(script) = &scene.setup_script {
        if script.enabled {
            crate::proxy::validate_setup_script_url(&script.url)?;
        }
    }
    if scene
        .network
        .as_ref()
        .is_some_and(|n| n.profile_id.is_empty() || n.interface.trim().is_empty())
    {
        return Err("网络变更需要 Profile 和目标网卡".into());
    }
    Ok(())
}

pub(crate) fn merge_mirror_changes(
    changes: &mut Vec<(String, Option<String>)>,
    mirrors: &[MirrorSelection],
) -> Result<(), String> {
    for mirror in mirrors {
        let name = crate::toolchain::workbench::sources::scene_env_name(&mirror.source)?;
        let value = crate::toolchain::workbench::sources::validate_source_value(
            &mirror.source,
            &mirror.value,
        )?;
        if changes.iter().any(|(key, configured)| {
            key.eq_ignore_ascii_case(name)
                && configured
                    .as_ref()
                    .is_some_and(|configured| configured != &value)
        }) {
            return Err(format!(
                "环境变量 Profile 与软件源 {} 同时设置了不同的 {name}，请只保留一个目标",
                mirror.source
            ));
        }
        if wants_env(&mirror.scope) {
            changes.retain(|(key, _)| !key.eq_ignore_ascii_case(name));
            changes.push((name.into(), Some(value)));
        }
    }
    Ok(())
}
pub(crate) fn target_fingerprint(targets: &[String]) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    Ok(format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            serde_json::to_vec(targets).map_err(|e| e.to_string())?
        ))
    ))
}
pub(crate) fn is_approved(scene: &Scene, fingerprint: &str, saved: &Scenes) -> bool {
    saved.scenes.iter().any(|item| item == scene)
        && saved
            .approvals
            .get(&scene.id)
            .is_some_and(|value| value == fingerprint)
}

pub fn load() -> Result<Scenes, String> {
    let root = crate::unified_config::read_full_value()?;
    root.get("environment_scenes")
        .cloned()
        .map(|v| v.try_into().map_err(|e| format!("场景配置无效：{e}")))
        .unwrap_or_else(|| Ok(Scenes::default()))
}
pub fn save(scene: Scene) -> Result<(), String> {
    validate(&scene)?;
    crate::unified_config::update_config(|root| {
        let table = root.as_table_mut().ok_or("配置根节点无效")?;
        let mut data: Scenes = table
            .get("environment_scenes")
            .cloned()
            .map(|v| v.try_into())
            .transpose()
            .map_err(|e| e.to_string())?
            .unwrap_or_default();
        data.approvals.remove(&scene.id);
        if let Some(existing) = data.scenes.iter_mut().find(|s| s.id == scene.id) {
            *existing = scene;
        } else {
            if data.scenes.len() >= 64 {
                return Err("最多保存 64 个场景".into());
            }
            data.scenes.push(scene);
        }
        table.insert(
            "environment_scenes".into(),
            toml::Value::try_from(data).map_err(|e| e.to_string())?,
        );
        Ok(())
    })
}
pub fn remove(id: &str) -> Result<(), String> {
    crate::unified_config::update_config(|root| {
        let table = root.as_table_mut().ok_or("配置根节点无效")?;
        let mut data: Scenes = table
            .get("environment_scenes")
            .cloned()
            .map(|v| v.try_into())
            .transpose()
            .map_err(|e| e.to_string())?
            .unwrap_or_default();
        data.scenes.retain(|s| s.id != id);
        data.approvals.remove(id);
        table.insert(
            "environment_scenes".into(),
            toml::Value::try_from(data).map_err(|e| e.to_string())?,
        );
        Ok(())
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StepResult {
    pub label: String,
    pub status: String,
    pub message: String,
}

pub fn remember_approval(scene: &Scene, fingerprint: &str) -> Result<(), String> {
    crate::unified_config::update_config(|root| {
        let table = root.as_table_mut().ok_or("配置根节点无效")?;
        let mut data: Scenes = table
            .get("environment_scenes")
            .cloned()
            .ok_or("请先保存模式配置")?
            .try_into()
            .map_err(|e: toml::de::Error| e.to_string())?;
        if !data.scenes.iter().any(|saved| saved == scene) {
            return Err("模式配置已变化，一键授权未保存，请重新确认".into());
        }
        data.approvals.insert(scene.id.clone(), fingerprint.into());
        table.insert(
            "environment_scenes".into(),
            toml::Value::try_from(data).map_err(|e| e.to_string())?,
        );
        Ok(())
    })
}
#[derive(Debug, Serialize)]
pub struct SceneResult {
    pub success: bool,
    pub steps: Vec<StepResult>,
    pub warning: Option<String>,
}
pub trait SceneExecutor {
    fn apply(&mut self, index: usize) -> Result<String, String>;
    /// None: this step owns its recovery and the apply error carries its outcome.
    fn restore(&mut self, index: usize) -> Option<Result<(), String>>;
}
pub fn execute(backend: &mut impl SceneExecutor, labels: &[String]) -> SceneResult {
    let mut steps: Vec<_> = labels
        .iter()
        .map(|label| StepResult {
            label: label.clone(),
            status: "not_run".into(),
            message: "未执行".into(),
        })
        .collect();
    for index in 0..steps.len() {
        match backend.apply(index) {
            Ok(message) => {
                steps[index].status = "applied".into();
                steps[index].message = message;
            }
            Err(error) => {
                steps[index].status = "failed".into();
                steps[index].message = error;
                for previous in (0..=index).rev() {
                    if let Some(outcome) = backend.restore(previous) {
                        match outcome {
                            Ok(()) => {
                                steps[previous].status = "restored".into();
                                steps[previous].message.push_str("；已读回确认恢复原值");
                            }
                            Err(error) => {
                                steps[previous].status = "restore_failed".into();
                                steps[previous]
                                    .message
                                    .push_str(&format!("；恢复未完成：{error}"));
                            }
                        }
                    }
                }
                return SceneResult {
                    success: false,
                    steps,
                    warning: None,
                };
            }
        }
    }
    SceneResult {
        success: true,
        steps,
        warning: None,
    }
}

#[cfg(windows)]
#[path = "environment_scenes_windows.rs"]
pub mod native;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pac_mode_save_reads_back_address_and_resets_only_its_approval() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        crate::unified_config::write_full("[extension]\nkeep = true\n").unwrap();
        let mut scene = Scene {
            id: "pac-only".into(),
            name: "脚本模式".into(),
            setup_script: Some(SetupScriptSelection {
                enabled: true,
                url: "https://proxy.example/one".into(),
            }),
            ..Default::default()
        };
        save(scene.clone()).unwrap();
        assert_eq!(load().unwrap().scenes, [scene.clone()]);
        remember_approval(&scene, "first-address").unwrap();
        scene.setup_script.as_mut().unwrap().url = "https://proxy.example/two".into();
        save(scene.clone()).unwrap();
        let saved = load().unwrap();
        assert_eq!(saved.scenes, [scene.clone()]);
        assert!(!is_approved(&scene, "first-address", &saved));
        assert_eq!(
            crate::unified_config::read_full_value().unwrap()["extension"]["keep"].as_bool(),
            Some(true)
        );
    }
    #[test]
    fn pac_only_modes_validate_and_legacy_modes_preserve_their_serialized_shape() {
        let legacy = r#"{"id":"old","name":"旧模式","environment":[],"mirrors":[],"proxy":null,"network":null}"#;
        let old: Scene = serde_json::from_str(legacy).unwrap();
        assert!(old.setup_script.is_none());
        assert_eq!(serde_json::to_string(&old).unwrap(), legacy);
        let mut scene = old.clone();
        scene.setup_script = Some(SetupScriptSelection {
            enabled: true,
            url: "https://proxy.example/config".into(),
        });
        assert!(validate(&scene).is_ok());
        let saved = Scenes {
            scenes: vec![scene.clone()],
            ..Default::default()
        };
        let encoded = toml::to_string(&saved).unwrap();
        assert_eq!(
            toml::from_str::<Scenes>(&encoded).unwrap().scenes,
            [scene.clone()]
        );
        scene.setup_script.as_mut().unwrap().url.clear();
        assert!(validate(&scene).is_err());
        scene.setup_script.as_mut().unwrap().enabled = false;
        assert!(validate(&scene).is_ok());
        assert_ne!(
            target_fingerprint(&[serde_json::to_string(&old).unwrap()]).unwrap(),
            target_fingerprint(&[serde_json::to_string(&scene).unwrap()]).unwrap()
        );
    }
    #[test]
    fn mirrors_only_modes_are_valid_but_duplicates_and_invalid_layers_are_rejected() {
        let mut scene = Scene {
            id: "workbench-home".into(),
            name: "居家模式".into(),
            mirrors: vec![MirrorSelection {
                source: "npm".into(),
                scope: "file".into(),
                value: "https://registry.npmjs.org/".into(),
            }],
            ..Default::default()
        };
        assert!(validate(&scene).is_ok());
        scene.mirrors.push(scene.mirrors[0].clone());
        assert!(validate(&scene).is_err());
        scene.mirrors.pop();
        scene.mirrors[0].source = "go".into();
        assert!(validate(&scene).is_err());
    }
    #[test]
    fn both_layers_share_one_value_and_reject_file_only_sources() {
        assert!(wants_env("both") && wants_file("both"));
        assert!(wants_env("env") && !wants_file("env"));
        assert!(wants_file("file") && !wants_env("file"));
        let mirrors = vec![MirrorSelection {
            source: "npm".into(),
            scope: "both".into(),
            value: "https://registry.npmjs.org/".into(),
        }];
        let mut changes = vec![("NPM_CONFIG_REGISTRY".into(), None)];
        merge_mirror_changes(&mut changes, &mirrors).unwrap();
        assert_eq!(
            changes,
            [(
                "NPM_CONFIG_REGISTRY".into(),
                Some("https://registry.npmjs.org/".into())
            )]
        );
        let scene = Scene {
            id: "both-go".into(),
            name: "含 Go".into(),
            mirrors: vec![MirrorSelection {
                source: "go".into(),
                scope: "both".into(),
                value: "https://goproxy.example/".into(),
            }],
            ..Default::default()
        };
        assert!(validate(&scene).unwrap_err().contains("只能写用户环境变量"));
    }
    #[test]
    fn rejects_conflicting_env_and_mirror_targets_without_writes() {
        let mirrors = vec![MirrorSelection {
            source: "npm".into(),
            scope: "env".into(),
            value: "https://registry.npmjs.org/".into(),
        }];
        let mut changes = vec![(
            "npm_config_registry".into(),
            Some("https://different.example/".into()),
        )];
        assert!(merge_mirror_changes(&mut changes, &mirrors)
            .unwrap_err()
            .contains("不同"));
        let mut clear_override = vec![("NPM_CONFIG_REGISTRY".into(), None)];
        merge_mirror_changes(&mut clear_override, &mirrors).unwrap();
        assert_eq!(
            clear_override,
            [(
                "NPM_CONFIG_REGISTRY".into(),
                Some("https://registry.npmjs.org/".into())
            )]
        );
    }
    #[test]
    fn approval_is_invalidated_by_resolved_profile_changes_and_does_not_store_secrets() {
        let scene = Scene {
            id: "workbench-work".into(),
            name: "工作模式".into(),
            ..Default::default()
        };
        let fingerprint =
            target_fingerprint(&["API_KEY=private-test-value".into(), "proxy=one".into()]).unwrap();
        let saved = Scenes {
            scenes: vec![scene.clone()],
            approvals: [(scene.id.clone(), fingerprint.clone())].into(),
        };
        assert!(is_approved(&scene, &fingerprint, &saved));
        assert!(!is_approved(
            &scene,
            &target_fingerprint(&["API_KEY=changed".into(), "proxy=one".into()]).unwrap(),
            &saved
        ));
        assert!(!toml::to_string(&saved)
            .unwrap()
            .contains("private-test-value"));
    }
    #[test]
    fn saving_a_mode_clears_only_its_approval_and_preserves_other_config() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        crate::unified_config::write_full("[extension]\nkeep = true\n").unwrap();
        let scene = Scene {
            id: "workbench-home".into(),
            name: "居家模式".into(),
            mirrors: vec![MirrorSelection {
                source: "npm".into(),
                scope: "env".into(),
                value: "https://registry.npmjs.org/".into(),
            }],
            ..Default::default()
        };
        save(scene.clone()).unwrap();
        remember_approval(&scene, "approved-targets").unwrap();
        assert!(is_approved(&scene, "approved-targets", &load().unwrap()));
        save(scene.clone()).unwrap();
        assert!(!is_approved(&scene, "approved-targets", &load().unwrap()));
        assert_eq!(
            crate::unified_config::read_full_value().unwrap()["extension"]["keep"].as_bool(),
            Some(true)
        );
    }
    struct Fake {
        events: Vec<String>,
        fail: Option<usize>,
        fail_restore: bool,
    }
    impl SceneExecutor for Fake {
        fn apply(&mut self, index: usize) -> Result<String, String> {
            self.events.push(format!("apply{index}"));
            if self.fail == Some(index) {
                Err("injected write failure".into())
            } else {
                Ok("applied".into())
            }
        }
        fn restore(&mut self, index: usize) -> Option<Result<(), String>> {
            self.events.push(format!("restore{index}"));
            Some(if self.fail_restore {
                Err("injected rollback failure".into())
            } else {
                Ok(())
            })
        }
    }
    #[test]
    fn failure_restores_failed_and_completed_steps_in_reverse_and_skips_later_steps() {
        let mut fake = Fake {
            events: vec![],
            fail: Some(1),
            fail_restore: false,
        };
        let result = execute(&mut fake, &["env".into(), "proxy".into(), "network".into()]);
        assert!(!result.success);
        assert_eq!(fake.events, ["apply0", "apply1", "restore1", "restore0"]);
        assert_eq!(result.steps[2].status, "not_run");
        assert_eq!(result.steps[0].status, "restored");
    }
    #[test]
    fn rollback_failure_is_explicit_and_does_not_stop_other_restore_attempts() {
        let mut fake = Fake {
            events: vec![],
            fail: Some(1),
            fail_restore: true,
        };
        let result = execute(&mut fake, &["env".into(), "proxy".into()]);
        assert!(result.steps.iter().all(|s| s.status == "restore_failed"));
        assert_eq!(fake.events.len(), 4);
    }
    #[test]
    fn successful_steps_never_rollback() {
        let mut fake = Fake {
            events: vec![],
            fail: None,
            fail_restore: false,
        };
        assert!(execute(&mut fake, &["env".into()]).success);
        assert_eq!(fake.events, ["apply0"]);
    }
    #[test]
    fn validates_scene_without_system_access() {
        let mut scene = Scene {
            id: "test".into(),
            name: "Mock".into(),
            ..Default::default()
        };
        assert!(validate(&scene).is_err());
        scene.environment.push(EnvSelection {
            manager: "test".into(),
            profile_id: "mock".into(),
        });
        assert!(validate(&scene).is_ok());
        scene.environment.push(scene.environment[0].clone());
        assert!(validate(&scene).is_err());
    }

    #[test]
    fn toml_roundtrip_preserves_optional_steps_and_stores_profile_references() {
        let scene = Scene {
            id: "mock".into(),
            name: "公司网络".into(),
            environment: vec![EnvSelection {
                manager: "sdk".into(),
                profile_id: "work".into(),
            }],
            proxy: Some(ProxySelection {
                enabled: false,
                server_profile_id: String::new(),
                bypass_profile_ids: vec![],
                bypass_local: false,
            }),
            network: None,
            setup_script: None,
            mirrors: vec![],
        };
        let data = Scenes {
            scenes: vec![scene.clone()],
            ..Default::default()
        };
        let encoded = toml::to_string(&data).unwrap();
        let decoded: Scenes = toml::from_str(&encoded).unwrap();
        assert_eq!(decoded.scenes, [scene]);
        assert!(!encoded.contains("secret_access_key"));
        assert!(!encoded.contains("snapshot"));
    }
}

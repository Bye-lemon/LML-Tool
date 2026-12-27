//! Composite changes use preflight snapshots; all tests use injected in-memory steps.
use serde::{Deserialize, Serialize};
#[path = "system_write_lock.rs"]
mod system_write_lock;
pub(crate) use system_write_lock::SYSTEM_WRITE_LOCK;
#[path = "environment_scene_state.rs"]
pub mod state;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename = "EnvironmentScene")]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub models: Option<ModelsSelection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub triggers: Vec<WifiTrigger>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct ModelsSelection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub llm_service_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_gen_service_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice_llm_service_id: Option<String>,
}

impl ModelsSelection {
    pub fn is_empty(&self) -> bool {
        self.llm_service_id
            .as_deref()
            .is_none_or(|s| s.trim().is_empty())
            && self
                .image_gen_service_id
                .as_deref()
                .is_none_or(|s| s.trim().is_empty())
            && self
                .voice_llm_service_id
                .as_deref()
                .is_none_or(|s| s.trim().is_empty())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct WifiTrigger {
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub operator: SsidOperator,
    #[serde(default)]
    pub ssids: Vec<String>,
}
fn default_true() -> bool {
    true
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SsidOperator {
    Equals,
    NotEquals,
    In,
    NotIn,
}
impl WifiTrigger {
    /// 只判断连上的 WiFi 名称；断开不是触发源。
    pub fn matches(&self, ssid: &str) -> bool {
        if !self.enabled || ssid.is_empty() {
            return false;
        }
        let listed = self.ssids.iter().any(|item| item == ssid);
        match self.operator {
            SsidOperator::Equals | SsidOperator::In => listed,
            SsidOperator::NotEquals | SsidOperator::NotIn => !listed,
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum MirrorScope {
    Env,
    File,
    Both,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct MirrorSelection {
    pub source: String,
    pub scope: MirrorScope,
    pub value: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct EnvSelection {
    pub manager: String,
    pub profile_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct ProxySelection {
    pub enabled: bool,
    pub server_profile_id: String,
    pub bypass_profile_ids: Vec<String>,
    pub bypass_local: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sync_env: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct SetupScriptSelection {
    pub enabled: bool,
    #[serde(default)]
    pub url: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct NetworkSelection {
    pub profile_id: String,
    pub interface: String,
}
/// 写入层按集合理解：`both` 表示同一地址同时写入配置文件与用户环境变量。
pub(crate) fn wants_env(scope: MirrorScope) -> bool {
    matches!(scope, MirrorScope::Env | MirrorScope::Both)
}
pub(crate) fn wants_file(scope: MirrorScope) -> bool {
    matches!(scope, MirrorScope::File | MirrorScope::Both)
}

#[derive(Clone, Default, Serialize, Deserialize, specta::Type)]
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
        && scene.models.as_ref().is_none_or(ModelsSelection::is_empty)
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
        if !sources.insert(&mirror.source) {
            return Err("软件源重复或写入层无效".into());
        }
        if wants_file(mirror.scope) && ["rustup", "go"].contains(&mirror.source.as_str()) {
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
    if let Some(models) = &scene.models {
        for (label, value) in [
            ("模型服务（LLM）", &models.llm_service_id),
            ("图像生成服务", &models.image_gen_service_id),
            ("语音服务", &models.voice_llm_service_id),
        ] {
            if let Some(id) = value {
                if id.is_empty()
                    || id.trim() != id
                    || id.chars().count() > 80
                    || id.chars().any(char::is_control)
                {
                    return Err(format!("{label} 的服务 ID 无效"));
                }
            }
        }
    }
    validate_wifi_triggers(&scene.triggers)?;
    Ok(())
}
fn validate_wifi_triggers(triggers: &[WifiTrigger]) -> Result<(), String> {
    if triggers.len() > 16 {
        return Err("一个情景最多包含 16 个 WiFi 触发器".into());
    }
    for (index, trigger) in triggers.iter().enumerate() {
        let position = index + 1;
        if trigger.ssids.is_empty() {
            return Err(format!("第 {position} 个 WiFi 触发器还没有填写 SSID"));
        }
        if matches!(
            trigger.operator,
            SsidOperator::Equals | SsidOperator::NotEquals
        ) && trigger.ssids.len() != 1
        {
            return Err(format!(
                "第 {position} 个 WiFi 触发器的「等于/不等于」只能填写一个 SSID"
            ));
        }
        if trigger.ssids.len() > 32 {
            return Err(format!("第 {position} 个 WiFi 触发器最多填写 32 个 SSID"));
        }
        let mut seen = std::collections::HashSet::new();
        for ssid in &trigger.ssids {
            if ssid.is_empty() || ssid.len() > 32 {
                return Err(format!(
                    "第 {position} 个 WiFi 触发器的 SSID 须为 1–32 字节"
                ));
            }
            if ssid.trim() != ssid || ssid.chars().any(char::is_control) {
                return Err(format!(
                    "第 {position} 个 WiFi 触发器的 SSID 不能包含控制字符或首尾空白"
                ));
            }
            if !seen.insert(ssid.as_str()) {
                return Err(format!("第 {position} 个 WiFi 触发器的 SSID 重复：{ssid}"));
            }
        }
    }
    Ok(())
}
/// 一次 WiFi 连接只处理一个情景；调用方据此判断是否出现同时命中。
pub fn matching_scenes<'a>(scenes: &'a [Scene], ssid: &str) -> Vec<&'a Scene> {
    scenes
        .iter()
        .filter(|scene| scene.triggers.iter().any(|trigger| trigger.matches(ssid)))
        .collect()
}

const PROXY_ENV_KEYS: [&str; 4] = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];
const LOCAL_BYPASS_ENTRIES: [&str; 3] = ["localhost", "127.0.0.1", "::1"];

/// 代理环境变量派生：sync_env 关闭时不产生任何变更；启用手动代理时写入代理地址与
/// NO_PROXY，关闭手动代理时清空 4 个变量。
pub(crate) fn proxy_env_changes(
    selection: &ProxySelection,
    server: &str,
    bypass_patterns: &[String],
) -> Vec<(String, Option<String>)> {
    if !selection.sync_env {
        return Vec::new();
    }
    if !selection.enabled {
        return PROXY_ENV_KEYS
            .iter()
            .map(|name| ((*name).to_string(), None))
            .collect();
    }
    let trimmed = server.trim();
    let server_url = if has_ascii_scheme_prefix(trimmed) {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let mut entries: Vec<String> = Vec::new();
    for pattern in bypass_patterns {
        for part in pattern.split(';') {
            push_bypass_entry(part, &mut entries);
        }
    }
    if selection.bypass_local {
        push_bypass_entry("<local>", &mut entries);
    }
    let mut changes = Vec::with_capacity(4);
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
        changes.push((name.to_string(), Some(server_url.clone())));
    }
    // 结果为空时仍产生 ("NO_PROXY", None) 删除项，避免用户级 NO_PROXY 残留污染直连。
    let no_proxy = if entries.is_empty() {
        None
    } else {
        Some(entries.join(","))
    };
    changes.push(("NO_PROXY".to_string(), no_proxy));
    changes
}

/// 仅当 `://` 之前的首段符合 RFC 3986 scheme 时才视为协议前缀：首字节为 ASCII 字母，
/// 其余字节为 ASCII 字母、数字或 `+ - .`。中段含 `://` 的地址不算协议前缀，会补 `http://`。
fn has_ascii_scheme_prefix(value: &str) -> bool {
    let Some((scheme, _)) = value.split_once("://") else {
        return false;
    };
    let mut bytes = scheme.bytes();
    match bytes.next() {
        Some(first) if first.is_ascii_alphabetic() => {}
        _ => return false,
    }
    bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'-' | b'.'))
}

fn push_bypass_entry(candidate: &str, entries: &mut Vec<String>) {
    let candidate = candidate.trim();
    if candidate.is_empty() {
        return;
    }
    if candidate.eq_ignore_ascii_case("<local>") {
        for local in LOCAL_BYPASS_ENTRIES {
            if !entries.iter().any(|item| item.eq_ignore_ascii_case(local)) {
                entries.push(local.to_string());
            }
        }
        return;
    }
    if !entries
        .iter()
        .any(|item| item.eq_ignore_ascii_case(candidate))
    {
        entries.push(candidate.to_string());
    }
}

/// 将代理派生变更合并进既有环境变更列表：同名同值去重；同名不同值（含 Some 与 None）
/// 报错并点明冲突变量名，且不写入派生值。
pub(crate) fn merge_proxy_env_changes(
    changes: &mut Vec<(String, Option<String>)>,
    proxy_changes: &[(String, Option<String>)],
) -> Result<(), String> {
    let mut accepted: Vec<(String, Option<String>)> = Vec::with_capacity(proxy_changes.len());
    for (name, value) in proxy_changes {
        if let Some((key, existing)) = changes
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
        {
            if existing != value {
                return Err(format!(
                    "环境变量 {key} 与代理步骤「同步到环境变量」的目标值不同，请取消勾选「同步到环境变量」或移除重复的环境变量配置"
                ));
            }
        } else {
            accepted.push((name.clone(), value.clone()));
        }
    }
    // 校验全部通过后再写入，冲突时不留下部分派生值。
    changes.extend(accepted);
    Ok(())
}

/// 预览文本脱敏：含身份信息（@）的值替换为占位文本；实际写入与指纹仍保留原值。
pub(crate) fn redact_proxy_env_value(value: &str) -> &str {
    if value.contains('@') {
        "[含身份信息的值已隐藏]"
    } else {
        value
    }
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
        if wants_env(mirror.scope) {
            // 地址变量与它需要的信任声明一起进同一个环境变更集合，两者不能分头写。
            let previous =
                pending_env_value(changes, name).or_else(|| crate::env::read_user_env(name));
            changes.retain(|(key, _)| !key.eq_ignore_ascii_case(name));
            changes.push((name.into(), Some(value.clone())));
            for trust_name in crate::toolchain::workbench::sources::trust::env_names(&mirror.source)
            {
                let existing = pending_env_value(changes, trust_name)
                    .or_else(|| crate::env::read_user_env(trust_name));
                let desired = crate::toolchain::workbench::sources::trust::env_value(
                    &mirror.source,
                    &value,
                    trust_name,
                    existing.as_deref(),
                    previous.as_deref(),
                );
                changes.retain(|(key, _)| !key.eq_ignore_ascii_case(trust_name));
                if existing.is_some() || desired.is_some() {
                    changes.push(((*trust_name).to_string(), desired));
                }
            }
        }
    }
    Ok(())
}

fn pending_env_value(changes: &[(String, Option<String>)], name: &str) -> Option<String> {
    changes
        .iter()
        .rev()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .and_then(|(_, value)| value.clone())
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

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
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
#[derive(Debug, Serialize, specta::Type)]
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
    fn models_only_scene_validates_and_preserves_legacy_serialization() {
        let legacy = r#"{"id":"old","name":"旧模式","environment":[],"mirrors":[],"proxy":null,"network":null}"#;
        let old: Scene = serde_json::from_str(legacy).unwrap();
        assert!(old.models.is_none());
        assert_eq!(serde_json::to_string(&old).unwrap(), legacy);

        let models_scene = Scene {
            id: "ai-dev".into(),
            name: "AI 模式".into(),
            models: Some(ModelsSelection {
                llm_service_id: Some("deepseek".into()),
                image_gen_service_id: Some("openai".into()),
                voice_llm_service_id: Some("deepseek".into()),
            }),
            ..Default::default()
        };
        assert!(validate(&models_scene).is_ok());

        let bad_models = Scene {
            models: Some(ModelsSelection {
                llm_service_id: Some(" bad ".into()),
                ..Default::default()
            }),
            ..models_scene.clone()
        };
        assert!(validate(&bad_models).is_err());

        let empty_models = Scene {
            models: Some(ModelsSelection::default()),
            ..models_scene
        };
        assert!(validate(&empty_models).is_err());
    }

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
                scope: MirrorScope::File,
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
        assert!(wants_env(MirrorScope::Both) && wants_file(MirrorScope::Both));
        assert!(wants_env(MirrorScope::Env) && !wants_file(MirrorScope::Env));
        assert!(wants_file(MirrorScope::File) && !wants_env(MirrorScope::File));
        let mirrors = vec![MirrorSelection {
            source: "npm".into(),
            scope: MirrorScope::Both,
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
                scope: MirrorScope::Both,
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
            scope: MirrorScope::Env,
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
    /// 明文软件源在场景里也必须把地址和信任声明放进同一个变更集合，否则套用后 pip 会拒绝该源。
    #[test]
    fn plain_http_mirror_keeps_its_trust_declaration_in_the_same_change_set() {
        let mirrors = vec![MirrorSelection {
            source: "pip".into(),
            scope: MirrorScope::Env,
            value: "http://mirror.corp:8081/simple/".into(),
        }];
        let mut changes: Vec<(String, Option<String>)> = Vec::new();
        merge_mirror_changes(&mut changes, &mirrors).unwrap();
        assert_eq!(changes.len(), 2);
        let address = changes
            .iter()
            .find(|(key, _)| key == "PIP_INDEX_URL")
            .and_then(|(_, value)| value.clone())
            .unwrap();
        assert_eq!(address, "http://mirror.corp:8081/simple/");
        let trust = changes
            .iter()
            .find(|(key, _)| key == "PIP_TRUSTED_HOST")
            .and_then(|(_, value)| value.clone())
            .expect("明文地址缺少信任声明");
        assert!(trust.contains("mirror.corp:8081"), "{trust}");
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
                scope: MirrorScope::Env,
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
                sync_env: false,
            }),
            network: None,
            models: None,
            setup_script: None,
            mirrors: vec![],
            triggers: vec![],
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
    fn wifi_scene(id: &str, name: &str, triggers: Vec<WifiTrigger>) -> Scene {
        Scene {
            id: id.into(),
            name: name.into(),
            environment: vec![EnvSelection {
                manager: "npm".into(),
                profile_id: "home".into(),
            }],
            triggers,
            ..Default::default()
        }
    }
    fn trigger(enabled: bool, operator: SsidOperator, ssids: &[&str]) -> WifiTrigger {
        WifiTrigger {
            enabled,
            operator,
            ssids: ssids.iter().map(|item| (*item).to_string()).collect(),
        }
    }
    #[test]
    fn wifi_trigger_primitives_judge_the_connected_ssid() {
        let office = trigger(true, SsidOperator::Equals, &["Office"]);
        assert!(office.matches("Office"));
        assert!(!office.matches("Cafe"));
        assert!(!office.matches(""));
        let away = trigger(true, SsidOperator::NotEquals, &["Office"]);
        assert!(away.matches("Cafe"));
        assert!(!away.matches("Office"));
        let listed = trigger(true, SsidOperator::In, &["Office", "Lab"]);
        assert!(listed.matches("Lab"));
        assert!(!listed.matches("Home"));
        let unlisted = trigger(true, SsidOperator::NotIn, &["Office"]);
        assert!(unlisted.matches("Home"));
        assert!(!unlisted.matches("Office"));
        let paused = trigger(false, SsidOperator::In, &["Office"]);
        assert!(!paused.matches("Office"));
    }
    #[test]
    fn wifi_trigger_with_legacy_disconnect_event_is_rejected_during_extract() {
        let old = r#"{"enabled":true,"event":"disconnected","operator":"in","ssids":["Office"]}"#;
        assert!(toml::from_str::<WifiTrigger>(&format!("trigger = {old}")).is_err());
        let connected =
            r#"{"enabled":true,"event":"connected","operator":"in","ssids":["Office"]}"#;
        assert!(toml::from_str::<WifiTrigger>(&format!("trigger = {connected}")).is_err());
    }
    #[test]
    fn wifi_trigger_validation_rejects_empty_oversized_duplicate_and_untrimmed_ssids() {
        let scene = wifi_scene(
            "wifi",
            "WiFi",
            vec![trigger(true, SsidOperator::In, &["Office"])],
        );
        assert!(validate(&scene).is_ok());
        let mut empty = scene.clone();
        empty.triggers[0].ssids.clear();
        assert!(validate(&empty).unwrap_err().contains("还没有填写 SSID"));
        let mut too_long = scene.clone();
        too_long.triggers[0].ssids = vec!["x".repeat(33)];
        assert!(validate(&too_long).unwrap_err().contains("1–32 字节"));
        let mut duplicate = scene.clone();
        duplicate.triggers[0].ssids = vec!["Office".into(), "Office".into()];
        assert!(validate(&duplicate).unwrap_err().contains("SSID 重复"));
        let mut padded = scene.clone();
        padded.triggers[0].ssids = vec![" Office".into()];
        assert!(validate(&padded).unwrap_err().contains("首尾空白"));
        let mut multi_single = scene.clone();
        multi_single.triggers[0].operator = SsidOperator::Equals;
        multi_single.triggers[0].ssids = vec!["Office".into(), "Lab".into()];
        assert!(validate(&multi_single)
            .unwrap_err()
            .contains("只能填写一个 SSID"));
        let mut multi_not_equals = scene.clone();
        multi_not_equals.triggers[0].operator = SsidOperator::NotEquals;
        multi_not_equals.triggers[0].ssids = vec!["Office".into(), "Lab".into()];
        assert!(validate(&multi_not_equals)
            .unwrap_err()
            .contains("只能填写一个 SSID"));
        let mut disabled_invalid = scene.clone();
        disabled_invalid.triggers[0].enabled = false;
        disabled_invalid.triggers[0].ssids.clear();
        assert!(validate(&disabled_invalid).is_err());
    }
    #[test]
    fn wifi_triggers_survive_toml_roundtrip_and_legacy_scenes_keep_their_shape() {
        let scene = wifi_scene(
            "office-wifi",
            "公司 WiFi",
            vec![
                trigger(true, SsidOperator::In, &["Office", "Lab"]),
                trigger(false, SsidOperator::NotIn, &["Office"]),
            ],
        );
        let saved = Scenes {
            scenes: vec![scene.clone()],
            ..Default::default()
        };
        let encoded = toml::to_string(&saved).unwrap();
        assert!(encoded.contains("not_in") && !encoded.contains("event"));
        assert_eq!(toml::from_str::<Scenes>(&encoded).unwrap().scenes, [scene]);
        let legacy_scene: Scene = serde_json::from_str(
            r#"{"id":"old","name":"旧","environment":[],"mirrors":[],"proxy":null,"setup_script":null,"network":null}"#,
        )
        .unwrap();
        assert!(legacy_scene.triggers.is_empty());
        assert!(!serde_json::to_string(&legacy_scene)
            .unwrap()
            .contains("triggers"));
    }
    #[test]
    fn proxy_server_scheme_prefix_is_recognized_only_at_the_start_of_the_address() {
        let selection = ProxySelection {
            enabled: true,
            server_profile_id: "p".into(),
            bypass_profile_ids: vec![],
            bypass_local: false,
            sync_env: true,
        };
        let server_url = |server: &str| {
            let changes = proxy_env_changes(&selection, server, &[]);
            changes
                .iter()
                .find(|(name, _)| name == "HTTP_PROXY")
                .and_then(|(_, value)| value.clone())
                .unwrap()
        };
        assert_eq!(
            server_url("proxy.example.com/path?url=http://x"),
            "http://proxy.example.com/path?url=http://x"
        );
        assert_eq!(
            server_url("socks5h://10.0.0.1:1080"),
            "socks5h://10.0.0.1:1080"
        );
        assert_eq!(
            server_url("HtTpS://Proxy.Example:8443"),
            "HtTpS://Proxy.Example:8443"
        );
        assert_eq!(server_url("127.0.0.1:7890"), "http://127.0.0.1:7890");
    }
    #[test]
    fn one_wifi_connection_collects_each_matching_scene_once() {
        let work = wifi_scene(
            "work",
            "工作",
            vec![
                trigger(true, SsidOperator::Equals, &["Office"]),
                trigger(true, SsidOperator::In, &["Office"]),
            ],
        );
        let home = wifi_scene(
            "home",
            "居家",
            vec![trigger(true, SsidOperator::NotEquals, &["Office"])],
        );
        let scenes = [work, home];
        let office_hits = matching_scenes(&scenes, "Office");
        assert_eq!(
            office_hits
                .iter()
                .map(|s| s.id.as_str())
                .collect::<Vec<_>>(),
            ["work"]
        );
        let cafe_hits = matching_scenes(&scenes, "Cafe");
        assert_eq!(
            cafe_hits.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["home"]
        );
    }
}

#[cfg(test)]
#[path = "environment_scenes_proxy_sync_env_acceptance.rs"]
mod proxy_sync_env_acceptance;

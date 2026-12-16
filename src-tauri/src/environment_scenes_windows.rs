use super::{execute, Scene, SceneExecutor, SceneResult};
use crate::env::{EnvStore, NativeEnvStore, NativeSnapshot};
use crate::proxy::windows::{self as proxy_windows, Snapshot as ProxySnapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
type EnvChanges = Vec<(String, Option<String>)>;
enum Step {
    Env {
        changes: EnvChanges,
        before: Vec<NativeSnapshot>,
    },
    Proxy {
        before: ProxySnapshot,
        target: ProxySnapshot,
    },
    Mirror {
        prepared: Box<crate::toolchain::workbench::sources::SceneSource>,
    },
    Network {
        profile: String,
        interface: String,
        token: String,
    },
}
#[derive(Clone, Serialize)]
pub struct PreviewItem {
    pub label: String,
    pub before: String,
    pub after: String,
}
#[derive(Serialize)]
pub struct ScenePreview {
    pub token: String,
    pub name: String,
    pub items: Vec<PreviewItem>,
    pub expires_in_seconds: u64,
    pub one_click_ready: bool,
}
struct Prepared {
    scene: Scene,
    steps: Vec<Step>,
    items: Vec<PreviewItem>,
    config: Vec<u8>,
    fingerprint: String,
    created: Instant,
}
static PREVIEWS: OnceLock<Mutex<HashMap<String, Prepared>>> = OnceLock::new();
fn pending() -> &'static Mutex<HashMap<String, Prepared>> {
    PREVIEWS.get_or_init(Default::default)
}

fn consume(cache: &mut HashMap<String, Prepared>, token: &str) -> Result<Prepared, String> {
    let prepared = cache
        .remove(token)
        .ok_or("预览不存在或已使用，请重新预览")?;
    if prepared.created.elapsed() >= Duration::from_secs(120) {
        return Err("预览已过期，请重新预览".into());
    }
    Ok(prepared)
}

fn proxy_snapshot() -> Result<ProxySnapshot, String> {
    proxy_windows::read()
}
fn redact_proxy(value: &str) -> &str {
    if value.contains('@') {
        "[含身份信息的值已隐藏]"
    } else {
        value
    }
}
fn describe_proxy(value: &ProxySnapshot) -> String {
    let state = value.state();
    format!(
        "手动代理{}；服务器 {}；排除 {}；PAC 脚本{}；地址 {}；自动检测{}",
        if state.enabled { "开启" } else { "关闭" },
        redact_proxy(&value.server),
        redact_proxy(&value.bypass),
        if state.use_setup_script {
            "开启"
        } else {
            "关闭"
        },
        redact_proxy(&value.script_url),
        if state.auto_detect {
            "开启"
        } else {
            "关闭"
        }
    )
}
fn script_target(
    before: &ProxySnapshot,
    selection: Option<&super::SetupScriptSelection>,
) -> Result<ProxySnapshot, String> {
    let mut target = before.clone();
    if let Some(script) = selection {
        if script.enabled {
            crate::proxy::validate_setup_script_url(&script.url)?;
            target.script_url = script.url.trim().to_string();
        }
        target.set_script(script.enabled);
    }
    Ok(target)
}
fn config_bytes() -> Result<Vec<u8>, String> {
    std::fs::read(crate::unified_config::config_path()).map_err(|e| format!("读取配置失败：{e}"))
}
fn prepare(scene: Scene) -> Result<Prepared, String> {
    super::validate(&scene)?;
    let config = config_bytes()?;
    let mut items = Vec::new();
    let mut steps = Vec::new();
    let mut approval_targets = vec![serde_json::to_string(&scene).map_err(|e| e.to_string())?];
    if !scene.environment.is_empty() || scene.mirrors.iter().any(|m| super::wants_env(&m.scope)) {
        let mut changes = if scene.environment.is_empty() {
            Vec::new()
        } else {
            crate::env::scene_changes(
                &scene
                    .environment
                    .iter()
                    .map(|e| (e.manager.clone(), e.profile_id.clone()))
                    .collect::<Vec<_>>(),
            )?
        };
        super::merge_mirror_changes(&mut changes, &scene.mirrors)?;
        approval_targets.push(serde_json::to_string(&changes).map_err(|e| e.to_string())?);
        let mut store = NativeEnvStore;
        let before = changes
            .iter()
            .map(|(name, _)| store.snapshot(name))
            .collect::<Result<Vec<_>, _>>()?;
        items.push(PreviewItem {
            label: "用户环境变量".into(),
            before: "已捕获用户配置与进程值快照（值不外传）".into(),
            after: changes
                .iter()
                .map(|(name, value)| {
                    if let Some(mirror) = scene.mirrors.iter().find(|mirror| {
                        super::wants_env(&mirror.scope)
                            && crate::toolchain::workbench::sources::scene_env_name(&mirror.source)
                                .ok()
                                == Some(name.as_str())
                    }) {
                        return format!(
                            "{name}：{}",
                            crate::toolchain::workbench::redact(&mirror.value)
                        );
                    }
                    format!(
                        "{name}：{}",
                        if value.is_some() {
                            "设置为所选 Profile 值"
                        } else {
                            "删除"
                        }
                    )
                })
                .collect::<Vec<_>>()
                .join("；"),
        });
        steps.push(Step::Env { changes, before });
    }
    for mirror in scene.mirrors.iter().filter(|m| super::wants_file(&m.scope)) {
        let prepared = crate::toolchain::workbench::sources::prepare_scene_file(
            &mirror.source,
            &mirror.value,
        )?;
        approval_targets.push(format!("{}:{}", prepared.preview.target, mirror.value));
        items.push(PreviewItem {
            label: format!("{} 软件源 · 用户配置文件", mirror.source),
            before: prepared.preview.before.clone(),
            after: prepared.preview.after.clone(),
        });
        steps.push(Step::Mirror {
            prepared: Box::new(prepared),
        });
    }
    if scene.proxy.is_some() || scene.setup_script.is_some() {
        let before = proxy_snapshot()?;
        let mut target = script_target(&before, scene.setup_script.as_ref())?;
        if let Some(selection) = &scene.proxy {
            let mut server = String::new();
            let mut patterns = Vec::new();
            if selection.enabled {
                let config = crate::proxy::load_proxy_config(&crate::paths::proxy_config_path())
                    .map_err(|e| e.to_string())?;
                server = config
                    .server_profiles
                    .iter()
                    .find(|p| p.profile_id == selection.server_profile_id)
                    .ok_or("代理服务器 Profile 已不存在")?
                    .server
                    .clone();
                for id in &selection.bypass_profile_ids {
                    let profile = config
                        .bypass_profiles
                        .iter()
                        .find(|p| p.profile_id == id.trim())
                        .ok_or("排除规则 Profile 已不存在")?;
                    for entry in &profile.entries {
                        if !patterns.contains(&entry.pattern) {
                            patterns.push(entry.pattern.clone());
                        }
                    }
                }
                if selection.bypass_local {
                    patterns.push("<local>".into());
                }
                if server.trim().is_empty() || server.chars().any(char::is_control) {
                    return Err("代理服务器无效".into());
                }
                target.server = server.clone();
                target.bypass = patterns.join(";");
            }
            target.set_manual(selection.enabled);
            // Retain the existing resolved manual-proxy approval input for legacy modes.
            approval_targets.push(
                serde_json::to_string(&(selection.enabled, &server, patterns.join(";")))
                    .map_err(|e| e.to_string())?,
            );
        }
        if let Some(script) = &scene.setup_script {
            approval_targets.push(
                serde_json::to_string(&(
                    script.enabled,
                    if script.enabled {
                        Some(target.script_url.as_str())
                    } else {
                        None
                    },
                ))
                .map_err(|e| e.to_string())?,
            );
        }
        items.push(PreviewItem {
            label: "Windows 用户系统代理".into(),
            before: describe_proxy(&before),
            after: format!(
                "{}；未选择的代理方式与自动检测保持原设置",
                describe_proxy(&target)
            ),
        });
        steps.push(Step::Proxy { before, target });
    }
    if let Some(selection) = &scene.network {
        let preview = crate::network::preview_profile(
            &crate::paths::network_config_path(),
            &selection.profile_id,
            &selection.interface,
        )?;
        let current = &preview.current;
        let target = &preview.target;
        approval_targets.push(
            serde_json::to_string(&(target, &selection.interface)).map_err(|e| e.to_string())?,
        );
        items.push(PreviewItem {
            label: format!("网卡 {}（最后执行）", selection.interface),
            before: format!(
                "{}；IP {}；掩码 {}；网关 {}；DNS {}",
                current.mode, current.ip, current.mask, current.gateway, current.dns_display
            ),
            after: format!(
                "{}；IP {}；掩码 {}；网关 {}；DNS {}",
                target.mode, target.ip, target.mask, target.gateway, target.dns_display
            ),
        });
        steps.push(Step::Network {
            profile: selection.profile_id.clone(),
            interface: selection.interface.clone(),
            token: preview.snapshot_token,
        });
    }
    if config != config_bytes()? {
        return Err("预览过程中配置已变化，请重试".into());
    }
    let fingerprint = super::target_fingerprint(&approval_targets)?;
    Ok(Prepared {
        scene,
        fingerprint,
        steps,
        items,
        config,
        created: Instant::now(),
    })
}
pub fn preview(scene: Scene) -> Result<ScenePreview, String> {
    let _system = super::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let _env = crate::env::ENV_WRITE_LOCK
        .lock()
        .map_err(|_| "环境变量操作锁不可用")?;
    let prepared = prepare(scene)?;
    let token = format!("{:032x}", rand::random::<u128>());
    let saved = super::load()?;
    let one_click_ready = super::is_approved(&prepared.scene, &prepared.fingerprint, &saved);
    let result = ScenePreview {
        one_click_ready,
        token: token.clone(),
        name: prepared.scene.name.clone(),
        items: prepared.items.clone(),
        expires_in_seconds: 120,
    };
    let mut cache = pending().lock().map_err(|_| "场景预览锁不可用")?;
    cache.retain(|_, p| p.created.elapsed() < Duration::from_secs(120));
    if cache.len() >= 8 {
        return Err("待确认场景过多，请稍后重试".into());
    }
    cache.insert(token, prepared);
    Ok(result)
}
/// 自动触发预检后若未获授权，丢弃这次预检令牌；不触碰任何系统设置。
pub fn discard_preview(token: &str) {
    if let Ok(mut cache) = pending().lock() {
        cache.remove(token);
    }
}
fn verify(prepared: &Prepared) -> Result<(), String> {
    if prepared.created.elapsed() >= Duration::from_secs(120) {
        return Err("预览已过期，请重新预览".into());
    }
    if prepared.config != config_bytes()? {
        return Err("配置已变化，请重新预览".into());
    }
    for step in &prepared.steps {
        match step {
            Step::Mirror { prepared } => {
                crate::toolchain::workbench::sources::verify_scene_file(prepared)?
            }
            Step::Env { changes, before } => {
                for ((name, _), old) in changes.iter().zip(before) {
                    if &NativeEnvStore.snapshot(name)? != old {
                        return Err(format!("变量 {name} 已变化，请重新预览"));
                    }
                }
            }
            Step::Proxy { before, .. } => {
                if &proxy_snapshot()? != before {
                    return Err("系统代理已变化，请重新预览".into());
                }
            }
            Step::Network {
                profile,
                interface,
                token,
            } => {
                if crate::network::preview_profile(
                    &crate::paths::network_config_path(),
                    profile,
                    interface,
                )?
                .snapshot_token
                    != *token
                {
                    return Err("网卡已变化，请重新预览".into());
                }
            }
        }
    }
    Ok(())
}
struct NativeExecutor {
    steps: Vec<Step>,
    env_written: bool,
}
impl SceneExecutor for NativeExecutor {
    fn apply(&mut self, index: usize) -> Result<String, String> {
        match &self.steps[index] {
            Step::Mirror { prepared } => {
                crate::toolchain::workbench::sources::apply_scene_file(prepared)
            }
            Step::Env { changes, .. } => {
                self.env_written = true;
                for (name, value) in changes {
                    NativeEnvStore.write(name, value.as_deref())?;
                }
                for (name, value) in changes {
                    if !NativeEnvStore
                        .snapshot(name)?
                        .matches_target(value.as_deref())
                    {
                        return Err(format!("变量 {name} 应用后读回不一致"));
                    }
                }
                Ok(format!("已设置 {} 个变量", changes.len()))
            }
            Step::Proxy { before, target } => {
                proxy_windows::apply(before, target)?;
                Ok("手动代理与 PAC 脚本已读回确认".into())
            }
            Step::Network {
                profile,
                interface,
                token,
            } => crate::commands::apply_network_profile_windows(profile, Some(interface), token),
        }
    }
    fn restore(&mut self, index: usize) -> Option<Result<(), String>> {
        match &self.steps[index] {
            Step::Network { .. } => None,
            Step::Mirror { prepared } => Some(
                crate::toolchain::workbench::sources::restore_scene_file(prepared),
            ),
            Step::Env { changes, before } => {
                let mut errors = Vec::new();
                for ((name, _), snapshot) in changes.iter().zip(before).rev() {
                    if let Err(error) = NativeEnvStore.restore(name, snapshot).and_then(|_| {
                        if &NativeEnvStore.snapshot(name)? == snapshot {
                            Ok(())
                        } else {
                            Err("读回不一致".into())
                        }
                    }) {
                        errors.push(format!("{name}: {error}"));
                    }
                }
                Some(if errors.is_empty() {
                    Ok(())
                } else {
                    Err(errors.join("；"))
                })
            }
            Step::Proxy { before, .. } => Some((|| {
                let current = proxy_snapshot()?;
                proxy_windows::apply(&current, before)
            })()),
        }
    }
}
pub fn apply(token: String, remember: bool) -> Result<SceneResult, String> {
    let _system = super::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let _env = crate::env::ENV_WRITE_LOCK
        .lock()
        .map_err(|_| "环境变量操作锁不可用")?;
    let prepared = consume(
        &mut *pending().lock().map_err(|_| "场景预览锁不可用")?,
        &token,
    )?;
    verify(&prepared)?;
    let labels = prepared
        .items
        .iter()
        .map(|i| i.label.clone())
        .collect::<Vec<_>>();
    super::state::begin(&prepared.scene)?;
    // 情景自身可能改网卡或代理并引起短暂的 WiFi 抖动；切换期间和之后的变更只更新基线，不再次触发。
    crate::wifi_triggers::suppress_after_apply();
    let mut backend = NativeExecutor {
        steps: prepared.steps,
        env_written: false,
    };
    let mut result = execute(&mut backend, &labels);
    crate::wifi_triggers::suppress_after_apply();
    if backend.env_written {
        NativeEnvStore.notify();
    }
    if result.success && remember {
        if let Err(error) = super::remember_approval(&prepared.scene, &prepared.fingerprint) {
            result.warning = Some(format!("切换已完成，一键授权未保存：{error}"));
        }
    }
    if let Err(error) = super::state::finish(&result) {
        result.warning = Some(format!("执行结果已返回，但运行记录未能写入：{error}"));
    }
    Ok(result)
}

#[cfg(test)]
mod pure_guard_tests {
    use super::*;
    #[test]
    #[ignore = "Read-only smoke test against the current Windows user's WinINet settings"]
    fn native_pac_preview_does_not_modify_system_settings() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        crate::unified_config::write_full("[proxy]\n").unwrap();
        let before = proxy_snapshot().unwrap();
        let scene = Scene {
            id: "pac-preview-read-only".into(),
            name: "PAC 只读预览".into(),
            setup_script: Some(super::super::SetupScriptSelection {
                enabled: true,
                url: "https://proxy.example/config".into(),
            }),
            ..Default::default()
        };
        let value = preview(scene).unwrap();
        assert_eq!(value.items.len(), 1);
        assert!(value.items[0].after.contains("PAC 脚本开启"));
        assert!(!value.one_click_ready);
        assert_eq!(proxy_snapshot().unwrap(), before);
        pending().lock().unwrap().remove(&value.token);
    }
    fn prepared(age: u64) -> Prepared {
        Prepared {
            scene: Scene::default(),
            steps: vec![],
            items: vec![],
            config: vec![],
            fingerprint: String::new(),
            created: Instant::now() - Duration::from_secs(age),
        }
    }
    #[test]
    fn preview_token_is_one_shot_and_expired_tokens_are_consumed_without_native_calls() {
        let mut cache = HashMap::from([
            ("valid".into(), prepared(0)),
            ("expired".into(), prepared(121)),
        ]);
        assert!(consume(&mut cache, "valid").is_ok());
        assert!(consume(&mut cache, "valid").is_err());
        assert!(consume(&mut cache, "expired").is_err());
        assert!(cache.is_empty());
    }
    #[test]
    fn proxy_preview_redacts_credentials_in_both_proxy_methods() {
        let raw = ProxySnapshot {
            flags: 3,
            server: "http://user:secret@192.0.2.1:8080".into(),
            bypass: "<local>".into(),
            script_url: "http://user:secret@192.0.2.1/config".into(),
        };
        let text = describe_proxy(&raw);
        assert!(text.contains("开启"));
        assert!(!text.contains("secret"));
        assert!(!text.contains("user:"));
    }
    #[test]
    fn pac_actions_preserve_manual_proxy_and_auto_detection() {
        let before = ProxySnapshot {
            flags: 11,
            server: "127.0.0.1:7890".into(),
            bypass: "<local>".into(),
            script_url: "https://old.example/config".into(),
        };
        assert_eq!(script_target(&before, None).unwrap(), before);
        let enabled = script_target(
            &before,
            Some(&super::super::SetupScriptSelection {
                enabled: true,
                url: "https://new.example/config".into(),
            }),
        )
        .unwrap();
        assert!(
            enabled.state().enabled
                && enabled.state().auto_detect
                && enabled.state().use_setup_script
        );
        assert_eq!(enabled.server, before.server);
        assert_eq!(enabled.bypass, before.bypass);
        let disabled = script_target(
            &enabled,
            Some(&super::super::SetupScriptSelection {
                enabled: false,
                url: String::new(),
            }),
        )
        .unwrap();
        assert!(!disabled.state().use_setup_script);
        assert!(disabled.state().enabled && disabled.state().auto_detect);
        assert_eq!(disabled.script_url, enabled.script_url);
        assert!(script_target(
            &before,
            Some(&super::super::SetupScriptSelection {
                enabled: true,
                url: String::new()
            })
        )
        .is_err());
    }
    #[test]
    fn pac_change_invalidates_captured_proxy_snapshot() {
        let before = ProxySnapshot {
            flags: 1,
            server: String::new(),
            bypass: String::new(),
            script_url: "https://old.example/pac".into(),
        };
        let mut changed = before.clone();
        changed.set_script(true);
        assert_ne!(before, changed);
        changed = before.clone();
        changed.script_url = "https://new.example/pac".into();
        assert_ne!(before, changed);
    }
}

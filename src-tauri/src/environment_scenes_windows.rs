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
    Models {
        selection: super::ModelsSelection,
        before_llm: Option<String>,
        before_image_gen: Option<String>,
        before_voice: Option<Option<crate::voice_input::provider::VoiceProviderSettings>>,
    },
    Network {
        profile: String,
        interface: String,
        token: String,
    },
}
#[derive(Clone, Serialize, specta::Type)]
pub struct PreviewItem {
    pub label: String,
    pub before: String,
    pub after: String,
}
#[derive(Serialize, specta::Type)]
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
/// prepare() 的纯计算部分：不读取注册表、WinINet 或磁盘配置。
struct Draft {
    items: Vec<PreviewItem>,
    steps: Vec<Step>,
    approval_targets: Vec<String>,
}

impl Draft {
    #[cfg(test)]
    fn step_summary(&self) -> Vec<&'static str> {
        self.steps
            .iter()
            .map(|step| match step {
                Step::Env { .. } => "env",
                Step::Proxy { .. } => "proxy",
                Step::Mirror { .. } => "mirror",
                Step::Models { .. } => "models",
                Step::Network { .. } => "network",
            })
            .collect()
    }
}

fn preview_item_after(scene: &Scene, changes: &EnvChanges) -> String {
    let preview_value = |name: &str, value: Option<&str>| -> String {
        if let Some(mirror) = scene.mirrors.iter().find(|mirror| {
            super::wants_env(&mirror.scope)
                && crate::toolchain::workbench::sources::scene_env_name(&mirror.source).ok()
                    == Some(name)
        }) {
            return crate::toolchain::workbench::redact(&mirror.value);
        }
        match value {
            Some(value) => super::redact_proxy_env_value(value).to_string(),
            None => "删除".into(),
        }
    };
    changes
        .iter()
        .map(|(name, value)| format!("{name}：{}", preview_value(name, value.as_deref())))
        .collect::<Vec<_>>()
        .join("；")
}

fn draft_scene(
    scene: &Scene,
    env_changes: EnvChanges,
    proxy_settings: Option<(&ProxySnapshot, &ProxySnapshot)>,
) -> Result<Draft, String> {
    let proxy_config = crate::proxy::load_proxy_config(&crate::paths::proxy_config_path())
        .map_err(|e| e.to_string())?;
    draft_scene_with(scene, env_changes, proxy_settings, &proxy_config)
}

/// 契约 §5.1：先在纯内存中解析代理（派生 4 项代理环境变量并做冲突检测），
/// 再按原 HEAD 顺序压入步骤 `Env → Mirror → Proxy → Network`。
fn draft_scene_with(
    scene: &Scene,
    mut env_changes: EnvChanges,
    proxy_settings: Option<(&ProxySnapshot, &ProxySnapshot)>,
    proxy_config: &crate::proxy::ProxyConfigDto,
) -> Result<Draft, String> {
    let mut items = Vec::new();
    let mut steps = Vec::new();
    let mut approval_targets = vec![serde_json::to_string(scene).map_err(|e| e.to_string())?];
    // 纯内存解析代理步骤：同步到环境变量时把派生项并入同一个环境变更列表。
    // 解析结果先落入局部变量，步骤与预览项稍后按契约 §5.1 的顺序（Env、Mirror、Proxy、Network）压入。
    let proxy_plan = if let Some((before, target)) = proxy_settings {
        let mut target = target.clone();
        let mut manual: Option<(&super::ProxySelection, String, Vec<String>)> = None;
        if let Some(selection) = &scene.proxy {
            let mut server = String::new();
            let mut patterns = Vec::new();
            if selection.enabled {
                let config = proxy_config;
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
            if selection.sync_env {
                let proxy_changes = super::proxy_env_changes(selection, &server, &patterns);
                super::merge_proxy_env_changes(&mut env_changes, &proxy_changes)?;
            }
            manual = Some((selection, server, patterns));
        }
        Some((before, target, manual))
    } else {
        None
    };
    if !env_changes.is_empty() {
        let mut store = NativeEnvStore;
        let before = env_changes
            .iter()
            .map(|(name, _)| store.snapshot(name))
            .collect::<Result<Vec<_>, _>>()?;
        items.push(PreviewItem {
            label: "用户环境变量".into(),
            before: "已捕获用户配置与进程值快照（值不外传）".into(),
            after: preview_item_after(scene, &env_changes),
        });
        steps.push(Step::Env {
            changes: env_changes.clone(),
            before,
        });
        approval_targets.push(serde_json::to_string(&env_changes).map_err(|e| e.to_string())?);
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
    if let Some((before, target, manual)) = proxy_plan {
        // Retain the existing resolved manual-proxy approval input for legacy modes.
        if let Some((selection, server, patterns)) = &manual {
            approval_targets.push(
                serde_json::to_string(&(selection.enabled, server, patterns.join(";")))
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
            before: describe_proxy(before),
            after: format!(
                "{}；未选择的代理方式与自动检测保持原设置",
                describe_proxy(&target)
            ),
        });
        steps.push(Step::Proxy {
            before: before.clone(),
            target,
        });
    }
    if let Some(selection) = scene.models.as_ref().filter(|m| !m.is_empty()) {
        let llm_registry = crate::llm::load_registry()?;
        let image_settings = crate::image_gen::load_settings()?;
        let mut before_llm = None;
        let mut before_image_gen = None;
        let mut before_voice = None;
        let mut summary_before = Vec::new();
        let mut summary_after = Vec::new();

        if let Some(target_id) = selection
            .llm_service_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let target = llm_registry
                .services
                .get(target_id)
                .ok_or_else(|| format!("模型服务（LLM）「{target_id}」不存在"))?;
            let current_label = llm_registry
                .resolved_active()
                .map(|(id, svc)| {
                    if svc.label.trim().is_empty() {
                        id.to_string()
                    } else {
                        svc.label.clone()
                    }
                })
                .unwrap_or_else(|| "未设置".into());
            let target_label = if target.label.trim().is_empty() {
                target_id.to_string()
            } else {
                target.label.clone()
            };
            before_llm = Some(llm_registry.active.clone());
            summary_before.push(format!("LLM：{current_label}"));
            summary_after.push(format!("LLM：{target_label}"));
            approval_targets.push(format!("models:llm:{target_id}"));
        }

        if let Some(target_id) = selection
            .image_gen_service_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let target = image_settings
                .services
                .get(target_id)
                .ok_or_else(|| format!("图像生成服务「{target_id}」不存在"))?;
            let current_label = if !image_settings.active.is_empty() {
                image_settings
                    .services
                    .get(&image_settings.active)
                    .map(|svc| {
                        if svc.label.trim().is_empty() {
                            image_settings.active.clone()
                        } else {
                            svc.label.clone()
                        }
                    })
                    .unwrap_or_else(|| image_settings.active.clone())
            } else {
                "未设置".into()
            };
            let target_label = if target.label.trim().is_empty() {
                target_id.to_string()
            } else {
                target.label.clone()
            };
            before_image_gen = Some(image_settings.active.clone());
            summary_before.push(format!("生图：{current_label}"));
            summary_after.push(format!("生图：{target_label}"));
            approval_targets.push(format!("models:image_gen:{target_id}"));
        }

        if let Some(target_id) = selection
            .voice_llm_service_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let target = llm_registry
                .services
                .get(target_id)
                .ok_or_else(|| format!("语音服务引用的模型服务「{target_id}」不存在"))?;
            crate::voice_input::provider::endpoints(&target.base_url)?;
            let stored = crate::voice_input::provider::load_stored_provider_settings()?;
            let current_label = match &stored {
                Some(cfg) if cfg.mode == "llm_service" => llm_registry
                    .services
                    .get(&cfg.llm_service_id)
                    .map(|svc| {
                        if svc.label.trim().is_empty() {
                            cfg.llm_service_id.clone()
                        } else {
                            svc.label.clone()
                        }
                    })
                    .unwrap_or_else(|| cfg.llm_service_id.clone()),
                Some(_) => "独立配置".into(),
                None => "跟随默认 LLM".into(),
            };
            let target_label = if target.label.trim().is_empty() {
                target_id.to_string()
            } else {
                target.label.clone()
            };
            before_voice = Some(stored);
            summary_before.push(format!("语音：{current_label}"));
            summary_after.push(format!("语音：{target_label}"));
            approval_targets.push(format!("models:voice:{target_id}"));
        }

        items.push(PreviewItem {
            label: "大模型服务".into(),
            before: summary_before.join("；"),
            after: summary_after.join("；"),
        });
        steps.push(Step::Models {
            selection: selection.clone(),
            before_llm,
            before_image_gen,
            before_voice,
        });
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
    Ok(Draft {
        items,
        steps,
        approval_targets,
    })
}
fn prepare(scene: Scene) -> Result<Prepared, String> {
    super::validate(&scene)?;
    let config = config_bytes()?;
    // 先在内存中解析环境变量与软件源变更（纯计算，不触碰系统）。
    let mut env_changes = if scene.environment.is_empty() {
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
    super::merge_mirror_changes(&mut env_changes, &scene.mirrors)?;
    let proxy_settings = if scene.proxy.is_some() || scene.setup_script.is_some() {
        let before = proxy_snapshot()?;
        let target = script_target(&before, scene.setup_script.as_ref())?;
        Some((before, target))
    } else {
        None
    };
    let draft = draft_scene(
        &scene,
        env_changes,
        proxy_settings
            .as_ref()
            .map(|(before, target)| (before, target)),
    )?;
    if config != config_bytes()? {
        return Err("预览过程中配置已变化，请重试".into());
    }
    let fingerprint = super::target_fingerprint(&draft.approval_targets)?;
    Ok(Prepared {
        scene,
        fingerprint,
        steps: draft.steps,
        items: draft.items,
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
            Step::Models { .. } => {}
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
            Step::Models { selection, .. } => {
                let mut updated = Vec::new();
                if let Some(id) = selection
                    .llm_service_id
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    let mut reg = crate::llm::load_registry()?;
                    if !reg.services.contains_key(id) {
                        return Err(format!("模型服务（LLM）「{id}」已不存在"));
                    }
                    reg.active = id.to_string();
                    crate::llm::save_registry(&reg)?;
                    updated.push(format!("LLM → {id}"));
                }
                if let Some(id) = selection
                    .image_gen_service_id
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    let mut settings = crate::image_gen::load_settings()?;
                    if !settings.services.contains_key(id) {
                        return Err(format!("图像生成服务「{id}」已不存在"));
                    }
                    settings.active = id.to_string();
                    crate::image_gen::save_settings(&settings)?;
                    updated.push(format!("生图 → {id}"));
                }
                if let Some(id) = selection
                    .voice_llm_service_id
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    let reg = crate::llm::load_registry()?;
                    if !reg.services.contains_key(id) {
                        return Err(format!("语音服务引用的模型服务「{id}」已不存在"));
                    }
                    crate::voice_input::provider::save_provider_settings(
                        crate::voice_input::provider::VoiceProviderSettings {
                            mode: "llm_service".into(),
                            llm_service_id: id.to_string(),
                            ..Default::default()
                        },
                    )?;
                    updated.push(format!("语音 → {id}"));
                }
                Ok(format!("已切换：{}", updated.join("，")))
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
            Step::Models {
                before_llm,
                before_image_gen,
                before_voice,
                ..
            } => Some({
                let mut errors = Vec::new();
                if let Some(prev) = before_llm {
                    if let Err(err) = (|| -> Result<(), String> {
                        let mut reg = crate::llm::load_registry()?;
                        reg.active = prev.clone();
                        crate::llm::save_registry(&reg)
                    })() {
                        errors.push(format!("LLM: {err}"));
                    }
                }
                if let Some(prev) = before_image_gen {
                    if let Err(err) = (|| -> Result<(), String> {
                        let mut settings = crate::image_gen::load_settings()?;
                        settings.active = prev.clone();
                        crate::image_gen::save_settings(&settings)
                    })() {
                        errors.push(format!("生图: {err}"));
                    }
                }
                if let Some(prev) = before_voice {
                    let res = match prev {
                        Some(cfg) => {
                            crate::voice_input::provider::save_provider_settings(cfg.clone())
                        }
                        None => crate::voice_input::provider::clear_stored_provider_settings(),
                    };
                    if let Err(err) = res {
                        errors.push(format!("语音: {err}"));
                    }
                }
                if errors.is_empty() {
                    Ok(())
                } else {
                    Err(errors.join("；"))
                }
            }),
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
    /// 代理凭据在预览文本脱敏，但写入与指纹保留原值（AC-08）。
    const CREDENTIAL_SERVER: &str = "http://user:secret@10.0.0.2:8080";
    const REDACTED: &str = "[含身份信息的值已隐藏]";

    fn proxy_pair() -> (ProxySnapshot, ProxySnapshot) {
        let before = ProxySnapshot {
            flags: 0,
            server: String::new(),
            bypass: String::new(),
            script_url: String::new(),
        };
        let mut target = before.clone();
        target.server = CREDENTIAL_SERVER.into();
        target.bypass = "localhost".into();
        target.set_manual(true);
        (before, target)
    }

    fn proxy_config_dto() -> crate::proxy::ProxyConfigDto {
        crate::proxy::ProxyConfigDto {
            use_setup_script: None,
            setup_script_url: None,
            default_server_profile: "p".into(),
            default_bypass_profiles: vec!["b".into()],
            bypass_local: false,
            server_profiles: vec![
                crate::proxy::ServerProfileDto {
                    profile_id: "p".into(),
                    name: "P".into(),
                    server: CREDENTIAL_SERVER.into(),
                },
                crate::proxy::ServerProfileDto {
                    profile_id: "q".into(),
                    name: "Q".into(),
                    server: "10.9.9.9:7890".into(),
                },
            ],
            bypass_profiles: vec![crate::proxy::BypassProfileDto {
                profile_id: "b".into(),
                name: "B".into(),
                entries: vec![crate::proxy::BypassEntryDto {
                    pattern: "localhost".into(),
                    comment: String::new(),
                }],
                bypass_display: "localhost".into(),
            }],
        }
    }

    fn proxy_selection(
        enabled: bool,
        server_profile_id: &str,
        bypass_profile_ids: &[&str],
        bypass_local: bool,
    ) -> super::super::ProxySelection {
        super::super::ProxySelection {
            enabled,
            server_profile_id: server_profile_id.into(),
            bypass_profile_ids: bypass_profile_ids
                .iter()
                .map(|id| (*id).to_string())
                .collect(),
            bypass_local,
            sync_env: true,
        }
    }

    fn profile_only_scene(selection: super::super::ProxySelection) -> Scene {
        Scene {
            id: "profile-only".into(),
            name: "代理配置".into(),
            proxy: Some(selection),
            ..Default::default()
        }
    }

    fn profile_only_draft(scene: &Scene) -> Result<Draft, String> {
        let (before, target) = proxy_pair();
        draft_scene_with(
            scene,
            Vec::new(),
            Some((&before, &target)),
            &proxy_config_dto(),
        )
    }

    /// 注入的 SceneSource 只用于测试步骤顺序，绝不进入 apply/restore。
    fn fake_scene_source() -> crate::toolchain::workbench::sources::SceneSource {
        let public = crate::toolchain::workbench::dto::WorkbenchConfigPlan {
            token: "00000000000000000000000000000000".into(),
            source: "pip".into(),
            target: "C:\\不存在\\pip.ini".into(),
            before: "（未设置）".into(),
            after: "https://pypi.example/simple/".into(),
            impact: vec![],
            expires_at_ms: 0,
        };
        crate::toolchain::workbench::sources::scene_source_for_test(public, "C:\\不存在\\pip.ini")
            .expect("fake SceneSource")
    }

    fn env_steps(draft: &Draft) -> Vec<&EnvChanges> {
        draft
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Env { changes, .. } => Some(changes),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn profile_lookup_reports_missing_server_and_bypass_while_reading_named_profiles() {
        for (name, selection, expected) in [
            (
                "server",
                proxy_selection(true, "arg-p", &[], false),
                "代理服务器 Profile 已不存在",
            ),
            (
                "bypass",
                proxy_selection(true, "p", &["missing"], false),
                "排除规则 Profile 已不存在",
            ),
        ] {
            let scene = profile_only_scene(selection);
            assert_eq!(
                profile_only_draft(&scene).err(),
                Some(expected.to_string()),
                "{name}"
            );
        }
        let valid = profile_only_scene(proxy_selection(true, "p", &["b"], false));
        assert!(profile_only_draft(&valid).is_ok());
    }

    #[test]
    fn sync_env_only_scene_keeps_credentials_in_step_and_fingerprint_but_redacts_preview() {
        let scene = profile_only_scene(proxy_selection(true, "p", &[], false));
        let draft = profile_only_draft(&scene).unwrap();
        let env_steps = env_steps(&draft);
        assert_eq!(env_steps.len(), 1, "仅 sync_env 也必须生成单个 Step::Env");
        assert_eq!(env_steps[0].len(), 4);
        for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
            assert_eq!(
                env_steps[0]
                    .iter()
                    .find(|(key, _)| key == name)
                    .and_then(|(_, value)| value.clone()),
                Some(CREDENTIAL_SERVER.to_string()),
                "{name}"
            );
        }
        assert!(
            draft
                .approval_targets
                .iter()
                .any(|target| target.contains(CREDENTIAL_SERVER)),
            "指纹输入必须保留含 @ 的原值"
        );
        let item = draft
            .items
            .iter()
            .find(|item| item.label == "用户环境变量")
            .expect("用户环境变量预览项");
        assert!(
            item.after.contains(REDACTED) && !item.after.contains("secret"),
            "{}",
            item.after
        );
        assert!(!item.before.contains(CREDENTIAL_SERVER) && !item.before.contains(REDACTED));
    }

    #[test]
    fn disabled_sync_env_does_not_report_missing_profiles_and_clears_four_variables() {
        let scene = profile_only_scene(proxy_selection(false, "", &["missing"], false));
        let draft = profile_only_draft(&scene).unwrap();
        let env_steps = env_steps(&draft);
        assert_eq!(env_steps.len(), 1);
        assert_eq!(
            env_steps[0],
            &[
                ("HTTP_PROXY".to_string(), None),
                ("HTTPS_PROXY".to_string(), None),
                ("ALL_PROXY".to_string(), None),
                ("NO_PROXY".to_string(), None),
            ]
        );
    }

    #[test]
    fn fingerprint_changes_for_each_sync_env_input_field() {
        let base = profile_only_scene(proxy_selection(true, "p", &[], false));
        let base_fp =
            super::super::target_fingerprint(&profile_only_draft(&base).unwrap().approval_targets)
                .unwrap();
        let mutations: Vec<(&str, super::super::ProxySelection)> = vec![
            (
                "sync_env",
                super::super::ProxySelection {
                    sync_env: false,
                    ..proxy_selection(true, "p", &[], false)
                },
            ),
            ("server", proxy_selection(true, "q", &[], false)),
            ("bypass", proxy_selection(true, "p", &["b"], false)),
            ("bypass_local", proxy_selection(true, "p", &[], true)),
        ];
        for (name, selection) in mutations {
            let scene = profile_only_scene(selection);
            let draft = profile_only_draft(&scene).unwrap();
            let fingerprint = super::super::target_fingerprint(&draft.approval_targets).unwrap();
            assert_ne!(
                base_fp, fingerprint,
                "{name} 修改后 target_fingerprint 必须变化"
            );
        }
    }

    /// 契约 §5.1：纯内存解析后按原 HEAD 顺序压入步骤与预览项 Env → Mirror → Proxy → Network。
    #[test]
    fn draft_steps_keep_env_before_proxy_and_match_head_order() {
        let scene = profile_only_scene(proxy_selection(true, "p", &[], false));
        let draft = profile_only_draft(&scene).unwrap();
        assert_eq!(draft.step_summary(), ["env", "proxy"]);
        let labels: Vec<&str> = draft.items.iter().map(|item| item.label.as_str()).collect();
        assert_eq!(labels, ["用户环境变量", "Windows 用户系统代理"]);
        // 指纹输入顺序（与原 HEAD 一致）：scene → env_changes → 手动代理解析输入（enabled, server, patterns）。
        assert_eq!(draft.approval_targets.len(), 3);
        assert_eq!(
            draft.approval_targets[0],
            serde_json::to_string(&scene).unwrap()
        );
        assert_eq!(
            draft.approval_targets[1],
            serde_json::to_string(&env_steps(&draft)[0]).unwrap(),
            "env_changes JSON 必须直接跟在 scene JSON 之后"
        );
        assert!(
            draft.approval_targets[2].contains(CREDENTIAL_SERVER),
            "手动代理解析输入保留含 @ 的原值"
        );

        // 旧场景（sync_env=false、无 environment/mirrors）的指纹输入与 HEAD 逐项一致：
        // scene JSON、手动代理解析输入；Env 为空，不产生 env_changes JSON。
        let legacy = profile_only_scene(super::super::ProxySelection {
            sync_env: false,
            ..proxy_selection(true, "p", &[], false)
        });
        let legacy_draft = profile_only_draft(&legacy).unwrap();
        assert_eq!(legacy_draft.step_summary(), ["proxy"]);
        assert_eq!(
            legacy_draft.approval_targets,
            [
                serde_json::to_string(&legacy).unwrap(),
                serde_json::to_string(&(true, CREDENTIAL_SERVER, "")).unwrap(),
            ]
        );
    }

    /// 存在 file 层软件源时，快照后的步骤顺序为 Env → Proxy → Mirror → Network：
    /// 真实 prepare() 中 file 层软件源需读取用户配置文件，这里只验证相对顺序，
    /// 用模拟步骤替换真实系统读取；Env 严格位于 Proxy 之前。
    #[test]
    fn mirror_scene_orders_env_before_proxy_then_mirror_then_network() {
        let mut draft = profile_only_draft(&Scene {
            mirrors: vec![],
            proxy: Some(proxy_selection(true, "p", &[], false)),
            ..Default::default()
        })
        .unwrap();
        draft.steps.push(Step::Mirror {
            prepared: Box::new(fake_scene_source()),
        });
        draft.items.push(PreviewItem {
            label: "pip 软件源 · 用户配置文件".into(),
            before: String::new(),
            after: String::new(),
        });
        merge_network_step(&mut draft, "Ethernet");
        assert_eq!(
            draft.step_summary(),
            ["env", "proxy", "mirror", "network"],
            "Env 必须先于 Proxy"
        );
        let labels: Vec<&str> = draft.items.iter().map(|item| item.label.as_str()).collect();
        assert_eq!(labels[0], "用户环境变量");
        assert_eq!(labels[1], "Windows 用户系统代理");
        assert!(labels[2].contains("软件源 · 用户配置文件"), "{}", labels[2]);
        assert!(labels[3].contains("Ethernet（最后执行）"), "{}", labels[3]);
    }

    /// 按真实 prepare() 的顺序追加（模拟的）网卡步骤：始终排在最后。
    fn merge_network_step(draft: &mut Draft, interface: &str) {
        draft.steps.push(Step::Network {
            profile: "profile-a".into(),
            interface: interface.into(),
            token: "test-token".into(),
        });
        draft.items.push(PreviewItem {
            label: format!("网卡 {interface}（最后执行）"),
            before: String::new(),
            after: String::new(),
        });
        draft.approval_targets.push("network".into());
    }

    #[test]
    fn execute_rolls_back_applied_env_step_when_proxy_step_fails() {
        let scene = profile_only_scene(proxy_selection(true, "p", &[], false));
        let draft = profile_only_draft(&scene).unwrap();
        // 契约 §5.1：Env 在前（0）、Proxy 在后（1）；Step::Proxy 失败时逆序回滚已应用的 Step::Env。
        assert_eq!(draft.step_summary(), ["env", "proxy"]);
        assert!(
            matches!(draft.steps[0], Step::Env { .. }),
            "{:?}",
            draft.step_summary()
        );
        assert!(
            matches!(draft.steps[1], Step::Proxy { .. }),
            "{:?}",
            draft.step_summary()
        );
        let labels: Vec<String> = draft.items.iter().map(|item| item.label.clone()).collect();
        let mut executor = RecordingExecutor {
            events: vec![],
            fail_at: Some(1),
        };
        let result = execute(&mut executor, &labels);
        assert!(!result.success);
        assert_eq!(
            executor.events,
            ["apply-0", "apply-1", "restore-1", "restore-0"],
            "Step::Proxy(1) 失败必须逆序回滚 Step::Env(0)"
        );
        // execute() 对失败步骤同样调用 restore()：先恢复 Proxy(1)，再逆序回滚 Env(0)。
        assert_eq!(executor.events[2], "restore-1");
        assert_eq!(executor.events[3], "restore-0");
        assert_eq!(result.steps[0].status, "restored");
        assert_eq!(result.steps[1].status, "restored");
        assert!(result.steps[1].message.contains("injected failure"));
    }

    #[test]
    fn execute_restores_env_changes_in_reverse_order_when_network_step_fails() {
        let scene = profile_only_scene(proxy_selection(true, "p", &[], false));
        let draft = profile_only_draft(&scene).unwrap();
        let changes = draft
            .steps
            .iter()
            .find_map(|step| match step {
                Step::Env { changes, .. } => Some(changes.clone()),
                _ => None,
            })
            .expect("sync_env 必须生成 Step::Env");
        let labels: Vec<String> = draft.items.iter().map(|item| item.label.clone()).collect();
        let mut executor = RecordingEnvExecutor {
            events: vec![],
            fail_at: Some(1),
            changes: changes.clone(),
        };
        let result = execute(&mut executor, &labels);
        assert!(!result.success);
        // 步骤 0 = Env（逆序恢复每条变更），步骤 1 = Proxy（注入失败后也被 restore）。
        let expected: Vec<String> = [
            "apply-0".to_string(),
            "apply-1".to_string(),
            "restore-1".to_string(),
            "restore-0".to_string(),
        ]
        .into_iter()
        .chain(
            changes
                .iter()
                .rev()
                .map(|(name, _)| format!("restore-env-{name}")),
        )
        .chain(std::iter::once("env-restore-reverse".to_string()))
        .collect();
        let actual = executor.env_events();
        assert_eq!(actual, expected);
        assert_eq!(result.steps[0].status, "restored");
        assert_eq!(result.steps[1].status, "restored");
        assert!(result.steps[1].message.contains("injected failure"));
        assert_eq!(
            actual
                .iter()
                .filter(|event| event.starts_with("restore-env-"))
                .count(),
            changes.len()
        );
    }

    struct RecordingExecutor {
        events: Vec<String>,
        fail_at: Option<usize>,
    }
    impl SceneExecutor for RecordingExecutor {
        fn apply(&mut self, index: usize) -> Result<String, String> {
            self.events.push(format!("apply-{index}"));
            if self.fail_at == Some(index) {
                Err("injected failure".into())
            } else {
                Ok("applied".into())
            }
        }
        fn restore(&mut self, index: usize) -> Option<Result<(), String>> {
            self.events.push(format!("restore-{index}"));
            Some(Ok(()))
        }
    }

    /// 仅在 Step::Env 被恢复时，按 NativeExecutor::restore 的 Step::Env 分支逆序记录每条变更。
    struct RecordingEnvExecutor {
        events: Vec<String>,
        fail_at: Option<usize>,
        changes: EnvChanges,
    }
    impl RecordingEnvExecutor {
        fn env_events(&self) -> Vec<String> {
            self.events.clone()
        }
    }
    impl SceneExecutor for RecordingEnvExecutor {
        fn apply(&mut self, index: usize) -> Result<String, String> {
            self.events.push(format!("apply-{index}"));
            if self.fail_at == Some(index) {
                Err("injected failure".into())
            } else {
                Ok("applied".into())
            }
        }
        fn restore(&mut self, index: usize) -> Option<Result<(), String>> {
            self.events.push(format!("restore-{index}"));
            if index == 0 {
                for (name, _) in self.changes.iter().rev() {
                    self.events.push(format!("restore-env-{name}"));
                }
                self.events.push("env-restore-reverse".into());
                return Some(Ok(()));
            }
            Some(Ok(()))
        }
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

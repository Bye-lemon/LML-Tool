use super::{execute, Scene, SceneExecutor, SceneResult};
use crate::env::{EnvStore, NativeEnvStore, NativeSnapshot};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use winreg::{enums::HKEY_CURRENT_USER, RegKey, RegValue};

const PROXY_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";
const PROXY_NAMES: [&str; 3] = ["ProxyEnable", "ProxyServer", "ProxyOverride"];
type ProxySnapshot = Vec<Option<RegValue>>;
type EnvChanges = Vec<(String, Option<String>)>;
enum Step {
    Env {
        changes: EnvChanges,
        before: Vec<NativeSnapshot>,
    },
    Proxy {
        before: ProxySnapshot,
        enabled: bool,
        server: String,
        bypass: String,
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
    let key = match RegKey::predef(HKEY_CURRENT_USER).open_subkey(PROXY_KEY) {
        Ok(key) => Some(key),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("读取系统代理失败：{e}")),
    };
    PROXY_NAMES
        .iter()
        .map(|name| match &key {
            None => Ok(None),
            Some(key) => match key.get_raw_value(name) {
                Ok(value) => Ok(Some(value)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(format!("读取 {name} 失败：{e}")),
            },
        })
        .collect()
}
fn redact_proxy(value: &str) -> &str {
    if value.contains('@') {
        "[含身份信息的值已隐藏]"
    } else {
        value
    }
}
fn describe_proxy(values: &ProxySnapshot) -> Result<String, String> {
    use winreg::types::FromRegValue;
    let enabled = values[0]
        .as_ref()
        .map(u32::from_reg_value)
        .transpose()
        .map_err(|_| "ProxyEnable 注册表类型无效，无法安全预览")?
        .unwrap_or(0)
        != 0;
    let server = values[1]
        .as_ref()
        .map(String::from_reg_value)
        .transpose()
        .map_err(|_| "ProxyServer 注册表类型无效，无法安全预览")?
        .unwrap_or_default();
    let bypass = values[2]
        .as_ref()
        .map(String::from_reg_value)
        .transpose()
        .map_err(|_| "ProxyOverride 注册表类型无效，无法安全预览")?
        .unwrap_or_default();
    Ok(format!(
        "{}；服务器 {}；排除 {}",
        if enabled { "启用" } else { "关闭" },
        redact_proxy(&server),
        redact_proxy(&bypass)
    ))
}
fn notify_proxy() {
    #[link(name = "wininet")]
    extern "system" {
        fn InternetSetOptionW(
            handle: *mut std::ffi::c_void,
            option: u32,
            buffer: *mut std::ffi::c_void,
            length: u32,
        ) -> i32;
    }
    unsafe {
        InternetSetOptionW(std::ptr::null_mut(), 39, std::ptr::null_mut(), 0);
        InternetSetOptionW(std::ptr::null_mut(), 37, std::ptr::null_mut(), 0);
    }
}
fn config_bytes() -> Result<Vec<u8>, String> {
    std::fs::read(crate::paths::config_path()).map_err(|e| format!("读取配置失败：{e}"))
}
fn prepare(scene: Scene) -> Result<Prepared, String> {
    super::validate(&scene)?;
    let config = config_bytes()?;
    let mut items = Vec::new();
    let mut steps = Vec::new();
    let mut approval_targets = vec![serde_json::to_string(&scene).map_err(|e| e.to_string())?];
    if !scene.environment.is_empty() || scene.mirrors.iter().any(|m| m.scope == "env") {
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
                        mirror.scope == "env"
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
    for mirror in scene.mirrors.iter().filter(|m| m.scope == "file") {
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
            if server.trim().is_empty() || server.contains('\0') {
                return Err("代理服务器无效".into());
            }
        }
        let bypass = patterns.join(";");
        approval_targets.push(
            serde_json::to_string(&(selection.enabled, &server, &bypass))
                .map_err(|e| e.to_string())?,
        );
        let before = proxy_snapshot()?;
        items.push(PreviewItem {
            label: "Windows 用户系统代理".into(),
            before: describe_proxy(&before)?,
            after: if selection.enabled {
                format!(
                    "启用；服务器 {}；排除 {}",
                    redact_proxy(&server),
                    redact_proxy(&bypass)
                )
            } else {
                "关闭（保留服务器和排除规则）".into()
            },
        });
        steps.push(Step::Proxy {
            before,
            enabled: selection.enabled,
            server,
            bypass,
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
            Step::Proxy {
                enabled,
                server,
                bypass,
                ..
            } => {
                let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
                    .create_subkey(PROXY_KEY)
                    .map_err(|e| e.to_string())?;
                if *enabled {
                    key.set_value("ProxyServer", server)
                        .map_err(|e| e.to_string())?;
                    key.set_value("ProxyOverride", bypass)
                        .map_err(|e| e.to_string())?;
                }
                key.set_value("ProxyEnable", &u32::from(*enabled))
                    .map_err(|e| e.to_string())?;
                notify_proxy();
                let actual = proxy_snapshot()?;
                use winreg::types::FromRegValue;
                let on = actual[0].as_ref().and_then(|v| u32::from_reg_value(v).ok());
                let value = |i: usize| {
                    actual[i]
                        .as_ref()
                        .and_then(|v| String::from_reg_value(v).ok())
                };
                if on != Some(u32::from(*enabled))
                    || (*enabled
                        && (value(1).as_deref() != Some(server)
                            || value(2).as_deref() != Some(bypass)))
                {
                    return Err("代理应用后读回不一致".into());
                }
                Ok("系统代理已读回确认".into())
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
                let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
                    .create_subkey(PROXY_KEY)
                    .map_err(|e| e.to_string())?;
                let mut errors = Vec::new();
                for (name, value) in PROXY_NAMES.iter().zip(before) {
                    let result = match value {
                        Some(value) => key.set_raw_value(name, value),
                        None => match key.delete_value(name) {
                            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                            other => other,
                        },
                    };
                    if let Err(e) = result {
                        errors.push(format!("{name}: {e}"));
                    }
                }
                notify_proxy();
                if !errors.is_empty() {
                    return Err(errors.join("；"));
                }
                if &proxy_snapshot()? != before {
                    return Err("代理恢复后读回不一致".into());
                }
                Ok(())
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
    let mut backend = NativeExecutor {
        steps: prepared.steps,
        env_written: false,
    };
    let mut result = execute(&mut backend, &labels);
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
    use winreg::types::ToRegValue;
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
    fn proxy_preview_redacts_credentials_from_raw_fixture_values() {
        let raw = vec![
            Some(1u32.to_reg_value()),
            Some("http://user:secret@192.0.2.1:8080".to_reg_value()),
            Some("<local>".to_reg_value()),
        ];
        let text = describe_proxy(&raw).unwrap();
        assert!(text.contains("启用"));
        assert!(!text.contains("secret"));
        assert!(!text.contains("user:"));
    }
    #[test]
    fn malformed_registry_type_is_not_described_as_disabled() {
        let raw = vec![Some("not a DWORD".to_reg_value()), None, None];
        assert!(describe_proxy(&raw).unwrap_err().contains("类型无效"));
        assert!(describe_proxy(&vec![None, None, None])
            .unwrap()
            .contains("关闭"));
    }
}

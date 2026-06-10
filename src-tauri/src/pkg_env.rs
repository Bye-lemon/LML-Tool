//! 用户级环境变量 profile：按类别切换 NPM / PIP / UV / Rustup / OpenAI 等 env。

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

pub const MANAGERS: &[&str] = &["npm", "pip", "uv", "rustup", "openai"];

const NPM_ENV_REGISTRY: &str = "NPM_CONFIG_REGISTRY";
const PIP_ENV_INDEX_URL: &str = "PIP_INDEX_URL";
const PIP_ENV_TRUSTED_HOST: &str = "PIP_TRUSTED_HOST";
const UV_ENV_DEFAULT_INDEX: &str = "UV_DEFAULT_INDEX";
const UV_ENV_INDEX_URL: &str = "UV_INDEX_URL";
const RUSTUP_ENV_DIST_SERVER: &str = "RUSTUP_DIST_SERVER";
const RUSTUP_ENV_UPDATE_ROOT: &str = "RUSTUP_UPDATE_ROOT";
const OPENAI_ENV_API_KEY: &str = "OPENAI_API_KEY";
const OPENAI_ENV_BASE_URL: &str = "OPENAI_BASE_URL";
const OPENAI_ENV_API_BASE: &str = "OPENAI_API_BASE";
const OPENAI_ENV_ORG_ID: &str = "OPENAI_ORG_ID";

// ── DTOs（保持与前端字段兼容）────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvVarDto {
    pub name: String,
    pub value: String,
    pub persisted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManagerEnvStateDto {
    pub manager: String,
    pub env_vars: Vec<EnvVarDto>,
    pub effective_value: String,
    pub effective_source: String,
    pub active_profile_id: String,
    pub matched_profile_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvProfileSummaryDto {
    pub profile_id: String,
    pub name: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManagerEnvConfigDto {
    pub manager: String,
    pub active: String,
    pub profiles: Vec<EnvProfileSummaryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvConfigDto {
    pub managers: Vec<ManagerEnvConfigDto>,
}

// ── env.toml profiles ───────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Default)]
struct RawNpmProfile {
    name: Option<String>,
    registry: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct RawPipProfile {
    name: Option<String>,
    index_url: Option<String>,
    trusted_host: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct RawUvProfile {
    name: Option<String>,
    index_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct RawRustupProfile {
    name: Option<String>,
    dist_server: Option<String>,
    update_root: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
struct RawOpenaiProfile {
    name: Option<String>,
    api_key: Option<String>,
    base_url: Option<String>,
    org_id: Option<String>,
}

macro_rules! env_section {
    ($name:ident, $profile:ty) => {
        #[derive(Debug, Deserialize, Default)]
        struct $name {
            active: Option<String>,
            profiles: Option<HashMap<String, $profile>>,
        }
    };
}

env_section!(RawNpmSection, RawNpmProfile);
env_section!(RawPipSection, RawPipProfile);
env_section!(RawUvSection, RawUvProfile);
env_section!(RawRustupSection, RawRustupProfile);
env_section!(RawOpenaiSection, RawOpenaiProfile);

#[derive(Default)]
struct ParsedEnvConfig {
    npm: RawNpmSection,
    pip: RawPipSection,
    uv: RawUvSection,
    rustup: RawRustupSection,
    openai: RawOpenaiSection,
}

fn parse_section<T>(table: &toml::map::Map<String, toml::Value>, key: &str) -> T
where
    T: for<'de> Deserialize<'de> + Default,
{
    table
        .get(key)
        .and_then(|v| v.clone().try_into().ok())
        .unwrap_or_default()
}

fn parse_env_config(path: &Path) -> Result<ParsedEnvConfig, String> {
    if !path.exists() {
        return Ok(ParsedEnvConfig::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let raw: toml::Value =
        toml::from_str(&s).map_err(|e| format!("解析 config.toml [env] 段失败: {e}"))?;
    let root = raw.as_table().cloned().unwrap_or_default();
    let env = root
        .get("env")
        .and_then(|v| v.as_table())
        .ok_or_else(|| "config.toml 须包含 [env.*] 段".to_string())?;
    Ok(ParsedEnvConfig {
        npm: parse_section(env, "npm"),
        pip: parse_section(env, "pip"),
        uv: parse_section(env, "uv"),
        rustup: parse_section(env, "rustup"),
        openai: parse_section(env, "openai"),
    })
}

// ── Windows user env ────────────────────────────────────────────────────────

#[cfg(windows)]
fn notify_env_changed() {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn SendMessageTimeoutW(
            h_wnd: isize,
            msg: u32,
            wparam: usize,
            lparam: *const u16,
            flags: u32,
            timeout: u32,
            result: *mut usize,
        ) -> isize;
    }

    const HWND_BROADCAST: isize = 0xFFFF;
    const WM_SETTINGCHANGE: u32 = 0x001A;
    const SMTO_ABORTIFHUNG: u32 = 0x0002;

    let env_wide: Vec<u16> = OsStr::new("Environment")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut result: usize = 0;
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            env_wide.as_ptr(),
            SMTO_ABORTIFHUNG,
            1000,
            &mut result,
        );
    }
}

#[cfg(windows)]
fn read_user_env(name: &str) -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let env = hkcu.open_subkey("Environment").ok()?;
    if let Ok(v) = env.get_value::<String, _>(name) {
        if !v.is_empty() {
            return Some(v);
        }
    }
    for item in env.enum_values().filter_map(Result::ok) {
        if item.0.eq_ignore_ascii_case(name) {
            if let Ok(v) = env.get_value::<String, _>(&item.0) {
                if !v.is_empty() {
                    return Some(v);
                }
            }
        }
    }
    None
}

#[cfg(not(windows))]
fn read_user_env(_name: &str) -> Option<String> {
    None
}

#[cfg(windows)]
fn set_user_env(name: &str, value: Option<&str>) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (env, _) = hkcu
        .create_subkey("Environment")
        .map_err(|e| format!("打开 Environment 注册表失败: {e}"))?;
    match value {
        Some(v) if !v.is_empty() => {
            env.set_value(name, &v)
                .map_err(|e| format!("设置 env {name} 失败: {e}"))?;
            std::env::set_var(name, v);
        }
        _ => {
            let _ = env.delete_value(name);
            std::env::remove_var(name);
        }
    }
    notify_env_changed();
    Ok(())
}

#[cfg(not(windows))]
fn set_user_env(_name: &str, _value: Option<&str>) -> Result<(), String> {
    Err("非 Windows 平台请手动写入 shell 环境变量".to_string())
}

fn read_process_env(name: &str) -> Option<String> {
    if let Ok(v) = std::env::var(name) {
        if !v.is_empty() {
            return Some(v);
        }
    }
    for (key, val) in std::env::vars() {
        if key.eq_ignore_ascii_case(name) && !val.is_empty() {
            return Some(val);
        }
    }
    None
}

fn read_effective_env(name: &str) -> Option<String> {
    #[cfg(windows)]
    if let Some(v) = read_user_env(name) {
        return Some(v);
    }
    read_process_env(name)
}

fn collect_env_var(name: &str) -> EnvVarDto {
    let persisted = read_user_env(name).unwrap_or_default();
    EnvVarDto {
        name: name.to_string(),
        value: read_effective_env(name).unwrap_or_default(),
        persisted: !persisted.is_empty(),
    }
}

fn mask_secret(value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    if value.len() <= 8 {
        return "*".repeat(value.len());
    }
    format!("{}…{}", &value[..4], &value[value.len() - 4..])
}

fn collect_env_var_secret(name: &str) -> EnvVarDto {
    let mut dto = collect_env_var(name);
    if !dto.value.is_empty() {
        dto.value = mask_secret(&dto.value);
    }
    dto
}

fn state_shell(
    manager: &str,
    active: &str,
    env_vars: Vec<EnvVarDto>,
    effective_value: String,
    matched: Option<String>,
) -> ManagerEnvStateDto {
    let has_env = env_vars.iter().any(|e| !e.value.is_empty());
    ManagerEnvStateDto {
        manager: manager.to_string(),
        env_vars,
        effective_value,
        effective_source: if has_env {
            "env".to_string()
        } else {
            "none".to_string()
        },
        active_profile_id: active.to_string(),
        matched_profile_id: matched,
    }
}

// ── profile 解析 ────────────────────────────────────────────────────────────

fn resolve_npm_registry(p: &RawNpmProfile) -> String {
    p.registry
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string()
}

fn resolve_pip_index(p: &RawPipProfile) -> (String, String) {
    let index = p
        .index_url
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let trusted = p
        .trusted_host
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    (index, trusted)
}

fn resolve_uv_index(p: &RawUvProfile) -> String {
    p.index_url
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string()
}

fn resolve_rustup_profile(p: &RawRustupProfile) -> (String, String) {
    let dist = p
        .dist_server
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .trim_end_matches('/')
        .to_string();
    if dist.is_empty() {
        return (String::new(), String::new());
    }
    let update = p
        .update_root
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/').to_string())
        .unwrap_or_else(|| format!("{dist}/rustup"));
    (dist, update)
}

// ── apply / query ─────────────────────────────────────────────────────────────

fn apply_npm(p: &RawNpmProfile) -> Result<String, String> {
    let reg = resolve_npm_registry(p);
    set_user_env(
        NPM_ENV_REGISTRY,
        if reg.is_empty() { None } else { Some(&reg) },
    )?;
    Ok(if reg.is_empty() {
        "已清除 NPM_CONFIG_REGISTRY（官方 npm registry）".to_string()
    } else {
        format!("已设置 NPM_CONFIG_REGISTRY={reg}")
    })
}

fn apply_pip(p: &RawPipProfile) -> Result<String, String> {
    let (index, trusted) = resolve_pip_index(p);
    set_user_env(
        PIP_ENV_INDEX_URL,
        if index.is_empty() { None } else { Some(&index) },
    )?;
    set_user_env(
        PIP_ENV_TRUSTED_HOST,
        if trusted.is_empty() {
            None
        } else {
            Some(&trusted)
        },
    )?;
    Ok(format!("已设置 PIP_INDEX_URL={index}"))
}

fn apply_uv(p: &RawUvProfile) -> Result<String, String> {
    let index = resolve_uv_index(p);
    set_user_env(
        UV_ENV_DEFAULT_INDEX,
        if index.is_empty() { None } else { Some(&index) },
    )?;
    set_user_env(
        UV_ENV_INDEX_URL,
        if index.is_empty() { None } else { Some(&index) },
    )?;
    Ok(if index.is_empty() {
        "已清除 UV 镜像 env（官方 PyPI）".to_string()
    } else {
        format!("已设置 UV_DEFAULT_INDEX={index}")
    })
}

fn apply_rustup(p: &RawRustupProfile) -> Result<String, String> {
    let (dist, update) = resolve_rustup_profile(p);
    if dist.is_empty() {
        set_user_env(RUSTUP_ENV_DIST_SERVER, None)?;
        set_user_env(RUSTUP_ENV_UPDATE_ROOT, None)?;
        return Ok("已清除 Rustup 镜像 env（官方 static.rust-lang.org）".to_string());
    }
    set_user_env(RUSTUP_ENV_DIST_SERVER, Some(&dist))?;
    set_user_env(RUSTUP_ENV_UPDATE_ROOT, Some(&update))?;
    Ok(format!(
        "已设置 RUSTUP_DIST_SERVER={dist}，RUSTUP_UPDATE_ROOT={update}"
    ))
}

fn apply_openai(p: &RawOpenaiProfile) -> Result<String, String> {
    let api_key = p.api_key.as_deref().map(str::trim).unwrap_or("");
    let base_url = p.base_url.as_deref().map(str::trim).unwrap_or("");
    let org_id = p.org_id.as_deref().map(str::trim).unwrap_or("");
    set_user_env(
        OPENAI_ENV_API_KEY,
        if api_key.is_empty() {
            None
        } else {
            Some(api_key)
        },
    )?;
    set_user_env(
        OPENAI_ENV_BASE_URL,
        if base_url.is_empty() {
            None
        } else {
            Some(base_url)
        },
    )?;
    set_user_env(
        OPENAI_ENV_API_BASE,
        if base_url.is_empty() {
            None
        } else {
            Some(base_url)
        },
    )?;
    set_user_env(
        OPENAI_ENV_ORG_ID,
        if org_id.is_empty() {
            None
        } else {
            Some(org_id)
        },
    )?;
    Ok(if base_url.is_empty() && api_key.is_empty() {
        "已清除 OpenAI 相关 env".to_string()
    } else {
        format!("已应用 OpenAI env（base_url={base_url}）")
    })
}

fn query_npm(active: &str, profiles: &HashMap<String, RawNpmProfile>) -> ManagerEnvStateDto {
    let reg = read_effective_env(NPM_ENV_REGISTRY).unwrap_or_default();
    state_shell(
        "npm",
        active,
        vec![collect_env_var(NPM_ENV_REGISTRY)],
        if reg.is_empty() {
            "官方 npm registry".to_string()
        } else {
            reg.clone()
        },
        profiles.iter().find_map(|(id, p)| {
            if resolve_npm_registry(p) == reg {
                Some(id.clone())
            } else {
                None
            }
        }),
    )
}

fn query_pip(active: &str, profiles: &HashMap<String, RawPipProfile>) -> ManagerEnvStateDto {
    let index = read_effective_env(PIP_ENV_INDEX_URL).unwrap_or_default();
    let trusted = read_effective_env(PIP_ENV_TRUSTED_HOST).unwrap_or_default();
    state_shell(
        "pip",
        active,
        vec![
            collect_env_var(PIP_ENV_INDEX_URL),
            collect_env_var(PIP_ENV_TRUSTED_HOST),
        ],
        index.clone(),
        profiles.iter().find_map(|(id, p)| {
            let (i, t) = resolve_pip_index(p);
            if i == index && t == trusted {
                Some(id.clone())
            } else {
                None
            }
        }),
    )
}

fn query_uv(active: &str, profiles: &HashMap<String, RawUvProfile>) -> ManagerEnvStateDto {
    let index = read_effective_env(UV_ENV_DEFAULT_INDEX)
        .or_else(|| read_effective_env(UV_ENV_INDEX_URL))
        .unwrap_or_default();
    state_shell(
        "uv",
        active,
        vec![
            collect_env_var(UV_ENV_DEFAULT_INDEX),
            collect_env_var(UV_ENV_INDEX_URL),
        ],
        index.clone(),
        profiles.iter().find_map(|(id, p)| {
            if resolve_uv_index(p) == index {
                Some(id.clone())
            } else {
                None
            }
        }),
    )
}

fn query_rustup(active: &str, profiles: &HashMap<String, RawRustupProfile>) -> ManagerEnvStateDto {
    let dist = read_effective_env(RUSTUP_ENV_DIST_SERVER).unwrap_or_default();
    let update = read_effective_env(RUSTUP_ENV_UPDATE_ROOT).unwrap_or_default();
    state_shell(
        "rustup",
        active,
        vec![
            collect_env_var(RUSTUP_ENV_DIST_SERVER),
            collect_env_var(RUSTUP_ENV_UPDATE_ROOT),
        ],
        if dist.is_empty() {
            "https://static.rust-lang.org".to_string()
        } else {
            dist.clone()
        },
        profiles.iter().find_map(|(id, p)| {
            let (d, u) = resolve_rustup_profile(p);
            if d == dist && u == update {
                Some(id.clone())
            } else {
                None
            }
        }),
    )
}

fn query_openai(active: &str, profiles: &HashMap<String, RawOpenaiProfile>) -> ManagerEnvStateDto {
    let base = read_effective_env(OPENAI_ENV_BASE_URL)
        .or_else(|| read_effective_env(OPENAI_ENV_API_BASE))
        .unwrap_or_default();
    state_shell(
        "openai",
        active,
        vec![
            collect_env_var_secret(OPENAI_ENV_API_KEY),
            collect_env_var(OPENAI_ENV_BASE_URL),
            collect_env_var(OPENAI_ENV_ORG_ID),
        ],
        if base.is_empty() {
            "https://api.openai.com/v1".to_string()
        } else {
            base.clone()
        },
        profiles.iter().find_map(|(id, p)| {
            let pk = p.api_key.as_deref().unwrap_or("");
            let bu = p.base_url.as_deref().unwrap_or("");
            let actual_key = read_effective_env(OPENAI_ENV_API_KEY).unwrap_or_default();
            if bu == base && (pk.is_empty() || actual_key == pk) {
                Some(id.clone())
            } else {
                None
            }
        }),
    )
}

// ── summaries / config load ───────────────────────────────────────────────────

fn profile_summaries<T, F>(
    profiles: &HashMap<String, T>,
    summary_fn: F,
) -> Vec<EnvProfileSummaryDto>
where
    F: Fn(&T) -> String,
    T: ProfileName,
{
    let mut out: Vec<_> = profiles
        .iter()
        .map(|(id, p)| EnvProfileSummaryDto {
            profile_id: id.clone(),
            name: get_name(p, id),
            summary: summary_fn(p),
        })
        .collect();
    out.sort_by(|a, b| a.profile_id.cmp(&b.profile_id));
    out
}

fn get_name<T>(p: &T, id: &str) -> String
where
    T: ProfileName,
{
    p.profile_name().unwrap_or_else(|| id.to_string())
}

trait ProfileName {
    fn profile_name(&self) -> Option<String>;
}

impl ProfileName for RawNpmProfile {
    fn profile_name(&self) -> Option<String> {
        self.name.clone()
    }
}
impl ProfileName for RawPipProfile {
    fn profile_name(&self) -> Option<String> {
        self.name.clone()
    }
}
impl ProfileName for RawUvProfile {
    fn profile_name(&self) -> Option<String> {
        self.name.clone()
    }
}
impl ProfileName for RawRustupProfile {
    fn profile_name(&self) -> Option<String> {
        self.name.clone()
    }
}
impl ProfileName for RawOpenaiProfile {
    fn profile_name(&self) -> Option<String> {
        self.name.clone()
    }
}

impl ParsedEnvConfig {
    fn profiles<T: Clone + Default>(section: &impl EnvSection<T>) -> HashMap<String, T> {
        section.profiles().clone().unwrap_or_default()
    }

    fn active(section: &impl EnvSectionActive) -> String {
        section.active().clone().unwrap_or_default()
    }
}

trait EnvSection<T> {
    fn profiles(&self) -> &Option<HashMap<String, T>>;
}

trait EnvSectionActive {
    fn active(&self) -> &Option<String>;
}

macro_rules! impl_env_section {
    ($sec:ty, $prof:ty) => {
        impl EnvSection<$prof> for $sec {
            fn profiles(&self) -> &Option<HashMap<String, $prof>> {
                &self.profiles
            }
        }
        impl EnvSectionActive for $sec {
            fn active(&self) -> &Option<String> {
                &self.active
            }
        }
    };
}

impl_env_section!(RawNpmSection, RawNpmProfile);
impl_env_section!(RawPipSection, RawPipProfile);
impl_env_section!(RawUvSection, RawUvProfile);
impl_env_section!(RawRustupSection, RawRustupProfile);
impl_env_section!(RawOpenaiSection, RawOpenaiProfile);

pub fn load_env_config(path: &Path) -> Result<EnvConfigDto, String> {
    let cfg = parse_env_config(path)?;
    Ok(EnvConfigDto {
        managers: vec![
            ManagerEnvConfigDto {
                manager: "npm".into(),
                active: ParsedEnvConfig::active(&cfg.npm),
                profiles: profile_summaries(&ParsedEnvConfig::profiles(&cfg.npm), |p| {
                    let r = resolve_npm_registry(p);
                    if r.is_empty() {
                        "官方 npm".into()
                    } else {
                        r
                    }
                }),
            },
            ManagerEnvConfigDto {
                manager: "pip".into(),
                active: ParsedEnvConfig::active(&cfg.pip),
                profiles: profile_summaries(&ParsedEnvConfig::profiles(&cfg.pip), |p| {
                    resolve_pip_index(p).0
                }),
            },
            ManagerEnvConfigDto {
                manager: "uv".into(),
                active: ParsedEnvConfig::active(&cfg.uv),
                profiles: profile_summaries(&ParsedEnvConfig::profiles(&cfg.uv), |p| {
                    let i = resolve_uv_index(p);
                    if i.is_empty() {
                        "官方 PyPI".into()
                    } else {
                        i
                    }
                }),
            },
            ManagerEnvConfigDto {
                manager: "rustup".into(),
                active: ParsedEnvConfig::active(&cfg.rustup),
                profiles: profile_summaries(&ParsedEnvConfig::profiles(&cfg.rustup), |p| {
                    let (d, u) = resolve_rustup_profile(p);
                    if d.is_empty() {
                        "官方 static.rust-lang.org".into()
                    } else {
                        format!("{d} · {u}")
                    }
                }),
            },
            ManagerEnvConfigDto {
                manager: "openai".into(),
                active: ParsedEnvConfig::active(&cfg.openai),
                profiles: profile_summaries(&ParsedEnvConfig::profiles(&cfg.openai), |p| {
                    p.base_url
                        .clone()
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "https://api.openai.com/v1".into())
                }),
            },
        ],
    })
}

pub fn get_env_states(path: &Path) -> Result<Vec<ManagerEnvStateDto>, String> {
    let cfg = parse_env_config(path)?;
    Ok(MANAGERS
        .iter()
        .map(|&manager| {
            let active = match manager {
                "npm" => ParsedEnvConfig::active(&cfg.npm),
                "pip" => ParsedEnvConfig::active(&cfg.pip),
                "uv" => ParsedEnvConfig::active(&cfg.uv),
                "rustup" => ParsedEnvConfig::active(&cfg.rustup),
                "openai" => ParsedEnvConfig::active(&cfg.openai),
                _ => String::new(),
            };
            match manager {
                "npm" => query_npm(&active, &ParsedEnvConfig::profiles(&cfg.npm)),
                "pip" => query_pip(&active, &ParsedEnvConfig::profiles(&cfg.pip)),
                "uv" => query_uv(&active, &ParsedEnvConfig::profiles(&cfg.uv)),
                "rustup" => query_rustup(&active, &ParsedEnvConfig::profiles(&cfg.rustup)),
                "openai" => query_openai(&active, &ParsedEnvConfig::profiles(&cfg.openai)),
                _ => unreachable!(),
            }
        })
        .collect())
}

fn update_active_in_env_toml(path: &Path, manager: &str, profile_id: &str) -> Result<(), String> {
    let content = if path.exists() {
        std::fs::read_to_string(path).map_err(|e| e.to_string())?
    } else {
        String::new()
    };
    let mut val: toml::Value = if content.trim().is_empty() {
        toml::Value::Table(toml::map::Map::new())
    } else {
        toml::from_str(&content).map_err(|e| format!("解析 config.toml 失败: {e}"))?
    };
    if !val.is_table() {
        val = toml::Value::Table(toml::map::Map::new());
    }
    if let Some(root) = val.as_table_mut() {
        let env = root
            .entry("env")
            .or_insert_with(|| toml::Value::Table(toml::map::Map::new()));
        if let Some(env_table) = env.as_table_mut() {
            let section = env_table
                .entry(manager.to_string())
                .or_insert_with(|| toml::Value::Table(toml::map::Map::new()));
            if let Some(sec) = section.as_table_mut() {
                sec.insert(
                    "active".to_string(),
                    toml::Value::String(profile_id.to_string()),
                );
            }
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(
        path,
        toml::to_string_pretty(&val).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

pub fn apply_env_profile(path: &Path, manager: &str, profile_id: &str) -> Result<String, String> {
    let cfg = parse_env_config(path)?;
    let msg = match manager {
        "npm" => {
            let profiles = ParsedEnvConfig::profiles(&cfg.npm);
            let p = profiles
                .get(profile_id)
                .ok_or_else(|| format!("npm 下未找到 profile: {profile_id}"))?;
            apply_npm(p)?
        }
        "pip" => {
            let profiles = ParsedEnvConfig::profiles(&cfg.pip);
            let p = profiles
                .get(profile_id)
                .ok_or_else(|| format!("pip 下未找到 profile: {profile_id}"))?;
            apply_pip(p)?
        }
        "uv" => {
            let profiles = ParsedEnvConfig::profiles(&cfg.uv);
            let p = profiles
                .get(profile_id)
                .ok_or_else(|| format!("uv 下未找到 profile: {profile_id}"))?;
            apply_uv(p)?
        }
        "rustup" => {
            let profiles = ParsedEnvConfig::profiles(&cfg.rustup);
            let p = profiles
                .get(profile_id)
                .ok_or_else(|| format!("rustup 下未找到 profile: {profile_id}"))?;
            apply_rustup(p)?
        }
        "openai" => {
            let profiles = ParsedEnvConfig::profiles(&cfg.openai);
            let p = profiles
                .get(profile_id)
                .ok_or_else(|| format!("openai 下未找到 profile: {profile_id}"))?;
            apply_openai(p)?
        }
        _ => return Err(format!("不支持的环境变量类别: {manager}")),
    };
    update_active_in_env_toml(path, manager, profile_id)?;
    Ok(msg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rustup_resolve_update_root_default() {
        let p = RawRustupProfile {
            name: None,
            dist_server: Some("https://rsproxy.cn".into()),
            update_root: None,
        };
        let (d, u) = resolve_rustup_profile(&p);
        assert_eq!(d, "https://rsproxy.cn");
        assert_eq!(u, "https://rsproxy.cn/rustup");
    }

    #[test]
    fn mask_secret_short() {
        assert_eq!(mask_secret("abc"), "***");
    }
}

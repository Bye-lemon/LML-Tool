// Windows 当前用户 LAN 代理：通过 WinINet 管理手动代理和设置脚本。
// 配置为两类独立 profile：server_profiles（代理地址）、bypass_profiles（排除规则）。

use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;
#[cfg(windows)]
pub(crate) mod windows;

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub struct ProxyConfigDto {
    pub use_setup_script: Option<bool>,
    pub setup_script_url: Option<String>,
    pub default_server_profile: String,
    pub default_bypass_profiles: Vec<String>,
    pub bypass_local: bool,
    pub server_profiles: Vec<ServerProfileDto>,
    pub bypass_profiles: Vec<BypassProfileDto>,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub struct ServerProfileDto {
    pub profile_id: String,
    pub name: String,
    pub server: String,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub struct BypassProfileDto {
    pub profile_id: String,
    pub name: String,
    pub entries: Vec<BypassEntryDto>,
    pub bypass_display: String,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub struct BypassEntryDto {
    pub pattern: String,
    pub comment: String,
}

#[derive(Debug, Deserialize)]
struct RawProxyToml {
    proxy: Option<RawProxySection>,
}

#[derive(Debug, Deserialize)]
struct RawProxySection {
    use_setup_script: Option<bool>,
    setup_script_url: Option<String>,
    default_profile: Option<String>,
    default_server_profile: Option<String>,
    default_bypass_profile: Option<String>,
    default_bypass_profiles: Option<Vec<String>>,
    #[serde(default)]
    bypass_local: bool,
    server_profiles: Option<HashMap<String, RawServerProfile>>,
    bypass_profiles: Option<HashMap<String, RawBypassProfile>>,
    servers: Option<HashMap<String, RawServerProfile>>,
    bypass_groups: Option<HashMap<String, RawBypassProfile>>,
    profiles: Option<HashMap<String, RawLegacyProfile>>,
}

#[derive(Debug, Deserialize)]
struct RawServerProfile {
    name: Option<String>,
    server: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawBypassProfile {
    name: Option<String>,
    entries: Option<Vec<RawBypassEntry>>,
    #[serde(default)]
    #[allow(dead_code)]
    // accepted in TOML for forward compat; profile-level bypass_local unused today
    bypass_local: bool,
    bypass: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawBypassEntry {
    pattern: Option<String>,
    comment: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawLegacyProfile {
    name: Option<String>,
    server_id: Option<String>,
    server: Option<String>,
    bypass_groups: Option<Vec<String>>,
    bypass: Option<String>,
    #[serde(default)]
    bypass_local: bool,
}

struct ParsedProxyConfig {
    use_setup_script: Option<bool>,
    setup_script_url: Option<String>,
    default_server_profile: String,
    default_bypass_profiles: Vec<String>,
    bypass_local: bool,
    server_profiles: HashMap<String, ServerProfileDto>,
    bypass_profiles: HashMap<String, BypassProfileDto>,
    legacy_profiles: HashMap<String, RawLegacyProfile>,
}

fn parse_server_profile(profile_id: &str, p: &RawServerProfile) -> Option<ServerProfileDto> {
    let name = p.name.as_deref().unwrap_or("").trim().to_string();
    let server = p.server.as_deref().unwrap_or("").trim().to_string();
    if name.is_empty() || server.is_empty() {
        return None;
    }
    Some(ServerProfileDto {
        profile_id: profile_id.to_string(),
        name,
        server,
    })
}

fn split_bypass_patterns(bypass: &str) -> Vec<String> {
    bypass
        .split(';')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "<local>")
        .collect()
}

fn parse_bypass_entries(raw: &RawBypassProfile) -> Vec<BypassEntryDto> {
    if let Some(entries) = &raw.entries {
        let parsed = entries
            .iter()
            .filter_map(|e| {
                let pattern = e.pattern.as_deref().unwrap_or("").trim().to_string();
                if pattern.is_empty() {
                    return None;
                }
                Some(BypassEntryDto {
                    pattern,
                    comment: e.comment.as_deref().unwrap_or("").trim().to_string(),
                })
            })
            .collect::<Vec<_>>();
        if !parsed.is_empty() {
            return parsed;
        }
    }
    if let Some(legacy) = raw.bypass.as_deref() {
        return split_bypass_patterns(legacy)
            .into_iter()
            .map(|pattern| BypassEntryDto {
                pattern,
                comment: String::new(),
            })
            .collect();
    }
    vec![]
}

fn format_bypass_display(entries: &[BypassEntryDto]) -> String {
    entries
        .iter()
        .map(|e| e.pattern.clone())
        .collect::<Vec<_>>()
        .join("; ")
}

fn parse_bypass_profile(profile_id: &str, p: &RawBypassProfile) -> Option<BypassProfileDto> {
    let name = p.name.as_deref().unwrap_or("").trim().to_string();
    if name.is_empty() {
        return None;
    }
    let entries = parse_bypass_entries(p);
    if entries.is_empty() {
        return None;
    }
    let bypass_display = format_bypass_display(&entries);
    Some(BypassProfileDto {
        profile_id: profile_id.to_string(),
        name,
        entries,
        bypass_display,
    })
}

fn parse_default_bypass_profiles(section: &RawProxySection) -> Vec<String> {
    if let Some(ids) = &section.default_bypass_profiles {
        return ids
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
    }
    if let Some(id) = section.default_bypass_profile.as_deref() {
        let id = id.trim();
        if !id.is_empty() {
            return vec![id.to_string()];
        }
    }
    vec![]
}

fn parse_raw_config(raw: RawProxyToml) -> ParsedProxyConfig {
    let section = raw.proxy.unwrap_or(RawProxySection {
        use_setup_script: None,
        setup_script_url: None,
        default_profile: None,
        default_server_profile: None,
        default_bypass_profile: None,
        default_bypass_profiles: None,
        bypass_local: false,
        server_profiles: None,
        bypass_profiles: None,
        servers: None,
        bypass_groups: None,
        profiles: None,
    });

    let default_bypass_profiles = parse_default_bypass_profiles(&section);
    let default_server_profile = section
        .default_server_profile
        .or(section.default_profile)
        .unwrap_or_default();

    let server_source = section
        .server_profiles
        .or(section.servers)
        .unwrap_or_default();
    let server_profiles: HashMap<String, ServerProfileDto> = server_source
        .into_iter()
        .filter_map(|(id, p)| parse_server_profile(&id, &p).map(|dto| (id, dto)))
        .collect();

    let bypass_source = section
        .bypass_profiles
        .or(section.bypass_groups)
        .unwrap_or_default();
    let bypass_profiles: HashMap<String, BypassProfileDto> = bypass_source
        .into_iter()
        .filter_map(|(id, p)| parse_bypass_profile(&id, &p).map(|dto| (id, dto)))
        .collect();

    let legacy_profiles = section.profiles.unwrap_or_default();

    ParsedProxyConfig {
        use_setup_script: section.use_setup_script,
        setup_script_url: section.setup_script_url,
        default_server_profile,
        default_bypass_profiles,
        bypass_local: section.bypass_local,
        server_profiles,
        bypass_profiles,
        legacy_profiles,
    }
}

fn load_parsed_config(
    path: &Path,
) -> Result<ParsedProxyConfig, Box<dyn std::error::Error + Send + Sync>> {
    if !path.exists() {
        return Ok(ParsedProxyConfig {
            use_setup_script: None,
            setup_script_url: None,
            default_server_profile: String::new(),
            default_bypass_profiles: Vec::new(),
            bypass_local: false,
            server_profiles: HashMap::new(),
            bypass_profiles: HashMap::new(),
            legacy_profiles: HashMap::new(),
        });
    }
    let s = std::fs::read_to_string(path)?;
    let raw: RawProxyToml = toml::from_str(&s)?;
    Ok(parse_raw_config(raw))
}

pub fn load_proxy_config(
    path: &Path,
) -> Result<ProxyConfigDto, Box<dyn std::error::Error + Send + Sync>> {
    let parsed = load_parsed_config(path)?;
    Ok(ProxyConfigDto {
        use_setup_script: parsed.use_setup_script,
        setup_script_url: parsed.setup_script_url,
        default_server_profile: parsed.default_server_profile,
        default_bypass_profiles: parsed.default_bypass_profiles,
        bypass_local: parsed.bypass_local,
        server_profiles: parsed.server_profiles.values().cloned().collect(),
        bypass_profiles: parsed.bypass_profiles.values().cloned().collect(),
    })
}

pub fn proxy_config_for_mcp(
    path: &Path,
) -> Result<serde_json::Value, Box<dyn std::error::Error + Send + Sync>> {
    let mut config = load_proxy_config(path)?;
    for profile in &mut config.server_profiles {
        profile.server = redact_proxy_credentials(&profile.server);
    }
    Ok(serde_json::to_value(config)?)
}

fn redact_proxy_credentials(server: &str) -> String {
    if let Ok(mut url) = reqwest::Url::parse(server) {
        if !url.username().is_empty() || url.password().is_some() {
            let _ = url.set_username("");
            let _ = url.set_password(None);
            return url.to_string();
        }
    }
    server
        .rsplit_once('@')
        .map(|(_, host)| host.to_string())
        .unwrap_or_else(|| server.to_string())
}

#[cfg(target_os = "windows")]
fn set_proxy_registry(
    enable: bool,
    server: Option<&str>,
    override_list: Option<&str>,
) -> Result<(), String> {
    let before = windows::read()?;
    let mut target = before.clone();
    target.set_manual(enable);
    if enable {
        let server = server.unwrap_or("").trim();
        if server.is_empty() {
            return Err("启用代理时必须提供 server (host:port)".to_string());
        }
        target.server = server.to_string();
        target.bypass = override_list.unwrap_or("").to_string();
    }
    windows::apply(&before, &target)
}

#[cfg(not(target_os = "windows"))]
fn set_proxy_registry(
    _enable: bool,
    _server: Option<&str>,
    _override_list: Option<&str>,
) -> Result<(), String> {
    Err("本地代理管理仅支持 Windows".to_string())
}

fn build_proxy_override(entries: &[BypassEntryDto], bypass_local: bool) -> String {
    let mut parts: Vec<String> = entries.iter().map(|e| e.pattern.clone()).collect();
    if bypass_local {
        parts.push("<local>".to_string());
    }
    parts.join(";")
}

fn merge_bypass_entries(
    parsed: &ParsedProxyConfig,
    bypass_profile_ids: &[String],
) -> Result<Vec<BypassEntryDto>, String> {
    let mut entries: Vec<BypassEntryDto> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for id in bypass_profile_ids {
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        let profile = parsed
            .bypass_profiles
            .get(id)
            .ok_or_else(|| format!("未找到排除 profile「{}」", id))?;
        for entry in &profile.entries {
            if seen.insert(entry.pattern.clone()) {
                entries.push(entry.clone());
            }
        }
    }
    Ok(entries)
}

fn save_apply_preferences(
    config_path: &Path,
    manual: Option<(&str, &[String], bool)>,
    script: Option<(bool, &str)>,
) -> Result<(), String> {
    if config_path != crate::unified_config::config_path() {
        return Err("仅允许修改当前统一配置".into());
    }
    crate::unified_config::update_config(|root| update_apply_preferences(root, manual, script))
}

fn update_apply_preferences(
    root: &mut toml::Value,
    manual: Option<(&str, &[String], bool)>,
    script: Option<(bool, &str)>,
) -> Result<(), String> {
    let table = root.as_table_mut().ok_or("统一配置格式无效")?;
    let proxy = table
        .entry("proxy")
        .or_insert_with(|| toml::Value::Table(Default::default()))
        .as_table_mut()
        .ok_or("[proxy] 配置格式无效")?;
    if let Some((server_profile_id, bypass_profile_ids, bypass_local)) = manual {
        proxy.insert(
            "default_server_profile".to_string(),
            toml::Value::String(server_profile_id.trim().to_string()),
        );
        let arr: Vec<toml::Value> = bypass_profile_ids
            .iter()
            .map(|id| toml::Value::String(id.trim().to_string()))
            .filter(|v| !v.as_str().unwrap_or("").is_empty())
            .collect();
        proxy.insert(
            "default_bypass_profiles".to_string(),
            toml::Value::Array(arr),
        );
        proxy.remove("default_bypass_profile");
        proxy.insert(
            "bypass_local".to_string(),
            toml::Value::Boolean(bypass_local),
        );
    }
    if let Some((enabled, url)) = script {
        proxy.insert("use_setup_script".into(), toml::Value::Boolean(enabled));
        proxy.insert(
            "setup_script_url".into(),
            toml::Value::String(url.to_string()),
        );
    }
    Ok(())
}

pub fn apply_proxy(
    config_path: &Path,
    server_profile_id: &str,
    bypass_profile_ids: Vec<String>,
    bypass_local: bool,
) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let parsed = load_parsed_config(config_path).map_err(|e| e.to_string())?;
    let server = parsed
        .server_profiles
        .get(server_profile_id)
        .ok_or_else(|| format!("未找到代理 profile「{}」", server_profile_id))?;
    let entries = merge_bypass_entries(&parsed, &bypass_profile_ids)?;
    let override_list = build_proxy_override(&entries, bypass_local);
    set_proxy_registry(true, Some(&server.server), Some(&override_list))?;
    save_apply_preferences(
        config_path,
        Some((server_profile_id, &bypass_profile_ids, bypass_local)),
        None,
    )
    .map_err(|error| format!("系统代理已应用，偏好保存失败：{error}"))?;
    let bypass_names: Vec<String> = bypass_profile_ids
        .iter()
        .filter_map(|id| parsed.bypass_profiles.get(id).map(|p| p.name.clone()))
        .collect();
    let bypass_label = if bypass_names.is_empty() {
        "无".to_string()
    } else {
        bypass_names.join("、")
    };
    Ok(format!(
        "已应用代理「{}」+ 排除 [{}]：{}",
        server.name, bypass_label, server.server
    ))
}

#[derive(Debug, serde::Deserialize, specta::Type)]
pub struct ProxyApplySettings {
    pub enabled: bool,
    pub use_setup_script: bool,
    pub setup_script_url: String,
    #[serde(default = "apply_section_default")]
    pub apply_manual: bool,
    #[serde(default = "apply_section_default")]
    pub apply_setup_script: bool,
}

fn apply_section_default() -> bool {
    true
}

pub fn validate_setup_script_url(value: &str) -> Result<(), String> {
    if value.chars().any(char::is_control) {
        return Err("脚本地址不能包含控制字符".into());
    }
    let lower = value.trim().to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("请输入完整的 HTTP 或 HTTPS 脚本地址".into());
    }
    let url =
        reqwest::Url::parse(value.trim()).map_err(|_| "请输入完整的 HTTP 或 HTTPS 脚本地址")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("脚本地址仅支持 HTTP 或 HTTPS".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("脚本地址不支持内嵌账号密码".into());
    }
    Ok(())
}

pub fn apply_proxy_settings(
    config_path: &Path,
    server_profile_id: &str,
    bypass_profile_ids: Vec<String>,
    bypass_local: bool,
    settings: &ProxyApplySettings,
) -> Result<String, String> {
    if !settings.apply_manual && !settings.apply_setup_script {
        return Err("没有待应用的代理设置".into());
    }
    if settings.apply_setup_script && settings.setup_script_url.chars().any(char::is_control) {
        return Err("脚本地址不能包含控制字符".into());
    }
    if settings.apply_setup_script && settings.use_setup_script {
        validate_setup_script_url(&settings.setup_script_url)?;
    }
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let manual = if settings.apply_manual && settings.enabled {
        let parsed = load_parsed_config(config_path).map_err(|error| error.to_string())?;
        let server = parsed
            .server_profiles
            .get(server_profile_id)
            .ok_or_else(|| format!("未找到代理 profile「{server_profile_id}」"))?;
        if server.server.chars().any(char::is_control) {
            return Err("代理地址不能包含控制字符".into());
        }
        let entries = merge_bypass_entries(&parsed, &bypass_profile_ids)?;
        Some((
            server.server.clone(),
            build_proxy_override(&entries, bypass_local),
        ))
    } else {
        None
    };
    #[cfg(windows)]
    {
        let before = windows::read()?;
        let target = before.with_settings(settings, manual);
        windows::apply(&before, &target)?;
    }
    #[cfg(not(windows))]
    {
        let _ = manual;
        return Err("本地代理管理仅支持 Windows".into());
    }
    #[cfg(windows)]
    {
        save_apply_preferences(
            config_path,
            settings.apply_manual.then_some((
                server_profile_id,
                bypass_profile_ids.as_slice(),
                bypass_local,
            )),
            settings
                .apply_setup_script
                .then_some((settings.use_setup_script, settings.setup_script_url.trim())),
        )
        .map_err(|error| format!("系统代理已应用，偏好保存失败：{error}"))?;
        Ok(format!(
            "已应用系统代理设置：手动代理{}，设置脚本{}",
            if !settings.apply_manual {
                "保持原设置"
            } else if settings.enabled {
                "开启"
            } else {
                "关闭"
            },
            if !settings.apply_setup_script {
                "保持原设置"
            } else if settings.use_setup_script {
                "开启"
            } else {
                "关闭"
            }
        ))
    }
}

/// 兼容旧版单一 combined profile（[proxy.profiles.*] 内嵌 server + bypass）
pub fn apply_proxy_profile(config_path: &Path, profile_id: &str) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    let parsed = load_parsed_config(config_path).map_err(|e| e.to_string())?;
    let legacy = parsed
        .legacy_profiles
        .get(profile_id)
        .ok_or_else(|| "未找到该代理 profile".to_string())?;

    let server = if let Some(sid) = legacy.server_id.as_deref().filter(|s| !s.trim().is_empty()) {
        parsed
            .server_profiles
            .get(sid)
            .map(|s| s.server.clone())
            .unwrap_or_default()
    } else {
        legacy.server.as_deref().unwrap_or("").trim().to_string()
    };
    if server.is_empty() {
        return Err("代理 profile 缺少 server 或 server_id".to_string());
    }

    let mut entries: Vec<BypassEntryDto> = Vec::new();
    if let Some(group_ids) = &legacy.bypass_groups {
        for gid in group_ids {
            if let Some(group) = parsed.bypass_profiles.get(gid.trim()) {
                entries.extend(group.entries.clone());
            }
        }
    }
    if let Some(legacy_bypass) = legacy.bypass.as_deref() {
        for pattern in split_bypass_patterns(legacy_bypass) {
            entries.push(BypassEntryDto {
                pattern,
                comment: String::new(),
            });
        }
    }
    let override_list = build_proxy_override(&entries, legacy.bypass_local);
    set_proxy_registry(true, Some(&server), Some(&override_list))?;
    let name = legacy.name.as_deref().unwrap_or(profile_id);
    Ok(format!("已应用代理「{}」：{}", name, server))
}

pub fn disable_proxy() -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    set_proxy_registry(false, None, None)?;
    Ok("已关闭手动代理；设置脚本和自动检测保持原设置".to_string())
}

#[derive(Debug, serde::Serialize, specta::Type)]
pub struct CurrentProxyStateDto {
    pub enabled: bool,
    pub server: String,
    pub proxy_override: String,
    pub use_setup_script: bool,
    pub setup_script_url: String,
    pub auto_detect: bool,
}

#[cfg(target_os = "windows")]
pub fn get_current_proxy_state() -> Result<CurrentProxyStateDto, String> {
    windows::read().map(|snapshot| snapshot.state())
}

#[cfg(not(target_os = "windows"))]
pub fn get_current_proxy_state() -> Result<CurrentProxyStateDto, String> {
    Ok(CurrentProxyStateDto {
        enabled: false,
        server: String::new(),
        proxy_override: String::new(),
        use_setup_script: false,
        setup_script_url: String::new(),
        auto_detect: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn omitted_section_flags_preserve_legacy_full_apply() {
        let settings: ProxyApplySettings = serde_json::from_value(serde_json::json!({
            "enabled":true,"use_setup_script":false,"setup_script_url":""
        }))
        .unwrap();
        assert!(settings.apply_manual && settings.apply_setup_script);
    }

    #[test]
    fn preferences_only_update_the_selected_section() {
        let original: toml::Value = toml::from_str(
            r#"
[proxy]
default_server_profile = "saved"
default_bypass_profile = "legacy"
default_bypass_profiles = ["internal"]
bypass_local = true
use_setup_script = true
setup_script_url = "https://old.example/pac"
[proxy.server_profiles.saved]
server = "localhost:7890"
"#,
        )
        .unwrap();
        let mut script_only = original.clone();
        update_apply_preferences(
            &mut script_only,
            None,
            Some((false, "https://new.example/pac")),
        )
        .unwrap();
        for key in [
            "default_server_profile",
            "default_bypass_profile",
            "default_bypass_profiles",
            "bypass_local",
            "server_profiles",
        ] {
            assert_eq!(script_only["proxy"][key], original["proxy"][key]);
        }
        assert_eq!(
            script_only["proxy"]["use_setup_script"].as_bool(),
            Some(false)
        );
        assert_eq!(
            script_only["proxy"]["setup_script_url"].as_str(),
            Some("https://new.example/pac")
        );
        let mut manual_only = original.clone();
        let profiles = vec!["new".to_owned()];
        update_apply_preferences(&mut manual_only, Some(("other", &profiles, false)), None)
            .unwrap();
        assert_eq!(
            manual_only["proxy"]["use_setup_script"],
            original["proxy"]["use_setup_script"]
        );
        assert_eq!(
            manual_only["proxy"]["setup_script_url"],
            original["proxy"]["setup_script_url"]
        );
        assert_eq!(
            manual_only["proxy"]["default_server_profile"].as_str(),
            Some("other")
        );
    }

    #[test]
    fn script_preferences_are_optional_for_legacy_configs() {
        let old = parse_raw_config(toml::from_str("[proxy]\nbypass_local = true").unwrap());
        assert_eq!(old.use_setup_script, None);
        assert_eq!(old.setup_script_url, None);
        let new = parse_raw_config(
            toml::from_str(
                "[proxy]\nuse_setup_script = false\nsetup_script_url = 'http://localhost/config'",
            )
            .unwrap(),
        );
        assert_eq!(new.use_setup_script, Some(false));
        assert_eq!(
            new.setup_script_url.as_deref(),
            Some("http://localhost/config")
        );
    }

    #[test]
    fn validate_script_urls_without_fetching_or_requiring_pac_extension() {
        for url in [
            "http://127.0.0.1:8080/config",
            " https://proxy.example/script?version=2 ",
        ] {
            assert!(validate_setup_script_url(url).is_ok());
        }
        for url in [
            "",
            "relative.pac",
            "file:///C:/proxy.pac",
            "ftp://proxy.example/pac",
            "https://alice:secret@proxy.example/pac",
            "https://proxy.example/\0pac",
            "https://proxy.example/\npac",
        ] {
            assert!(validate_setup_script_url(url).is_err(), "{url:?}");
        }
    }

    #[test]
    fn load_split_profiles() {
        let raw: RawProxyToml = toml::from_str(
            r#"
[proxy]
default_server_profile = "clash"
default_bypass_profiles = ["local"]
bypass_local = true

[proxy.server_profiles.clash]
name = "Clash 本地"
server = "127.0.0.1:7890"

[proxy.bypass_profiles.local]
name = "本地网络"

[[proxy.bypass_profiles.local.entries]]
pattern = "localhost"
comment = "本机"

[[proxy.bypass_profiles.local.entries]]
pattern = "127.*"
"#,
        )
        .expect("parse");
        let parsed = parse_raw_config(raw);
        assert_eq!(parsed.server_profiles.len(), 1);
        assert_eq!(parsed.bypass_profiles.len(), 1);
        assert!(parsed.bypass_local);
        let bypass = &parsed.bypass_profiles["local"];
        assert!(bypass.bypass_display.contains("localhost"));
        assert!(!bypass.bypass_display.contains("<local>"));
    }

    #[test]
    fn merge_multiple_bypass_profiles() {
        let raw: RawProxyToml = toml::from_str(
            r#"
[proxy.server_profiles.clash]
name = "Clash"
server = "127.0.0.1:7890"

[proxy.bypass_profiles.a]
name = "A"
entries = [{ pattern = "localhost" }]

[proxy.bypass_profiles.b]
name = "B"
entries = [{ pattern = "10.*" }, { pattern = "localhost" }]
"#,
        )
        .expect("parse");
        let parsed = parse_raw_config(raw);
        let merged =
            merge_bypass_entries(&parsed, &["a".to_string(), "b".to_string()]).expect("merge");
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].pattern, "localhost");
        assert_eq!(merged[1].pattern, "10.*");
    }

    #[test]
    fn legacy_combined_profile_apply() {
        let raw: RawProxyToml = toml::from_str(
            r#"
[proxy.profiles.old]
name = "旧格式"
server = "127.0.0.1:8080"
bypass = "localhost;10.*"
bypass_local = false
"#,
        )
        .expect("parse");
        let parsed = parse_raw_config(raw);
        assert_eq!(parsed.legacy_profiles.len(), 1);
        let legacy = &parsed.legacy_profiles["old"];
        let entries = parse_bypass_entries(&RawBypassProfile {
            name: legacy.name.clone(),
            entries: None,
            bypass_local: legacy.bypass_local,
            bypass: legacy.bypass.clone(),
        });
        assert!(entries.iter().any(|e| e.pattern == "localhost"));
    }

    #[test]
    fn mcp_proxy_listing_redacts_url_credentials() {
        assert_eq!(
            redact_proxy_credentials("http://alice:secret@proxy.example:8080"),
            "http://proxy.example:8080/"
        );
        assert_eq!(redact_proxy_credentials("127.0.0.1:7890"), "127.0.0.1:7890");
    }
}

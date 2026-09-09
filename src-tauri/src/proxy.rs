// Windows 本地代理：读写 HKCU\...\Internet Settings，与系统「代理服务器」一致。
// 配置为两类独立 profile：server_profiles（代理地址）、bypass_profiles（排除规则）。

use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

const REG_PATH: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

#[derive(Debug, Clone, serde::Serialize)]
pub struct ProxyConfigDto {
    pub default_server_profile: String,
    pub default_bypass_profiles: Vec<String>,
    pub bypass_local: bool,
    pub server_profiles: Vec<ServerProfileDto>,
    pub bypass_profiles: Vec<BypassProfileDto>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ServerProfileDto {
    pub profile_id: String,
    pub name: String,
    pub server: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct BypassProfileDto {
    pub profile_id: String,
    pub name: String,
    pub entries: Vec<BypassEntryDto>,
    pub bypass_display: String,
}

#[derive(Debug, Clone, serde::Serialize)]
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
        default_server_profile: parsed.default_server_profile,
        default_bypass_profiles: parsed.default_bypass_profiles,
        bypass_local: parsed.bypass_local,
        server_profiles: parsed.server_profiles.values().cloned().collect(),
        bypass_profiles: parsed.bypass_profiles.values().cloned().collect(),
    })
}

#[cfg(target_os = "windows")]
fn set_proxy_registry(
    enable: bool,
    server: Option<&str>,
    override_list: Option<&str>,
) -> Result<(), String> {
    use std::process::Command;
    let enable_dword = if enable { "1" } else { "0" };
    let out = Command::new("reg")
        .args([
            "add",
            REG_PATH,
            "/v",
            "ProxyEnable",
            "/t",
            "REG_DWORD",
            "/d",
            enable_dword,
            "/f",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("设置 ProxyEnable 失败: {}", stderr.trim()));
    }
    if enable {
        let server = server.unwrap_or("").trim();
        if server.is_empty() {
            return Err("启用代理时必须提供 server (host:port)".to_string());
        }
        let out = Command::new("reg")
            .args([
                "add",
                REG_PATH,
                "/v",
                "ProxyServer",
                "/t",
                "REG_SZ",
                "/d",
                server,
                "/f",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("设置 ProxyServer 失败: {}", stderr.trim()));
        }
        let override_val = override_list.unwrap_or("");
        let out = Command::new("reg")
            .args([
                "add",
                REG_PATH,
                "/v",
                "ProxyOverride",
                "/t",
                "REG_SZ",
                "/d",
                override_val,
                "/f",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("设置 ProxyOverride 失败: {}", stderr.trim()));
        }
    }
    Ok(())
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
    server_profile_id: &str,
    bypass_profile_ids: &[String],
    bypass_local: bool,
) -> Result<(), String> {
    if !config_path.exists() {
        return Ok(());
    }
    if config_path != crate::unified_config::config_path() {
        return Err("仅允许修改当前统一配置".into());
    }
    crate::unified_config::update_config(|root| {
        let proxy = root
            .as_table_mut()
            .and_then(|t| t.get_mut("proxy"))
            .and_then(|v| v.as_table_mut())
            .ok_or_else(|| "配置中缺少 [proxy] 段".to_string())?;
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
        Ok(())
    })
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
    if entries.is_empty() && !bypass_local {
        return Err("请至少选择一个排除 profile，或启用「本地地址不走代理」".to_string());
    }
    let override_list = build_proxy_override(&entries, bypass_local);
    set_proxy_registry(true, Some(&server.server), Some(&override_list))?;
    save_apply_preferences(
        config_path,
        server_profile_id,
        &bypass_profile_ids,
        bypass_local,
    )?;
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
    Ok("已关闭本地代理".to_string())
}

#[derive(Debug, serde::Serialize)]
pub struct CurrentProxyStateDto {
    pub enabled: bool,
    pub server: String,
    pub proxy_override: String,
}

#[cfg(target_os = "windows")]
pub fn get_current_proxy_state() -> Result<CurrentProxyStateDto, String> {
    use std::process::Command;
    let mut enabled = false;
    let mut server = String::new();
    let mut proxy_override = String::new();

    let out = Command::new("reg")
        .args(["query", REG_PATH, "/v", "ProxyEnable"])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if stdout.contains("0x1") {
            enabled = true;
        }
    }

    let out = Command::new("reg")
        .args(["query", REG_PATH, "/v", "ProxyServer"])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if let Some(line) = stdout.lines().find(|l| l.trim().starts_with("ProxyServer")) {
            let line = line.trim();
            if let Some(pos) = line.find("REG_SZ") {
                server = line[pos + 6..].trim().to_string();
            }
        }
    }

    let out = Command::new("reg")
        .args(["query", REG_PATH, "/v", "ProxyOverride"])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if let Some(line) = stdout
            .lines()
            .find(|l| l.trim().starts_with("ProxyOverride"))
        {
            let line = line.trim();
            if let Some(pos) = line.find("REG_SZ") {
                proxy_override = line[pos + 6..].trim().to_string();
            }
        }
    }

    Ok(CurrentProxyStateDto {
        enabled,
        server,
        proxy_override,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn get_current_proxy_state() -> Result<CurrentProxyStateDto, String> {
    Ok(CurrentProxyStateDto {
        enabled: false,
        server: String::new(),
        proxy_override: String::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
}

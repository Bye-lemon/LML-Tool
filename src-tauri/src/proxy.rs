// Windows 本地代理：读写 HKCU\...\Internet Settings，与系统「代理服务器」一致。
// 配置来自 proxy.toml，支持多 profile、排除列表、本地地址不代理。

use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

const REG_PATH: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

#[derive(Debug, Clone, serde::Serialize)]
pub struct ProxyConfigDto {
    pub default_profile: String,
    pub profiles: Vec<ProxyProfileDto>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ProxyProfileDto {
    pub profile_id: String,
    pub name: String,
    /// "host:port"
    pub server: String,
    /// 排除列表，分号分隔（原始，用于 ProxyOverride）
    pub bypass_raw: String,
    /// 排除列表显示用（分号后加空格）
    pub bypass_display: String,
    pub bypass_local: bool,
}

#[derive(Debug, Deserialize)]
struct RawProxyToml {
    proxy: Option<RawProxySection>,
}

#[derive(Debug, Deserialize)]
struct RawProxySection {
    default_profile: Option<String>,
    profiles: Option<HashMap<String, RawProxyProfile>>,
}

#[derive(Debug, Deserialize)]
struct RawProxyProfile {
    name: Option<String>,
    server: Option<String>,
    bypass: Option<String>,
    #[serde(default)]
    bypass_local: bool,
}

fn parse_profile(profile_id: &str, p: &RawProxyProfile) -> Option<ProxyProfileDto> {
    let name = p.name.as_deref().unwrap_or("").to_string();
    let server = p.server.as_deref().unwrap_or("").trim().to_string();
    if name.is_empty() || server.is_empty() {
        return None;
    }
    let bypass_raw = p.bypass.as_deref().unwrap_or("").to_string();
    let bypass_display = bypass_raw.replace(';', "; ");
    Some(ProxyProfileDto {
        profile_id: profile_id.to_string(),
        name,
        server,
        bypass_raw,
        bypass_display,
        bypass_local: p.bypass_local,
    })
}

pub fn load_proxy_config(
    path: &Path,
) -> Result<ProxyConfigDto, Box<dyn std::error::Error + Send + Sync>> {
    if !path.exists() {
        return Ok(ProxyConfigDto {
            default_profile: String::new(),
            profiles: vec![],
        });
    }
    let s = std::fs::read_to_string(path)?;
    let raw: RawProxyToml = toml::from_str(&s)?;
    let section = raw.proxy.unwrap_or(RawProxySection {
        default_profile: None,
        profiles: None,
    });
    let default_profile = section.default_profile.unwrap_or_default();
    let profiles = section
        .profiles
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(pid, p)| parse_profile(&pid, &p))
        .collect();
    Ok(ProxyConfigDto {
        default_profile,
        profiles,
    })
}

/// 仅 Windows：通过 reg add 设置代理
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

/// 构建 ProxyOverride 字符串：用户 bypass 列表 + 可选 "<local>"
fn build_proxy_override(bypass: &str, bypass_local: bool) -> String {
    let mut parts: Vec<&str> = bypass
        .split(';')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if bypass_local {
        parts.push("<local>");
    }
    parts.join(";")
}

pub fn apply_proxy_profile(config_path: &Path, profile_id: &str) -> Result<String, String> {
    let cfg = load_proxy_config(config_path).map_err(|e| e.to_string())?;
    let profile = cfg
        .profiles
        .iter()
        .find(|p| p.profile_id == profile_id)
        .ok_or_else(|| "未找到该代理 profile".to_string())?;
    let override_list = build_proxy_override(&profile.bypass_raw, profile.bypass_local);
    set_proxy_registry(true, Some(&profile.server), Some(&override_list))?;
    Ok(format!(
        "已应用代理「{}」：{}",
        profile.name, profile.server
    ))
}

pub fn disable_proxy() -> Result<String, String> {
    set_proxy_registry(false, None, None)?;
    Ok("已关闭本地代理".to_string())
}

/// 当前代理状态（仅 Windows 可读）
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

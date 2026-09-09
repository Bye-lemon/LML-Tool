// 网络配置：与 docs/配置/network.md 一致
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

use crate::{NetworkConfigDto, NetworkProfileDto};

#[path = "network_transaction.rs"]
mod transaction;
#[cfg(target_os = "windows")]
use transaction::{apply_with_backend, WindowsNetwork};
pub use transaction::{preview_profile, NetworkPreview};

#[derive(Debug, Deserialize, Serialize)]
pub struct NetworkInterfaceDetails {
    pub name: String,
    pub status: String,
    pub description: String,
    pub ipv4: Vec<String>,
    pub dns: Vec<String>,
}

fn parse_interface_details(json: &str) -> Result<Vec<NetworkInterfaceDetails>, String> {
    serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("无法解析网卡状态：{e}"))
}

#[cfg(test)]
mod interface_details_tests {
    use super::*;
    #[test]
    fn accepts_structured_adapter_arrays_without_system_calls() {
        let result = parse_interface_details(r#"[{"name":"Mock 以太网","status":"Up","description":"Mock virtual adapter","ipv4":["192.0.2.8/24"],"dns":["192.0.2.53"]},{"name":"Mock disconnected","status":"Disconnected","description":"Mock","ipv4":[],"dns":[]}]"#).unwrap();
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].ipv4, ["192.0.2.8/24"]);
        assert!(result[1].dns.is_empty());
        assert!(parse_interface_details("\u{feff}[]").unwrap().is_empty());
    }
    #[test]
    fn rejects_invalid_or_incomplete_status_instead_of_making_up_values() {
        for invalid in [
            "unstructured text",
            "null",
            r#"[{"name":"Mock"}]"#,
            r#"[{"name":"Mock","status":"Up","description":"Mock","ipv4":"192.0.2.8","dns":[]}]"#,
        ] {
            assert!(parse_interface_details(invalid).is_err());
        }
    }
}

pub fn network_interface_details() -> Result<Vec<NetworkInterfaceDetails>, String> {
    #[cfg(target_os = "windows")]
    {
        let output = transaction::powershell_json(
            r#"
$allAddresses = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop)
$allServers = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction Stop)
$rows = @(Get-NetAdapter -ErrorAction Stop | ForEach-Object {
    $adapter = $_
    $addresses = @($allAddresses | Where-Object { $_.InterfaceIndex -eq $adapter.ifIndex } | ForEach-Object { "$($_.IPAddress)/$($_.PrefixLength)" })
    $servers = @($allServers | Where-Object { $_.InterfaceIndex -eq $adapter.ifIndex } | ForEach-Object { $_.ServerAddresses })
    @{name=$adapter.Name;status=[string]$adapter.Status;description=$adapter.InterfaceDescription;ipv4=$addresses;dns=$servers}
})
ConvertTo-Json -InputObject $rows -Depth 4 -Compress
"#,
        )?;
        parse_interface_details(&output)
    }
    #[cfg(not(target_os = "windows"))]
    Err("仅支持 Windows".into())
}

#[derive(Debug, Deserialize)]
struct RawNetworkToml {
    network: Option<RawNetworkSection>,
}

#[derive(Debug, Deserialize)]
struct RawNetworkSection {
    default_interface: Option<String>,
    profiles: Option<HashMap<String, RawProfile>>,
}

#[derive(Debug, Deserialize)]
struct RawProfile {
    name: Option<String>,
    mode: Option<String>,
    ip: Option<String>,
    mask: Option<String>,
    gateway: Option<String>,
    #[serde(default, deserialize_with = "de_dns_opt")]
    dns: Option<DnsValue>,
}

fn de_dns_opt<'de, D>(deserializer: D) -> Result<Option<DnsValue>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let opt: Option<OneOf> = Option::deserialize(deserializer)?;
    Ok(opt.map(|v| match v {
        OneOf::S(s) => {
            if s.eq_ignore_ascii_case("auto") {
                DnsValue::Auto
            } else {
                DnsValue::List(vec![s])
            }
        }
        OneOf::A(a) => DnsValue::List(a),
    }))
}

#[derive(Debug)]
enum DnsValue {
    Auto,
    List(Vec<String>),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum OneOf {
    S(String),
    A(Vec<String>),
}

fn parse_profile(profile_id: &str, data: &RawProfile) -> Option<NetworkProfileDto> {
    let name = data.name.as_deref().unwrap_or("").to_string();
    let mode = data.mode.as_deref().unwrap_or("").to_string();
    if name.is_empty() || !matches!(mode.as_str(), "dhcp" | "static") {
        return None;
    }
    let (ip, mask, gateway) = if mode == "static" {
        let ip = data.ip.as_deref().unwrap_or("").to_string();
        let mask = data.mask.as_deref().unwrap_or("").to_string();
        let gateway = data.gateway.as_deref().unwrap_or("").to_string();
        if ip.is_empty() || mask.is_empty() || gateway.is_empty() {
            return None;
        }
        (ip, mask, gateway)
    } else {
        (String::new(), String::new(), String::new())
    };
    let dns_display = match data.dns.as_ref().unwrap_or(&DnsValue::Auto) {
        DnsValue::Auto => "自动".to_string(),
        DnsValue::List(l) => l.join(", "),
    };
    Some(NetworkProfileDto {
        profile_id: profile_id.to_string(),
        name,
        mode,
        ip,
        mask,
        gateway,
        dns_display,
    })
}

pub fn load_network_config(
    path: &Path,
) -> Result<NetworkConfigDto, Box<dyn std::error::Error + Send + Sync>> {
    if !path.exists() {
        return Ok(NetworkConfigDto {
            default_interface: String::new(),
            profiles: vec![],
        });
    }
    let s = std::fs::read_to_string(path)?;
    let raw: RawNetworkToml = toml::from_str(&s)?;
    let net = raw.network.unwrap_or(RawNetworkSection {
        default_interface: None,
        profiles: None,
    });
    let default_interface = net.default_interface.unwrap_or_default();
    let profiles = net
        .profiles
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(pid, p)| parse_profile(&pid, &p))
        .collect();
    Ok(NetworkConfigDto {
        default_interface,
        profiles,
    })
}

/// 应用指定 profile：Windows 用 netsh，Linux 用 nmcli；必须指定网卡（界面选择，配置中已去掉默认网卡）
pub fn apply_profile(
    config_path: &Path,
    profile_id: &str,
    interface_override: Option<&str>,
) -> Result<String, String> {
    apply_profile_checked(config_path, profile_id, interface_override, None)
}

pub fn apply_profile_checked(
    config_path: &Path,
    profile_id: &str,
    interface_override: Option<&str>,
    expected_preview: Option<&str>,
) -> Result<String, String> {
    let cfg = load_network_config(config_path).map_err(|e| e.to_string())?;
    let profile = cfg
        .profiles
        .iter()
        .find(|p| p.profile_id == profile_id)
        .ok_or_else(|| format!("未找到 profile: {}", profile_id))?;
    let iface = interface_override
        .and_then(|s| {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        })
        .or_else(|| {
            let t = cfg.default_interface.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        })
        .ok_or_else(|| "请选择要应用的网卡。".to_string())?;

    #[cfg(target_os = "windows")]
    {
        apply_with_backend(&mut WindowsNetwork, &iface, profile, expected_preview)
    }

    #[cfg(target_os = "linux")]
    {
        apply_linux(&iface, profile)
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = (iface, profile);
        Err("当前系统暂不支持应用网络 profile".to_string())
    }
}

/// 列举本机网卡名称（Windows: 适配器名，Linux: 设备名），供界面筛选
pub fn list_network_interfaces() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    {
        list_interfaces_windows()
    }
    #[cfg(target_os = "linux")]
    {
        list_interfaces_linux()
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Ok(vec![])
    }
}

#[cfg(target_os = "windows")]
fn list_interfaces_windows() -> Result<Vec<String>, String> {
    let output = transaction::powershell_json("ConvertTo-Json -Compress -InputObject @(Get-NetAdapter -IncludeHidden | Select-Object -ExpandProperty Name | Sort-Object)")?;
    serde_json::from_str(output.trim()).map_err(|e| format!("网卡列表格式无效: {e}"))
}

#[cfg(target_os = "linux")]
fn list_interfaces_linux() -> Result<Vec<String>, String> {
    let dir = std::path::Path::new("/sys/class/net");
    if !dir.exists() {
        let out = std::process::Command::new("ip")
            .args(["-o", "link", "show"])
            .output()
            .map_err(|e| e.to_string())?;
        let s = String::from_utf8_lossy(&out.stdout);
        let names: Vec<String> = s
            .lines()
            .filter_map(|line| line.split(':').nth(1).map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect();
        return Ok(names);
    }
    let mut names = Vec::new();
    for e in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().to_string();
        if name != "lo" {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

/// 从 netsh 的 stdout/stderr 拼出可读错误详情（netsh 有时把错误写到 stdout）
#[cfg(target_os = "windows")]
fn netsh_error_detail(stdout: &[u8], stderr: &[u8]) -> String {
    let s = String::from_utf8_lossy(stderr).trim().to_string();
    let o = String::from_utf8_lossy(stdout).trim().to_string();
    if !s.is_empty() && !o.is_empty() {
        format!("{} | 标准输出: {}", s, o)
    } else if !s.is_empty() {
        s
    } else if !o.is_empty() {
        o
    } else {
        "无输出，请以管理员身份运行或检查网卡名称是否正确。".to_string()
    }
}

#[cfg(target_os = "linux")]
fn apply_linux(iface: &str, profile: &NetworkProfileDto) -> Result<String, String> {
    use std::process::Command;
    let conn = resolve_connection_name(iface).unwrap_or_else(|| iface.to_string());
    if profile.mode == "dhcp" {
        let out = Command::new("nmcli")
            .args([
                "connection",
                "modify",
                &conn,
                "ipv4.method",
                "auto",
                "ipv4.ignore-auto-dns",
                "no",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!(
                "nmcli 设置 DHCP 失败: {}",
                String::from_utf8_lossy(&out.stderr)
            ));
        }
        let out2 = Command::new("nmcli")
            .args(["connection", "up", &conn])
            .output()
            .map_err(|e| e.to_string())?;
        if !out2.status.success() {
            return Err(format!(
                "nmcli up 失败: {}",
                String::from_utf8_lossy(&out2.stderr)
            ));
        }
        return Ok(format!("已应用「{}」：DHCP", profile.name));
    }
    let mut args = vec![
        "connection".to_string(),
        "modify".to_string(),
        conn.clone(),
        "ipv4.method".to_string(),
        "manual".to_string(),
        "ipv4.addresses".to_string(),
        format!("{}/{}", profile.ip, mask_to_prefix(&profile.mask)),
        "ipv4.gateway".to_string(),
        profile.gateway.clone(),
    ];
    if profile.dns_display != "自动" {
        let dns_list: Vec<&str> = profile
            .dns_display
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if !dns_list.is_empty() {
            args.push("ipv4.dns".to_string());
            args.push(dns_list.join(","));
            args.push("ipv4.ignore-auto-dns".to_string());
            args.push("yes".to_string());
        }
    }
    let out = Command::new("nmcli")
        .args(&args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "nmcli 设置静态 IP 失败: {}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    let out2 = Command::new("nmcli")
        .args(["connection", "up", &conn])
        .output()
        .map_err(|e| e.to_string())?;
    if !out2.status.success() {
        return Err(format!(
            "nmcli up 失败: {}",
            String::from_utf8_lossy(&out2.stderr)
        ));
    }
    Ok(format!(
        "已应用「{}」：{} {}",
        profile.name, profile.ip, profile.dns_display
    ))
}

#[cfg(target_os = "linux")]
fn resolve_connection_name(device: &str) -> Option<String> {
    let out = std::process::Command::new("nmcli")
        .args(["-t", "-f", "NAME,DEVICE", "connection", "show"])
        .output()
        .ok()?;
    let s = String::from_utf8_lossy(&out.stdout);
    for line in s.lines() {
        let mut it = line.split(':');
        let name = it.next()?;
        let dev = it.next()?;
        if dev == device {
            return Some(name.to_string());
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn mask_to_prefix(mask: &str) -> String {
    let mut n: u32 = 0;
    for octet in mask.split('.') {
        if let Ok(o) = octet.parse::<u8>() {
            n = (n << 8) | (o as u32);
        }
    }
    format!("{}", n.count_ones())
}

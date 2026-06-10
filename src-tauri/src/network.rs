// 网络配置：与 docs/配置/network.md 一致
use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

use crate::{NetworkConfigDto, NetworkProfileDto};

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
        apply_windows(&iface, profile)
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
    let out = std::process::Command::new("netsh")
        .args(["interface", "show", "interface"])
        .output()
        .map_err(|e| e.to_string())?;
    let s = String::from_utf8_lossy(&out.stdout);
    let mut names = Vec::new();
    for line in s.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('-') || line.eq_ignore_ascii_case("Admin State") {
            continue;
        }
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            let name = cols[3..].join(" ");
            if !name.is_empty() {
                names.push(name);
            }
        }
    }
    Ok(names)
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

#[cfg(target_os = "windows")]
fn apply_windows(iface: &str, profile: &NetworkProfileDto) -> Result<String, String> {
    use std::process::Command;
    if profile.mode == "dhcp" {
        let out = Command::new("netsh")
            .args([
                "interface",
                "ip",
                "set",
                "address",
                &format!("name={}", iface),
                "dhcp",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!(
                "netsh 设置 DHCP 失败: {}",
                netsh_error_detail(&out.stdout, &out.stderr)
            ));
        }
        let out2 = Command::new("netsh")
            .args([
                "interface",
                "ip",
                "set",
                "dns",
                &format!("name={}", iface),
                "dhcp",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out2.status.success() {
            return Err(format!(
                "netsh 设置 DNS DHCP 失败: {}",
                netsh_error_detail(&out2.stdout, &out2.stderr)
            ));
        }
        return Ok(format!("已应用「{}」：DHCP", profile.name));
    }
    // static
    let out = Command::new("netsh")
        .args([
            "interface",
            "ip",
            "set",
            "address",
            &format!("name={}", iface),
            "static",
            &profile.ip,
            &profile.mask,
            &profile.gateway,
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "netsh 设置静态 IP 失败（可能需管理员权限）: {}",
            netsh_error_detail(&out.stdout, &out.stderr)
        ));
    }
    if profile.dns_display == "自动" {
        let out2 = Command::new("netsh")
            .args([
                "interface",
                "ip",
                "set",
                "dns",
                &format!("name={}", iface),
                "dhcp",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out2.status.success() {
            return Err(format!(
                "netsh 设置 DNS 失败: {}",
                netsh_error_detail(&out2.stdout, &out2.stderr)
            ));
        }
    } else {
        // 固定 DNS：先设主 DNS，再设备 DNS（若有）
        let dns_list: Vec<&str> = profile
            .dns_display
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if let Some(first) = dns_list.first() {
            let out2 = Command::new("netsh")
                .args([
                    "interface",
                    "ip",
                    "set",
                    "dns",
                    &format!("name={}", iface),
                    "static",
                    first,
                ])
                .output()
                .map_err(|e| e.to_string())?;
            if !out2.status.success() {
                return Err(format!(
                    "netsh 设置 DNS 失败: {}",
                    netsh_error_detail(&out2.stdout, &out2.stderr)
                ));
            }
        }
        for (i, dns) in dns_list.iter().enumerate().skip(1) {
            let out3 = Command::new("netsh")
                .args([
                    "interface",
                    "ip",
                    "add",
                    "dns",
                    &format!("name={}", iface),
                    dns,
                    &(i + 1).to_string(),
                ])
                .output()
                .map_err(|e| e.to_string())?;
            if !out3.status.success() {
                return Err(format!(
                    "netsh 添加备 DNS 失败: {}",
                    netsh_error_detail(&out3.stdout, &out3.stderr)
                ));
            }
        }
    }
    Ok(format!(
        "已应用「{}」：{} {}",
        profile.name, profile.ip, profile.dns_display
    ))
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

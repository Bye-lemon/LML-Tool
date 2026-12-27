//! Native Windows network configuration for the Rust backend.
use super::{transaction::NetworkSnapshot, NetworkInterfaceDetails};
#[path = "network_wmi.rs"]
pub(crate) mod wmi;
use wmi::{string_array, uint16_array, Object, Wmi};

fn system() -> Result<Wmi, String> {
    Wmi::connect(r"ROOT\StandardCimv2")
}
fn adapter(wmi: &Wmi, iface: &str) -> Result<Object, String> {
    let mut matches = Vec::new();
    // Compare names as data; a localized adapter name never becomes WQL source.
    for row in wmi.query("SELECT * FROM MSFT_NetAdapter")? {
        if row.string("Name")? == iface {
            matches.push(row);
        }
    }
    if matches.len() != 1 {
        return Err("目标网卡不存在或不唯一".into());
    }
    Ok(matches.remove(0))
}
pub(crate) fn interfaces() -> Result<Vec<String>, String> {
    let mut result = system()?
        .query("SELECT Name FROM MSFT_NetAdapter")?
        .iter()
        .map(|row| row.string("Name"))
        .collect::<Result<Vec<_>, _>>()?;
    result.sort();
    Ok(result)
}
pub(crate) fn details() -> Result<Vec<NetworkInterfaceDetails>, String> {
    let api = system()?;
    let ips = api.query("SELECT * FROM MSFT_NetIPAddress WHERE AddressFamily = 2")?;
    let servers = api.query("SELECT * FROM MSFT_DNSClientServerAddress WHERE AddressFamily = 2")?;
    api.query("SELECT * FROM MSFT_NetAdapter WHERE Hidden = FALSE")?
        .iter()
        .map(|row| {
            let index = row.number("InterfaceIndex")?;
            let mut ipv4 = Vec::new();
            let mut dns = Vec::new();
            for ip in &ips {
                if ip.number("InterfaceIndex")? == index {
                    ipv4.push(format!(
                        "{}/{}",
                        ip.string("IPAddress")?,
                        ip.number("PrefixLength")?
                    ));
                }
            }
            for server in &servers {
                if server.number("InterfaceIndex")? == index {
                    dns.extend(server.strings("ServerAddresses")?);
                }
            }
            Ok(NetworkInterfaceDetails {
                name: row.string("Name")?,
                status: match row.number("InterfaceOperationalStatus")? {
                    1 => "Up",
                    2 => "Down",
                    3 => "Testing",
                    4 => "Unknown",
                    5 => "Dormant",
                    6 => "NotPresent",
                    7 => "LowerLayerDown",
                    _ => "Unknown",
                }
                .into(),
                description: row.string("InterfaceDescription")?,
                ipv4,
                dns,
            })
        })
        .collect()
}
pub(crate) fn snapshot(iface: &str) -> Result<NetworkSnapshot, String> {
    let api = system()?;
    let adapter = adapter(&api, iface)?;
    let index = adapter.number("InterfaceIndex")?;
    let interfaces = api.query(&format!(
        "SELECT * FROM MSFT_NetIPInterface WHERE InterfaceIndex = {index} AND AddressFamily = 2"
    ))?;
    let interface = interfaces.first().ok_or("无法读取 IPv4 接口状态")?;
    let mode = if interface.number("Dhcp")? == 1 {
        "dhcp"
    } else {
        "static"
    };
    let ips = api.query(&format!("SELECT * FROM MSFT_NetIPAddress WHERE InterfaceIndex = {index} AND AddressFamily = 2 AND PrefixOrigin <> 2"))?;
    let routes = api.query(&format!("SELECT * FROM MSFT_NetRoute WHERE InterfaceIndex = {index} AND AddressFamily = 2 AND DestinationPrefix = '0.0.0.0/0'"))?;
    if ips.len() > 1 || routes.len() > 1 {
        return Err(
            "当前网卡有多个 IPv4 地址或默认路由，无法可靠恢复；未修改网络，请使用 Windows 网络设置"
                .into(),
        );
    }
    if mode == "static" && ips.len() != 1 {
        return Err("无法读取可恢复的静态 IPv4 配置".into());
    }
    let (ip, mask) = if let Some(ip) = ips.first() {
        if ip.boolean("SkipAsSource")? {
            return Err("当前 IPv4 地址配置了 SkipAsSource，无法可靠恢复；未修改网络，请使用 Windows 网络设置".into());
        }
        let prefix = ip.number("PrefixLength")?;
        if prefix > 32 {
            return Err("系统 IPv4 前缀无效".into());
        }
        (
            ip.string("IPAddress")?,
            std::net::Ipv4Addr::from(if prefix == 0 {
                0
            } else {
                u32::MAX << (32 - prefix)
            })
            .to_string(),
        )
    } else {
        (String::new(), String::new())
    };
    let (gateway, gateway_metric) = if let Some(route) = routes.first() {
        let metric = route.number("RouteMetric")?;
        if mode == "static" && !(1..=9999).contains(&metric) {
            return Err(
                "当前默认路由跃点超出 Windows 网卡配置 API 可恢复范围 1–9999；未修改网络".into(),
            );
        }
        (route.string("NextHop")?, Some(metric))
    } else {
        (String::new(), None)
    };
    let guid = adapter.string("InterfaceGuid")?;
    let key = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey(format!(
            r"SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\{{{}}}",
            guid.trim_matches(['{', '}'])
        ))
        .map_err(|e| format!("无法读取网卡 DNS 配置：{e}"))?;
    let dns: String = match key.get_value("NameServer") {
        Ok(value) => value,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("无法读取 DNS 配置：{e}")),
    };
    let dns = dns
        .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    Ok(NetworkSnapshot {
        mode: mode.into(),
        ip,
        mask,
        gateway,
        gateway_metric,
        dns_display: if dns.is_empty() { "自动".into() } else { dns },
    })
}
pub(crate) fn set_address(iface: &str, state: &NetworkSnapshot) -> Result<(), String> {
    let api = system()?;
    let index = adapter(&api, iface)?.number("InterfaceIndex")?;
    let config = Wmi::connect(r"ROOT\CIMV2")?;
    let rows = config.query(&format!(
        "SELECT * FROM Win32_NetworkAdapterConfiguration WHERE InterfaceIndex = {index}"
    ))?;
    if rows.len() != 1 {
        return Err("无法定位唯一的网卡配置对象".into());
    }
    let row = &rows[0];
    if state.mode == "dhcp" {
        // EnableDHCP does not remove a previous static gateway. Clear it while the
        // adapter is still static, following the documented SetGateways contract.
        if !row.boolean("DHCPEnabled")? {
            let addresses = row.strings("IPAddress")?;
            let ip = addresses
                .iter()
                .find(|ip| ip.parse::<std::net::Ipv4Addr>().is_ok())
                .ok_or("无法读取待恢复的静态 IPv4 地址")?;
            config.invoke(
                row,
                "SetGateways",
                &[("DefaultIPGateway", string_array(&[ip])?)],
            )?;
        }
        config.invoke(row, "EnableDHCP", &[])
    } else {
        let metric = state.gateway_metric.unwrap_or(1);
        if !(1..=9999).contains(&metric) {
            return Err("网关跃点必须位于 1–9999".into());
        }
        config.invoke(
            row,
            "EnableStatic",
            &[
                ("IPAddress", string_array(&[&state.ip])?),
                ("SubnetMask", string_array(&[&state.mask])?),
            ],
        )?;
        let gateway = if state.gateway.is_empty() {
            &state.ip
        } else {
            &state.gateway
        };
        config.invoke(
            row,
            "SetGateways",
            &[
                ("DefaultIPGateway", string_array(&[gateway])?),
                ("GatewayCostMetric", uint16_array(&[metric as u16])?),
            ],
        )
    }
}
pub(crate) fn set_dns(iface: &str, state: &NetworkSnapshot) -> Result<(), String> {
    use windows::{
        core::{PCWSTR, PWSTR},
        Win32::NetworkManagement::IpHelper::{
            SetInterfaceDnsSettings, DNS_INTERFACE_SETTINGS, DNS_SETTING_NAMESERVER,
        },
    };
    let api = system()?;
    let guid = adapter(&api, iface)?.string("InterfaceGuid")?;
    let guid_text: Vec<u16> = format!("{{{}}}", guid.trim_matches(['{', '}']))
        .encode_utf16()
        .chain(Some(0))
        .collect();
    // SAFETY: `guid_text` is a valid NUL-terminated UTF-16 GUID string alive for the call.
    let guid = unsafe { windows::Win32::System::Com::CLSIDFromString(PCWSTR(guid_text.as_ptr())) }
        .map_err(|e| format!("网卡标识无效：{e}"))?;
    let value = if state.dns_display == "自动" {
        String::new()
    } else {
        state
            .dns_display
            .split(',')
            .map(str::trim)
            .collect::<Vec<_>>()
            .join(",")
    };
    let mut buffer: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
    // No DNS_SETTING_IPV6: this call changes only the adapter's IPv4 DNS settings.
    let settings = DNS_INTERFACE_SETTINGS {
        Version: 1,
        Flags: DNS_SETTING_NAMESERVER as u64,
        NameServer: PWSTR(buffer.as_mut_ptr()),
        ..Default::default()
    };
    // SAFETY: `settings` and its wide string pointer stay alive for the synchronous `SetInterfaceDnsSettings` call.
    let result = unsafe { SetInterfaceDnsSettings(guid, &settings) };
    result.ok().map_err(|e| format!("设置 IPv4 DNS 失败：{e}"))
}

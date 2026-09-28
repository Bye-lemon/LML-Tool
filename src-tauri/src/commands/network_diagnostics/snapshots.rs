use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
pub struct Section<T> {
    pub data: Option<T>,
    pub error: Option<String>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct Adapter {
    pub name: String,
    pub status: String,
    pub description: String,
    pub addresses: Vec<String>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct Route {
    pub interface: String,
    pub destination: String,
    pub next_hop: String,
    pub metric: u32,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct Dns {
    pub interface: String,
    pub servers: Vec<String>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct Proxy {
    pub enabled: bool,
    pub server: String,
    pub bypass: String,
    pub pac_url: String,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct NetworkDiagnostics {
    pub captured_at: String,
    pub adapters: Section<Vec<Adapter>>,
    pub routes: Section<Vec<Route>>,
    pub dns: Section<Vec<Dns>>,
    pub proxy: Section<Proxy>,
}

pub(super) fn read_network() -> Result<NetworkDiagnostics, String> {
    #[cfg(windows)]
    {
        use crate::network::windows_api::wmi::Wmi;
        fn section<T>(read: impl FnOnce() -> Result<T, String>) -> Section<T> {
            match read() {
                Ok(data) => Section {
                    data: Some(data),
                    error: None,
                },
                Err(error) => Section {
                    data: None,
                    error: Some(error),
                },
            }
        }
        let adapters = section(|| {
            let api = Wmi::connect(r"ROOT\StandardCimv2")?;
            let addresses = api.query("SELECT * FROM MSFT_NetIPAddress")?;
            api.query("SELECT * FROM MSFT_NetAdapter WHERE Hidden = FALSE")?
                .iter()
                .map(|row| {
                    let index = row.number("InterfaceIndex")?;
                    let mut ips = Vec::new();
                    for address in &addresses {
                        if address.number("InterfaceIndex")? == index {
                            ips.push(format!(
                                "{}/{}",
                                address.string("IPAddress")?,
                                address.number("PrefixLength")?
                            ));
                        }
                    }
                    Ok(Adapter {
                        name: row.string("Name")?,
                        status: match row.number("InterfaceOperationalStatus")? {
                            1 => "Up",
                            2 => "Down",
                            3 => "Testing",
                            5 => "Dormant",
                            6 => "NotPresent",
                            7 => "LowerLayerDown",
                            _ => "Unknown",
                        }
                        .into(),
                        description: row.string("InterfaceDescription")?,
                        addresses: ips,
                    })
                })
                .collect()
        });
        let routes = section(|| {
            Wmi::connect(r"ROOT\StandardCimv2")?.query("SELECT * FROM MSFT_NetRoute WHERE DestinationPrefix = '0.0.0.0/0' OR DestinationPrefix = '::/0'")?.iter().map(|row| Ok(Route { interface: row.string("InterfaceAlias")?, destination: row.string("DestinationPrefix")?, next_hop: row.string("NextHop")?, metric: row.number("RouteMetric")? })).collect()
        });
        let dns = section(|| {
            Wmi::connect(r"ROOT\StandardCimv2")?
                .query("SELECT * FROM MSFT_DNSClientServerAddress")?
                .iter()
                .map(|row| {
                    Ok(Dns {
                        interface: row.string("InterfaceAlias")?,
                        servers: row.strings("ServerAddresses")?,
                    })
                })
                .collect()
        });
        let proxy = section(|| {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let key = RegKey::predef(HKEY_CURRENT_USER)
                .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
                .map_err(|e| e.to_string())?;
            fn text(key: &RegKey, name: &str) -> Result<String, String> {
                match key.get_value(name) {
                    Ok(value) => Ok(value),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
                    Err(e) => Err(e.to_string()),
                }
            }
            let enabled: u32 = match key.get_value("ProxyEnable") {
                Ok(v) => v,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
                Err(e) => return Err(e.to_string()),
            };
            Ok(Proxy {
                enabled: enabled == 1,
                server: text(&key, "ProxyServer")?,
                bypass: text(&key, "ProxyOverride")?,
                pac_url: text(&key, "AutoConfigURL")?,
            })
        });
        Ok(NetworkDiagnostics {
            captured_at: chrono::Utc::now().to_rfc3339(),
            adapters,
            routes,
            dns,
            proxy,
        })
    }
    #[cfg(not(windows))]
    Err("仅支持 Windows".into())
}
#[cfg(test)]
fn parse_network(json: &str) -> Result<NetworkDiagnostics, String> {
    let report: NetworkDiagnostics = serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("诊断状态格式无效：{e}"))?;
    if report.captured_at.is_empty() {
        return Err("诊断状态缺少采样时间".into());
    }
    Ok(report)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PortObservation {
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub pid: u32,
    pub process_name: Option<String>,
    pub owner_id: Option<String>,
    pub executable_path: Option<String>,
}
#[derive(Debug, Deserialize, Serialize)]
pub struct PortMonitorSnapshot {
    pub captured_at: String,
    pub listeners: Vec<PortObservation>,
}

pub(super) fn read_ports() -> Result<PortMonitorSnapshot, String> {
    let listeners = crate::native_ports::snapshot()?
        .into_iter()
        .map(|row| {
            let owner_id = row
                .identity
                .as_ref()
                .map(|v| format!("{}:{}", row.pid, v.started));
            let process_name = row
                .identity
                .as_ref()
                .map(|v| v.name.trim_end_matches(".exe").to_string());
            let executable_path = row.identity.map(|v| v.path);
            PortObservation {
                protocol: row.protocol.into(),
                address: row.address,
                port: row.port,
                pid: row.pid,
                owner_id,
                process_name,
                executable_path,
            }
        })
        .collect();
    let report = PortMonitorSnapshot {
        captured_at: chrono::Utc::now().to_rfc3339(),
        listeners,
    };
    validate_ports(report)
}
#[cfg(test)]
fn parse_ports(json: &str) -> Result<PortMonitorSnapshot, String> {
    let snapshot: PortMonitorSnapshot = serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("端口采样格式无效：{e}"))?;
    validate_ports(snapshot)
}
fn validate_ports(mut snapshot: PortMonitorSnapshot) -> Result<PortMonitorSnapshot, String> {
    if snapshot.listeners.len() > 20_000 {
        return Err("监听端口超过 20,000 条，本次采样未采纳，保留上次基线".into());
    }
    for row in &mut snapshot.listeners {
        if !matches!(row.protocol.as_str(), "TCP" | "UDP") || row.port == 0 {
            return Err("端口采样包含无效协议或端口，保留上次基线".into());
        }
        let (raw_address, scope) = row
            .address
            .split_once('%')
            .map_or((row.address.as_str(), None), |(address, scope)| {
                (address, Some(scope))
            });
        let address: std::net::IpAddr = raw_address
            .parse()
            .map_err(|_| "端口地址无效，保留上次基线")?;
        row.address = match scope {
            Some(scope) if address.is_ipv6() => {
                let index: u32 = scope.parse().map_err(|_| "IPv6 作用域无效，保留上次基线")?;
                format!("{address}%{index}")
            }
            Some(_) => return Err("IPv4 地址不支持作用域，保留上次基线".into()),
            None => address.to_string(),
        };
        if row.owner_id.as_deref() == Some("") {
            row.owner_id = None;
        }
    }
    if snapshot.captured_at.is_empty() {
        return Err("端口采样缺少时间，保留上次基线".into());
    }
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn passive_partial_failure_remains_unknown_not_empty_success() {
        let report = parse_network(r#"{"captured_at":"mock-time","adapters":{"data":[],"error":null},"routes":{"data":null,"error":"mock access denied"},"dns":{"data":[],"error":null},"proxy":{"data":{"enabled":false,"server":"","bypass":"","pac_url":""},"error":null}}"#).unwrap();
        assert!(report.routes.data.is_none());
        assert_eq!(report.routes.error.as_deref(), Some("mock access denied"));
        assert!(!report.proxy.data.unwrap().enabled);
    }
    #[test]
    fn malformed_or_incomplete_snapshots_never_become_empty_lists() {
        for input in ["null", "[]", "bad JSON", r#"{"captured_at":"mock"}"#] {
            assert!(parse_ports(input).is_err());
            assert!(parse_network(input).is_err());
        }
    }
    #[test]
    fn normalizes_ipv6_and_preserves_unknown_process_identity() {
        let snapshot = parse_ports(r#"{"captured_at":"mock","listeners":[{"protocol":"TCP","address":"0:0:0:0:0:0:0:1","port":8000,"pid":42,"owner_id":null,"process_name":null,"executable_path":null}]}"#).unwrap();
        assert_eq!(snapshot.listeners[0].address, "::1");
        assert!(snapshot.listeners[0].owner_id.is_none());
    }
    #[test]
    fn preserves_ipv6_interface_scope_and_rejects_invalid_rows() {
        let input = r#"{"captured_at":"mock","listeners":[{"protocol":"UDP","address":"fe80:0:0:0:0:0:0:1%12","port":8000,"pid":42}]}"#;
        assert_eq!(
            parse_ports(input).unwrap().listeners[0].address,
            "fe80::1%12"
        );
        for invalid in [
            input.replace("%12", "%bad"),
            input.replace("UDP", "OTHER"),
            input.replace("8000", "0"),
            input.replace("fe80:0:0:0:0:0:0:1", "127.0.0.1"),
        ] {
            assert!(parse_ports(&invalid).is_err());
        }
    }
}

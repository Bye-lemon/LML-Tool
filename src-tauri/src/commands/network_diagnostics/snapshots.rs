use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize, specta::Type)]
pub struct Section<T> {
    pub data: Option<T>,
    pub error: Option<String>,
}
#[derive(Debug, Deserialize, Serialize, specta::Type)]
pub struct Adapter {
    pub name: String,
    pub status: String,
    pub description: String,
    pub addresses: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, specta::Type)]
pub struct Route {
    pub interface: String,
    pub destination: String,
    pub next_hop: String,
    pub metric: u32,
    /// "ipv4" or "ipv6".
    pub family: String,
    /// True when the next hop is the unspecified all-zero address (directly connected).
    pub on_link: bool,
    /// True for a zero-length destination prefix (0.0.0.0/0 or ::/0).
    pub is_default: bool,
}
#[derive(Debug, Deserialize, Serialize, specta::Type)]
pub struct Dns {
    pub interface: String,
    pub servers: Vec<String>,
}
#[derive(Debug, Deserialize, Serialize, specta::Type)]
pub struct Proxy {
    pub enabled: bool,
    pub server: String,
    pub bypass: String,
    pub pac_url: String,
    #[serde(default)]
    pub use_setup_script: bool,
    #[serde(default)]
    pub auto_detect: bool,
}
#[derive(Debug, Deserialize, Serialize, specta::Type)]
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
        // Full active IPv4 + IPv6 table through IP Helper; a read failure stays a partial
        // section error instead of an empty successful list.
        let routes = section(super::routes::read_routes);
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
            let state = crate::proxy::get_current_proxy_state()?;
            Ok(Proxy {
                enabled: state.enabled,
                server: state.server,
                bypass: state.proxy_override,
                pac_url: state.setup_script_url,
                use_setup_script: state.use_setup_script,
                auto_detect: state.auto_detect,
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

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum PortProtocol {
    Tcp,
    Udp,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
pub struct PortObservation {
    pub protocol: PortProtocol,
    pub address: String,
    pub port: u16,
    pub pid: u32,
    pub process_name: Option<String>,
    pub owner_id: Option<String>,
    pub executable_path: Option<String>,
}
#[derive(Debug, Deserialize, Serialize, specta::Type)]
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
            let protocol = match row.protocol {
                "TCP" => PortProtocol::Tcp,
                "UDP" => PortProtocol::Udp,
                other => return Err(format!("端口采样包含无效协议：{other}")),
            };
            Ok(PortObservation {
                protocol,
                address: row.address,
                port: row.port,
                pid: row.pid,
                owner_id,
                process_name,
                executable_path,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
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
        if row.port == 0 {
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
    #[test]
    fn routes_keep_snake_case_fields_and_expose_family_on_link_default_flags() {
        let report = parse_network(r#"{"captured_at":"mock-time","adapters":{"data":[],"error":null},"routes":{"data":[{"interface":"以太网","destination":"0.0.0.0/0","next_hop":"192.168.1.1","metric":25,"family":"ipv4","on_link":false,"is_default":true},{"interface":"以太网","destination":"192.168.1.0/24","next_hop":"0.0.0.0","metric":0,"family":"ipv4","on_link":true,"is_default":false},{"interface":"以太网","destination":"fe80::/64","next_hop":"::","metric":256,"family":"ipv6","on_link":true,"is_default":false}],"error":null},"dns":{"data":[],"error":null},"proxy":{"data":null,"error":"mock"}}"#).unwrap();
        let routes = report.routes.data.unwrap();
        assert_eq!(routes.len(), 3);
        assert_eq!(routes[0].family, "ipv4");
        assert!(routes[0].is_default);
        assert!(!routes[0].on_link);
        assert_eq!(routes[1].destination, "192.168.1.0/24");
        assert!(routes[1].on_link);
        assert!(!routes[1].is_default);
        assert_eq!(routes[2].family, "ipv6");
        assert_eq!(routes[2].next_hop, "::");
        assert!(routes[2].on_link);

        let json = serde_json::to_value(&routes[1]).unwrap();
        assert_eq!(json["interface"], "以太网");
        assert_eq!(json["next_hop"], "0.0.0.0");
        assert_eq!(json["family"], "ipv4");
        assert_eq!(json["on_link"], true);
        assert_eq!(json["is_default"], false);
        assert!(json.get("onLink").is_none() && json.get("nextHop").is_none());
        // A route payload without the new flags is rejected instead of silently defaulting.
        let legacy = r#"{"interface":"以太网","destination":"0.0.0.0/0","next_hop":"192.168.1.1","metric":25}"#;
        assert!(serde_json::from_str::<Route>(legacy).is_err());
    }
}

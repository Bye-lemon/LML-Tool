use serde::{Deserialize, Serialize};
use std::time::Duration;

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
    let json = super::reader::read_json(NETWORK_SCRIPT, Duration::from_secs(8))?;
    parse_network(&json)
}
fn parse_network(json: &str) -> Result<NetworkDiagnostics, String> {
    let report: NetworkDiagnostics = serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("诊断状态格式无效：{e}"))?;
    if report.captured_at.is_empty() {
        return Err("诊断状态缺少采样时间".into());
    }
    Ok(report)
}

const NETWORK_SCRIPT: &str = r#"
function Read-Section([scriptblock]$read) {
 try { @{data=(& $read);error=$null} } catch { @{data=$null;error=$_.Exception.Message} }
}
$adapters = Read-Section {
 $addresses = @(Get-NetIPAddress -ErrorAction Stop)
 ,@(Get-NetAdapter -ErrorAction Stop | ForEach-Object {
  $adapter=$_
  @{name=$adapter.Name;status=[string]$adapter.Status;description=$adapter.InterfaceDescription;addresses=@($addresses | Where-Object {$_.InterfaceIndex -eq $adapter.ifIndex} | ForEach-Object {"$($_.IPAddress)/$($_.PrefixLength)"})}
 })
}
$routes = Read-Section {
 ,@(Get-NetRoute -ErrorAction Stop | Where-Object {$_.DestinationPrefix -in @('0.0.0.0/0','::/0')} | ForEach-Object {
  @{interface=$_.InterfaceAlias;destination=$_.DestinationPrefix;next_hop=$_.NextHop;metric=[uint32]$_.RouteMetric}
 })
}
$dns = Read-Section {
 ,@(Get-DnsClientServerAddress -ErrorAction Stop | ForEach-Object { @{interface=$_.InterfaceAlias;servers=@($_.ServerAddresses)} })
}
$proxy = Read-Section {
 $settings=Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction Stop
 @{enabled=($settings.ProxyEnable -eq 1);server=[string]$settings.ProxyServer;bypass=[string]$settings.ProxyOverride;pac_url=[string]$settings.AutoConfigURL}
}
@{captured_at=[DateTime]::UtcNow.ToString('o');adapters=$adapters;routes=$routes;dns=$dns;proxy=$proxy} | ConvertTo-Json -Depth 8 -Compress
"#;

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
    let json = super::reader::read_json(PORT_SCRIPT, Duration::from_secs(8))?;
    parse_ports(&json)
}
fn parse_ports(json: &str) -> Result<PortMonitorSnapshot, String> {
    let mut snapshot: PortMonitorSnapshot =
        serde_json::from_str(json.trim_start_matches('\u{feff}'))
            .map_err(|e| format!("端口采样格式无效：{e}"))?;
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

const PORT_SCRIPT: &str = r#"
function Read-Identities {
 $map=@{}
 Get-Process -ErrorAction Stop | ForEach-Object {
  $process=$_
  try {
   $started=$process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)
   $path=$process.Path
   if ($started -and $path) { $map[[string]$process.Id]=@{id=([string]$process.Id+':'+$started);name=$process.ProcessName;path=$path} }
  } catch {}
 }
 $map
}
$before=Read-Identities
$rows=@()
$rows+=@(Get-NetTCPConnection -ErrorAction Stop | Where-Object {$_.State -eq 'Listen'} | ForEach-Object { @{protocol='TCP';address=$_.LocalAddress;port=[uint16]$_.LocalPort;pid=[uint32]$_.OwningProcess} })
$rows+=@(Get-NetUDPEndpoint -ErrorAction Stop | ForEach-Object { @{protocol='UDP';address=$_.LocalAddress;port=[uint16]$_.LocalPort;pid=[uint32]$_.OwningProcess} })
if ($rows.Count -gt 20000) { throw '监听端口超过 20,000 条，本次采样未采纳' }
$after=Read-Identities
$listeners=@($rows | ForEach-Object {
 $row=$_; $old=$before[[string]$row.pid]; $new=$after[[string]$row.pid]
 $row.owner_id=$null; $row.process_name=$null; $row.executable_path=$null
 if ($old -and $new -and $old.id -eq $new.id -and $old.path -eq $new.path) {
  $row.owner_id=$new.id; $row.process_name=$new.name; $row.executable_path=$new.path
 }
 $row
})
@{captured_at=[DateTime]::UtcNow.ToString('o');listeners=$listeners} | ConvertTo-Json -Depth 5 -Compress
"#;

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

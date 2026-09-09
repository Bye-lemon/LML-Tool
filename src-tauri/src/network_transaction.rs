use crate::NetworkProfileDto;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NetworkSnapshot {
    pub mode: String,
    pub ip: String,
    pub mask: String,
    pub gateway: String,
    pub gateway_metric: Option<u32>,
    pub dns_display: String,
}

#[derive(Debug, Serialize)]
pub struct NetworkPreview {
    pub current: NetworkSnapshot,
    pub target: NetworkProfileDto,
    pub snapshot_token: String,
}

fn preview_token(
    iface: &str,
    current: &NetworkSnapshot,
    target: &NetworkProfileDto,
) -> Result<String, String> {
    use base64::Engine;
    serde_json::to_vec(&(iface, current, target))
        .map(|bytes| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
        .map_err(|e| e.to_string())
}

pub fn preview_profile(
    config_path: &Path,
    profile_id: &str,
    iface: &str,
) -> Result<NetworkPreview, String> {
    let cfg = super::load_network_config(config_path).map_err(|e| e.to_string())?;
    let target = cfg
        .profiles
        .into_iter()
        .find(|p| p.profile_id == profile_id)
        .ok_or_else(|| format!("未找到 profile: {profile_id}"))?;
    validate_target(&target)?;
    if iface.trim().is_empty() {
        return Err("请选择要应用的网卡。".into());
    }
    #[cfg(target_os = "windows")]
    let current = WindowsNetwork.snapshot(iface)?;
    #[cfg(not(target_os = "windows"))]
    let current: NetworkSnapshot = return Err("当前平台不支持网络变更预览".into());
    let snapshot_token = preview_token(iface, &current, &target)?;
    Ok(NetworkPreview {
        current,
        target,
        snapshot_token,
    })
}

pub(super) trait NetworkBackend {
    fn snapshot(&mut self, iface: &str) -> Result<NetworkSnapshot, String>;
    fn set_address(&mut self, iface: &str, state: &NetworkSnapshot) -> Result<(), String>;
    fn set_dns(&mut self, iface: &str, state: &NetworkSnapshot) -> Result<(), String>;
}

fn verify_state(
    backend: &mut impl NetworkBackend,
    iface: &str,
    expected: &NetworkSnapshot,
) -> Result<(), String> {
    let actual = backend.snapshot(iface)?;
    let address_matches = actual.mode == expected.mode
        && (expected.mode == "dhcp"
            || (actual.ip == expected.ip
                && actual.mask == expected.mask
                && actual.gateway == expected.gateway
                && actual.gateway_metric == expected.gateway_metric));
    let dns = |s: &str| s.split(',').map(str::trim).collect::<Vec<_>>().join(",");
    if address_matches && dns(&actual.dns_display) == dns(&expected.dns_display) {
        Ok(())
    } else {
        Err("读取到的 IP / DNS 配置与预期不一致".into())
    }
}

fn validate_target(profile: &NetworkProfileDto) -> Result<(), String> {
    use std::net::Ipv4Addr;
    if !matches!(profile.mode.as_str(), "dhcp" | "static") {
        return Err("不支持的地址模式".into());
    }
    if profile.mode == "static" {
        for value in [&profile.ip, &profile.mask, &profile.gateway] {
            value
                .parse::<Ipv4Addr>()
                .map_err(|_| format!("无效的 IPv4 地址: {value}"))?;
        }
        let mask = u32::from(
            profile
                .mask
                .parse::<Ipv4Addr>()
                .map_err(|e| e.to_string())?,
        );
        if mask == 0 || (!mask & (!mask).wrapping_add(1)) != 0 {
            return Err("子网掩码必须连续且非零".into());
        }
    }
    if profile.dns_display != "自动"
        && profile
            .dns_display
            .split(',')
            .map(str::trim)
            .any(|s| s.parse::<Ipv4Addr>().is_err())
    {
        return Err("DNS 必须是 IPv4 地址或自动".into());
    }
    Ok(())
}

pub(super) fn apply_with_backend(
    backend: &mut impl NetworkBackend,
    iface: &str,
    profile: &NetworkProfileDto,
    expected: Option<&str>,
) -> Result<String, String> {
    validate_target(profile)?;
    let before = backend
        .snapshot(iface)
        .map_err(|e| format!("未修改网络：无法保存原配置。{e}"))?;
    if let Some(expected) = expected {
        if preview_token(iface, &before, profile)? != expected {
            return Err("未修改网络：网卡或 profile 已变化，请重新预览并确认。".into());
        }
    }
    let target = NetworkSnapshot {
        mode: profile.mode.clone(),
        ip: profile.ip.clone(),
        mask: profile.mask.clone(),
        gateway: profile.gateway.clone(),
        gateway_metric: if profile.mode == "static" {
            before.gateway_metric.or(Some(1))
        } else {
            None
        },
        dns_display: profile.dns_display.clone(),
    };
    let result = backend
        .set_address(iface, &target)
        .map_err(|e| format!("IP 设置失败: {e}"))
        .and_then(|()| {
            backend
                .set_dns(iface, &target)
                .map_err(|e| format!("IP 设置已执行，DNS 设置失败: {e}"))
        })
        .and_then(|()| {
            verify_state(backend, iface, &target).map_err(|e| format!("设置后核验失败: {e}"))
        });
    if let Err(error) = result {
        // A command may change state before reporting failure. Restore both stages independently.
        let address = backend.set_address(iface, &before);
        let dns = backend.set_dns(iface, &before);
        let verified = if address.is_ok() && dns.is_ok() {
            verify_state(backend, iface, &before)
        } else {
            Err("恢复命令未全部成功".into())
        };
        if verified.is_ok() {
            return Err(format!(
                "{error}；已恢复原 IP 和 DNS 配置。DHCP 地址需要等待重新获取。"
            ));
        }
        return Err(format!("{error}；恢复未完整完成，网络可能已部分修改。IP 恢复：{}；DNS 恢复：{}；核验：{}。请在 Windows 网卡 IPv4 属性中手动恢复：模式={}，IP={}，掩码={}，网关={}，网关跃点={:?}，DNS={}。",
            address.err().unwrap_or_else(|| "命令成功".into()), dns.err().unwrap_or_else(|| "命令成功".into()), verified.unwrap_err(), before.mode, before.ip, before.mask, before.gateway, before.gateway_metric, before.dns_display));
    }
    Ok(format!(
        "已应用「{}」到网卡「{}」：IP 和 DNS 设置均已完成。",
        profile.name, iface
    ))
}

#[cfg(target_os = "windows")]
pub(super) struct WindowsNetwork;

#[cfg(target_os = "windows")]
pub(super) fn powershell_json(script: &str) -> Result<String, String> {
    let script = format!("$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); {script}");
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "读取网卡配置失败: {}",
            super::netsh_error_detail(&out.stdout, &out.stderr)
        ));
    }
    String::from_utf8(out.stdout).map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
impl NetworkBackend for WindowsNetwork {
    fn snapshot(&mut self, iface: &str) -> Result<NetworkSnapshot, String> {
        let iface = iface.replace('\'', "''");
        let script = format!(
            r#"
$a = @(Get-NetAdapter -IncludeHidden | Where-Object {{ $_.Name -eq '{iface}' }})
if ($a.Count -ne 1) {{ throw '目标网卡不存在或不唯一' }}
$i = Get-NetIPInterface -InterfaceIndex $a[0].ifIndex -AddressFamily IPv4
$ips = @(Get-NetIPAddress -InterfaceIndex $a[0].ifIndex -AddressFamily IPv4 | Where-Object {{ $_.PrefixOrigin -ne 'WellKnown' }})
$routes = @(Get-NetRoute -InterfaceIndex $a[0].ifIndex -AddressFamily IPv4 -ErrorAction Stop | Where-Object {{ $_.DestinationPrefix -eq '0.0.0.0/0' }})
if ($ips.Count -gt 1 -or $routes.Count -gt 1) {{ throw '当前网卡有多个 IPv4 地址或默认路由，无法可靠恢复；未修改网络，请使用 Windows 网络设置' }}
$mode = if ($i.Dhcp -eq 'Enabled') {{ 'dhcp' }} else {{ 'static' }}
if ($mode -eq 'static' -and $ips.Count -ne 1) {{ throw '无法读取可恢复的静态 IPv4 配置' }}
if ($ips.Count -eq 1 -and $ips[0].SkipAsSource) {{ throw '当前 IPv4 地址配置了 SkipAsSource，无法可靠恢复；未修改网络，请使用 Windows 网络设置' }}
$ip = ''; $mask = ''; $gateway = ''; $gatewayMetric = $null
if ($ips.Count -eq 1) {{
 $ip = $ips[0].IPAddress
 $prefix = [int]$ips[0].PrefixLength
 $mask = ((0..3 | ForEach-Object {{ $bits = [Math]::Min(8, [Math]::Max(0, $prefix - 8 * $_)); [int](256 - [Math]::Pow(2, 8 - $bits)) }}) -join '.')
}}
if ($routes.Count -eq 1) {{ $gateway = $routes[0].NextHop; $gatewayMetric = [uint32]$routes[0].RouteMetric }}
$key = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\' + $a[0].InterfaceGuid.ToString('B')
$values = Get-ItemProperty -LiteralPath $key -ErrorAction Stop
$dns = [string]$values.NameServer
$dnsDisplay = if ([string]::IsNullOrWhiteSpace($dns)) {{ '自动' }} else {{ ($dns -split '[,;\s]+' | Where-Object {{ $_ }}) -join ', ' }}
@{{mode=$mode;ip=$ip;mask=$mask;gateway=$gateway;gateway_metric=$gatewayMetric;dns_display=$dnsDisplay}} | ConvertTo-Json -Compress
"#
        );
        let output = powershell_json(&script)?;
        serde_json::from_str(output.trim()).map_err(|e| format!("网卡快照格式无效: {e}"))
    }
    fn set_address(&mut self, iface: &str, state: &NetworkSnapshot) -> Result<(), String> {
        let mut args = vec![
            "interface".into(),
            "ipv4".into(),
            "set".into(),
            "address".into(),
            format!("name={iface}"),
        ];
        if state.mode == "dhcp" {
            args.push("source=dhcp".into());
        } else {
            args.extend([
                "source=static".into(),
                format!("address={}", state.ip),
                format!("mask={}", state.mask),
                format!(
                    "gateway={}",
                    if state.gateway.is_empty() {
                        "none"
                    } else {
                        &state.gateway
                    }
                ),
            ]);
            if let Some(metric) = state.gateway_metric {
                if !state.gateway.is_empty() {
                    args.push(format!("gwmetric={metric}"));
                }
            }
        }
        run_netsh(&args)
    }
    fn set_dns(&mut self, iface: &str, state: &NetworkSnapshot) -> Result<(), String> {
        let mut args = vec![
            "interface".into(),
            "ipv4".into(),
            "set".into(),
            "dnsservers".into(),
            format!("name={iface}"),
        ];
        if state.dns_display == "自动" {
            args.push("source=dhcp".into());
            return run_netsh(&args);
        }
        let servers: Vec<_> = state.dns_display.split(',').map(str::trim).collect();
        args.extend([
            "source=static".into(),
            format!("address={}", servers[0]),
            "validate=no".into(),
        ]);
        run_netsh(&args)?;
        for (index, server) in servers.iter().enumerate().skip(1) {
            run_netsh(&[
                "interface".into(),
                "ipv4".into(),
                "add".into(),
                "dnsservers".into(),
                format!("name={iface}"),
                format!("address={server}"),
                format!("index={}", index + 1),
                "validate=no".into(),
            ])?;
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn run_netsh(args: &[String]) -> Result<(), String> {
    let out = std::process::Command::new("netsh")
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(super::netsh_error_detail(&out.stdout, &out.stderr))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    // Only this in-memory backend is instantiated in tests; never execute Windows commands.
    #[derive(Default)]
    struct MockNetwork {
        calls: Vec<String>,
        fail_snapshot: bool,
        outcomes: VecDeque<Result<(), String>>,
        state: Option<NetworkSnapshot>,
        mismatch_readback: bool,
    }
    fn before() -> NetworkSnapshot {
        NetworkSnapshot {
            mode: "static".into(),
            ip: "192.0.2.8".into(),
            mask: "255.255.255.0".into(),
            gateway: "192.0.2.1".into(),
            gateway_metric: Some(20),
            dns_display: "192.0.2.53".into(),
        }
    }
    fn target() -> NetworkProfileDto {
        NetworkProfileDto {
            profile_id: "mock".into(),
            name: "Mock profile".into(),
            mode: "dhcp".into(),
            ip: "".into(),
            mask: "".into(),
            gateway: "".into(),
            dns_display: "198.51.100.53".into(),
        }
    }
    impl NetworkBackend for MockNetwork {
        fn snapshot(&mut self, _: &str) -> Result<NetworkSnapshot, String> {
            self.calls.push("snapshot".into());
            if self.fail_snapshot {
                Err("snapshot denied".into())
            } else {
                Ok(if self.mismatch_readback {
                    before()
                } else {
                    self.state.clone().unwrap_or_else(before)
                })
            }
        }
        fn set_address(&mut self, _: &str, state: &NetworkSnapshot) -> Result<(), String> {
            self.calls.push(format!("IP:{}:{}", state.mode, state.ip));
            let outcome = self.outcomes.pop_front().unwrap_or(Ok(()));
            if outcome.is_ok() {
                let dns = self.state.as_ref().unwrap_or(&before()).dns_display.clone();
                self.state = Some(NetworkSnapshot {
                    dns_display: dns,
                    ..state.clone()
                });
            }
            outcome
        }
        fn set_dns(&mut self, _: &str, state: &NetworkSnapshot) -> Result<(), String> {
            self.calls.push(format!("DNS:{}", state.dns_display));
            let outcome = self.outcomes.pop_front().unwrap_or(Ok(()));
            if outcome.is_ok() {
                self.state.get_or_insert_with(before).dns_display = state.dns_display.clone();
            }
            outcome
        }
    }
    #[test]
    fn snapshot_failure_never_mutates() {
        let mut backend = MockNetwork {
            fail_snapshot: true,
            ..Default::default()
        };
        assert!(apply_with_backend(&mut backend, "mock", &target(), None)
            .unwrap_err()
            .contains("未修改网络"));
        assert_eq!(backend.calls, ["snapshot"]);
    }
    #[test]
    fn invalid_target_never_reads_or_mutates() {
        let mut backend = MockNetwork::default();
        let mut profile = target();
        profile.dns_display = "not-an-ip".into();
        assert!(apply_with_backend(&mut backend, "mock", &profile, None).is_err());
        assert!(backend.calls.is_empty());
    }
    #[test]
    fn stale_confirmation_never_mutates() {
        let mut backend = MockNetwork::default();
        let token = preview_token("other adapter", &before(), &target()).unwrap();
        assert!(
            apply_with_backend(&mut backend, "mock", &target(), Some(&token))
                .unwrap_err()
                .contains("重新预览")
        );
        assert_eq!(backend.calls, ["snapshot"]);
    }
    #[test]
    fn changed_target_after_preview_never_mutates() {
        let mut backend = MockNetwork::default();
        let token = preview_token("mock", &before(), &target()).unwrap();
        let mut changed = target();
        changed.dns_display = "203.0.113.53".into();
        assert!(apply_with_backend(&mut backend, "mock", &changed, Some(&token)).is_err());
        assert_eq!(backend.calls, ["snapshot"]);
    }
    #[test]
    fn successful_apply_preserves_custom_dns_for_dhcp() {
        let mut backend = MockNetwork::default();
        let token = preview_token("mock", &before(), &target()).unwrap();
        assert!(apply_with_backend(&mut backend, "mock", &target(), Some(&token)).is_ok());
        assert_eq!(
            backend.calls,
            ["snapshot", "IP:dhcp:", "DNS:198.51.100.53", "snapshot"]
        );
    }
    #[test]
    fn dns_failure_restores_both_original_stages() {
        let mut backend = MockNetwork {
            outcomes: VecDeque::from([Ok(()), Err("DNS denied".into()), Ok(()), Ok(())]),
            ..Default::default()
        };
        let error = apply_with_backend(&mut backend, "mock", &target(), None).unwrap_err();
        assert!(error.contains("IP 设置已执行，DNS 设置失败"));
        assert!(error.contains("已恢复原 IP 和 DNS"));
        assert_eq!(
            backend.calls,
            [
                "snapshot",
                "IP:dhcp:",
                "DNS:198.51.100.53",
                "IP:static:192.0.2.8",
                "DNS:192.0.2.53",
                "snapshot"
            ]
        );
    }
    #[test]
    fn address_failure_still_attempts_both_restoration_steps() {
        let mut backend = MockNetwork {
            outcomes: VecDeque::from([Err("IP failed".into()), Ok(()), Ok(())]),
            ..Default::default()
        };
        assert!(apply_with_backend(&mut backend, "mock", &target(), None).is_err());
        assert_eq!(
            backend.calls,
            [
                "snapshot",
                "IP:dhcp:",
                "IP:static:192.0.2.8",
                "DNS:192.0.2.53",
                "snapshot"
            ]
        );
    }
    #[test]
    fn rollback_failure_reports_partial_state_and_manual_recovery() {
        let mut backend = MockNetwork {
            outcomes: VecDeque::from([
                Ok(()),
                Err("apply dns".into()),
                Err("restore ip".into()),
                Err("restore dns".into()),
            ]),
            ..Default::default()
        };
        let error = apply_with_backend(&mut backend, "mock", &target(), None).unwrap_err();
        for detail in [
            "网络可能已部分修改",
            "restore ip",
            "restore dns",
            "192.0.2.8",
            "255.255.255.0",
            "192.0.2.1",
            "192.0.2.53",
        ] {
            assert!(error.contains(detail), "{error}");
        }
        assert_eq!(backend.calls.len(), 5);
    }
    #[test]
    fn mismatched_readback_triggers_restoration_instead_of_success() {
        let mut backend = MockNetwork {
            mismatch_readback: true,
            ..Default::default()
        };
        let error = apply_with_backend(&mut backend, "mock", &target(), None).unwrap_err();
        assert!(error.contains("设置后核验失败"));
        assert!(error.contains("已恢复原 IP 和 DNS"));
        assert!(backend.calls.contains(&"IP:static:192.0.2.8".into()));
    }
}

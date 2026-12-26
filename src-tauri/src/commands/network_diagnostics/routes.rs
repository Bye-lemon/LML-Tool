//! Active IPv4 + IPv6 route table.
//!
//! The row conversion and ordering rules are pure and unit tested; only `read_routes`
//! calls the Windows IP Helper API (`GetIpForwardTable2(AF_UNSPEC)` + `FreeMibTable`).

use super::snapshots::Route;
use std::net::IpAddr;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Family {
    V4,
    V6,
}

impl Family {
    fn label(self) -> &'static str {
        match self {
            Family::V4 => "ipv4",
            Family::V6 => "ipv6",
        }
    }

    fn max_prefix(self) -> u8 {
        match self {
            Family::V4 => 32,
            Family::V6 => 128,
        }
    }

    fn matches(self, address: &IpAddr) -> bool {
        matches!(
            (self, address),
            (Family::V4, IpAddr::V4(_)) | (Family::V6, IpAddr::V6(_))
        )
    }
}

/// One native route row before it is rendered into the wire `Route`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RouteRow {
    pub family: Family,
    pub destination: IpAddr,
    pub prefix_length: u8,
    pub next_hop: IpAddr,
    pub interface: String,
    pub metric: u32,
}

/// Converts a route row into the wire shape.
///
/// * `destination` is the canonical prefix text (`192.168.1.0/24`, `::/0`, ...).
/// * `on_link` marks an unspecified next hop (all-zero IPv4/IPv6 address).
/// * `is_default` marks a zero-length destination prefix.
pub(super) fn build_route(row: RouteRow) -> Result<Route, String> {
    if !row.family.matches(&row.destination) || !row.family.matches(&row.next_hop) {
        return Err("路由表包含地址族不一致的记录".into());
    }
    if row.prefix_length > row.family.max_prefix() {
        return Err(format!(
            "路由表包含无效的前缀长度 /{}（{}）",
            row.prefix_length,
            row.family.label()
        ));
    }
    let on_link = row.next_hop.is_unspecified();
    let is_default = row.prefix_length == 0;
    Ok(Route {
        interface: row.interface,
        destination: format!("{}/{}", row.destination, row.prefix_length),
        next_hop: row.next_hop.to_string(),
        metric: row.metric,
        family: row.family.label().to_string(),
        on_link,
        is_default,
    })
}

fn family_rank(family: &str) -> u8 {
    match family {
        "ipv4" => 0,
        "ipv6" => 1,
        _ => 2,
    }
}

/// Stable total order: default routes first, IPv4 before IPv6, then interface name,
/// metric, destination prefix and next hop. Equal rows keep their native order, so
/// repeated snapshots render identically.
pub(super) fn sort_routes(routes: &mut [Route]) {
    routes.sort_by(|left, right| {
        right
            .is_default
            .cmp(&left.is_default)
            .then_with(|| family_rank(&left.family).cmp(&family_rank(&right.family)))
            .then_with(|| left.interface.cmp(&right.interface))
            .then_with(|| left.metric.cmp(&right.metric))
            .then_with(|| left.destination.cmp(&right.destination))
            .then_with(|| left.next_hop.cmp(&right.next_hop))
    });
}

#[cfg(windows)]
pub(super) fn read_routes() -> Result<Vec<Route>, String> {
    use std::net::{Ipv4Addr, Ipv6Addr};
    use windows::Win32::NetworkManagement::IpHelper::{
        ConvertInterfaceLuidToAlias, FreeMibTable, GetIpForwardTable2, MIB_IPFORWARD_ROW2,
        MIB_IPFORWARD_TABLE2,
    };
    use windows::Win32::NetworkManagement::Ndis::NET_LUID_LH;
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR_INET};

    /// Owns the IP Helper allocation and releases it through `FreeMibTable` on every path.
    struct MibTable(*mut MIB_IPFORWARD_TABLE2);

    impl Drop for MibTable {
        fn drop(&mut self) {
            // SAFETY: the pointer was returned by GetIpForwardTable2 and is non-null; it is
            // freed exactly once with the matching FreeMibTable API.
            unsafe { FreeMibTable(self.0.cast::<core::ffi::c_void>()) };
        }
    }

    /// NDIS_IF_MAX_STRING_SIZE + 1 UTF-16 units, as required by ConvertInterfaceLuidToAlias.
    const IF_MAX_STRING_SIZE: usize = 256;

    fn interface_alias(luid: &NET_LUID_LH, index: u32) -> String {
        let mut buffer = [0u16; IF_MAX_STRING_SIZE + 1];
        // SAFETY: luid is the valid interface LUID of a table row; buffer has the required
        // capacity (NDIS_IF_MAX_STRING_SIZE + 1 WCHARs) and stays alive for the call.
        let status = unsafe { ConvertInterfaceLuidToAlias(luid, &mut buffer) };
        if status.0 == 0 {
            let len = buffer
                .iter()
                .position(|&unit| unit == 0)
                .unwrap_or(buffer.len());
            if len > 0 {
                return String::from_utf16_lossy(&buffer[..len]);
            }
        }
        // Readable fallback when the LUID has no alias (e.g. a disappearing interface).
        if index == 0 {
            "未知接口".into()
        } else {
            format!("接口 #{index}")
        }
    }

    fn sockaddr_ip(address: &SOCKADDR_INET) -> Result<IpAddr, String> {
        // SAFETY: SOCKADDR_INET is a union whose first member is si_family; reading the
        // family of an initialized structure is valid, and only the matching variant is read.
        let family = unsafe { address.si_family };
        if family == AF_INET {
            // SAFETY: family is AF_INET, so IP Helper filled the Ipv4 member.
            let sin = unsafe { address.Ipv4 };
            // SAFETY: S_addr holds the four IPv4 octets in network order; to_ne_bytes keeps
            // their in-memory order, which is the octet order Ipv4Addr::from expects.
            let octets = unsafe { sin.sin_addr.S_un.S_addr }.to_ne_bytes();
            Ok(IpAddr::V4(Ipv4Addr::from(octets)))
        } else if family == AF_INET6 {
            // SAFETY: family is AF_INET6, so IP Helper filled the Ipv6 member.
            let sin6 = unsafe { address.Ipv6 };
            // SAFETY: Byte is the 16-byte IPv6 address in network order.
            let octets = unsafe { sin6.sin6_addr.u.Byte };
            Ok(IpAddr::V6(Ipv6Addr::from(octets)))
        } else {
            Err(format!("路由表包含未知地址族（{}）", family.0))
        }
    }

    fn error_detail(code: u32) -> String {
        let reason = match code {
            5 => "拒绝访问",
            8 => "内存不足",
            50 => "系统不支持该请求",
            87 => "参数错误",
            122 => "缓冲区不足",
            1722 | 1723 | 1726 => "RPC 服务不可用",
            _ => "系统调用失败",
        };
        format!("{reason}（Windows 错误码 {code}）")
    }

    let mut raw: *mut MIB_IPFORWARD_TABLE2 = core::ptr::null_mut();
    // SAFETY: AF_UNSPEC asks for both IPv4 and IPv6 routes; `raw` is a valid out pointer
    // that the API overwrites with an IP Helper allocation on success.
    let status = unsafe { GetIpForwardTable2(AF_UNSPEC, &mut raw) };
    if status.0 != 0 {
        return Err(format!("读取活动路由表失败：{}", error_detail(status.0)));
    }
    if raw.is_null() {
        return Err("读取活动路由表失败：系统返回了空指针".into());
    }
    let table = MibTable(raw);
    // SAFETY: GetIpForwardTable2 succeeded and returned a non-null MIB_IPFORWARD_TABLE2;
    // its trailing variable-length array holds NumEntries contiguous rows starting at Table.
    let (count, rows) = unsafe {
        let count = (*table.0).NumEntries as usize;
        let rows = core::ptr::addr_of!((*table.0).Table).cast::<MIB_IPFORWARD_ROW2>();
        (count, rows)
    };
    let mut routes = Vec::with_capacity(count);
    for index in 0..count {
        // SAFETY: index < NumEntries, rows points at the first row of the OS-owned table,
        // and the table stays alive until after this loop (freed by `table` on drop).
        let row = unsafe { &*rows.add(index) };
        let destination = sockaddr_ip(&row.DestinationPrefix.Prefix)?;
        let next_hop = sockaddr_ip(&row.NextHop)?;
        let family = match destination {
            IpAddr::V4(_) => Family::V4,
            IpAddr::V6(_) => Family::V6,
        };
        routes.push(build_route(RouteRow {
            family,
            destination,
            prefix_length: row.DestinationPrefix.PrefixLength,
            next_hop,
            interface: interface_alias(&row.InterfaceLuid, row.InterfaceIndex),
            metric: row.Metric,
        })?);
    }
    drop(table);
    sort_routes(&mut routes);
    Ok(routes)
}

#[cfg(not(windows))]
pub(super) fn read_routes() -> Result<Vec<Route>, String> {
    Err("仅支持 Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    fn v4(last: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(192, 168, 1, last))
    }

    fn v6(last: u16) -> IpAddr {
        IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, last))
    }

    fn row(
        family: Family,
        destination: IpAddr,
        prefix_length: u8,
        next_hop: IpAddr,
        interface: &str,
        metric: u32,
    ) -> RouteRow {
        RouteRow {
            family,
            destination,
            prefix_length,
            next_hop,
            interface: interface.into(),
            metric,
        }
    }

    #[test]
    fn builds_default_on_link_and_prefix_routes() {
        let ipv4_default = build_route(row(
            Family::V4,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            0,
            v4(1),
            "以太网",
            25,
        ))
        .unwrap();
        assert_eq!(ipv4_default.interface, "以太网");
        assert_eq!(ipv4_default.destination, "0.0.0.0/0");
        assert_eq!(ipv4_default.next_hop, "192.168.1.1");
        assert_eq!(ipv4_default.metric, 25);
        assert_eq!(ipv4_default.family, "ipv4");
        assert!(!ipv4_default.on_link);
        assert!(ipv4_default.is_default);

        let ipv4_on_link = build_route(row(
            Family::V4,
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 0)),
            24,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            "以太网",
            0,
        ))
        .unwrap();
        assert_eq!(ipv4_on_link.destination, "192.168.1.0/24");
        assert_eq!(ipv4_on_link.next_hop, "0.0.0.0");
        assert_eq!(ipv4_on_link.family, "ipv4");
        assert!(ipv4_on_link.on_link);
        assert!(!ipv4_on_link.is_default);

        let ipv4_host = build_route(row(
            Family::V4,
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 7)),
            32,
            v4(1),
            "以太网",
            5,
        ))
        .unwrap();
        assert_eq!(ipv4_host.destination, "203.0.113.7/32");
        assert!(!ipv4_host.on_link);
        assert!(!ipv4_host.is_default);

        let ipv6_default = build_route(row(
            Family::V6,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            0,
            v6(1),
            "以太网",
            25,
        ))
        .unwrap();
        assert_eq!(ipv6_default.destination, "::/0");
        assert_eq!(ipv6_default.next_hop, "fe80::1");
        assert_eq!(ipv6_default.family, "ipv6");
        assert!(!ipv6_default.on_link);
        assert!(ipv6_default.is_default);

        let ipv6_on_link = build_route(row(
            Family::V6,
            IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 0)),
            64,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            "以太网",
            256,
        ))
        .unwrap();
        assert_eq!(ipv6_on_link.destination, "fe80::/64");
        assert_eq!(ipv6_on_link.next_hop, "::");
        assert_eq!(ipv6_on_link.family, "ipv6");
        assert!(ipv6_on_link.on_link);
        assert!(!ipv6_on_link.is_default);

        let ipv6_loopback = build_route(row(
            Family::V6,
            IpAddr::V6(Ipv6Addr::LOCALHOST),
            128,
            IpAddr::V6(Ipv6Addr::LOCALHOST),
            "Loopback Pseudo-Interface 1",
            0,
        ))
        .unwrap();
        assert_eq!(ipv6_loopback.destination, "::1/128");
        assert_eq!(ipv6_loopback.next_hop, "::1");
        assert!(!ipv6_loopback.on_link);
        assert!(!ipv6_loopback.is_default);
    }

    #[test]
    fn rejects_mismatched_families_and_out_of_range_prefixes() {
        let mismatched = build_route(row(Family::V4, v4(0), 24, v6(1), "以太网", 0));
        assert!(mismatched.unwrap_err().contains("地址族"));
        let mismatched = build_route(row(Family::V6, v6(1), 64, v4(1), "以太网", 0));
        assert!(mismatched.unwrap_err().contains("地址族"));
        let wrong_destination = build_route(row(Family::V6, v4(1), 24, v6(1), "以太网", 0));
        assert!(wrong_destination.unwrap_err().contains("地址族"));

        let v4_too_long = build_route(row(
            Family::V4,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            33,
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            "以太网",
            0,
        ));
        assert!(v4_too_long.unwrap_err().contains("/33"));
        let v6_too_long = build_route(row(
            Family::V6,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            129,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            "以太网",
            0,
        ));
        assert!(v6_too_long.unwrap_err().contains("/129"));
        assert!(build_route(row(
            Family::V4,
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 0)),
            0,
            v4(1),
            "以太网",
            1
        ))
        .is_ok());
        assert!(build_route(row(
            Family::V6,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            128,
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            "以太网",
            1
        ))
        .is_ok());
    }

    #[test]
    fn sorts_defaults_first_then_ipv4_before_ipv6_then_interface_metric_destination() {
        let make = |interface: &str,
                    destination: &str,
                    prefix: u8,
                    next_hop: &str,
                    metric: u32,
                    family: Family| {
            build_route(RouteRow {
                family,
                destination: destination.parse().unwrap(),
                prefix_length: prefix,
                next_hop: next_hop.parse().unwrap(),
                interface: interface.into(),
                metric,
            })
            .unwrap()
        };
        let mut routes = vec![
            make("WLAN", "::", 0, "fe80::1", 50, Family::V6),
            make("以太网", "2001:db8::", 32, "fe80::1", 10, Family::V6),
            make("WLAN", "192.168.2.0", 24, "0.0.0.0", 10, Family::V4),
            make("以太网", "0.0.0.0", 0, "192.168.1.1", 25, Family::V4),
            make("以太网", "192.168.1.0", 24, "0.0.0.0", 0, Family::V4),
            make("以太网", "0.0.0.0", 0, "192.168.1.254", 5, Family::V4),
            make("以太网", "192.168.3.0", 24, "192.168.1.1", 5, Family::V4),
            make("Loopback", "127.0.0.0", 8, "0.0.0.0", 256, Family::V4),
            make("以太网", "fe80::", 64, "::", 256, Family::V6),
        ];
        sort_routes(&mut routes);
        let keys: Vec<_> = routes
            .iter()
            .map(|route| {
                (
                    route.is_default,
                    route.family.as_str(),
                    route.interface.as_str(),
                    route.metric,
                    route.destination.as_str(),
                    route.next_hop.as_str(),
                )
            })
            .collect();
        assert_eq!(
            keys,
            vec![
                (true, "ipv4", "以太网", 5, "0.0.0.0/0", "192.168.1.254"),
                (true, "ipv4", "以太网", 25, "0.0.0.0/0", "192.168.1.1"),
                (true, "ipv6", "WLAN", 50, "::/0", "fe80::1"),
                (false, "ipv4", "Loopback", 256, "127.0.0.0/8", "0.0.0.0"),
                (false, "ipv4", "WLAN", 10, "192.168.2.0/24", "0.0.0.0"),
                (false, "ipv4", "以太网", 0, "192.168.1.0/24", "0.0.0.0"),
                (false, "ipv4", "以太网", 5, "192.168.3.0/24", "192.168.1.1"),
                (false, "ipv6", "以太网", 10, "2001:db8::/32", "fe80::1"),
                (false, "ipv6", "以太网", 256, "fe80::/64", "::"),
            ]
        );
        // Sorting again or sorting a reversed copy yields the exact same order (deterministic).
        let before = routes.clone();
        sort_routes(&mut routes);
        assert_eq!(routes, before);
        let mut reversed = before.clone();
        reversed.reverse();
        sort_routes(&mut reversed);
        assert_eq!(reversed, before);

        let mut equal = vec![
            make("以太网", "192.168.1.0", 24, "0.0.0.0", 0, Family::V4),
            make("以太网", "192.168.1.0", 24, "0.0.0.0", 0, Family::V4),
        ];
        sort_routes(&mut equal);
        assert_eq!(equal.len(), 2);
        assert_eq!(equal[0], equal[1]);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "native smoke: reads the live Windows route table through GetIpForwardTable2"]
    fn native_route_table_smoke() {
        let routes =
            read_routes().expect("GetIpForwardTable2(AF_UNSPEC) should return the live table");
        let ipv4 = routes.iter().filter(|route| route.family == "ipv4").count();
        let ipv6 = routes.iter().filter(|route| route.family == "ipv6").count();
        let defaults = routes.iter().filter(|route| route.is_default).count();
        let on_link = routes.iter().filter(|route| route.on_link).count();
        println!(
            "ROUTE_SMOKE_TOTAL={} ipv4={} ipv6={} defaults={} on_link={}",
            routes.len(),
            ipv4,
            ipv6,
            defaults,
            on_link
        );
        for route in routes.iter().take(12) {
            println!(
                "ROUTE_SMOKE_ROW interface={:?} family={} destination={} next_hop={} metric={} on_link={} is_default={}",
                route.interface, route.family, route.destination, route.next_hop, route.metric, route.on_link, route.is_default
            );
        }
        for route in routes.iter().filter(|route| route.family == "ipv6").take(8) {
            println!(
                "ROUTE_SMOKE_V6 interface={:?} destination={} next_hop={} metric={} on_link={} is_default={}",
                route.interface, route.destination, route.next_hop, route.metric, route.on_link, route.is_default
            );
        }
        assert!(!routes.is_empty(), "the live route table must not be empty");
        assert!(routes
            .iter()
            .all(|route| route.family == "ipv4" || route.family == "ipv6"));
        assert!(routes.iter().all(|route| route.destination.contains('/')));
        assert!(routes.iter().any(|route| route.family == "ipv4"));
        assert!(routes.iter().any(|route| route.is_default));
        assert!(routes.iter().any(|route| route.on_link));
        assert!(routes
            .iter()
            .all(|route| route.is_default == route.destination.ends_with("/0")));
        assert!(routes
            .iter()
            .all(|route| route.on_link == (route.next_hop == "0.0.0.0" || route.next_hop == "::")));
        // Output is sorted: defaults first, then IPv4 before IPv6.
        let defaults_end = routes
            .iter()
            .position(|route| !route.is_default)
            .unwrap_or(routes.len());
        assert!(routes[..defaults_end].iter().all(|route| route.is_default));
        assert!(routes[defaults_end..].iter().all(|route| !route.is_default));
        // Within the trailing non-default block every IPv4 route precedes every IPv6 route.
        let trailing = &routes[defaults_end..];
        if let Some(first_v6) = trailing.iter().position(|route| route.family == "ipv6") {
            assert!(trailing[first_v6..]
                .iter()
                .all(|route| route.family == "ipv6"));
        }
    }
}

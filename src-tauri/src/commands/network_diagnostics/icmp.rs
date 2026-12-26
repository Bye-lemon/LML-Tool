//! ICMP Echo probing.
//!
//! The budget/aggregation driver is platform independent and unit tested with a fake
//! clock and injected echo function. Real echo requests go through the Windows IP Helper
//! API (`IcmpSendEcho2` / `Icmp6SendEcho2`) and never spawn `ping.exe` or open raw sockets.

use super::probe::{PingReply, PingReport, PingTarget};
use std::net::IpAddr;
use std::time::{Duration, Instant};

/// A single ICMP probe checks at most this many resolved unicast addresses.
pub(super) const MAX_TARGETS: usize = 4;
/// Echo requests attempted per target while the shared budget allows.
pub(super) const ECHOES_PER_TARGET: u8 = 4;

/// Fixed 32-byte payload sent with every echo request.
const ECHO_PAYLOAD: [u8; 32] = [0x4c; 32];

// IP_STATUS values from the Windows SDK (IPTypes.h / WinError.h / WinSock.h).
const IP_SUCCESS: u32 = 0;
const IP_DEST_NET_UNREACHABLE: u32 = 11002;
const IP_DEST_HOST_UNREACHABLE: u32 = 11003;
const IP_DEST_PROT_UNREACHABLE: u32 = 11004;
const IP_DEST_PORT_UNREACHABLE: u32 = 11005;
const IP_REQ_TIMED_OUT: u32 = 11010;
const IP_TTL_EXPIRED_TRANSIT: u32 = 11013;
const IP_TTL_EXPIRED_REASSEMBLY: u32 = 11014;
const IP_BAD_DESTINATION: u32 = 11018;
const IP_GENERAL_FAILURE: u32 = 11050;
const ERROR_ACCESS_DENIED: u32 = 5;
const ERROR_TIMEOUT: u32 = 1460;
const WSAETIMEDOUT: u32 = 10060;

impl PingReply {
    fn succeeded(seq: u8, rtt_ms: u32) -> Self {
        Self {
            seq,
            rtt_ms: Some(rtt_ms),
            status: "success".into(),
            error: None,
        }
    }

    fn timed_out(seq: u8) -> Self {
        Self {
            seq,
            rtt_ms: None,
            status: "timeout".into(),
            error: Some("请求超时".into()),
        }
    }

    fn unreachable(seq: u8, error: &str) -> Self {
        Self {
            seq,
            rtt_ms: None,
            status: "unreachable".into(),
            error: Some(error.into()),
        }
    }

    fn failed(seq: u8, error: impl Into<String>) -> Self {
        Self {
            seq,
            rtt_ms: None,
            status: "failed".into(),
            error: Some(error.into()),
        }
    }

    /// Maps an IP_STATUS / Win32 error code returned by IP Helper into the wire status.
    fn from_status(seq: u8, code: u32) -> Self {
        match code {
            IP_SUCCESS => Self::succeeded(seq, 0),
            IP_REQ_TIMED_OUT | ERROR_TIMEOUT | WSAETIMEDOUT => Self::timed_out(seq),
            IP_DEST_NET_UNREACHABLE => Self::unreachable(seq, "目标网络不可达"),
            IP_DEST_HOST_UNREACHABLE => Self::unreachable(seq, "目标主机不可达"),
            IP_DEST_PROT_UNREACHABLE => Self::unreachable(seq, "目标协议不可达"),
            IP_DEST_PORT_UNREACHABLE => Self::unreachable(seq, "目标端口不可达"),
            IP_TTL_EXPIRED_TRANSIT | IP_TTL_EXPIRED_REASSEMBLY => {
                Self::unreachable(seq, "TTL 已过期")
            }
            IP_BAD_DESTINATION => Self::unreachable(seq, "目标地址无效"),
            IP_GENERAL_FAILURE => Self::failed(seq, "ICMP 请求失败（一般性错误）"),
            ERROR_ACCESS_DENIED => Self::failed(seq, "ICMP 请求被拒绝（访问被拒绝，错误码 5）"),
            other => Self::failed(seq, format!("ICMP 请求失败（错误码 {other}）")),
        }
    }
}

impl PingTarget {
    /// An empty target row: the address is known but no echo has been recorded yet.
    pub(super) fn empty(address: IpAddr) -> Self {
        Self {
            address: address.to_string(),
            sent: 0,
            received: 0,
            min_ms: None,
            avg_ms: None,
            max_ms: None,
            replies: Vec::new(),
        }
    }
}

/// Recomputes `received` / `min_ms` / `avg_ms` / `max_ms` from actual success replies only.
pub(super) fn aggregate(report: &mut PingReport) {
    for target in &mut report.targets {
        finalize_target(target);
    }
    finalize_report(report);
}

fn finalize_target(target: &mut PingTarget) {
    let mut received = 0u32;
    let mut sum = 0u64;
    let mut min = None;
    let mut max = None;
    for reply in &target.replies {
        if reply.status == "success" {
            if let Some(rtt) = reply.rtt_ms {
                received += 1;
                sum += u64::from(rtt);
                min = Some(min.map_or(rtt, |value: u32| value.min(rtt)));
                max = Some(max.map_or(rtt, |value: u32| value.max(rtt)));
            }
        }
    }
    target.received = received;
    target.min_ms = min;
    target.max_ms = max;
    target.avg_ms = (received > 0).then(|| sum as f64 / f64::from(received));
}

fn finalize_report(report: &mut PingReport) {
    let mut sent = 0u32;
    let mut received = 0u32;
    let mut sum = 0u64;
    let mut min = None;
    let mut max = None;
    for target in &report.targets {
        sent += target.sent;
        for reply in &target.replies {
            if reply.status == "success" {
                if let Some(rtt) = reply.rtt_ms {
                    received += 1;
                    sum += u64::from(rtt);
                    min = Some(min.map_or(rtt, |value: u32| value.min(rtt)));
                    max = Some(max.map_or(rtt, |value: u32| value.max(rtt)));
                }
            }
        }
    }
    report.sent = sent;
    report.received = received;
    report.min_ms = min;
    report.max_ms = max;
    report.avg_ms = (received > 0).then(|| sum as f64 / f64::from(received));
}

/// Summarizes the report into the top-level `ProbeResult.status` / `message`.
///
/// Any real echo reply makes the probe a success; with no replies, at least one timeout
/// means `timeout`, otherwise `failed`. A report with no sends (the shared budget ran
/// out before the first request) is also a timeout.
pub(super) fn summarize(report: &PingReport) -> (&'static str, String) {
    if report.received > 0 {
        (
            "success",
            format!("收到 {}/{} 个 ICMP 回显回复", report.received, report.sent),
        )
    } else if report.sent == 0 {
        ("timeout", "探测达到总超时，未发送 ICMP 回显请求".into())
    } else if report
        .targets
        .iter()
        .flat_map(|target| &target.replies)
        .any(|reply| reply.status == "timeout")
    {
        (
            "timeout",
            "未收到 ICMP 回显回复；目标可能不可达或屏蔽了 ICMP".into(),
        )
    } else {
        ("failed", "未收到 ICMP 回显回复；全部回显请求均失败".into())
    }
}

/// Splits the remaining budget for the current target across its remaining echoes.
/// Returns `None` once less than one millisecond of budget is left.
fn echo_timeout_ms(remaining: Duration, echoes_left: u32) -> Option<u32> {
    if echoes_left == 0 {
        return None;
    }
    let millis = remaining.as_millis();
    if millis == 0 {
        return None;
    }
    let slice = (millis / u128::from(echoes_left)).max(1);
    Some(slice.min(u128::from(u32::MAX)) as u32)
}

/// Runs ICMP Echo probes for `addresses` without ever exceeding `deadline`.
///
/// Each target receives a fair share of whatever budget remains when it starts; inside
/// that share every remaining echo divides the remaining time again. The deadline is
/// checked before every send, so a target that stops answering cannot grant a fresh full
/// timeout to later echoes or later addresses. `sent` counts requests actually dispatched.
pub(super) fn ping_targets(
    addresses: &[IpAddr],
    deadline: Instant,
    mut clock: impl FnMut() -> Instant,
    mut echo: impl FnMut(IpAddr, u8, Duration) -> PingReply,
) -> PingReport {
    let mut report = PingReport::default();
    for (index, &address) in addresses.iter().enumerate() {
        let targets_left = (addresses.len() - index) as u32;
        let now = clock();
        let remaining = deadline.saturating_duration_since(now);
        // Each target gets at least 1 ms while any whole millisecond remains, so tiny
        // remainders are not skipped for early targets by integer division.
        let target_deadline = if remaining < Duration::from_millis(1) {
            now
        } else {
            (now + (remaining / targets_left).max(Duration::from_millis(1))).min(deadline)
        };
        let mut target = PingTarget::empty(address);
        for seq in 1..=ECHOES_PER_TARGET {
            let now = clock();
            if now >= target_deadline {
                break;
            }
            let echoes_left = u32::from(ECHOES_PER_TARGET - seq + 1);
            let Some(timeout_ms) =
                echo_timeout_ms(target_deadline.saturating_duration_since(now), echoes_left)
            else {
                break;
            };
            let mut reply = echo(address, seq, Duration::from_millis(u64::from(timeout_ms)));
            reply.seq = seq;
            target.sent += 1;
            target.replies.push(reply);
        }
        report.targets.push(target);
    }
    aggregate(&mut report);
    report
}

/// Native single-echo entry point used by the blocking probe worker.
pub(super) fn native_echo(address: IpAddr, seq: u8, timeout: Duration) -> PingReply {
    #[cfg(windows)]
    {
        match address {
            IpAddr::V4(ip) => windows_echo::echo_v4(ip, seq, timeout),
            IpAddr::V6(ip) => windows_echo::echo_v6(ip, seq, timeout),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (address, timeout);
        PingReply::failed(seq, "仅支持 Windows")
    }
}

#[cfg(windows)]
mod windows_echo {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};
    use windows::Win32::Foundation::{GetLastError, HANDLE};
    use windows::Win32::NetworkManagement::IpHelper::{
        Icmp6CreateFile, Icmp6SendEcho2, IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho2,
        ICMPV6_ECHO_REPLY_LH, ICMP_ECHO_REPLY,
    };
    use windows::Win32::Networking::WinSock::{AF_INET6, SOCKADDR_IN6};

    /// Large enough for one echo reply header, the echoed payload and ICMP error bytes.
    const REPLY_BUFFER_BYTES: usize = 512;

    /// Reply buffer aligned for `ICMP_ECHO_REPLY` / `ICMPV6_ECHO_REPLY_LH`.
    #[repr(C, align(8))]
    struct ReplyBuffer([u8; REPLY_BUFFER_BYTES]);

    /// Closes the IP Helper ICMP handle on every return path.
    struct IcmpHandle(HANDLE);

    impl Drop for IcmpHandle {
        fn drop(&mut self) {
            // SAFETY: the handle came from IcmpCreateFile / Icmp6CreateFile and is closed once.
            let _ = unsafe { IcmpCloseHandle(self.0) };
        }
    }

    fn timeout_millis(timeout: Duration) -> u32 {
        timeout.as_millis().clamp(1, u128::from(u32::MAX)) as u32
    }

    fn open_error(seq: u8, error: windows::core::Error) -> PingReply {
        PingReply::failed(seq, format!("无法创建 ICMP 句柄：{error}"))
    }

    pub(super) fn echo_v4(address: Ipv4Addr, seq: u8, timeout: Duration) -> PingReply {
        // SAFETY: opens an ICMPv4 handle; the returned handle is owned by `IcmpHandle`.
        let handle = match unsafe { IcmpCreateFile() } {
            Ok(handle) => IcmpHandle(handle),
            Err(error) => return open_error(seq, error),
        };
        // IcmpSendEcho2 expects the destination in network byte order; the octets in memory
        // are already in that order, so keep them with from_ne_bytes.
        let destination = u32::from_ne_bytes(address.octets());
        let payload = ECHO_PAYLOAD;
        let mut reply_buffer = ReplyBuffer([0u8; REPLY_BUFFER_BYTES]);
        // SAFETY: the handle is valid for this call; payload and reply buffer outlive it;
        // the reply buffer is 512 bytes and 8-byte aligned as required by IcmpSendEcho2;
        // None is passed for the optional event/APC completion parameters (synchronous call).
        let reply_count = unsafe {
            IcmpSendEcho2(
                handle.0,
                None,
                None,
                None,
                destination,
                payload.as_ptr().cast(),
                payload.len() as u16,
                None,
                reply_buffer.0.as_mut_ptr().cast(),
                REPLY_BUFFER_BYTES as u32,
                timeout_millis(timeout),
            )
        };
        if reply_count == 0 {
            // SAFETY: reads the thread-local error set by IcmpSendEcho2 immediately above.
            let code = unsafe { GetLastError() }.0;
            return PingReply::from_status(seq, code);
        }
        // SAFETY: reply_count > 0 means IP Helper wrote at least one ICMP_ECHO_REPLY into the
        // aligned buffer; read the first entry only.
        let reply = unsafe { &*reply_buffer.0.as_ptr().cast::<ICMP_ECHO_REPLY>() };
        if reply.Status != IP_SUCCESS {
            return PingReply::from_status(seq, reply.Status);
        }
        PingReply::succeeded(seq, reply.RoundTripTime)
    }

    pub(super) fn echo_v6(address: Ipv6Addr, seq: u8, timeout: Duration) -> PingReply {
        // SAFETY: opens an ICMPv6 handle; the returned handle is owned by `IcmpHandle`.
        let handle = match unsafe { Icmp6CreateFile() } {
            Ok(handle) => IcmpHandle(handle),
            Err(error) => return open_error(seq, error),
        };
        // An unspecified source address lets the IPv6 stack pick the outgoing interface/address.
        let source = SOCKADDR_IN6 {
            sin6_family: AF_INET6,
            ..Default::default()
        };
        let mut destination = SOCKADDR_IN6 {
            sin6_family: AF_INET6,
            ..Default::default()
        };
        // The IPv6 address union member of the freshly zeroed sockaddr is assigned directly.
        destination.sin6_addr.u.Byte = address.octets();
        let payload = ECHO_PAYLOAD;
        let mut reply_buffer = ReplyBuffer([0u8; REPLY_BUFFER_BYTES]);
        // SAFETY: the handle is valid for this call; both sockaddr_in6 values, payload and
        // reply buffer stay alive for the duration of the call; the reply buffer is 512
        // bytes and 8-byte aligned; None is passed for the optional completion parameters.
        let reply_count = unsafe {
            Icmp6SendEcho2(
                handle.0,
                None,
                None,
                None,
                &source,
                &destination,
                payload.as_ptr().cast(),
                payload.len() as u16,
                None,
                reply_buffer.0.as_mut_ptr().cast(),
                REPLY_BUFFER_BYTES as u32,
                timeout_millis(timeout),
            )
        };
        if reply_count == 0 {
            // SAFETY: reads the thread-local error set by Icmp6SendEcho2 immediately above.
            let code = unsafe { GetLastError() }.0;
            return PingReply::from_status(seq, code);
        }
        // SAFETY: reply_count > 0 means IP Helper wrote at least one ICMPV6_ECHO_REPLY_LH
        // (aliased as ICMPV6_ECHO_REPLY) into the aligned buffer; read the first entry only.
        let reply = unsafe { &*reply_buffer.0.as_ptr().cast::<ICMPV6_ECHO_REPLY_LH>() };
        if reply.Status != IP_SUCCESS {
            return PingReply::from_status(seq, reply.Status);
        }
        PingReply::succeeded(seq, reply.RoundTripTime)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::net::{Ipv4Addr, Ipv6Addr};

    struct FakeClock {
        now: Cell<Instant>,
    }

    impl FakeClock {
        fn new() -> Self {
            Self {
                now: Cell::new(Instant::now()),
            }
        }

        fn read(&self) -> Instant {
            self.now.get()
        }

        fn advance(&self, by: Duration) {
            self.now.set(self.now.get() + by);
        }
    }

    fn private_v4(last: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(192, 0, 2, last))
    }

    #[derive(Clone, Copy)]
    enum Scripted {
        Success(u32),
        Timeout,
        Unreachable,
    }

    #[test]
    fn maps_ip_status_codes_to_reply_statuses() {
        assert_eq!(PingReply::from_status(1, 0), PingReply::succeeded(1, 0));
        for code in [IP_REQ_TIMED_OUT, ERROR_TIMEOUT, WSAETIMEDOUT] {
            let reply = PingReply::from_status(2, code);
            assert_eq!(reply.status, "timeout", "code {code}");
            assert_eq!(reply.rtt_ms, None);
            assert!(reply.error.is_some());
        }
        for code in [
            IP_DEST_NET_UNREACHABLE,
            IP_DEST_HOST_UNREACHABLE,
            IP_DEST_PROT_UNREACHABLE,
            IP_DEST_PORT_UNREACHABLE,
            IP_TTL_EXPIRED_TRANSIT,
            IP_TTL_EXPIRED_REASSEMBLY,
            IP_BAD_DESTINATION,
        ] {
            let reply = PingReply::from_status(3, code);
            assert_eq!(reply.status, "unreachable", "code {code}");
            assert_eq!(reply.rtt_ms, None);
            assert!(reply
                .error
                .as_deref()
                .is_some_and(|error| !error.is_empty()));
        }
        let failed = PingReply::from_status(4, IP_GENERAL_FAILURE);
        assert_eq!(failed.status, "failed");
        assert!(failed.error.is_some());
        let denied = PingReply::from_status(6, ERROR_ACCESS_DENIED);
        assert_eq!(denied.status, "failed");
        assert!(denied
            .error
            .as_deref()
            .is_some_and(|error| error.contains("拒绝")));
        let unknown = PingReply::from_status(5, 12345);
        assert_eq!(unknown.status, "failed");
        assert!(unknown.error.unwrap().contains("12345"));
    }

    #[test]
    fn aggregates_only_real_replies_and_keeps_per_target_stats() {
        let addresses = vec![
            private_v4(1),
            IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1)),
        ];
        let clock = FakeClock::new();
        let deadline = clock.read() + Duration::from_secs(4);
        let v4_script = [
            Scripted::Success(10),
            Scripted::Success(20),
            Scripted::Success(30),
            Scripted::Success(40),
        ];
        let v6_script = [
            Scripted::Success(5),
            Scripted::Timeout,
            Scripted::Success(7),
            Scripted::Unreachable,
        ];
        let mut calls = Vec::new();
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |address, seq, timeout| {
                calls.push((address, seq, timeout));
                let scripted = if address.is_ipv4() {
                    v4_script[usize::from(seq - 1)]
                } else {
                    v6_script[usize::from(seq - 1)]
                };
                match scripted {
                    Scripted::Success(rtt) => {
                        clock.advance(Duration::from_millis(1));
                        PingReply::succeeded(seq, rtt)
                    }
                    Scripted::Timeout => {
                        clock.advance(timeout);
                        PingReply::timed_out(seq)
                    }
                    Scripted::Unreachable => {
                        clock.advance(Duration::from_millis(1));
                        PingReply::unreachable(seq, "目标主机不可达")
                    }
                }
            },
        );

        assert_eq!(calls.len(), 8);
        assert_eq!(report.sent, 8);
        assert_eq!(report.received, 6);
        assert_eq!(report.min_ms, Some(5));
        assert_eq!(report.max_ms, Some(40));
        let expected_avg = (10.0 + 20.0 + 30.0 + 40.0 + 5.0 + 7.0) / 6.0;
        assert!((report.avg_ms.unwrap() - expected_avg).abs() < 1e-9);

        let first = &report.targets[0];
        assert_eq!(first.address, "192.0.2.1");
        assert_eq!((first.sent, first.received), (4, 4));
        assert_eq!(first.min_ms, Some(10));
        assert_eq!(first.max_ms, Some(40));
        assert_eq!(first.avg_ms, Some(25.0));
        assert_eq!(
            first
                .replies
                .iter()
                .map(|reply| reply.seq)
                .collect::<Vec<_>>(),
            vec![1, 2, 3, 4]
        );
        assert!(first.replies.iter().all(|reply| reply.status == "success"
            && reply.rtt_ms.is_some()
            && reply.error.is_none()));

        let second = &report.targets[1];
        assert_eq!(second.address, "2001:db8::1");
        assert_eq!((second.sent, second.received), (4, 2));
        assert_eq!(second.min_ms, Some(5));
        assert_eq!(second.max_ms, Some(7));
        assert_eq!(second.avg_ms, Some(6.0));
        let statuses: Vec<_> = second
            .replies
            .iter()
            .map(|reply| reply.status.as_str())
            .collect();
        assert_eq!(statuses, ["success", "timeout", "success", "unreachable"]);
        assert!(second.replies[1].rtt_ms.is_none());
        assert!(second.replies[1].error.is_some());
        assert!(second.replies[3].rtt_ms.is_none());
        assert!(second.replies[3]
            .error
            .as_deref()
            .is_some_and(|error| error.contains("不可达")));
    }

    #[test]
    fn all_timeouts_leave_null_stats_and_use_only_the_shared_budget() {
        let addresses = vec![private_v4(1)];
        let clock = FakeClock::new();
        let start = clock.read();
        let budget = Duration::from_millis(1000);
        let deadline = start + budget;
        let granted = RefCell::new(Vec::new());
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |_, seq, timeout| {
                granted.borrow_mut().push(timeout);
                clock.advance(timeout);
                PingReply::timed_out(seq)
            },
        );

        assert_eq!(report.sent, 4);
        assert_eq!(report.received, 0);
        assert_eq!(report.targets.len(), 1);
        assert_eq!(report.targets[0].sent, 4);
        assert_eq!(report.targets[0].replies.len(), 4);
        assert!(report.targets[0]
            .replies
            .iter()
            .all(|reply| reply.status == "timeout"
                && reply.rtt_ms.is_none()
                && reply.error.is_some()));
        for values in [
            (report.min_ms, report.avg_ms, report.max_ms),
            (
                report.targets[0].min_ms,
                report.targets[0].avg_ms,
                report.targets[0].max_ms,
            ),
        ] {
            assert_eq!(values, (None, None, None));
        }
        let granted = granted.into_inner();
        assert_eq!(granted.len(), 4);
        // Four timeouts consume the whole 1000 ms budget instead of four fresh 1000 ms waits.
        assert_eq!(granted.iter().sum::<Duration>(), budget);
        assert_eq!(clock.read(), deadline);
    }

    #[test]
    fn multiple_targets_share_the_budget_without_resetting_it_per_echo() {
        let addresses: Vec<IpAddr> = (1..=4).map(private_v4).collect();
        let clock = FakeClock::new();
        let start = clock.read();
        let budget = Duration::from_millis(1000);
        let deadline = start + budget;
        let mut granted = Vec::new();
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |_, seq, timeout| {
                granted.push(timeout);
                clock.advance(timeout);
                PingReply::timed_out(seq)
            },
        );

        assert_eq!(granted.len(), 16);
        assert_eq!(report.sent, 16);
        assert_eq!(report.received, 0);
        assert!(report.targets.iter().all(|target| target.sent == 4));
        assert_eq!(granted.iter().sum::<Duration>(), budget);
        assert_eq!(clock.read(), deadline);
        let first_target_total: Duration = granted[..4].iter().sum();
        assert!(
            first_target_total <= Duration::from_millis(250),
            "first target used {first_target_total:?} of its 250 ms fair share"
        );
    }

    #[test]
    fn tiny_budget_stops_remaining_echoes_and_counts_only_actual_sends() {
        let addresses: Vec<IpAddr> = (1..=4).map(private_v4).collect();
        let clock = FakeClock::new();
        let start = clock.read();
        let budget = Duration::from_millis(15);
        let deadline = start + budget;
        let mut granted = Vec::new();
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |_, seq, timeout| {
                granted.push(timeout);
                clock.advance(timeout);
                PingReply::timed_out(seq)
            },
        );

        assert_eq!(granted.iter().sum::<Duration>(), budget);
        assert_eq!(clock.read(), deadline);
        assert_eq!(report.sent as usize, granted.len());
        assert_eq!(report.sent, 15);
        assert_eq!(report.targets[0].sent, 3);
        assert_eq!(report.targets[0].replies.len(), 3);
        assert!(report.targets[1..].iter().all(|target| target.sent == 4));
        assert_eq!(report.received, 0);
        assert_eq!(report.min_ms, None);
        assert_eq!(report.avg_ms, None);
        assert_eq!(report.max_ms, None);
    }

    #[test]
    fn one_millisecond_tail_is_shared_instead_of_skipping_early_targets() {
        let addresses: Vec<IpAddr> = (1..=4).map(private_v4).collect();
        let clock = FakeClock::new();
        let deadline = clock.read() + Duration::from_millis(3);
        let mut granted = Vec::new();
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |_, seq, timeout| {
                granted.push(timeout);
                clock.advance(timeout);
                PingReply::timed_out(seq)
            },
        );
        assert_eq!(granted, vec![Duration::from_millis(1); 3]);
        assert_eq!(report.sent, 3);
        assert_eq!(
            report
                .targets
                .iter()
                .map(|target| target.sent)
                .collect::<Vec<_>>(),
            vec![1, 1, 1, 0]
        );
        assert_eq!(clock.read(), deadline);
        assert_eq!(report.received, 0);
        assert_eq!(report.min_ms, None);
    }

    #[test]
    fn expired_budget_sends_nothing_and_keeps_empty_target_rows() {
        let addresses = vec![private_v4(1), private_v4(2)];
        let clock = FakeClock::new();
        let report = ping_targets(
            &addresses,
            clock.read(),
            || clock.read(),
            |_, _, _| panic!("no echo may be sent after the shared deadline"),
        );
        assert_eq!(report.sent, 0);
        assert_eq!(report.received, 0);
        assert_eq!(report.targets.len(), 2);
        assert!(report
            .targets
            .iter()
            .all(|target| target.sent == 0 && target.received == 0 && target.replies.is_empty()));
        for target in &report.targets {
            assert_eq!(
                (target.min_ms, target.avg_ms, target.max_ms),
                (None, None, None)
            );
        }
        assert_eq!(
            (report.min_ms, report.avg_ms, report.max_ms),
            (None, None, None)
        );
    }

    #[test]
    fn fast_replies_leave_more_budget_for_later_echoes_and_targets() {
        let addresses = vec![private_v4(1), private_v4(2)];
        let clock = FakeClock::new();
        let deadline = clock.read() + Duration::from_millis(1000);
        let mut granted = Vec::new();
        let report = ping_targets(
            &addresses,
            deadline,
            || clock.read(),
            |_, seq, timeout| {
                granted.push(timeout);
                clock.advance(Duration::from_millis(1));
                PingReply::succeeded(seq, 1)
            },
        );
        assert_eq!(report.sent, 8);
        assert_eq!(report.received, 8);
        assert_eq!(report.min_ms, Some(1));
        assert_eq!(report.avg_ms, Some(1.0));
        assert_eq!(
            clock
                .read()
                .duration_since(deadline - Duration::from_millis(1000)),
            Duration::from_millis(8)
        );
        // First echo of the first target: 1000/2 targets = 500 ms share, 500/4 = 125 ms.
        assert_eq!(granted[0], Duration::from_millis(125));
        // After target one used only a few milliseconds, target two starts with a larger share.
        assert!(granted[4] > Duration::from_millis(125));
        // All fast echoes still fit easily inside the shared deadline.
        assert!(clock.read() <= deadline);
    }

    #[test]
    fn summary_prefers_success_then_timeout_then_failed() {
        let mut report = PingReport::default();
        assert_eq!(summarize(&report).0, "timeout");

        report.sent = 1;
        report.targets.push(PingTarget::empty(private_v4(1)));
        report.targets[0].sent = 1;
        report.targets[0]
            .replies
            .push(PingReply::unreachable(1, "目标主机不可达"));
        let (status, message) = summarize(&report);
        assert_eq!(status, "failed");
        assert!(message.contains("未收到 ICMP 回显回复"));

        report.targets[0].replies.push(PingReply::timed_out(2));
        report.sent = 2;
        assert_eq!(summarize(&report).0, "timeout");

        report.received = 1;
        let (status, message) = summarize(&report);
        assert_eq!(status, "success");
        assert_eq!(message, "收到 1/2 个 ICMP 回显回复");
    }

    #[cfg(all(windows, target_pointer_width = "64"))]
    #[test]
    fn windows_reply_struct_offsets_match_sdk_layout() {
        use windows::Win32::NetworkManagement::IpHelper::{ICMPV6_ECHO_REPLY_LH, ICMP_ECHO_REPLY};
        // IPExport.h: ICMP_ECHO_REPLY = Address(4) Status(4) RoundTripTime(4) ...
        assert_eq!(core::mem::offset_of!(ICMP_ECHO_REPLY, Address), 0);
        assert_eq!(core::mem::offset_of!(ICMP_ECHO_REPLY, Status), 4);
        assert_eq!(core::mem::offset_of!(ICMP_ECHO_REPLY, RoundTripTime), 8);
        assert_eq!(core::mem::size_of::<ICMP_ECHO_REPLY>(), 40);
        // IPExport.h: packed IPV6_ADDRESS_EX (26 bytes) precedes ULONG Status / RoundTripTime.
        assert_eq!(core::mem::offset_of!(ICMPV6_ECHO_REPLY_LH, Status), 28);
        assert_eq!(
            core::mem::offset_of!(ICMPV6_ECHO_REPLY_LH, RoundTripTime),
            32
        );
        assert_eq!(core::mem::size_of::<ICMPV6_ECHO_REPLY_LH>(), 36);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "native smoke: opens real ICMP handles against loopback"]
    fn native_loopback_echo_smoke() {
        let clock = FakeClock::new();
        let deadline = clock.read() + Duration::from_millis(3000);
        let addresses = vec![
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            IpAddr::V6(Ipv6Addr::LOCALHOST),
        ];
        let report = ping_targets(&addresses, deadline, Instant::now, native_echo);
        let json = serde_json::to_string(&report).unwrap();
        println!("ICMP_SMOKE_REPORT={json}");
        assert_eq!(report.targets.len(), 2);
        for target in &report.targets {
            println!(
                "ICMP_SMOKE_TARGET address={} sent={} received={} min={:?} avg={:?} max={:?}",
                target.address,
                target.sent,
                target.received,
                target.min_ms,
                target.avg_ms,
                target.max_ms
            );
            assert!(
                target.received > 0,
                "loopback target {} did not answer: {:?}",
                target.address,
                target.replies
            );
            assert!(target.replies.iter().any(|reply| reply.status == "success"
                && reply.rtt_ms.is_some()
                && reply.error.is_none()));
        }
        assert_eq!(report.sent, 8);
        assert_eq!(report.received, 8);
        assert!(report.min_ms.is_some() && report.avg_ms.is_some() && report.max_ms.is_some());
    }
}

//! One IP Helper snapshot shared by the listener list and port monitor.
//! Process identity is sampled on both sides of the endpoint snapshot so PID
//! reuse or an inaccessible process never becomes a confirmed owner.
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ProcessIdentity {
    pub started: u64,
    pub path: String,
    pub name: String,
}
#[derive(Clone, Debug)]
pub(crate) struct Endpoint {
    pub protocol: &'static str,
    pub address: String,
    pub port: u16,
    pub pid: u32,
    pub identity: Option<ProcessIdentity>,
}

/// 某个端口当前正在监听的进程 PID（IP Helper，不启动子进程）。
pub(crate) fn listener_pid(port: u16) -> Option<u32> {
    if port == 0 {
        return None;
    }
    endpoints()
        .ok()?
        .into_iter()
        .find(|row| row.port == port)
        .map(|row| row.pid)
}

pub(crate) fn snapshot() -> Result<Vec<Endpoint>, String> {
    let initial = endpoints()?;
    let pids: HashSet<_> = initial.iter().map(|row| row.pid).collect();
    let before: HashMap<_, _> = pids
        .iter()
        .filter_map(|&pid| identity(pid).map(|v| (pid, v)))
        .collect();
    let mut rows = endpoints()?;
    let pids: HashSet<_> = rows.iter().map(|row| row.pid).collect();
    let after: HashMap<_, _> = pids
        .iter()
        .filter_map(|&pid| identity(pid).map(|v| (pid, v)))
        .collect();
    for row in &mut rows {
        row.identity = stable_identity(before.get(&row.pid), after.get(&row.pid));
    }
    Ok(rows)
}

fn stable_identity(
    before: Option<&ProcessIdentity>,
    after: Option<&ProcessIdentity>,
) -> Option<ProcessIdentity> {
    match (before, after) {
        (Some(before), Some(after)) if before == after => Some(after.clone()),
        _ => None,
    }
}

#[cfg(windows)]
fn identity(pid: u32) -> Option<ProcessIdentity> {
    use windows::{
        core::PWSTR,
        Win32::{
            Foundation::{CloseHandle, FILETIME},
            System::Threading::{
                GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    };
    // SAFETY: `OpenProcess` takes only scalar arguments and the handle is closed before returning.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let result = (|| {
            let mut created = FILETIME::default();
            let mut exit = FILETIME::default();
            let mut kernel = FILETIME::default();
            let mut user = FILETIME::default();
            GetProcessTimes(handle, &mut created, &mut exit, &mut kernel, &mut user).ok()?;
            // A process that has exited is not a confirmed owner.
            if exit.dwHighDateTime != 0 || exit.dwLowDateTime != 0 {
                return None;
            }
            let mut path = vec![0u16; 32768];
            let mut length = path.len() as u32;
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut length,
            )
            .ok()?;
            let path = String::from_utf16_lossy(&path[..length as usize]);
            let name = std::path::Path::new(&path)
                .file_name()?
                .to_string_lossy()
                .into_owned();
            Some(ProcessIdentity {
                started: ((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64,
                path,
                name,
            })
        })();
        let _ = CloseHandle(handle);
        result
    }
}

#[cfg(not(windows))]
fn identity(_: u32) -> Option<ProcessIdentity> {
    None
}

#[cfg(windows)]
fn endpoints() -> Result<Vec<Endpoint>, String> {
    use std::mem::offset_of;
    use windows::Win32::{
        NetworkManagement::IpHelper::*,
        Networking::WinSock::{AF_INET, AF_INET6},
    };
    let mut result = Vec::new();
    let mut add = |protocol, address, raw_port, pid| {
        let port = u16::from_be(raw_port as u16);
        if port != 0 && pid != 0 {
            result.push(Endpoint {
                protocol,
                address,
                port,
                pid,
                identity: None,
            });
        }
    };
    // SAFETY: `table::<T>` validates buffer bounds and row count before creating the slice.
    unsafe {
        for row in table::<MIB_TCPROW_OWNER_PID>(
            offset_of!(MIB_TCPTABLE_OWNER_PID, table),
            |buffer, size| {
                GetExtendedTcpTable(
                    buffer,
                    size,
                    false,
                    AF_INET.0 as u32,
                    TCP_TABLE_OWNER_PID_LISTENER,
                    0,
                )
            },
        )? {
            add(
                "TCP",
                std::net::Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()).to_string(),
                row.dwLocalPort,
                row.dwOwningPid,
            );
        }
        for row in table::<MIB_TCP6ROW_OWNER_PID>(
            offset_of!(MIB_TCP6TABLE_OWNER_PID, table),
            |buffer, size| {
                GetExtendedTcpTable(
                    buffer,
                    size,
                    false,
                    AF_INET6.0 as u32,
                    TCP_TABLE_OWNER_PID_LISTENER,
                    0,
                )
            },
        )? {
            add(
                "TCP",
                ipv6(row.ucLocalAddr, row.dwLocalScopeId),
                row.dwLocalPort,
                row.dwOwningPid,
            );
        }
        for row in table::<MIB_UDPROW_OWNER_PID>(
            offset_of!(MIB_UDPTABLE_OWNER_PID, table),
            |buffer, size| {
                GetExtendedUdpTable(
                    buffer,
                    size,
                    false,
                    AF_INET.0 as u32,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            },
        )? {
            add(
                "UDP",
                std::net::Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()).to_string(),
                row.dwLocalPort,
                row.dwOwningPid,
            );
        }
        for row in table::<MIB_UDP6ROW_OWNER_PID>(
            offset_of!(MIB_UDP6TABLE_OWNER_PID, table),
            |buffer, size| {
                GetExtendedUdpTable(
                    buffer,
                    size,
                    false,
                    AF_INET6.0 as u32,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            },
        )? {
            add(
                "UDP",
                ipv6(row.ucLocalAddr, row.dwLocalScopeId),
                row.dwLocalPort,
                row.dwOwningPid,
            );
        }
    }
    Ok(result)
}

#[cfg(windows)]
fn ipv6(bytes: [u8; 16], scope: u32) -> String {
    let address = std::net::Ipv6Addr::from(bytes);
    if scope == 0 {
        address.to_string()
    } else {
        format!("{address}%{scope}")
    }
}

/// The caller selects a POD SDK row matching the table function and header.
#[cfg(windows)]
// SAFETY: Caller guarantees `buffer` holds a valid Win32 table header with `count` elements of `T` starting at `offset`.
unsafe fn table<T: Copy>(
    offset: usize,
    call: impl Fn(Option<*mut std::ffi::c_void>, *mut u32) -> u32,
) -> Result<Vec<T>, String> {
    use windows::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER;
    let mut size = 0u32;
    let mut buffer = Vec::<u64>::new(); // aligned for every IP Helper table
    for _ in 0..5 {
        let capacity = buffer.len() * 8;
        let code = call(
            (capacity > 0).then(|| buffer.as_mut_ptr().cast()),
            &mut size,
        );
        if code == ERROR_INSUFFICIENT_BUFFER.0 {
            if size as usize > 16 * 1024 * 1024 {
                return Err("系统端口表超过 16 MiB".into());
            }
            buffer.resize((size as usize).div_ceil(8).max(1), 0);
            continue;
        }
        if code != 0 {
            return Err(format!(
                "读取 Windows 端口表失败：{}",
                std::io::Error::from_raw_os_error(code as i32)
            ));
        }
        if capacity < 4 || size as usize > capacity || (size as usize) < offset {
            return Err("系统端口表长度无效".into());
        }
        let count = buffer.as_ptr().cast::<u32>().read_unaligned() as usize;
        if count > 20_000 || count > (size as usize - offset) / std::mem::size_of::<T>() {
            return Err("系统端口表条数无效或超过 20,000 条".into());
        }
        let first = buffer.as_ptr().cast::<u8>().add(offset).cast::<T>();
        return Ok((0..count)
            .map(|index| first.add(index).read_unaligned())
            .collect());
    }
    Err("系统端口表持续变化，请重新采样".into())
}

#[cfg(not(windows))]
fn endpoints() -> Result<Vec<Endpoint>, String> {
    Err("仅支持 Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_reused_or_inaccessible_pid_has_no_confirmed_identity() {
        let first = ProcessIdentity {
            started: 1,
            path: "a.exe".into(),
            name: "a.exe".into(),
        };
        let mut second = first.clone();
        second.started = 2;
        assert!(stable_identity(Some(&first), Some(&second)).is_none());
        assert!(stable_identity(Some(&first), None).is_none());
        assert_eq!(stable_identity(Some(&first), Some(&first)), Some(first));
    }
    #[cfg(windows)]
    #[test]
    fn owns_ipv4_and_ipv6_sockets_and_ignores_established_tcp() {
        let tcp = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client = std::net::TcpStream::connect(tcp.local_addr().unwrap()).unwrap();
        let (_accepted, _) = tcp.accept().unwrap();
        let udp = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let tcp6 = std::net::TcpListener::bind("[::1]:0").unwrap();
        let udp6 = std::net::UdpSocket::bind("[::1]:0").unwrap();
        let rows = snapshot().unwrap();
        for (protocol, address, port) in [
            ("TCP", "127.0.0.1", tcp.local_addr().unwrap().port()),
            ("UDP", "127.0.0.1", udp.local_addr().unwrap().port()),
            ("TCP", "::1", tcp6.local_addr().unwrap().port()),
            ("UDP", "::1", udp6.local_addr().unwrap().port()),
        ] {
            let row = rows
                .iter()
                .find(|r| {
                    r.protocol == protocol
                        && r.address == address
                        && r.port == port
                        && r.pid == std::process::id()
                })
                .expect("owned endpoint");
            assert!(row
                .identity
                .as_ref()
                .is_some_and(|v| v.started > 0 && !v.path.is_empty()));
        }
        assert!(!rows.iter().any(|r| r.protocol == "TCP"
            && r.port == client.local_addr().unwrap().port()
            && r.pid == std::process::id()));
        assert_eq!(ipv6(std::net::Ipv6Addr::LOCALHOST.octets(), 12), "::1%12");
    }
    #[cfg(windows)]
    #[test]
    fn rejects_truncated_and_oversized_api_tables() {
        // SAFETY: Calls the internal `table` test helper with closures that only write within the provided buffer or update `size`.
        unsafe {
            assert!(table::<u32>(4, |p, size| {
                if let Some(p) = p {
                    p.cast::<u32>().write(10);
                    *size = 8;
                    0
                } else {
                    *size = 8;
                    122
                }
            })
            .is_err());
            assert!(table::<u32>(4, |_, size| {
                *size = u32::MAX;
                122
            })
            .is_err());
        }
    }
}

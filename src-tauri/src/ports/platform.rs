//! Listener DTO adapter; the monitor uses the same IP Helper snapshot.
use crate::ports::dto::PortListenerDto;

pub fn scan_listeners() -> Result<Vec<PortListenerDto>, String> {
    Ok(crate::native_ports::snapshot()?
        .into_iter()
        .map(|row| PortListenerDto {
            protocol: row.protocol.into(),
            local_address: if row.address.contains(':') {
                format!("[{}]", row.address)
            } else {
                row.address
            },
            port: row.port,
            pid: row.pid,
            process_name: row.identity.map(|v| v.name).unwrap_or_else(|| {
                if row.pid == 4 {
                    "System".into()
                } else {
                    "—".into()
                }
            }),
            state: if row.protocol == "TCP" {
                "LISTENING".into()
            } else {
                String::new()
            },
            category: None,
            service_name: None,
            risk_level: None,
            risk_reason: None,
        })
        .collect())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn native_snapshot_finds_owned_tcp_and_udp_sockets() {
        let tcp = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let udp = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let rows = scan_listeners().unwrap();
        for (protocol, port) in [
            ("TCP", tcp.local_addr().unwrap().port()),
            ("UDP", udp.local_addr().unwrap().port()),
        ] {
            let row = rows
                .iter()
                .find(|r| r.protocol == protocol && r.port == port && r.pid == std::process::id())
                .expect("owned socket must be present");
            assert_eq!(row.local_address, "127.0.0.1");
            assert_ne!(row.process_name, "—");
            assert_eq!(row.state, if protocol == "TCP" { "LISTENING" } else { "" });
        }
    }
}

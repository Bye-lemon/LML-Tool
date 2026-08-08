use std::collections::HashSet;

use crate::ports::dto::PortListenerDto;
use crate::ports::enrich;
use crate::ports::platform;

pub fn list_listeners() -> Result<Vec<PortListenerDto>, String> {
    let mut listeners = platform::scan_listeners()?;
    dedupe_and_sort(&mut listeners);
    for listener in &mut listeners {
        enrich::enrich_listener(listener);
    }
    Ok(listeners)
}

fn dedupe_and_sort(listeners: &mut Vec<PortListenerDto>) {
    let mut seen = HashSet::new();
    listeners.retain(|l| {
        let key = (
            l.protocol.clone(),
            l.local_address.clone(),
            l.port,
            l.pid,
        );
        seen.insert(key)
    });
    listeners.sort_by(|a, b| {
        a.port
            .cmp(&b.port)
            .then_with(|| a.protocol.cmp(&b.protocol))
            .then_with(|| a.local_address.cmp(&b.local_address))
            .then_with(|| a.pid.cmp(&b.pid))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_listener(port: u16, pid: u32, process_name: &str) -> PortListenerDto {
        PortListenerDto {
            protocol: "TCP".to_string(),
            local_address: "0.0.0.0".to_string(),
            port,
            pid,
            process_name: process_name.to_string(),
            state: "LISTENING".to_string(),
            category: None,
            service_name: None,
            risk_level: None,
            risk_reason: None,
        }
    }

    #[test]
    fn dedupe_and_sort_orders_by_port() {
        let mut listeners = vec![
            sample_listener(8080, 2, "b"),
            sample_listener(5173, 1, "a"),
            sample_listener(5173, 1, "a"),
        ];
        dedupe_and_sort(&mut listeners);
        assert_eq!(listeners.len(), 2);
        assert_eq!(listeners[0].port, 5173);
        assert_eq!(listeners[1].port, 8080);
    }
}

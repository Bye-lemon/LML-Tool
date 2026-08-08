use std::collections::HashMap;

use crate::ports::dto::PortListenerDto;
use crate::toolchain::run_command;

const UNKNOWN_PROCESS: &str = "—";

pub fn scan_listeners() -> Result<Vec<PortListenerDto>, String> {
    let netstat = run_command("netstat", &["-ano"])?;
    if !netstat.success && netstat.stdout.trim().is_empty() {
        return Err(format!(
            "netstat 执行失败: {}",
            trim_or_unknown(&netstat.stderr)
        ));
    }

    let mut listeners = parse_netstat_output(&netstat.stdout);
    let pids: Vec<u32> = listeners.iter().map(|l| l.pid).collect();
    let names = resolve_process_names(&pids)?;

    for listener in &mut listeners {
        if let Some(name) = names.get(&listener.pid) {
            listener.process_name = name.clone();
        }
    }

    Ok(listeners)
}

fn trim_or_unknown(s: &str) -> String {
    let t = s.trim();
    if t.is_empty() {
        "未知错误".to_string()
    } else {
        t.to_string()
    }
}

pub fn parse_netstat_output(output: &str) -> Vec<PortListenerDto> {
    let mut listeners = Vec::new();

    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("Active") || line.starts_with("Proto") {
            continue;
        }

        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 4 {
            continue;
        }

        let protocol = parts[0].to_uppercase();
        if protocol != "TCP" && protocol != "UDP" {
            continue;
        }

        let local_raw = parts[1];
        let state = if protocol == "TCP" {
            if parts.len() < 5 {
                continue;
            }
            let st = parts[3].to_uppercase();
            if st != "LISTENING" {
                continue;
            }
            st
        } else {
            String::new()
        };

        let pid_idx = if protocol == "TCP" { 4 } else { 3 };
        if parts.len() <= pid_idx {
            continue;
        }
        let pid: u32 = match parts[pid_idx].parse() {
            Ok(p) if p > 0 => p,
            _ => continue,
        };

        let (local_address, port) = match parse_local_address_port(local_raw) {
            Some(v) => v,
            None => continue,
        };

        listeners.push(PortListenerDto {
            protocol,
            local_address,
            port,
            pid,
            process_name: UNKNOWN_PROCESS.to_string(),
            state,
            category: None,
            service_name: None,
            risk_level: None,
            risk_reason: None,
        });
    }

    listeners
}

pub fn parse_local_address_port(raw: &str) -> Option<(String, u16)> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }

    if raw.starts_with('[') {
        let end = raw.rfind("]:")?;
        let addr = raw[..=end].to_string();
        let port_str = &raw[end + 2..];
        let port: u16 = port_str.parse().ok()?;
        return Some((addr, port));
    }

    let colon = raw.rfind(':')?;
    let addr = raw[..colon].to_string();
    let port: u16 = raw[colon + 1..].parse().ok()?;
    Some((addr, port))
}

fn resolve_process_names(pids: &[u32]) -> Result<HashMap<u32, String>, String> {
    if pids.is_empty() {
        return Ok(HashMap::new());
    }

    let out = run_command("tasklist", &["/FO", "CSV", "/NH"])?;
    if !out.success && out.stdout.trim().is_empty() {
        return Ok(HashMap::new());
    }

    Ok(parse_tasklist_csv(&out.stdout, pids))
}

pub fn parse_tasklist_csv(output: &str, filter_pids: &[u32]) -> HashMap<u32, String> {
    let want: std::collections::HashSet<u32> = filter_pids.iter().copied().collect();
    let mut map = HashMap::new();

    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let fields = parse_csv_line(line);
        if fields.len() < 2 {
            continue;
        }
        let name = fields[0].trim_matches('"').to_string();
        let pid: u32 = match fields[1].trim_matches('"').parse() {
            Ok(p) => p,
            Err(_) => continue,
        };
        if want.is_empty() || want.contains(&pid) {
            map.insert(pid, name);
        }
    }

    map
}

fn parse_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in line.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ',' if !in_quotes => {
                fields.push(current.clone());
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    fields.push(current);
    fields
}

#[cfg(test)]
mod tests {
    use super::*;

    const NETSTAT_FIXTURE: &str = r#"Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING       12345
  TCP    127.0.0.1:12806        0.0.0.0:0              LISTENING       6789
  TCP    [::1]:3000             [::]:0                 LISTENING       9999
  TCP    192.168.1.5:44321      10.0.0.1:443           ESTABLISHED     11111
  UDP    0.0.0.0:5353           *:*                                    4567
  UDP    [::]:5353              *:*                                    4567
"#;

    const TASKLIST_FIXTURE: &str = r#""node.exe","12345","Console","1","123,456 K"
"python.exe","6789","Console","1","45,678 K"
"System","4","Services","0","136 K"
"#;

    #[test]
    fn parse_local_address_ipv4() {
        assert_eq!(
            parse_local_address_port("0.0.0.0:5173"),
            Some(("0.0.0.0".to_string(), 5173))
        );
        assert_eq!(
            parse_local_address_port("127.0.0.1:12806"),
            Some(("127.0.0.1".to_string(), 12806))
        );
    }

    #[test]
    fn parse_local_address_ipv6() {
        assert_eq!(
            parse_local_address_port("[::1]:3000"),
            Some(("[::1]".to_string(), 3000))
        );
        assert_eq!(
            parse_local_address_port("[::]:5353"),
            Some(("[::]".to_string(), 5353))
        );
    }

    #[test]
    fn parse_netstat_fixture() {
        let listeners = parse_netstat_output(NETSTAT_FIXTURE);
        assert_eq!(listeners.len(), 5);

        let tcp5173 = listeners
            .iter()
            .find(|l| l.port == 5173 && l.protocol == "TCP")
            .unwrap();
        assert_eq!(tcp5173.pid, 12345);
        assert_eq!(tcp5173.local_address, "0.0.0.0");
        assert_eq!(tcp5173.state, "LISTENING");

        assert!(
            !listeners
                .iter()
                .any(|l| l.port == 44321 && l.protocol == "TCP"),
            "ESTABLISHED should be excluded"
        );
    }

    #[test]
    fn parse_tasklist_fixture() {
        let pids = [12345u32, 6789];
        let map = parse_tasklist_csv(TASKLIST_FIXTURE, &pids);
        assert_eq!(map.get(&12345), Some(&"node.exe".to_string()));
        assert_eq!(map.get(&6789), Some(&"python.exe".to_string()));
        assert!(!map.contains_key(&4));
    }
}

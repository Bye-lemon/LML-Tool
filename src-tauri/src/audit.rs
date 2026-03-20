//! 审计日志（operations.log / mcp.log）

use crate::paths::config_dir;
use serde_json::json;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn log_dir() -> PathBuf {
    config_dir().join("logs")
}

fn write_log_line(filename: &str, kind: &str, data: serde_json::Value) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64();
    let record = json!({
        "ts": ts,
        "kind": kind,
        "data": data,
    });
    let dir = log_dir();
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("audit_log: failed to create log dir {:?}: {}", dir, e);
        return;
    }
    let file_res = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(filename));
    let mut file = match file_res {
        Ok(f) => f,
        Err(e) => {
            eprintln!(
                "audit_log: failed to open log file {:?}: {}",
                dir.join(filename),
                e
            );
            return;
        }
    };
    let line = match serde_json::to_string(&record) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("audit_log: failed to serialize record: {}", e);
            return;
        }
    };
    if let Err(e) = writeln!(file, "{}", line) {
        eprintln!("audit_log: failed to write log line: {}", e);
    }
}

/// 一般操作审计日志（例如网络、代理、EC2 等）
pub(crate) fn audit_log(kind: &str, data: serde_json::Value) {
    write_log_line("operations.log", kind, data);
}

/// MCP 单独审计日志（除了一般日志外额外记录）
pub(crate) fn mcp_audit_log(kind: &str, data: serde_json::Value) {
    write_log_line("mcp.log", kind, data);
}

//! 审计日志（operations.log / mcp.log）

use crate::paths::config_dir;
use serde_json::json;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
const MAX_ROTATED: u32 = 3;

fn log_dir() -> PathBuf {
    config_dir().join("logs")
}

fn rotated_log_path(base: &Path, index: u32) -> PathBuf {
    let name = base
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "log".to_string());
    base.with_file_name(format!("{name}.{index}"))
}

/// 日志超过上限时链式轮转：base → base.1 → … → base.N，丢弃最旧一份。
pub(crate) fn rotate_log_if_needed(base: &Path, max_bytes: u64, max_rotated: u32) {
    let Ok(meta) = fs::metadata(base) else {
        return;
    };
    if meta.len() < max_bytes {
        return;
    }

    let oldest = rotated_log_path(base, max_rotated);
    let _ = fs::remove_file(&oldest);

    for index in (1..max_rotated).rev() {
        let from = rotated_log_path(base, index);
        let to = rotated_log_path(base, index + 1);
        if from.is_file() {
            let _ = fs::rename(&from, &to);
        }
    }

    let first_backup = rotated_log_path(base, 1);
    let _ = fs::rename(base, &first_backup);
}

fn append_log_line_to(path: &Path, line: &str) {
    rotate_log_if_needed(path, MAX_LOG_BYTES, MAX_ROTATED);
    let mut file = match OpenOptions::new().create(true).append(true).open(path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("audit_log: failed to open log file {:?}: {}", path, e);
            return;
        }
    };
    if let Err(e) = writeln!(file, "{line}") {
        eprintln!("audit_log: failed to write log line: {}", e);
    }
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
    if let Err(e) = fs::create_dir_all(&dir) {
        eprintln!("audit_log: failed to create log dir {:?}: {}", dir, e);
        return;
    }
    let line = match serde_json::to_string(&record) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("audit_log: failed to serialize record: {}", e);
            return;
        }
    };
    append_log_line_to(&dir.join(filename), &line);
}

/// 记录命令成功结果（在 ctx 上追加 status: ok）
pub(crate) fn audit_command_ok(kind: &str, mut ctx: serde_json::Value) {
    if let Some(obj) = ctx.as_object_mut() {
        obj.insert("status".to_string(), serde_json::json!("ok"));
    }
    audit_log(kind, ctx);
}

/// 记录命令失败结果（在 ctx 上追加 status: error 与 error 字段）
pub(crate) fn audit_command_err(kind: &str, mut ctx: serde_json::Value, err: &str) {
    if let Some(obj) = ctx.as_object_mut() {
        obj.insert("status".to_string(), serde_json::json!("error"));
        obj.insert("error".to_string(), serde_json::json!(err));
    }
    audit_log(kind, ctx);
}

/// 根据 Result 写入审计并返回相同结果（错误统一为 String）
pub(crate) fn audit_command_result<T, E: std::fmt::Display>(
    kind: &str,
    ctx: serde_json::Value,
    result: Result<T, E>,
) -> Result<T, String> {
    match &result {
        Ok(_) => audit_command_ok(kind, ctx),
        Err(e) => audit_command_err(kind, ctx, &e.to_string()),
    }
    result.map_err(|e| e.to_string())
}

/// 一般操作审计日志（例如网络、代理、EC2 等）
pub(crate) fn audit_log(kind: &str, data: serde_json::Value) {
    write_log_line("operations.log", kind, data);
}

/// MCP 单独审计日志（除了一般日志外额外记录）
pub(crate) fn mcp_audit_log(kind: &str, data: serde_json::Value) {
    write_log_line("mcp.log", kind, data);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn temp_log_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "lml-audit-{name}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    #[test]
    fn append_without_rotation_when_under_limit() {
        let path = temp_log_path("under");
        append_log_line_to(&path, r#"{"line":1}"#);
        append_log_line_to(&path, r#"{"line":2}"#);

        let mut content = String::new();
        fs::File::open(&path)
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        assert!(content.contains(r#"{"line":1}"#));
        assert!(content.contains(r#"{"line":2}"#));
        assert!(!rotated_log_path(&path, 1).exists());

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn rotates_when_size_exceeded() {
        let path = temp_log_path("rotate");
        fs::write(&path, "x".repeat(100)).unwrap();

        rotate_log_if_needed(&path, 50, 3);
        assert!(!path.exists(), "active log should move to .1");
        assert!(rotated_log_path(&path, 1).exists());

        fs::write(&path, "y".repeat(100)).unwrap();
        rotate_log_if_needed(&path, 50, 3);
        assert!(rotated_log_path(&path, 1).exists());
        assert!(rotated_log_path(&path, 2).exists());

        fs::write(&path, "z".repeat(100)).unwrap();
        rotate_log_if_needed(&path, 50, 3);
        assert!(rotated_log_path(&path, 3).exists());

        fs::write(&path, "w".repeat(100)).unwrap();
        rotate_log_if_needed(&path, 50, 3);
        assert!(
            !rotated_log_path(&path, 4).exists(),
            "only three rotated backups should be kept"
        );
        assert!(rotated_log_path(&path, 3).exists());

        let _ = fs::remove_file(rotated_log_path(&path, 1));
        let _ = fs::remove_file(rotated_log_path(&path, 2));
        let _ = fs::remove_file(rotated_log_path(&path, 3));
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn audit_command_result_ok_and_err() {
        let ok = audit_command_result("test_ok", json!({ "k": 1 }), Ok::<(), &str>(()));
        assert!(ok.is_ok());
        let err = audit_command_result("test_err", json!({ "k": 1 }), Err::<(), _>("boom"));
        assert_eq!(err.unwrap_err(), "boom");
    }
}

//! 轻量结构化落盘日志：避免 GUI 发布构建中 `eprintln!` 被直接丢弃。
//! 日志目录位于 `~/.lml-tool/logs/app.log`，超过单文件上限后滚动到 `app.log.1`。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

fn log_path() -> PathBuf {
    crate::paths::config_dir().join("logs").join("app.log")
}

fn writer_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn append_line(level: &str, target: &str, message: &str) {
    let ts = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f%:z");
    let line = format!("{ts} [{level}] {target}: {message}\n");
    if cfg!(debug_assertions) {
        eprint!("{line}");
    }
    let Ok(_guard) = writer_lock().lock() else {
        return;
    };
    let path = log_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::metadata(&path).is_ok_and(|meta| meta.len() >= MAX_LOG_BYTES) {
        let rotated = path.with_extension("log.1");
        let _ = fs::remove_file(&rotated);
        let _ = fs::rename(&path, rotated);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line.as_bytes());
    }
}

#[allow(dead_code)]
pub(crate) fn info(target: &str, message: impl std::fmt::Display) {
    append_line("INFO", target, &message.to_string());
}

pub(crate) fn warn(target: &str, message: impl std::fmt::Display) {
    append_line("WARN", target, &message.to_string());
}

pub(crate) fn error(target: &str, message: impl std::fmt::Display) {
    append_line("ERROR", target, &message.to_string());
}

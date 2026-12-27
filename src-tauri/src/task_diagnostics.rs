//! Technical lifecycle metadata only. Do not serialize TaskSnapshot directly:
//! its user-facing error text may contain paths or model/input information.
use super::{TaskDiagnosticsStatus, TaskError, TaskKind, TaskSnapshot, TaskState};
use serde::Serialize;
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{sync_channel, SyncSender},
        Mutex, OnceLock,
    },
};

const FILE_LIMIT: u64 = 1024 * 1024;
static WRITER: OnceLock<SyncSender<Diagnostic>> = OnceLock::new();
static DROPPED: AtomicU64 = AtomicU64::new(0);
static WRITE_FAILURES: AtomicU64 = AtomicU64::new(0);
static LAST_ERROR: Mutex<Option<TaskError>> = Mutex::new(None);

fn report_error(message: &str) -> String {
    *LAST_ERROR.lock().unwrap_or_else(|p| p.into_inner()) =
        Some(TaskError::new("diagnostics_unavailable", message, true));
    message.into()
}

pub(super) fn status() -> TaskDiagnosticsStatus {
    let error = LAST_ERROR.lock().unwrap_or_else(|p| p.into_inner()).clone();
    TaskDiagnosticsStatus {
        available: WRITER.get().is_some() && error.is_none(),
        dropped_events: DROPPED.load(Ordering::Relaxed),
        write_failures: WRITE_FAILURES.load(Ordering::Relaxed),
        error,
    }
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "TaskDiagnostic")]
struct Diagnostic {
    id: u64,
    kind: TaskKind,
    state: TaskState,
    created_at_ms: u64,
    started_at_ms: Option<u64>,
    finished_at_ms: Option<u64>,
    error_code: Option<String>,
}
fn entry(snapshot: &TaskSnapshot) -> Diagnostic {
    Diagnostic {
        id: snapshot.id,
        kind: snapshot.kind,
        state: snapshot.state,
        created_at_ms: snapshot.created_at_ms,
        started_at_ms: snapshot.started_at_ms,
        finished_at_ms: snapshot.finished_at_ms,
        error_code: snapshot.error.as_ref().map(|error| {
            error
                .code
                .chars()
                .filter(|c| c.is_ascii_lowercase() || *c == '_')
                .take(32)
                .collect()
        }),
    }
}
pub(super) fn initialize(directory: PathBuf) -> Result<(), String> {
    if WRITER.get().is_some() {
        return Ok(());
    }
    fs::create_dir_all(&directory).map_err(|_| report_error("无法创建任务诊断目录"))?;
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory.join("tasks.jsonl"))
        .map_err(|_| report_error("无法写入任务诊断文件"))?;
    let (sender, receiver) = sync_channel::<Diagnostic>(256);
    std::thread::Builder::new()
        .name("lml-task-diagnostics".into())
        .spawn(move || {
            while let Ok(entry) = receiver.recv() {
                if append(&directory, &entry, FILE_LIMIT).is_err() {
                    WRITE_FAILURES.fetch_add(1, Ordering::Relaxed);
                    report_error("任务诊断写入失败，部分事件未记录");
                }
            }
        })
        .map_err(|_| report_error("无法启动任务诊断写入线程"))?;
    // A concurrent initializer's losing sender is dropped, ending its writer.
    let _ = WRITER.set(sender);
    Ok(())
}
pub(super) fn record(snapshot: &TaskSnapshot) {
    // Never block CPU work on diagnostics. A saturated queue drops metadata.
    if let Some(writer) = WRITER.get() {
        if writer.try_send(entry(snapshot)).is_err() {
            DROPPED.fetch_add(1, Ordering::Relaxed);
        }
    }
}
fn append(directory: &Path, entry: &Diagnostic, limit: u64) -> io::Result<()> {
    let mut line = serde_json::to_vec(entry)?;
    line.push(b'\n');
    let current = directory.join("tasks.jsonl");
    let size = fs::metadata(&current)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if size.saturating_add(line.len() as u64) > limit {
        let older = directory.join("tasks.2.jsonl");
        let previous = directory.join("tasks.1.jsonl");
        if older.exists() {
            fs::remove_file(&older)?;
        }
        if previous.exists() {
            fs::rename(&previous, &older)?;
        }
        if current.exists() {
            fs::rename(&current, &previous)?;
        }
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(current)?
        .write_all(&line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task_manager::TaskError;
    #[test]
    fn diagnostics_exclude_user_messages_and_rotate_to_three_bounded_files() {
        let directory = std::env::temp_dir().join(format!(
            "lml-task-diagnostics-{}-{}",
            std::process::id(),
            super::super::now_ms()
        ));
        fs::create_dir_all(&directory).unwrap();
        let snapshot = TaskSnapshot {
            id: 1,
            kind: TaskKind::CodeStats,
            state: TaskState::Failed,
            progress: None,
            created_at_ms: 1,
            started_at_ms: Some(2),
            finished_at_ms: Some(3),
            error: Some(TaskError::failed("C:/private/sample and token=secret")),
        };
        let record = entry(&snapshot);
        for _ in 0..20 {
            append(&directory, &record, 512).unwrap();
        }
        let files: Vec<_> = fs::read_dir(&directory).unwrap().collect();
        assert_eq!(files.len(), 3);
        for file in files {
            let path = file.unwrap().path();
            let bytes = fs::read(&path).unwrap();
            assert!(bytes.len() <= 512);
            let text = String::from_utf8(bytes).unwrap();
            assert!(!text.contains("private"));
            assert!(!text.contains("secret"));
            for line in text.lines() {
                serde_json::from_str::<serde_json::Value>(line).unwrap();
            }
        }
        fs::remove_dir_all(directory).unwrap();
    }
}

//! Application adapters normalize source records; queries and presentation share DTOs.
mod claude;
mod harness;
// 目录遍历读不到 SQLite 来源，catalog 与本模块的测试都要用到它。
pub(super) mod opencode;
mod workbuddy;

use super::{
    dto::*,
    parser::{self, ParserState},
    store,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
};

pub const APPLICATIONS: [&str; 6] = [
    "codex",
    "workbuddy",
    "deepseek-harness",
    "dsh",
    "claude",
    "opencode",
];
pub fn validate(application: &str) -> Result<(), String> {
    if APPLICATIONS.contains(&application) {
        Ok(())
    } else {
        Err("不支持的日志应用".into())
    }
}
pub fn label(application: &str) -> &str {
    match application {
        "workbuddy" => "WorkBuddy",
        "deepseek-harness" => "AI4SE",
        "dsh" => "DSH",
        "claude" => "Claude",
        "opencode" => "OpenCode",
        _ => "Codex",
    }
}
/// 日志是否自带 Token 与费用字段；为 false 时用量与金额只能显示为未知。
pub fn records_usage(application: &str) -> bool {
    application != "claude"
}
pub fn compressed(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("zstd") || e.eq_ignore_ascii_case("zst"))
}
pub fn supported(path: &Path) -> bool {
    compressed(path)
        || path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("jsonl"))
}
pub fn reader(path: &Path) -> Result<Box<dyn Read>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    if compressed(path) {
        // Decoder consumes concatenated frames (DSH persists one frame per batch).
        Ok(Box::new(
            zstd::stream::read::Decoder::new(file).map_err(|e| e.to_string())?,
        ))
    } else {
        Ok(Box::new(file))
    }
}

/// Header discovery is bounded and does not materialize compressed logs.
pub fn describe(
    path: &Path,
    source: &str,
    application: &str,
    archived: bool,
) -> Result<TraceSession, String> {
    validate(application)?;
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    let meta = canonical.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > store::MAX_SOURCE_BYTES {
        return Err("日志不是文件或超过 4 GiB".into());
    }
    if application == "codex" {
        return super::catalog::describe(&canonical, source, archived);
    }
    let mut session = TraceSession {
        application: application.into(),
        id: parser::digest(format!("{application}\0{}", canonical.display())),
        path: canonical.to_string_lossy().into(),
        original_path: compressed(&canonical).then(|| canonical.to_string_lossy().into()),
        source_id: source.into(),
        archived,
        size_bytes: meta.len(),
        modified_at: store::modified(&meta),
        ..Default::default()
    };
    let mut recognized = false;
    let mut input = BufReader::new(reader(&canonical)?.take(1024 * 1024));
    for _ in 0..256 {
        let mut line = String::new();
        if input.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            break;
        }
        let Ok(raw) = serde_json::from_str::<Value>(line.trim_start_matches('\u{feff}')) else {
            continue;
        };
        match application {
            "workbuddy" => recognized |= workbuddy::describe(&raw, &mut session),
            "deepseek-harness" | "dsh" => recognized |= harness::describe(&raw, &mut session),
            "claude" => recognized |= claude::describe(&raw, &mut session),
            "opencode" => recognized |= opencode::describe(&raw, &mut session),
            _ => unreachable!("application validated above"),
        }
    }
    if !recognized {
        return Err(format!("未识别为 {} 会话日志", label(application)));
    }
    if session.native_id.is_empty() {
        session.native_id = canonical
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into();
    }
    if session.title.is_empty() {
        session.title = session.native_id.clone();
    }
    Ok(session)
}

/// Decompress or expand a source into the application's private index directory.
/// Compressed logs are copied; SQLite sources are flattened per session.
/// Source evidence is never rewritten. Unique outputs avoid invalidating readers.
pub fn materialize(
    db: &Connection,
    session: &mut TraceSession,
    check: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    if session.application == "opencode" {
        return opencode_snapshot(db, session, check);
    }
    let Some(original) = session.original_path.clone() else {
        return Ok(());
    };
    let source = Path::new(&original);
    if source.canonicalize().map_err(|e| e.to_string())? != source {
        return Err("来源路径已改变，请重新扫描".into());
    }
    let meta = source.metadata().map_err(|e| e.to_string())?;
    if meta.len() > store::MAX_SOURCE_BYTES {
        return Err("压缩日志超过 4 GiB".into());
    }
    let root = PathBuf::from(db.path().ok_or("缺少索引路径")?)
        .parent()
        .ok_or("缺少索引目录")?
        .join("decoded");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let stamp = parser::digest(format!(
        "{}:{}:{}",
        session.id,
        meta.len(),
        store::modified(&meta)
    ));
    let output = root.join(format!("{stamp}.jsonl"));
    if !output.is_file() {
        let temporary = root.join(format!("{stamp}-{:032x}.partial", rand::random::<u128>()));
        let result = (|| {
            let mut input = reader(source)?;
            let mut file = File::create(&temporary).map_err(|e| e.to_string())?;
            let mut buffer = vec![0; 128 * 1024];
            let mut total = 0u64;
            loop {
                check()?;
                let n = input
                    .read(&mut buffer)
                    .map_err(|e| format!("Zstd 解压失败：{e}"))?;
                if n == 0 {
                    break;
                }
                total += n as u64;
                if total > store::MAX_SOURCE_BYTES {
                    return Err("Zstd 解压超过 4 GiB，未分析部分文件".into());
                }
                file.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            }
            let after = source.metadata().map_err(|e| e.to_string())?;
            if after.len() != meta.len() || store::modified(&after) != store::modified(&meta) {
                return Err("压缩日志正在更新，请稍后刷新".into());
            }
            file.flush().map_err(|e| e.to_string())?;
            drop(file);
            std::fs::rename(&temporary, &output).map_err(|e| e.to_string())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        result?;
    }
    session.path = output
        .canonicalize()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into();
    Ok(())
}

/// OpenCode 的会话在 SQLite 库里，没有按会话的日志文件：把该会话的行按时间展开成
/// 索引目录下的 JSONL 快照，让共享解析器按行偏移续读。快照是索引产物，不是原始证据。
/// 文件名带会话 id，旧快照就能按会话清理；digest 是内容寻址，内容没变就不重写，
/// 索引因此能直接复用上次的检查点。
fn opencode_snapshot(
    db: &Connection,
    session: &mut TraceSession,
    check: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    let index = PathBuf::from(db.path().ok_or("缺少索引路径")?);
    let root = index.parent().ok_or("缺少索引目录")?.join("decoded");
    // 第二次索引时 session.path 已经是上次的快照，库始终记在 original_path 上。
    let source = session
        .original_path
        .clone()
        .unwrap_or_else(|| session.path.clone());
    let database = opencode::open(Path::new(&source))?;
    let lines = opencode::lines(&database, &session.native_id)?;
    if lines.is_empty() {
        return Err("OpenCode 会话已不在数据库中，请重新扫描".into());
    }
    let mut text = String::with_capacity(lines.len() * 256);
    for line in &lines {
        text.push_str(&serde_json::to_string(line).map_err(|e| e.to_string())?);
        text.push('\n');
    }
    check()?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let stamp = parser::digest(format!("opencode\0{}\0{}", session.id, text));
    let name = format!("{}-{stamp}", session.id);
    let output = root.join(format!("{name}.jsonl"));
    if !output.is_file() {
        let temporary = root.join(format!("{name}-{:032x}.partial", rand::random::<u128>()));
        let written = std::fs::write(&temporary, text.as_bytes())
            .map_err(|e| e.to_string())
            .and_then(|()| std::fs::rename(&temporary, &output).map_err(|e| e.to_string()));
        if written.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        written?;
    }
    retire_opencode_snapshots(&root, &session.id, &output);
    session.path = output
        .canonicalize()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into();
    Ok(())
}

/// 同一会话只保留当前快照：旧内容的快照与中断留下的 .partial 一并清掉。
fn retire_opencode_snapshots(root: &Path, session: &str, keep: &Path) {
    let prefix = format!("{session}-");
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path == keep {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(&prefix) && (name.ends_with(".jsonl") || name.ends_with(".partial")) {
            let _ = std::fs::remove_file(&path);
        }
    }
}

#[derive(Default)]
pub struct Record {
    pub kind: &'static str,
    pub text: String,
    pub timestamp: Option<i64>,
    pub turn: Option<String>,
    pub turn_status: Option<&'static str>,
    pub model: Option<String>,
    pub provider: Option<String>,
    pub context_window: Option<u64>,
    pub tool: Option<(Value, bool)>,
    pub usage: Option<(String, TraceTokens)>,
    pub duplicate: bool,
}
pub fn string(value: &Value) -> String {
    value.as_str().unwrap_or_default().into()
}
pub fn consume(
    db: &Connection,
    session: &TraceSession,
    state: &mut ParserState,
    raw: &Value,
    line: u64,
    offset: u64,
    bytes: u64,
) -> Result<(), String> {
    if session.application == "codex" || session.application.is_empty() {
        return parser::consume(db, &session.id, state, raw, line, offset, bytes);
    }
    if let Some(cwd) = raw["cwd"].as_str() {
        state.cwd = cwd.into();
    }
    let mut record = match session.application.as_str() {
        "workbuddy" => workbuddy::normalize(raw, line),
        "deepseek-harness" | "dsh" => harness::normalize(raw, state),
        "claude" => claude::normalize(raw, line, state),
        "opencode" => opencode::normalize(raw, line, state),
        _ => return Err("未知日志应用".into()),
    };
    let footprint_raw = record
        .tool
        .as_ref()
        .map(|(value, _)| serde_json::json!({"payload":value}));
    state.recognized_application = true;
    if let Some(v) = record.model {
        state.model = v;
    }
    if let Some(v) = record.provider {
        state.provider = v;
    }
    state.context_window = record.context_window.or(state.context_window);
    if record.timestamp.is_none() {
        state.diagnostics.missing_timestamps += 1;
    }
    if let Some(v) = record.turn {
        state.turn = v;
    }
    let mut event = TraceEvent {
        line,
        timestamp: record.timestamp,
        kind: record.kind.into(),
        event_type: string(&raw["type"]),
        text: record.text,
        duplicate: record.duplicate,
        ..Default::default()
    };
    if !record.duplicate && !["metadata", "unknown"].contains(&record.kind) {
        if !["context", "system"].contains(&record.kind) {
            parser::ensure_turn(db, &session.id, state, line, event.timestamp)?;
        }
        if let Some(mut turn) = parser::read_turn(db, &session.id, &state.turn)? {
            if turn.ended_at.is_none() {
                turn.model = state.model.clone();
            }
            if let Some(status) = record.turn_status {
                turn.status = status.into();
                if status != "running" {
                    turn.ended_at = event.timestamp;
                }
            }
            parser::save_turn(db, &session.id, &turn)?;
        }
        if let Some((value, completed)) = record.tool.take() {
            parser::record_tool(db, &session.id, state, &mut event, &value, completed)?;
        }
        if let Some((key, tokens)) = record.usage {
            // One request can emit many assistant blocks. Persist its usage once.
            let key = format!("usage:{key}");
            let previous: Option<String> = db
                .query_row(
                    "SELECT origin FROM messages WHERE session=?1 AND signature=?2",
                    params![session.id, key],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(previous) = previous.and_then(|v| v.parse::<u64>().ok()) {
                db.execute(
                    "DELETE FROM usage WHERE session=?1 AND line=?2",
                    params![session.id, previous],
                )
                .map_err(|e| e.to_string())?;
            }
            db.execute(
                "INSERT OR REPLACE INTO messages(session,signature,origin) VALUES(?1,?2,?3)",
                params![session.id, key, line.to_string()],
            )
            .map_err(|e| e.to_string())?;
            let usage = TraceUsage {
                line,
                turn_id: state.turn.clone(),
                timestamp: event.timestamp,
                model: state.model.clone(),
                provider: state.provider.clone(),
                tokens: tokens.clone(),
                context_tokens: Some(tokens.input),
                context_window: state.context_window,
                attributed: true,
                ..Default::default()
            };
            db.execute(
                "INSERT INTO usage(session,line,turn,data) VALUES(?1,?2,?3,?4)",
                params![
                    session.id,
                    line,
                    state.turn,
                    serde_json::to_string(&usage).map_err(|e| e.to_string())?
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    parser::finish(
        db,
        &session.id,
        state,
        event,
        footprint_raw.as_ref().unwrap_or(raw),
        "native",
        (offset, bytes),
    )
}

/// Old decompression snapshots are disposable index artifacts, never source logs.
pub fn retire_snapshot(db: &Connection, previous: &str, current: &TraceSession) {
    if current.original_path.is_none() || previous == current.path {
        return;
    }
    let Some(index) = db.path().map(PathBuf::from) else {
        return;
    };
    let Some(parent) = index.parent() else {
        return;
    };
    let Ok(root) = parent.join("decoded").canonicalize() else {
        return;
    };
    let Ok(old) = Path::new(previous).canonicalize() else {
        return;
    };
    if old.parent() == Some(root.as_path())
        && old.extension().is_some_and(|ext| ext == "jsonl")
        && old
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()))
    {
        let _ = std::fs::remove_file(old);
    }
}

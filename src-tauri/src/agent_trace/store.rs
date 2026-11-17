use super::{
    dto::*,
    parser::{self, ParserState, PARSER_VERSION},
};
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub const MAX_LINE_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_SOURCE_BYTES: u64 = 4 * 1024 * 1024 * 1024;

pub fn root() -> PathBuf {
    crate::paths::agent_trace_dir()
}
pub fn open() -> Result<Connection, String> {
    open_at(&root())
}
pub fn open_at(root: &Path) -> Result<Connection, String> {
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let db = Connection::open(root.join("codex-index.sqlite3")).map_err(|e| e.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS source_applications(source TEXT PRIMARY KEY,application TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,path TEXT NOT NULL,label TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,source TEXT NOT NULL,path TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS checkpoints(session TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events(session TEXT NOT NULL,line INTEGER NOT NULL,offset INTEGER NOT NULL,bytes INTEGER NOT NULL,turn TEXT NOT NULL,kind TEXT NOT NULL,ts INTEGER,duplicate INTEGER NOT NULL,preview TEXT NOT NULL,data TEXT NOT NULL,hash TEXT NOT NULL DEFAULT '',PRIMARY KEY(session,line));
      CREATE INDEX IF NOT EXISTS event_scope ON events(session,turn,kind,line);
      CREATE TABLE IF NOT EXISTS turns(session TEXT NOT NULL,id TEXT NOT NULL,line INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(session,id));
      CREATE TABLE IF NOT EXISTS tools(session TEXT NOT NULL,id TEXT NOT NULL,turn TEXT NOT NULL,line INTEGER NOT NULL,fingerprint TEXT NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(session,id));
      CREATE INDEX IF NOT EXISTS tool_scope ON tools(session,turn,line);
      CREATE INDEX IF NOT EXISTS tool_fingerprint ON tools(session,turn,fingerprint,line);
      CREATE TABLE IF NOT EXISTS usage(session TEXT NOT NULL,line INTEGER NOT NULL,turn TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(session,line));
      CREATE TABLE IF NOT EXISTS messages(session TEXT NOT NULL,signature TEXT NOT NULL,origin TEXT NOT NULL,PRIMARY KEY(session,signature));
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,data TEXT NOT NULL);") .map_err(|e|e.to_string())?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS tool_details(session TEXT NOT NULL,id TEXT NOT NULL,target TEXT,agent_ids TEXT NOT NULL,output_chars INTEGER NOT NULL,PRIMARY KEY(session,id)); CREATE TABLE IF NOT EXISTS footprints(session TEXT NOT NULL,line INTEGER NOT NULL,turn TEXT NOT NULL,category TEXT NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(session,line,category));").map_err(|e|e.to_string())?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS resource_touches(session TEXT NOT NULL,tool TEXT NOT NULL,kind TEXT NOT NULL,label TEXT NOT NULL,operation TEXT NOT NULL,PRIMARY KEY(session,tool,kind,label,operation));").map_err(|e|e.to_string())?;
    Ok(db)
}
pub fn modified(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
        .map(|v| v.as_millis().min(i64::MAX as u128) as i64)
        .unwrap_or(0)
}
pub fn session(db: &Connection, id: &str) -> Result<TraceSession, String> {
    let data: String = db
        .query_row("SELECT data FROM sessions WHERE id=?1", [id], |r| r.get(0))
        .map_err(|_| "会话未登记，请重新扫描或选择文件".to_string())?;
    serde_json::from_str(&data).map_err(|e| e.to_string())
}
pub fn tool_at_line(db: &Connection, session_id: &str, line: u64) -> Result<TraceTool, String> {
    session(db, session_id)?;
    let data: String = db
        .query_row(
            "SELECT data FROM tools WHERE session=?1 AND line=?2",
            params![session_id, line],
            |row| row.get(0),
        )
        .map_err(|_| "调用已不存在，请刷新分析".to_string())?;
    serde_json::from_str(&data).map_err(|e| e.to_string())
}
pub fn checkpoint(db: &Connection, id: &str) -> Result<ParserState, String> {
    let data: Option<String> = db
        .query_row("SELECT data FROM checkpoints WHERE session=?1", [id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    data.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
        .map(|v| v.unwrap_or_default())
}
fn sample_hash(file: &mut File, start: u64, len: u64) -> Result<String, String> {
    file.seek(SeekFrom::Start(start))
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0; len.min(4096) as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    Ok(parser::digest(bytes))
}
pub fn matches_source(file: &mut File, state: &ParserState) -> Result<bool, String> {
    if state.offset == 0 {
        return Ok(true);
    }
    if file.metadata().map_err(|e| e.to_string())?.len() < state.offset {
        return Ok(false);
    }
    let length = state.offset.min(4096);
    Ok(sample_hash(file, 0, length)? == state.head_hash
        && sample_hash(file, state.offset - length, length)? == state.tail_hash)
}

/// Reads one complete line with bounded allocation, still consuming oversize
/// records to the next newline so following events retain their original offsets.
pub fn bounded_line(reader: &mut impl BufRead) -> Result<(Vec<u8>, u64, bool), String> {
    let mut bytes = Vec::new();
    let mut consumed = 0u64;
    let mut newline = false;
    loop {
        let chunk = reader.fill_buf().map_err(|e| e.to_string())?;
        if chunk.is_empty() {
            break;
        }
        let n = chunk
            .iter()
            .position(|b| *b == b'\n')
            .map(|p| p + 1)
            .unwrap_or(chunk.len());
        let remaining = MAX_LINE_BYTES.saturating_sub(bytes.len() as u64) as usize;
        bytes.extend_from_slice(&chunk[..n.min(remaining)]);
        newline = chunk[n - 1] == b'\n';
        consumed += n as u64;
        reader.consume(n);
        if newline {
            break;
        }
    }
    Ok((bytes, consumed, newline))
}

pub fn index(
    db: &mut Connection,
    id: &str,
    progress: impl Fn(u64, u64) -> Result<(), String>,
) -> Result<ParserState, String> {
    let mut descriptor = session(db, id)?;
    let previous_path = descriptor.path.clone();
    super::adapters::materialize(db, &mut descriptor, || progress(0, 1))?;
    let path = Path::new(&descriptor.path);
    let canonical = path
        .canonicalize()
        .map_err(|_| "来源文件不可访问；索引不会替代丢失的原始证据".to_string())?;
    // Catalog paths are canonical. A replaced link must not redirect native reads.
    if canonical != path {
        return Err("来源路径发生变化，请重新选择文件".into());
    }
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if meta.len() > MAX_SOURCE_BYTES {
        return Err("单个日志超过 4 GiB，请拆分后导入；未截取尾部代替完整分析".into());
    }
    let mut state = checkpoint(db, id)?;
    let compatible = state.version == PARSER_VERSION
        && matches_source(&mut file, &state)?
        && !(state.final_line_without_newline && meta.len() != state.file_size)
        && !(meta.len() == state.file_size && modified(&meta) != state.modified);
    if compatible && state.offset == meta.len() && state.modified == modified(&meta) {
        progress(state.offset, meta.len())?;
        super::catalog::register(db, &descriptor)?;
        super::adapters::retire_snapshot(db, &previous_path, &descriptor);
        return Ok(state);
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    if !compatible {
        for table in [
            "events",
            "turns",
            "tools",
            "usage",
            "messages",
            "tool_details",
            "footprints",
            "resource_touches",
        ] {
            tx.execute(&format!("DELETE FROM {table} WHERE session=?1"), [id])
                .map_err(|e| e.to_string())?;
        }
        state = ParserState {
            version: PARSER_VERSION,
            provider: descriptor.provider.clone(),
            model: descriptor.model.clone(),
            ..Default::default()
        };
    }
    file.seek(SeekFrom::Start(state.offset))
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::with_capacity(128 * 1024, file);
    // A fixed initial size prevents a continuously writing agent from making an
    // indexing job infinite. A subsequent refresh consumes the appended bytes.
    while state.offset < meta.len() {
        progress(state.offset, meta.len())?;
        let (bytes, length, newline) = bounded_line(&mut reader)?;
        if length == 0 || state.offset.saturating_add(length) > meta.len() {
            break;
        }
        if !newline {
            if length > MAX_LINE_BYTES
                || serde_json::from_slice::<serde_json::Value>(&bytes).is_err()
            {
                break;
            }
            state.final_line_without_newline = true;
        }
        let line = state.line + 1;
        if length > MAX_LINE_BYTES {
            state.diagnostics.oversized_lines += 1;
            insert_bad_line(
                &tx,
                id,
                &state,
                line,
                (state.offset, length),
                "oversized",
                "单行超过 16 MiB；此行未归一化，原始文件仍保留",
            )?;
        } else {
            let content = if state.offset == 0 {
                bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes)
            } else {
                &bytes
            };
            if !content.iter().all(u8::is_ascii_whitespace) {
                match serde_json::from_slice::<serde_json::Value>(content) {
                    Ok(value) => {
                        let offset = state.offset;
                        super::adapters::consume(
                            &tx,
                            &descriptor,
                            &mut state,
                            &value,
                            line,
                            offset,
                            length,
                        )?;
                        tx.execute(
                            "UPDATE events SET hash=?3 WHERE session=?1 AND line=?2",
                            params![id, line, parser::digest(&bytes)],
                        )
                        .map_err(|e| e.to_string())?;
                    }
                    Err(_) => {
                        state.diagnostics.malformed_lines += 1;
                        insert_bad_line(
                            &tx,
                            id,
                            &state,
                            line,
                            (state.offset, length),
                            "malformed",
                            "JSON 无法解析；点击查看原始行",
                        )?;
                    }
                }
            }
        }
        state.offset += length;
        state.line = line;
    }
    if !state.recognized_application {
        return Err("未识别到所选应用的会话事件，请检查日志格式".into());
    }
    let mut file = reader.into_inner();
    let length = state.offset.min(4096);
    state.head_hash = sample_hash(&mut file, 0, length)?;
    state.tail_hash = sample_hash(&mut file, state.offset - length, length)?;
    state.file_size = meta.len();
    state.modified = modified(&meta);
    state.version = PARSER_VERSION;
    state.diagnostics.indexed_bytes = state.offset;
    state.diagnostics.source_bytes = meta.len();
    state.diagnostics.pending_bytes = meta.len().saturating_sub(state.offset);
    tx.execute("INSERT INTO checkpoints(session,data) VALUES(?1,?2) ON CONFLICT(session) DO UPDATE SET data=excluded.data",params![id,serde_json::to_string(&state).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    progress(state.offset, meta.len())?;
    super::catalog::register(&tx, &descriptor)?;
    tx.commit().map_err(|e| e.to_string())?;
    super::adapters::retire_snapshot(db, &previous_path, &descriptor);
    Ok(state)
}
fn insert_bad_line(
    db: &Connection,
    id: &str,
    state: &ParserState,
    line: u64,
    (offset, length): (u64, u64),
    kind: &str,
    message: &str,
) -> Result<(), String> {
    let event = TraceEvent {
        line,
        turn_id: state.turn.clone(),
        kind: kind.into(),
        event_type: kind.into(),
        text: message.into(),
        truncated: kind == "oversized",
        ..Default::default()
    };
    db.execute("INSERT INTO events(session,line,offset,bytes,turn,kind,duplicate,preview,data) VALUES(?1,?2,?3,?4,?5,?6,0,?7,?8)",params![id,line,offset,length,state.turn,kind,message,serde_json::to_string(&event).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}

pub fn evidence(
    db: &Connection,
    id: &str,
    line: u64,
    part_offset: u64,
) -> Result<TraceEvidence, String> {
    let descriptor = session(db, id)?;
    let state = checkpoint(db, id)?;
    // 只有压缩日志的快照名编码了来源的时间戳，能这样校验；OpenCode 的快照按库内容命名，
    // 每次索引都会重新展开，这里依赖快照自身的哈希校验即可。
    if let Some(original) = descriptor
        .original_path
        .as_ref()
        .filter(|path| super::adapters::compressed(Path::new(path)))
    {
        let original = Path::new(original);
        if original.canonicalize().map_err(|e| e.to_string())? != original {
            return Err("来源路径已改变，请重新扫描".into());
        }
        let meta = original.metadata().map_err(|e| e.to_string())?;
        let stamp = parser::digest(format!(
            "{}:{}:{}",
            descriptor.id,
            meta.len(),
            modified(&meta)
        ));
        if Path::new(&descriptor.path)
            .file_stem()
            .and_then(|v| v.to_str())
            != Some(stamp.as_str())
        {
            return Err("压缩来源已更新，请刷新后查看原始证据".into());
        }
    }
    let (offset, length, hash): (u64, u64, String) = db
        .query_row(
            "SELECT offset,bytes,hash FROM events WHERE session=?1 AND line=?2",
            params![id, line],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "找不到对应原始事件".to_string())?;
    let path = Path::new(&descriptor.path);
    if path.canonicalize().map_err(|e| e.to_string())? != path {
        return Err("来源路径已改变，请刷新会话".into());
    }
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    if !matches_source(&mut file, &state)? {
        return Err("原始日志已改写，请刷新索引后再查看证据".into());
    }
    if !hash.is_empty() && length <= MAX_LINE_BYTES {
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| e.to_string())?;
        let mut bytes = vec![0; length as usize];
        file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
        if parser::digest(&bytes) != hash {
            return Err("原始事件内容已经改变，请刷新索引".into());
        }
    }
    let part_offset = part_offset.min(length);
    let count = (length - part_offset).min(128 * 1024);
    file.seek(SeekFrom::Start(offset + part_offset))
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0; count as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    // At byte-page edges a UTF-8 continuation is shown as a replacement character;
    // byte offsets remain exact, and ordinary complete JSON records render intact.
    Ok(TraceEvidence {
        line,
        offset: part_offset,
        text: String::from_utf8_lossy(&bytes).into_owned(),
        total_bytes: length,
        truncated: part_offset + count < length,
    })
}

pub fn page<T: serde::de::DeserializeOwned>(
    db: &Connection,
    request: &TracePageRequest,
    table: &str,
) -> Result<(Vec<T>, u64), String> {
    let limit = request.limit.clamp(1, 500);
    let offset = request.offset.min(i64::MAX as u64);
    let (kind, query) = if table == "events" {
        (
            match request.kind.as_deref().unwrap_or("") {
                "all" => "",
                v => v,
            },
            request.query.as_deref().unwrap_or("").trim(),
        )
    } else {
        (
            request.kind.as_deref().unwrap_or(""),
            request.query.as_deref().unwrap_or("").trim(),
        )
    };
    let turn = request.turn_id.as_deref().unwrap_or("");
    let filter=match table {
        "events"=>"session=?1 AND (?2='' OR turn=?2) AND (?3='' OR kind=?3 OR (?3='conversation' AND kind IN ('user','assistant','reasoning','plan') AND duplicate=0)) AND (?4='' OR instr(lower(preview),lower(?4))>0)",
        "tools"=>"session=?1 AND (?2='' OR turn=?2) AND (?3='' OR status=?3 OR (?3='repeated' AND json_extract(data,'$.repeated')=1) OR (?3='retry' AND json_extract(data,'$.retryOf') IS NOT NULL)) AND (?4='' OR instr(lower(data),lower(?4))>0)",
        "usage"=>"session=?1 AND (?2='' OR turn=?2) AND ?3='' AND ?4=''",
        _=>return Err("无效分页类型".into()),
    };
    let total = db
        .query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE {filter}"),
            params![request.session_id, turn, kind, query],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let mut stmt = db
        .prepare(&format!(
            "SELECT data FROM {table} WHERE {filter} ORDER BY line LIMIT ?5 OFFSET ?6"
        ))
        .map_err(|e| e.to_string())?;
    let data = stmt
        .query_map(
            params![request.session_id, turn, kind, query, limit, offset],
            |r| r.get::<_, String>(0),
        )
        .map_err(|e| e.to_string())?;
    let items = data
        .map(|r| {
            r.map_err(|e| e.to_string())
                .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok((items, total))
}

//! OpenCode sessions: the live SQLite database is read without write access and
//! flattened into the per-session JSONL shape the shared parser consumes.
//!
//! Line shapes (session row first, then messages and their parts in time order):
//!   {"type":"session", id, title, directory, cost, tokens, model, ...}
//!   {"type":"message", id, session_id, time_created, data:{role,tokens,cost,model}}
//!   {"type":"part", id, message_id, role, time_created, data:{type,text|tool,...}}
//!   {"type":"tool_result", ...same as the tool part that has finished}

// The database layer has no caller until the snapshot wiring node lands; only the
// tests below use it, so dead-code analysis is silenced for this module alone.
#![allow(dead_code)]

use super::{string, Record};
use crate::agent_trace::{
    dto::{TraceSession, TraceTokens},
    parser::{self, ParserState},
};
use rusqlite::{types::ValueRef, Connection, OpenFlags, OptionalExtension, Row};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};

const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Read-only handle. OpenCode keeps the database in WAL while it runs; a reader
/// never takes the write lock and waits out short write bursts instead.
pub fn open(path: &Path) -> Result<Connection, String> {
    connect(path, BUSY_TIMEOUT)
}

fn connect(path: &Path, timeout: Duration) -> Result<Connection, String> {
    if !path.is_file() {
        return Err(format!("OpenCode 数据库不存在：{}", path.display()));
    }
    let db =
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(failure)?;
    db.busy_timeout(timeout).map_err(failure)?;
    Ok(db)
}

/// Every session row mapped to the shared session model, oldest first.
/// session.cost is not part of that model: it only travels in the snapshot row
/// because the shared layer prices tokens with its own table.
pub fn sessions(db: &Connection, source: &Path) -> Result<Vec<TraceSession>, String> {
    let mut statement = db
        .prepare("SELECT * FROM session ORDER BY time_created, id")
        .map_err(failure)?;
    let rows = statement
        .query_map([], |row| Ok(session(row, source)))
        .map_err(failure)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(failure)
}

/// Snapshot rows for one session: the session header, then each message and its
/// parts. A tool part that already finished emits a call row and a result row so
/// the shared tool model keeps distinct call and result lines.
pub fn lines(db: &Connection, session_id: &str) -> Result<Vec<Value>, String> {
    let mut output = Vec::new();
    let header = db
        .query_row("SELECT * FROM session WHERE id=?1", [session_id], |row| {
            Ok(session_value(row))
        })
        .optional()
        .map_err(failure)?;
    let Some(header) = header else {
        return Ok(output);
    };
    output.push(header);
    let mut parts = db
        .prepare("SELECT * FROM part WHERE message_id=?1 ORDER BY time_created, id")
        .map_err(failure)?;
    let mut messages = db
        .prepare("SELECT * FROM message WHERE session_id=?1 ORDER BY time_created, id")
        .map_err(failure)?;
    let rows = messages
        .query_map([session_id], |row| Ok(message_value(row)))
        .map_err(failure)?;
    for row in rows {
        let message = row.map_err(failure)?;
        let id = string(&message["id"]);
        let role = message["data"]["role"].clone();
        output.push(message);
        let rows = parts
            .query_map([&id], |row| Ok(part_value(row, &role)))
            .map_err(failure)?;
        for row in rows {
            let part = row.map_err(failure)?;
            if part["data"]["type"] == "tool" && completed(&part["data"]) {
                let mut result = part.clone();
                result["type"] = json!("tool_result");
                output.push(part);
                output.push(result);
            } else {
                output.push(part);
            }
        }
    }
    Ok(output)
}

pub fn describe(raw: &Value, session: &mut TraceSession) -> bool {
    if raw["type"] != "session" || !raw["id"].is_string() {
        return false;
    }
    session.native_id = string(&raw["id"]);
    session.title = parser::short(&string(&raw["title"]), 160);
    session.project = string(&raw["directory"]);
    session.started_at = parser::timestamp(&raw["time_created"]);
    session.modified_at = raw["time_updated"].as_i64().unwrap_or_default();
    session.cli_version = string(&raw["version"]);
    session.parent_id = raw["parent_id"]
        .as_str()
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    session.agent_name = raw["agent"]
        .as_str()
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    session.archived |= raw["archived"].as_bool().unwrap_or(false);
    (session.model, session.provider) = split_model(&string(&raw["model"]));
    true
}

pub fn normalize(raw: &Value, line: u64, state: &mut ParserState) -> Record {
    let data = &raw["data"];
    let shape = raw["type"].as_str().unwrap_or_default();
    let mut record = Record {
        kind: "metadata",
        timestamp: parser::timestamp(&raw["time_created"]),
        text: raw.to_string(),
        ..Default::default()
    };
    match shape {
        "session" => {
            let (model, provider) = split_model(&string(&raw["model"]));
            record.model = Some(model).filter(|value| !value.is_empty());
            record.provider = Some(provider).filter(|value| !value.is_empty());
            if let Some(cwd) = raw["directory"].as_str() {
                state.cwd = cwd.into();
            }
        }
        "message" => {
            record.turn = turn(&raw["id"]);
            // One assistant message is one billed request; its parts carry no usage.
            if let Some(tokens) = tokens(&data["tokens"]) {
                let key = match raw["id"].as_str() {
                    Some(id) if !id.is_empty() => format!("message-{id}"),
                    _ => format!("line-{line}"),
                };
                record.kind = "usage";
                record.usage = Some((key, tokens));
            }
        }
        "part" | "tool_result" => {
            record.turn = turn(&raw["message_id"]);
            let completed = shape == "tool_result";
            match data["type"].as_str().unwrap_or_default() {
                "text" => {
                    record.kind = match raw["role"].as_str() {
                        Some("user") => "user",
                        Some("system") => "system",
                        _ => "assistant",
                    };
                    record.text = string(&data["text"]);
                }
                "reasoning" => {
                    record.kind = "reasoning";
                    record.text = string(&data["text"]);
                }
                "tool" => {
                    let call = &data["state"];
                    record.kind = if completed { "tool_result" } else { "tool" };
                    let output = if call["output"].is_null() {
                        &call["error"]
                    } else {
                        &call["output"]
                    };
                    record.tool = Some((
                        json!({
                            "call_id": data["callID"],
                            "name": data["tool"],
                            "input": flat(&call["input"]),
                            "output": flat(output),
                            "status": call["status"],
                            "started_at": call["time"]["start"],
                            "ended_at": call["time"]["end"],
                        }),
                        completed,
                    ));
                }
                "compaction" => record.kind = "compaction",
                _ => {}
            }
        }
        _ => {}
    }
    record
}

fn session(row: &Row, source: &Path) -> TraceSession {
    let native_id = text(row, "id").unwrap_or_default();
    let (model, provider) = split_model(&text(row, "model").unwrap_or_default());
    let created = integer(row, "time_created");
    TraceSession {
        application: "opencode".into(),
        id: parser::digest(format!("opencode\0{}\0{}", source.display(), native_id)),
        native_id,
        path: source.to_string_lossy().into(),
        title: parser::short(&text(row, "title").unwrap_or_default(), 160),
        project: text(row, "directory").unwrap_or_default(),
        model,
        provider,
        cli_version: text(row, "version").unwrap_or_default(),
        parent_id: text(row, "parent_id").filter(|value| !value.is_empty()),
        agent_name: text(row, "agent").filter(|value| !value.is_empty()),
        started_at: (created > 0).then_some(created),
        modified_at: integer(row, "time_updated"),
        archived: integer(row, "time_archived") > 0,
        ..Default::default()
    }
}

fn session_value(row: &Row) -> Value {
    json!({
        "type": "session",
        "id": text(row, "id").unwrap_or_default(),
        "title": text(row, "title").unwrap_or_default(),
        "directory": text(row, "directory").unwrap_or_default(),
        "cost": real(row, "cost"),
        "tokens": {
            "input": integer(row, "tokens_input"),
            "output": integer(row, "tokens_output"),
            "reasoning": integer(row, "tokens_reasoning"),
            "cache_read": integer(row, "tokens_cache_read"),
            "cache_write": integer(row, "tokens_cache_write"),
        },
        "model": text(row, "model").unwrap_or_default(),
        "time_created": integer(row, "time_created"),
        "time_updated": integer(row, "time_updated"),
        "agent": text(row, "agent").unwrap_or_default(),
        "parent_id": text(row, "parent_id").unwrap_or_default(),
        "version": text(row, "version").unwrap_or_default(),
        "archived": integer(row, "time_archived") > 0,
    })
}

fn message_value(row: &Row) -> Value {
    json!({
        "type": "message",
        "id": text(row, "id").unwrap_or_default(),
        "session_id": text(row, "session_id").unwrap_or_default(),
        "time_created": integer(row, "time_created"),
        "data": decode(&text(row, "data").unwrap_or_default()),
    })
}

fn part_value(row: &Row, role: &Value) -> Value {
    json!({
        "type": "part",
        "id": text(row, "id").unwrap_or_default(),
        "message_id": text(row, "message_id").unwrap_or_default(),
        "role": role.clone(),
        "time_created": integer(row, "time_created"),
        "data": decode(&text(row, "data").unwrap_or_default()),
    })
}

/// session.model is a JSON string; anything unparseable stays verbatim so the
/// evidence keeps what OpenCode actually stored.
fn split_model(cell: &str) -> (String, String) {
    let parsed = serde_json::from_str::<Value>(cell).unwrap_or(Value::Null);
    let id = string(&parsed["id"]);
    if id.is_empty() {
        return (cell.into(), String::new());
    }
    (id, string(&parsed["providerID"]))
}

/// OpenCode counts input, cache read, cache write, output and reasoning as disjoint
/// buckets; the shared model counts all input with cache as subsets and requires
/// reasoning to sit inside output.
fn tokens(value: &Value) -> Option<TraceTokens> {
    if !value.is_object() {
        return None;
    }
    let cached = value["cache"]["read"].as_u64().unwrap_or(0);
    let cache_write = value["cache"]["write"].as_u64().unwrap_or(0);
    let reasoning = value["reasoning"].as_u64().unwrap_or(0);
    let input = value["input"]
        .as_u64()
        .unwrap_or(0)
        .saturating_add(cached)
        .saturating_add(cache_write);
    let output = value["output"]
        .as_u64()
        .unwrap_or(0)
        .saturating_add(reasoning);
    if input == 0 && output == 0 {
        return None;
    }
    Some(TraceTokens {
        input,
        output,
        cached,
        cache_write,
        reasoning,
    })
}

fn completed(data: &Value) -> bool {
    matches!(
        data["state"]["status"].as_str(),
        Some("completed" | "error")
    )
}

fn turn(id: &Value) -> Option<String> {
    id.as_str()
        .filter(|value| !value.is_empty())
        .map(|value| format!("derived-{value}"))
}

fn flat(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn decode(cell: &str) -> Value {
    serde_json::from_str(cell).unwrap_or_else(|_| Value::String(cell.into()))
}

fn text(row: &Row, key: &str) -> Option<String> {
    match row.get_ref(key) {
        Ok(ValueRef::Text(bytes)) => Some(String::from_utf8_lossy(bytes).into_owned()),
        Ok(ValueRef::Integer(number)) => Some(number.to_string()),
        Ok(ValueRef::Real(number)) => Some(number.to_string()),
        _ => None,
    }
}

fn integer(row: &Row, key: &str) -> i64 {
    match row.get_ref(key) {
        Ok(ValueRef::Integer(number)) => number,
        Ok(ValueRef::Real(number)) => number as i64,
        Ok(ValueRef::Text(bytes)) => String::from_utf8_lossy(bytes).parse().unwrap_or_default(),
        _ => 0,
    }
}

fn real(row: &Row, key: &str) -> f64 {
    match row.get_ref(key) {
        Ok(ValueRef::Real(number)) => number,
        Ok(ValueRef::Integer(number)) => number as f64,
        Ok(ValueRef::Text(bytes)) => String::from_utf8_lossy(bytes).parse().unwrap_or_default(),
        _ => 0.0,
    }
}

fn failure(error: rusqlite::Error) -> String {
    match &error {
        rusqlite::Error::SqliteFailure(inner, _)
            if matches!(
                inner.code,
                rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
            ) =>
        {
            "OpenCode 数据库被占用：请先退出正在写入它的 OpenCode 进程后重试".into()
        }
        _ if error.to_string().contains("no such table") => {
            format!("OpenCode 数据库结构不完整：{error}")
        }
        _ => format!("无法读取 OpenCode 数据库：{error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    const SCHEMA: &str = "
        CREATE TABLE session (
            id TEXT PRIMARY KEY, title TEXT, directory TEXT, cost REAL,
            tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER,
            tokens_cache_read INTEGER, tokens_cache_write INTEGER, model TEXT,
            time_created INTEGER, time_updated INTEGER, agent TEXT, parent_id TEXT,
            version TEXT, time_archived INTEGER);
        CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
        CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    ";
    const CREATED: i64 = 1_789_799_419_754;

    fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db
    }

    fn add_session(db: &Connection, id: &str, title: &str, model: &str, created: i64) {
        db.execute(
            "INSERT INTO session(id,title,directory,cost,tokens_input,tokens_output,tokens_reasoning,tokens_cache_read,tokens_cache_write,model,time_created,time_updated,agent,version) VALUES (?1,?2,'/work/demo',0.5,900,300,120,700,50,?3,?4,?4,'build','1.2.3')",
            params![id, title, model, created],
        )
        .unwrap();
    }

    fn add_message(db: &Connection, id: &str, created: i64, data: &str) {
        db.execute(
            "INSERT INTO message(id,session_id,time_created,data) VALUES (?1,'ses_a',?2,?3)",
            params![id, created, data],
        )
        .unwrap();
    }

    fn add_part(db: &Connection, id: &str, message: &str, created: i64, data: &str) {
        db.execute(
            "INSERT INTO part(id,message_id,session_id,time_created,data) VALUES (?1,?2,'ses_a',?3,?4)",
            params![id, message, created, data],
        )
        .unwrap();
    }

    fn scratch() -> std::path::PathBuf {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("lml-opencode-{}-{stamp}.db", std::process::id()))
    }

    #[test]
    fn sessions_map_rows_to_the_session_model() {
        let db = database();
        add_session(
            &db,
            "ses_b",
            "第二个",
            r#"{"id":"deepseek-v4.1-flash","providerID":"dhc-htss"}"#,
            CREATED + 1,
        );
        add_session(&db, "ses_a", "第一个", "not-json", CREATED);

        let sessions = super::sessions(&db, Path::new("opencode.db")).unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(sessions[0].native_id, "ses_a");
        assert_eq!(sessions[0].title, "第一个");
        assert_eq!(sessions[0].model, "not-json");
        assert_eq!(sessions[0].provider, "");
        assert_eq!(sessions[0].project, "/work/demo");
        assert_eq!(sessions[0].started_at, Some(CREATED));
        assert_eq!(sessions[0].modified_at, CREATED);
        assert_eq!(sessions[0].cli_version, "1.2.3");
        assert_eq!(sessions[0].agent_name.as_deref(), Some("build"));
        assert_eq!(sessions[0].id.len(), 64);
        assert_eq!(sessions[1].native_id, "ses_b");
        assert_eq!(sessions[1].model, "deepseek-v4.1-flash");
        assert_eq!(sessions[1].provider, "dhc-htss");
    }

    #[test]
    fn lines_follow_message_order_and_fold_usage_tokens() {
        let db = database();
        add_session(
            &db,
            "ses_a",
            "演示",
            r#"{"id":"deepseek-v4.1-flash","providerID":"dhc-htss"}"#,
            CREATED,
        );
        add_message(&db, "msg_user", CREATED + 10, r#"{"role":"user"}"#);
        add_part(
            &db,
            "prt_1",
            "msg_user",
            CREATED + 11,
            r#"{"type":"text","text":"跑一下测试"}"#,
        );
        add_message(
            &db,
            "msg_assistant",
            CREATED + 20,
            r#"{"role":"assistant","model":{"id":"deepseek-v4.1-flash","providerID":"dhc-htss"},"cost":0.25,"tokens":{"total":135,"input":100,"output":20,"reasoning":5,"cache":{"read":7,"write":3}}}"#,
        );
        add_part(
            &db,
            "prt_2",
            "msg_assistant",
            CREATED + 21,
            r#"{"type":"text","text":"好的"}"#,
        );
        add_part(
            &db,
            "prt_3",
            "msg_assistant",
            CREATED + 22,
            r#"{"type":"tool","callID":"call_1","tool":"bash","state":{"status":"completed","input":{"command":"cargo test"},"output":"ok","time":{"start":1789799419773,"end":1789799419900}}}"#,
        );

        let lines = super::lines(&db, "ses_a").unwrap();
        let shapes: Vec<&str> = lines
            .iter()
            .map(|line| line["type"].as_str().unwrap())
            .collect();
        assert_eq!(
            shapes,
            [
                "session",
                "message",
                "part",
                "message",
                "part",
                "part",
                "tool_result"
            ]
        );
        assert_eq!(lines[0]["cost"], json!(0.5));
        assert_eq!(lines[1]["id"], "msg_user");
        assert_eq!(lines[3]["id"], "msg_assistant");
        assert_eq!(lines[3]["data"]["cost"], json!(0.25));

        let mut state = ParserState::default();
        let records: Vec<Record> = lines
            .iter()
            .enumerate()
            .map(|(index, raw)| super::normalize(raw, index as u64 + 1, &mut state))
            .collect();
        assert_eq!(state.cwd, "/work/demo");
        assert_eq!(records[0].model.as_deref(), Some("deepseek-v4.1-flash"));
        assert_eq!(records[0].provider.as_deref(), Some("dhc-htss"));
        assert_eq!(records[2].kind, "user");
        assert_eq!(records[2].text, "跑一下测试");
        assert_eq!(records[2].turn.as_deref(), Some("derived-msg_user"));
        assert_eq!(records[4].kind, "assistant");
        assert_eq!(records[4].text, "好的");
        assert_eq!(records[4].turn.as_deref(), Some("derived-msg_assistant"));
        let (key, tokens) = records[3].usage.as_ref().unwrap();
        assert_eq!(key.as_str(), "message-msg_assistant");
        assert_eq!(tokens.input, 110);
        assert_eq!(tokens.cached, 7);
        assert_eq!(tokens.cache_write, 3);
        assert_eq!(tokens.output, 25);
        assert_eq!(tokens.reasoning, 5);
        assert_eq!(records[5].kind, "tool");
        assert_eq!(records[6].kind, "tool_result");
        let (tool, completed) = records[6].tool.as_ref().unwrap();
        assert!(*completed);
        assert_eq!(tool["call_id"], "call_1");
        assert_eq!(tool["name"], "bash");
        assert_eq!(tool["output"], "ok");
        assert_eq!(tool["started_at"], json!(1789799419773i64));
    }

    #[test]
    fn malformed_rows_stay_verbatim() {
        let db = database();
        add_session(&db, "ses_a", "演示", "{broken", CREATED);
        add_message(&db, "msg_user", CREATED + 1, r#"{"role":"user"}"#);
        add_part(&db, "prt_1", "msg_user", CREATED + 2, "{broken");

        let sessions = super::sessions(&db, Path::new("opencode.db")).unwrap();
        assert_eq!(sessions[0].model, "{broken");

        let lines = super::lines(&db, "ses_a").unwrap();
        assert_eq!(lines[0]["model"], "{broken");
        assert_eq!(lines[2]["data"], "{broken");

        let mut session = TraceSession::default();
        assert!(super::describe(&lines[0], &mut session));
        assert_eq!(session.native_id, "ses_a");
        assert_eq!(session.model, "{broken");

        let mut state = ParserState::default();
        let record = super::normalize(&lines[2], 3, &mut state);
        assert_eq!(record.kind, "metadata");
        assert!(record.tool.is_none());
    }

    #[test]
    fn empty_database_yields_no_sessions() {
        let db = database();
        assert!(super::sessions(&db, Path::new("opencode.db"))
            .unwrap()
            .is_empty());
        assert!(super::lines(&db, "ses_missing").unwrap().is_empty());
    }

    #[test]
    fn missing_tables_report_a_readable_error() {
        let db = Connection::open_in_memory().unwrap();
        let error = super::sessions(&db, Path::new("opencode.db")).unwrap_err();
        assert!(error.contains("结构"), "{error}");
        let error = super::lines(&db, "ses_a").unwrap_err();
        assert!(error.contains("结构"), "{error}");
    }

    #[test]
    fn read_only_connection_rejects_writes() {
        let path = scratch();
        {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(SCHEMA).unwrap();
        }
        let db = super::open(&path).unwrap();
        assert!(super::sessions(&db, &path).unwrap().is_empty());
        assert!(db.execute("DELETE FROM session", []).is_err());
        drop(db);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn locked_database_reports_a_readable_error() {
        let path = scratch();
        {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(SCHEMA).unwrap();
            add_session(&db, "ses_a", "演示", "{}", CREATED);
        }
        let holder = Connection::open(&path).unwrap();
        holder.execute_batch("BEGIN EXCLUSIVE").unwrap();
        let db = super::connect(&path, Duration::from_millis(50)).unwrap();
        let error = super::sessions(&db, &path).unwrap_err();
        assert!(error.contains("被占用"), "{error}");
        drop(db);
        holder.execute_batch("ROLLBACK").unwrap();
        drop(holder);
        let _ = std::fs::remove_file(&path);
    }
}

//! Codex rollout normalization. Source bytes remain authoritative; SQLite keeps
//! bounded previews and byte locations. No commands found in a trace are executed.
use super::dto::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const PARSER_VERSION: u32 = 7;
pub const PREVIEW_CHARS: usize = 4000;

pub fn short(value: &str, limit: usize) -> String {
    value.chars().take(limit).collect()
}
pub fn digest(value: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(value.as_ref()))
}
pub fn text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(text)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(o) => {
            for key in ["text", "content", "message", "output", "summary"] {
                if let Some(v) = o.get(key) {
                    return text(v);
                }
            }
            if o.contains_key("image_url") || o.contains_key("image") {
                "[图片附件]".into()
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}
pub fn timestamp(v: &Value) -> Option<i64> {
    if let Some(s) = v.as_str() {
        chrono::DateTime::parse_from_rfc3339(s)
            .ok()
            .map(|d| d.timestamp_millis())
    } else {
        v.as_i64().and_then(|n| {
            if n < 100_000_000_000 {
                n.checked_mul(1000)
            } else {
                Some(n)
            }
        })
    }
}
fn string(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().to_string()
}
fn json(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}

impl TraceTokens {
    pub fn from_value(v: &Value) -> Self {
        Self {
            input: v["input_tokens"].as_u64().unwrap_or(0),
            cached: v["cached_input_tokens"]
                .as_u64()
                .or_else(|| v["input_tokens_details"]["cached_tokens"].as_u64())
                .unwrap_or(0),
            cache_write: v["cache_write_input_tokens"]
                .as_u64()
                .or_else(|| v["cache_creation_input_tokens"].as_u64())
                .unwrap_or(0),
            output: v["output_tokens"].as_u64().unwrap_or(0),
            reasoning: v["reasoning_output_tokens"]
                .as_u64()
                .or_else(|| v["output_tokens_details"]["reasoning_tokens"].as_u64())
                .unwrap_or(0),
        }
    }
    pub fn total(&self) -> u64 {
        self.input.saturating_add(self.output)
    }
    pub fn add(&mut self, other: &Self) {
        self.input = self.input.saturating_add(other.input);
        self.cached = self.cached.saturating_add(other.cached);
        self.cache_write = self.cache_write.saturating_add(other.cache_write);
        self.output = self.output.saturating_add(other.output);
        self.reasoning = self.reasoning.saturating_add(other.reasoning);
    }
    fn delta(&self, previous: &Self) -> Self {
        Self {
            input: self.input.saturating_sub(previous.input),
            cached: self.cached.saturating_sub(previous.cached),
            cache_write: self.cache_write.saturating_sub(previous.cache_write),
            output: self.output.saturating_sub(previous.output),
            reasoning: self.reasoning.saturating_sub(previous.reasoning),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ParserState {
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub inherited: bool,
    pub version: u32,
    pub offset: u64,
    pub line: u64,
    pub head_hash: String,
    pub tail_hash: String,
    pub file_size: u64,
    #[serde(default)]
    pub final_line_without_newline: bool,
    pub modified: i64,
    pub turn: String,
    pub model: String,
    pub provider: String,
    pub effort: String,
    pub tier: String,
    pub context_window: Option<u64>,
    pub cumulative: Option<TraceTokens>,
    pub last_usage_key: String,
    #[serde(default)]
    pub recognized_application: bool,
    pub diagnostics: TraceDiagnostics,
}

pub fn save_turn(db: &Connection, session: &str, turn: &TraceTurn) -> Result<(), String> {
    db.execute("INSERT INTO turns(session,id,line,data) VALUES(?1,?2,?3,?4) ON CONFLICT(session,id) DO UPDATE SET data=excluded.data", params![session,turn.id,turn.line,serde_json::to_string(turn).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}
pub(super) fn read_turn(
    db: &Connection,
    session: &str,
    id: &str,
) -> Result<Option<TraceTurn>, String> {
    let data: Option<String> = db
        .query_row(
            "SELECT data FROM turns WHERE session=?1 AND id=?2",
            params![session, id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    data.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
}
pub(super) fn ensure_turn(
    db: &Connection,
    session: &str,
    state: &mut ParserState,
    line: u64,
    ts: Option<i64>,
) -> Result<(), String> {
    if state.turn.is_empty() {
        state.turn = format!("implicit-{line}");
    }
    if read_turn(db, session, &state.turn)?.is_none() {
        save_turn(
            db,
            session,
            &TraceTurn {
                id: state.turn.clone(),
                title: format!("Turn · L{line}"),
                line,
                started_at: ts,
                status: "unknown".into(),
                model: state.model.clone(),
                effort: state.effort.clone(),
                ..Default::default()
            },
        )?;
    }
    Ok(())
}
fn read_tool(db: &Connection, session: &str, id: &str) -> Result<Option<TraceTool>, String> {
    let data: Option<String> = db
        .query_row(
            "SELECT data FROM tools WHERE session=?1 AND id=?2",
            params![session, id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    data.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
}
pub(super) fn category(name: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
    if name.contains("mcp") {
        "mcp"
    } else if ["spawn", "agent", "wait", "followup", "send_message"]
        .iter()
        .any(|s| name.contains(s))
    {
        "agent"
    } else if ["web", "browse", "fetch"].iter().any(|s| name.contains(s)) {
        "web"
    } else if ["patch", "write", "edit"].iter().any(|s| name.contains(s)) {
        "write"
    } else if ["search", "grep", "find"].iter().any(|s| name.contains(s)) {
        "search"
    } else if ["read", "view", "list"].iter().any(|s| name.contains(s)) {
        "read"
    } else if ["exec", "shell", "command", "terminal"]
        .iter()
        .any(|s| name.contains(s))
    {
        "shell"
    } else {
        "other"
    }
}
fn validation(command: &str) -> Option<String> {
    let command = command.to_ascii_lowercase();
    if [
        "cargo test",
        "npm test",
        "npm.cmd test",
        "npm run test",
        "vitest",
        "pytest",
        "pnpm test",
        "go test",
    ]
    .iter()
    .any(|s| command.contains(s))
    {
        Some("test".into())
    } else if ["typecheck", "tsc ", "lint", "cargo clippy", "format:check"]
        .iter()
        .any(|s| command.contains(s))
    {
        Some("check".into())
    } else if [
        "cargo build",
        "npm run build",
        "npm.cmd run build",
        "pnpm build",
        "vite build",
    ]
    .iter()
    .any(|s| command.contains(s))
    {
        Some("build".into())
    } else {
        None
    }
}
fn exit_code(v: &Value, output: &str) -> Option<i64> {
    if let Some(n) = v["exit_code"].as_i64().or_else(|| v["exitCode"].as_i64()) {
        return Some(n);
    }
    // Shell adapters often encode the exit status in their textual envelope.
    for marker in ["Process exited with code ", "Exit code: ", "exit_code\":"] {
        if let Some((_, suffix)) = output.rsplit_once(marker) {
            let number: String = suffix
                .trim_start()
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '-')
                .collect();
            if let Ok(n) = number.parse() {
                return Some(n);
            }
        }
    }
    None
}
pub(super) fn record_tool(
    db: &Connection,
    session: &str,
    state: &ParserState,
    event: &mut TraceEvent,
    v: &Value,
    completed: bool,
) -> Result<(), String> {
    let id = v["call_id"]
        .as_str()
        .or_else(|| v["id"].as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("line-{}", event.line));
    let previous = read_tool(db, session, &id)?;
    let name = v["name"]
        .as_str()
        .or_else(|| v["tool"].as_str())
        .unwrap_or_else(|| v["type"].as_str().unwrap_or("tool"));
    let arguments = v
        .get("arguments")
        .or_else(|| v.get("input"))
        .or_else(|| v.get("command"))
        .or_else(|| v.get("changes"))
        .map(json)
        .unwrap_or_default();
    let fingerprint = digest(format!("{name}\0{arguments}"));
    let mut tool = previous.clone().unwrap_or(TraceTool {
        id: id.clone(),
        turn_id: state.turn.clone(),
        name: name.into(),
        category: category(name).into(),
        arguments: short(&arguments, PREVIEW_CHARS),
        call_line: event.line,
        started_at: event.timestamp,
        status: "running".into(),
        validation: validation(&arguments),
        truncated: arguments.chars().count() > PREVIEW_CHARS,
        ..Default::default()
    });
    if previous.is_none() && !arguments.is_empty() {
        let last: Option<String> = db.query_row("SELECT data FROM tools WHERE session=?1 AND turn=?2 AND fingerprint=?3 ORDER BY line DESC LIMIT 1",params![session,state.turn,fingerprint],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
        if let Some(last) = last {
            let last: TraceTool = serde_json::from_str(&last).map_err(|e| e.to_string())?;
            tool.repeated = true;
            if last.status == "failed" {
                tool.retry_of = Some(last.id);
            }
        }
    }
    if completed {
        let output = v
            .get("output")
            .or_else(|| v.get("result"))
            .or_else(|| v.get("aggregated_output"))
            .or_else(|| v.get("formatted_output"))
            .or_else(|| v.get("content"))
            .map(json)
            .unwrap_or_default();
        tool.result = short(&output, PREVIEW_CHARS);
        tool.result_line = Some(event.line);
        tool.ended_at = event.timestamp;
        tool.exit_code = exit_code(v, &output);
        let nested_error = serde_json::from_str::<Value>(&output)
            .ok()
            .is_some_and(|v| {
                v["isError"] == true || v["is_error"] == true || v["success"] == false
            });
        let status = string(v, "status").to_ascii_lowercase();
        tool.status = if tool.exit_code.is_some_and(|n| n != 0)
            || v["is_error"] == true
            || v["isError"] == true
            || v["success"] == false
            || nested_error
            || ["failed", "error", "declined"].contains(&status.as_str())
        {
            "failed"
        } else if tool.exit_code == Some(0)
            || v["success"] == true
            || ["completed", "success", "succeeded"].contains(&status.as_str())
            || v["isError"] == false
            || v["is_error"] == false
        {
            "success"
        } else {
            "unknown"
        }
        .into();
        tool.truncated |= output.chars().count() > PREVIEW_CHARS;
        super::details::tool(db, session, &id, &tool.name, &arguments, Some(&output), v)?;
        if previous.is_none() {
            tool.started_at = v.get("started_at").and_then(timestamp);
            if arguments.is_empty() {
                tool.name = "未配对调用".into();
                tool.category = "other".into();
            }
        }
        if previous.as_ref().is_some_and(|p| p.result_line.is_some()) {
            event.duplicate = true;
        }
    } else if previous.is_some() {
        event.duplicate = true;
    }
    if !completed {
        super::details::tool(db, session, &id, &tool.name, &arguments, None, v)?;
    }
    if !completed || previous.is_none() {
        super::resources::index_at(db, session, &id, &tool.name, &arguments, &state.cwd)?;
    }
    db.execute("INSERT INTO tools(session,id,turn,line,fingerprint,status,data) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(session,id) DO UPDATE SET status=excluded.status,data=excluded.data",params![session,tool.id,tool.turn_id,tool.call_line,fingerprint,tool.status,serde_json::to_string(&tool).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    event.tool_id = Some(id);
    event.text = if completed {
        tool.result
    } else {
        format!("{}\n{}", tool.name, tool.arguments)
    };
    Ok(())
}

pub fn consume(
    db: &Connection,
    session: &str,
    state: &mut ParserState,
    raw: &Value,
    line: u64,
    offset: u64,
    bytes: u64,
) -> Result<(), String> {
    let outer = string(raw, "type");
    let p = &raw["payload"];
    let typ = string(p, "type");
    let ts = timestamp(&raw["timestamp"]);
    if ts.is_none() {
        state.diagnostics.missing_timestamps += 1;
    }
    let mut event = TraceEvent {
        line,
        turn_id: state.turn.clone(),
        timestamp: ts,
        kind: "unknown".into(),
        event_type: format!("{outer}/{typ}"),
        ..Default::default()
    };
    if outer == "session_meta" {
        if let Some(cwd) = p["cwd"].as_str() {
            state.cwd = cwd.into();
        }
        state.recognized_application = true;
        event.kind = "metadata".into();
        if let Some(s) = p["model_provider"].as_str() {
            state.provider = s.into();
        }
        if let Some(s) = p["model"].as_str() {
            state.model = s.into();
        }
        event.text = short(&p.to_string(), PREVIEW_CHARS);
    } else if outer == "turn_context" {
        if let Some(cwd) = p["cwd"].as_str() {
            state.cwd = cwd.into();
        }
        state.recognized_application = true;
        event.kind = "context".into();
        for (target, key) in [
            (&mut state.model, "model"),
            (&mut state.effort, "effort"),
            (&mut state.tier, "service_tier"),
        ] {
            if let Some(v) = p[key].as_str() {
                *target = v.into();
            }
        }
        if let Some(v) = p["model_provider"].as_str() {
            state.provider = v.into();
        }
        if let Some(v) = p["turn_id"].as_str() {
            state.turn = v.into();
        }
        ensure_turn(db, session, state, line, ts)?;
        if let Some(mut turn) = read_turn(db, session, &state.turn)? {
            turn.model = state.model.clone();
            turn.effort = state.effort.clone();
            save_turn(db, session, &turn)?;
        }
        event.text = short(&p.to_string(), PREVIEW_CHARS);
    } else if outer == "compacted"
        || (outer == "event_msg" && ["context_compacted", "compaction"].contains(&typ.as_str()))
    {
        event.kind = "compaction".into();
        event.text = text(p);
        if event.text.is_empty() {
            event.text = "上下文压缩".into();
        }
    } else if outer == "event_msg" && typ == "task_started" {
        state.recognized_application = true;
        state.turn = p["turn_id"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("turn-{line}"));
        state.context_window = p["model_context_window"].as_u64().or(state.context_window);
        ensure_turn(db, session, state, line, ts)?;
        if let Some(mut turn) = read_turn(db, session, &state.turn)? {
            turn.started_at = ts;
            turn.status = "running".into();
            save_turn(db, session, &turn)?;
        }
        event.kind = "lifecycle".into();
        event.text = "开始执行".into();
    } else if outer == "event_msg"
        && [
            "task_complete",
            "task_completed",
            "turn_aborted",
            "task_failed",
        ]
        .contains(&typ.as_str())
    {
        ensure_turn(db, session, state, line, ts)?;
        if let Some(mut turn) = read_turn(db, session, &state.turn)? {
            turn.ended_at = ts;
            turn.status = if typ == "turn_aborted" {
                "aborted"
            } else if typ == "task_failed" {
                "failed"
            } else {
                "completed"
            }
            .into();
            save_turn(db, session, &turn)?;
        }
        event.kind = "lifecycle".into();
        event.text = if typ == "turn_aborted" {
            "执行中断"
        } else if typ == "task_failed" {
            "执行失败"
        } else {
            "执行结束（不代表任务验收通过）"
        }
        .into();
    } else if (outer == "event_msg" && typ == "token_count") || outer == "token_usage_record" {
        event.kind = "usage".into();
        state.recognized_application = true;
        let normalized;
        let info = if outer == "token_usage_record" {
            normalized = serde_json::json!({"total_token_usage":p["thread_token_usage"],"last_token_usage":p["usage"]});
            &normalized
        } else {
            &p["info"]
        };
        if info.is_object() {
            ensure_turn(db, session, state, line, ts)?;
            let last = info
                .get("last_token_usage")
                .filter(|v| v.is_object())
                .map(TraceTokens::from_value);
            let cumulative = info
                .get("total_token_usage")
                .filter(|v| v.is_object())
                .map(TraceTokens::from_value);
            let mut attributed = true;
            let mut delta = last.clone().unwrap_or_default();
            if let Some(total) = &cumulative {
                if let Some(previous) = &state.cumulative {
                    if total.input < previous.input || total.output < previous.output {
                        state.diagnostics.token_resets += 1;
                        delta = last.clone().unwrap_or_else(|| total.clone());
                        attributed = last.is_some();
                    } else {
                        delta = total.delta(previous);
                    }
                } else {
                    delta = total.clone();
                    if let Some(last) = &last {
                        attributed = delta.total() == last.total();
                    } else {
                        attributed = false;
                    }
                }
                state.cumulative = Some(total.clone());
            } else {
                let key = format!("{}:{}:{}", state.turn, raw["timestamp"], info);
                if key == state.last_usage_key {
                    delta = TraceTokens::default();
                    event.duplicate = true;
                }
                state.last_usage_key = key;
            }
            state.context_window = info["model_context_window"]
                .as_u64()
                .or(state.context_window);
            if delta.total() > 0 {
                if !attributed {
                    state.diagnostics.unattributed_usage += 1;
                }
                let point = TraceUsage {
                    line,
                    turn_id: if attributed {
                        state.turn.clone()
                    } else {
                        String::new()
                    },
                    timestamp: ts,
                    model: if attributed {
                        state.model.clone()
                    } else {
                        String::new()
                    },
                    provider: state.provider.clone(),
                    service_tier: state.tier.clone(),
                    tokens: delta,
                    context_tokens: last.as_ref().map(|t| t.input),
                    context_window: state.context_window,
                    attributed,
                };
                event.text = format!(
                    "输入 {} · 缓存 {} · 输出 {}",
                    point.tokens.input, point.tokens.cached, point.tokens.output
                );
                db.execute(
                    "INSERT OR REPLACE INTO usage(session,line,turn,data) VALUES(?1,?2,?3,?4)",
                    params![
                        session,
                        line,
                        point.turn_id,
                        serde_json::to_string(&point).map_err(|e| e.to_string())?
                    ],
                )
                .map_err(|e| e.to_string())?;
            } else {
                event.duplicate = true;
                event.text = "用量快照未增加".into();
                // The legacy envelope can add context capacity to the modern
                // usage record without representing another billable request.
                if state.context_window.is_some() {
                    db.execute("UPDATE usage SET data=json_set(data,'$.contextWindow',?2) WHERE session=?1 AND line=(SELECT MAX(line) FROM usage WHERE session=?1) AND json_extract(data,'$.contextWindow') IS NULL",params![session,state.context_window]).map_err(|e|e.to_string())?;
                }
            }
        } else {
            event.text = "速率限制或空用量快照".into();
        }
    } else if outer == "response_item"
        || (outer == "event_msg" && ["item_started", "item_completed"].contains(&typ.as_str()))
    {
        state.recognized_application = true;
        let item = if outer == "response_item" {
            p
        } else {
            &p["item"]
        };
        let it = string(item, "type");
        ensure_turn(db, session, state, line, ts)?;
        match it.as_str() {
            "message" | "UserMessage" | "AgentMessage" => {
                let role = if it == "UserMessage" {
                    "user"
                } else if it == "AgentMessage" {
                    "assistant"
                } else {
                    item["role"].as_str().unwrap_or("system")
                };
                event.kind = role.into();
                event.text = text(item);
                if event.text.is_empty() {
                    event.text = text(&item["message"]);
                }
            }
            "reasoning" | "Reasoning" => {
                event.kind = "reasoning".into();
                event.text = text(&item["summary"]);
                if event.text.is_empty() {
                    event.text = text(&item["content"]);
                }
            }
            "function_call" | "custom_tool_call" | "local_shell_call" => {
                event.kind = "tool".into();
                record_tool(db, session, state, &mut event, item, false)?;
            }
            "function_call_output" | "custom_tool_call_output" | "local_shell_call_output" => {
                event.kind = "tool_result".into();
                record_tool(db, session, state, &mut event, item, true)?;
            }
            "CommandExecution"
            | "McpToolCall"
            | "DynamicToolCall"
            | "FileChange"
            | "WebSearch"
            | "CollabAgentToolCall"
            | "web_search_call"
            | "computer_call" => {
                let completed = typ == "item_completed" || item["status"] == "completed";
                event.kind = if completed { "tool_result" } else { "tool" }.into();
                record_tool(db, session, state, &mut event, item, completed)?;
            }
            "Plan" | "TodoList" | "plan" => {
                event.kind = "plan".into();
                event.text = item.to_string();
            }
            _ => {
                event.text = item.to_string();
            }
        }
    } else if outer == "event_msg" {
        match typ.as_str() {
            "user_message" | "agent_message" | "agent_reasoning" => {
                if typ == "user_message"
                    && read_turn(db, session, &state.turn)?.is_some_and(|t| t.ended_at.is_some())
                {
                    state.turn = format!("implicit-{line}");
                }
                ensure_turn(db, session, state, line, ts)?;
                event.kind = if typ == "user_message" {
                    "user"
                } else if typ == "agent_message" {
                    "assistant"
                } else {
                    "reasoning"
                }
                .into();
                event.text = text(p);
            }
            "error" | "stream_error" | "warning" => {
                event.kind = "error".into();
                event.text = text(p);
            }
            "plan_update" | "plan" => {
                event.kind = "plan".into();
                event.text = p.to_string();
            }
            "agent_reasoning_raw_content" | "agent_reasoning_section_break" => {
                event.kind = "reasoning".into();
                event.text = text(p);
            }
            _ => {
                event.text = p.to_string();
            }
        }
    }
    finish(db, session, state, event, raw, &outer, (offset, bytes))
}

/// Persist the common event model while retaining the original byte location.
pub(super) fn finish(
    db: &Connection,
    session: &str,
    state: &mut ParserState,
    mut event: TraceEvent,
    raw: &Value,
    outer: &str,
    (offset, bytes): (u64, u64),
) -> Result<(), String> {
    let line = event.line;
    event.turn_id = state.turn.clone();
    if ["user", "assistant", "reasoning"].contains(&event.kind.as_str()) && !event.text.is_empty() {
        let signature = digest(format!("{}\0{}\0{}", event.turn_id, event.kind, event.text));
        let existing: Option<String> = db
            .query_row(
                "SELECT origin FROM messages WHERE session=?1 AND signature=?2",
                params![session, signature],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if existing.as_ref().is_some_and(|origin| origin != outer) {
            event.duplicate = true;
        }
        db.execute(
            "INSERT OR IGNORE INTO messages(session,signature,origin) VALUES(?1,?2,?3)",
            params![session, signature, outer],
        )
        .map_err(|e| e.to_string())?;
        if event.kind == "user" && !event.duplicate {
            if let Some(mut turn) = read_turn(db, session, &state.turn)? {
                if turn.title.starts_with("Turn ·") {
                    turn.title = short(&event.text.replace(['\n', '\r'], " "), 160);
                    save_turn(db, session, &turn)?;
                }
            }
        }
    }
    if event.kind == "unknown" {
        state.diagnostics.unknown_events += 1;
    }
    if event.duplicate {
        state.diagnostics.duplicate_events += 1;
    }
    super::details::footprint(db, session, &event, raw)?;
    event.truncated = event.text.chars().count() > PREVIEW_CHARS;
    event.text = short(&event.text, PREVIEW_CHARS);
    db.execute("INSERT INTO events(session,line,offset,bytes,turn,kind,ts,duplicate,preview,data) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",params![session,line,offset,bytes,event.turn_id,event.kind,event.timestamp,event.duplicate,event.text,serde_json::to_string(&event).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}

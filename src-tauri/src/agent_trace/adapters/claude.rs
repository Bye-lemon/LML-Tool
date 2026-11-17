//! Claude Code transcripts: one JSONL event per line, no session header.
//! transcripts/ses_*.jsonl 只有 user / tool_use / tool_result 三类行，没有助手正文与
//! 逐次 token；history.jsonl 是逐条 prompt 的会话索引。两者都不提供模型、provider
//! 或计价数据，用量留空由上层给出“没有可用 Token 记录”的告警。
use super::{string, Record};
use crate::agent_trace::{
    dto::TraceSession,
    parser::{self, ParserState},
};
use serde_json::{json, Value};
use std::path::Path;

const TYPES: [&str; 3] = ["user", "tool_use", "tool_result"];

pub fn describe(raw: &Value, session: &mut TraceSession) -> bool {
    // history.jsonl：一条 prompt 一行，带 sessionId / project，没有消息正文与工具。
    if let (Some(id), Some(display)) = (raw["sessionId"].as_str(), raw["display"].as_str()) {
        if session.native_id.is_empty() {
            session.native_id = id.into();
        }
        if session.project.is_empty() {
            session.project = string(&raw["project"]);
        }
        if session.title.is_empty() {
            session.title = title(display);
        }
        session.started_at = earliest(session.started_at, parser::timestamp(&raw["timestamp"]));
        return true;
    }
    let typ = raw["type"].as_str().unwrap_or_default();
    if !TYPES.contains(&typ)
        || (raw["content"].is_null() && raw["tool_name"].is_null() && raw["tool_output"].is_null())
    {
        return false;
    }
    // 行内没有会话 id：transcript 以文件名 ses_* 作会话 id。
    if session.native_id.is_empty() {
        session.native_id = Path::new(&session.path)
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into();
    }
    if typ == "user" && session.title.is_empty() {
        session.title = title(&parser::text(&raw["content"]));
    }
    session.started_at = earliest(session.started_at, parser::timestamp(&raw["timestamp"]));
    true
}

pub fn normalize(raw: &Value, line: u64, state: &mut ParserState) -> Record {
    let typ = raw["type"].as_str().unwrap_or_default();
    let mut record = Record {
        kind: "unknown",
        timestamp: parser::timestamp(&raw["timestamp"]),
        text: raw.to_string(),
        ..Default::default()
    };
    if raw["sessionId"].is_string() && raw["display"].is_string() {
        // 索引行只提供 prompt 文本与项目，不构成消息、工具或用量。
        record.kind = "metadata";
        record.text = string(&raw["display"]);
        return record;
    }
    match typ {
        "user" => {
            record.kind = "user";
            record.text = parser::text(&raw["content"]);
            record.turn = Some(format!("derived-{line}"));
        }
        "tool_use" | "tool_result" => {
            let completed = typ == "tool_result";
            record.kind = if completed { "tool_result" } else { "tool" };
            record.tool = Some((call(raw, &state.turn), completed));
        }
        _ => {}
    }
    record
}

/// tool_use 与 tool_result 是两行同名同参的记录，行内没有调用 id；用 Turn + 名称 + 参数
/// 合成稳定 id，让结果挂回调用（同一 Turn 内同名同参的重复调用合并为一条）。
fn call(raw: &Value, turn: &str) -> Value {
    let name = string(&raw["tool_name"]);
    let input = &raw["tool_input"];
    let mut tool = json!({
        "call_id": format!("claude-{}", parser::digest(format!("{turn}\0{name}\0{input}"))),
        "name": name,
    });
    if !input.is_null() {
        tool["arguments"] = input.clone();
    }
    let output = &raw["tool_output"];
    if !output.is_null() {
        tool["output"] = output.clone();
    }
    tool
}

fn title(value: &str) -> String {
    parser::short(&value.replace(['\r', '\n'], " "), 160)
}

/// 乱序文件也要得到最早开始时间；逐行时间戳各自保留，时间序由上层按 ts 聚合。
fn earliest(current: Option<i64>, next: Option<i64>) -> Option<i64> {
    current.into_iter().chain(next).min()
}

#[cfg(test)]
mod tests {
    use super::*;

    const TRANSCRIPT: [&str; 6] = [
        r#"{"type":"user","timestamp":"2026-08-11T01:35:15.874Z","content":"帮我调查 Evomap"}"#,
        r#"{"type":"tool_use","timestamp":"2026-08-11T01:36:23.580Z","tool_name":"web_search","tool_input":{"query":"Evomap","numResults":10}}"#,
        r#"{"type":"tool_result","timestamp":"2026-08-11T01:36:25.292Z","tool_name":"web_search","tool_input":{"query":"Evomap","numResults":10},"tool_output":{"results":["evomap.ai"]}}"#,
        r#"{"type":"user","timestamp":"2026-08-11T01:40:00.000Z","content":"再看他们的定价"}"#,
        r#"{"type":"tool_use","timestamp":"2026-08-11T01:41:00.000Z","tool_name":"web_fetch","tool_input":{"url":"https://evomap.ai/pricing"}}"#,
        r#"{"type":"tool_result","timestamp":"2026-08-11T01:41:02.000Z","tool_name":"web_fetch","tool_input":{"url":"https://evomap.ai/pricing"},"tool_output":"$99 / seat"}"#,
    ];

    fn value(line: &str) -> Value {
        serde_json::from_str(line).unwrap()
    }

    /// 复现 consume 的行为：用户行推进当前 Turn，工具行沿用该 Turn。
    fn records(lines: &[&str]) -> Vec<Record> {
        let mut state = ParserState::default();
        lines
            .iter()
            .enumerate()
            .map(|(index, line)| {
                let record = normalize(&value(line), index as u64 + 1, &mut state);
                if let Some(turn) = record.turn.clone() {
                    state.turn = turn;
                }
                record
            })
            .collect()
    }

    fn call_id(record: &Record) -> &str {
        record.tool.as_ref().unwrap().0["call_id"].as_str().unwrap()
    }

    #[test]
    fn transcript_lines_become_messages_calls_and_results() {
        let parsed = records(&TRANSCRIPT);
        let kinds: Vec<&str> = parsed.iter().map(|record| record.kind).collect();
        assert_eq!(
            kinds,
            ["user", "tool", "tool_result", "user", "tool", "tool_result"]
        );
        assert_eq!(parsed[0].text, "帮我调查 Evomap");
        assert_eq!(parsed[0].turn.as_deref(), Some("derived-1"));
        assert_eq!(parsed[3].turn.as_deref(), Some("derived-4"));
        let (call, completed) = parsed[1].tool.as_ref().unwrap();
        assert!(!*completed);
        assert_eq!(call["name"], "web_search");
        assert_eq!(call["arguments"]["query"], "Evomap");
        let (result, completed) = parsed[2].tool.as_ref().unwrap();
        assert!(*completed);
        assert_eq!(result["output"]["results"][0], "evomap.ai");
        assert_eq!(call_id(&parsed[1]), call_id(&parsed[2]));
        assert_ne!(call_id(&parsed[1]), call_id(&parsed[4]));
    }

    #[test]
    fn describe_fills_session_from_file_name_and_first_prompt() {
        let mut session = TraceSession {
            path: "C:/Users/x/.claude/transcripts/ses_0118.jsonl".into(),
            ..Default::default()
        };
        for line in TRANSCRIPT {
            assert!(describe(&value(line), &mut session));
        }
        assert_eq!(session.native_id, "ses_0118");
        assert_eq!(session.title, "帮我调查 Evomap");
        assert_eq!(
            session.started_at,
            parser::timestamp(&value(TRANSCRIPT[0])["timestamp"])
        );
        assert!(session.model.is_empty() && session.provider.is_empty());
    }

    #[test]
    fn history_lines_index_sessions_without_messages() {
        let line = r#"{"display":"你是谁？","pastedContents":{},"timestamp":1773220783256,"project":"C:\\Users\\Administrator\\Desktop\\铁道案件","sessionId":"eae34c1f-84ce-4a13-9470-0d004b7c8d68"}"#;
        let mut session = TraceSession {
            path: "C:/Users/x/.claude/history.jsonl".into(),
            ..Default::default()
        };
        assert!(describe(&value(line), &mut session));
        assert_eq!(session.native_id, "eae34c1f-84ce-4a13-9470-0d004b7c8d68");
        assert_eq!(session.title, "你是谁？");
        assert_eq!(session.project, r"C:\Users\Administrator\Desktop\铁道案件");
        assert_eq!(session.started_at, Some(1_773_220_783_256));
        let record = records(&[line]).remove(0);
        assert_eq!(record.kind, "metadata");
        assert_eq!(record.text, "你是谁？");
        assert!(record.turn.is_none() && record.tool.is_none() && record.usage.is_none());
    }

    #[test]
    fn out_of_order_timestamps_keep_the_earliest_start() {
        let lines = [TRANSCRIPT[3], TRANSCRIPT[0], TRANSCRIPT[1]];
        let mut session = TraceSession {
            path: "C:/Users/x/.claude/transcripts/ses_late.jsonl".into(),
            ..Default::default()
        };
        for line in lines {
            describe(&value(line), &mut session);
        }
        assert_eq!(
            session.started_at,
            parser::timestamp(&value(TRANSCRIPT[0])["timestamp"])
        );
        for (record, line) in records(&lines).iter().zip(lines) {
            assert_eq!(
                record.timestamp,
                parser::timestamp(&value(line)["timestamp"])
            );
        }
    }

    #[test]
    fn malformed_and_incomplete_lines_are_tolerated() {
        let mut session = TraceSession::default();
        for raw in [
            json!({}),
            json!({"type": "summary"}),
            json!("not an object"),
            json!([]),
        ] {
            assert!(!describe(&raw, &mut session));
            assert_eq!(
                normalize(&raw, 1, &mut ParserState::default()).kind,
                "unknown"
            );
        }
        assert!(session.native_id.is_empty());
        let parsed = records(&[r#"{"type":"user","content":"没有时间戳"}"#]);
        assert_eq!(parsed[0].kind, "user");
        assert!(parsed[0].timestamp.is_none());
    }

    #[test]
    fn transcripts_without_assistant_text_count_only_user_messages() {
        let parsed = records(&TRANSCRIPT);
        assert_eq!(
            parsed.iter().filter(|record| record.kind == "user").count(),
            2
        );
        assert_eq!(
            parsed
                .iter()
                .filter(|record| record.kind == "assistant")
                .count(),
            0
        );
        assert!(parsed
            .iter()
            .all(|record| record.usage.is_none() && record.model.is_none()));
    }
}

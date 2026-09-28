use super::{string, Record};
use crate::agent_trace::{dto::*, parser};
use serde_json::{json, Value};

pub fn describe(raw: &Value, session: &mut TraceSession) -> bool {
    let typ = raw["type"].as_str().unwrap_or_default();
    let recognized = raw["sessionId"].is_string()
        && [
            "message",
            "reasoning",
            "function_call",
            "function_call_result",
            "ai-title",
        ]
        .contains(&typ);
    if let Some(id) = raw["sessionId"].as_str() {
        session.native_id = id.into();
    }
    if let Some(cwd) = raw["cwd"].as_str() {
        session.project = cwd.into();
    }
    if let Some(model) = raw["providerData"]["model"].as_str() {
        session.model = model.into();
    }
    if session.started_at.is_none() {
        session.started_at = parser::timestamp(&raw["timestamp"]);
    }
    if typ == "ai-title" {
        session.title = parser::short(&string(&raw["aiTitle"]), 160);
    }
    // parentId is a MESSAGE link, never a parent session.
    if let Some(parent) = raw["parentSessionId"].as_str() {
        session.parent_id = Some(parent.into());
    }
    recognized
}

pub fn normalize(raw: &Value, line: u64) -> Record {
    let typ = raw["type"].as_str().unwrap_or_default();
    let mut record = Record {
        kind: "unknown",
        timestamp: parser::timestamp(&raw["timestamp"]),
        model: raw["providerData"]["model"].as_str().map(str::to_owned),
        text: raw.to_string(),
        ..Default::default()
    };
    match typ {
        "message" => {
            record.kind = match raw["role"].as_str() {
                Some("user") => "user",
                Some("assistant") => "assistant",
                Some("system") => "system",
                _ => "unknown",
            };
            record.text = parser::text(&raw["content"]);
            if record.kind == "user" {
                record.turn = Some(format!(
                    "derived-{}",
                    raw["id"].as_str().unwrap_or(&line.to_string())
                ));
            }
        }
        "reasoning" => {
            record.kind = "reasoning";
            record.text = parser::text(&raw["rawContent"]);
            if record.text.is_empty() {
                record.text = parser::text(&raw["content"]);
            }
        }
        "function_call" | "function_call_result" => {
            let completed = typ == "function_call_result";
            record.kind = if completed { "tool_result" } else { "tool" };
            record.tool = Some((
                json!({"call_id":raw["callId"],"name":raw["name"],"arguments":raw["arguments"],"output":parser::text(&raw["output"]),"status":raw["status"],"is_error":raw["isError"]}),
                completed,
            ));
        }
        "ai-title" | "file-history-snapshot" | "summary" => {
            record.kind = "metadata";
        }
        "error" => {
            record.kind = "error";
            record.text = parser::text(raw);
        }
        _ => {}
    }
    let p = &raw["providerData"];
    let usage = &p["usage"];
    let fallback = &raw["message"]["usage"];
    let tokens = if usage["inputTokens"].is_u64() || usage["outputTokens"].is_u64() {
        Some(TraceTokens {
            input: usage["inputTokens"].as_u64().unwrap_or(0),
            output: usage["outputTokens"].as_u64().unwrap_or(0),
            cached: usage["inputTokensDetails"][0]["cached_tokens"]
                .as_u64()
                .unwrap_or(0),
            reasoning: usage["outputTokensDetails"][0]["reasoning_tokens"]
                .as_u64()
                .unwrap_or(0),
            cache_write: usage["inputTokensDetails"][0]["cache_creation_input_tokens"]
                .as_u64()
                .unwrap_or(0),
        })
    } else if fallback["input_tokens"].is_u64() || fallback["output_tokens"].is_u64() {
        Some(TraceTokens::from_value(fallback))
    } else {
        None
    };
    if let Some(tokens) = tokens {
        // conversationRequestId spans an entire user turn; messageId identifies one model call.
        let key = p["messageId"]
            .as_str()
            .or_else(|| raw["id"].as_str())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("line-{line}"));
        record.usage = Some((key, tokens));
    }
    record
}

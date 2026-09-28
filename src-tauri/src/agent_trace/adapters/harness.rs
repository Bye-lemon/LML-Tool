use super::{string, Record};
use crate::agent_trace::{
    dto::*,
    parser::{self, ParserState},
};
use serde_json::{json, Value};

pub fn describe(raw: &Value, session: &mut TraceSession) -> bool {
    let data = &raw["data"];
    match raw["type"].as_str().unwrap_or_default() {
        "session" => {
            session.native_id = string(&raw["id"]);
            session.project = string(&raw["cwd"]);
            session.started_at = parser::timestamp(&raw["createdAt"]);
            session.parent_id = raw["parentSession"].as_str().map(str::to_owned);
            session.agent_name = raw["agentPreset"].as_str().map(str::to_owned);
            // Header recognition is independent of version-specific optional events.
            return raw["id"].is_string() && raw["version"].is_number();
        }
        "session/title" => session.title = parser::short(&string(&data["title"]), 160),
        "request/context" => {
            session.model = string(&data["model"]);
            session.provider = string(&data["provider"]);
        }
        "subagent/descriptor" => {
            session.agent_name = data["label"].as_str().map(str::to_owned);
        }
        _ => {}
    }
    false
}

pub fn normalize(raw: &Value, state: &mut ParserState) -> Record {
    let typ = raw["type"].as_str().unwrap_or_default();
    let data = &raw["data"];
    let mut record = Record {
        kind: "unknown",
        timestamp: parser::timestamp(&raw["time"])
            .or_else(|| parser::timestamp(&raw["time0"]))
            .or_else(|| parser::timestamp(&raw["createdAt"])),
        text: raw.to_string(),
        ..Default::default()
    };
    match typ {
        "session" => {
            record.kind = "metadata";
            state.inherited = raw["parentSession"].is_string();
        }
        "session/end-seed" => {
            record.kind = "metadata";
            state.inherited = false;
            state.turn.clear();
        }
        "turn/start" | "turn/end" => {
            record.kind = "lifecycle";
            record.turn = Some(format!("turn-{}", data["turn"]));
            record.turn_status = Some(if typ == "turn/start" {
                "running"
            } else {
                match data["reason"]["kind"].as_str() {
                    Some("completed") => "completed",
                    Some("cancelled" | "aborted" | "interrupted") => "aborted",
                    Some("error" | "failed") => "failed",
                    _ => "unknown",
                }
            });
            record.text = if typ == "turn/start" {
                "开始执行".into()
            } else {
                format!("执行结束：{}（不代表任务验收通过）", data["reason"])
            };
        }
        "request/context" => {
            record.kind = "context";
            record.model = data["model"].as_str().map(str::to_owned);
            record.provider = data["provider"].as_str().map(str::to_owned);
            record.context_window = data["contextWindow"].as_u64();
        }
        "request/header" => {
            record.kind = "context";
            record.model = data["header"]["config"]["model"]
                .as_str()
                .map(str::to_owned);
            record.provider = data["header"]["config"]["provider"]
                .as_str()
                .map(str::to_owned);
        }
        "user/message" | "system/message" => {
            record.kind = if typ == "user/message" {
                "user"
            } else {
                "system"
            };
            record.text = parser::text(data);
        }
        "assistant/message" | "assistant/attempt" => {
            record.kind = if typ == "assistant/message" {
                "assistant"
            } else {
                "error"
            };
            record.text = parser::text(&data["message"]);
            record.model = data["message"]["source"]["model"]
                .as_str()
                .map(str::to_owned);
            record.provider = data["message"]["source"]["provider"]
                .as_str()
                .map(str::to_owned);
            record.usage = usage(data, &data["usage"]);
        }
        "tool/call" => {
            record.kind = "tool";
            record.tool = Some((
                json!({"call_id":data["callId"],"name":data["name"],"arguments":data["arguments"]}),
                false,
            ));
        }
        "tool/result" => {
            record.kind = "tool_result";
            let block = &data["message"]["content"][0];
            record.tool = Some((
                json!({"call_id":block["toolCallId"].as_str().or_else(|| data["message"]["source"]["callId"].as_str()),"output":parser::text(&block["content"]),"isError":block["isError"].as_bool().unwrap_or(false) || !data["error"].is_null()}),
                true,
            ));
        }
        "compaction" | "session/compact" | "context/compacted" => {
            record.kind = "compaction";
        }
        // Stream fragments are retained for evidence but not counted twice.
        "assistant/chunk" if data["chunk"]["type"] == "usage" => {
            record.kind = "usage";
            record.usage = usage(data, &data["chunk"]["usage"]);
        }
        "assistant/chunk" | "text-chunks" | "reasoning-chunks" | "tool-call-chunks" => {
            record.kind = "metadata";
            record.duplicate = true;
        }
        "step/start"
        | "step/end"
        | "session/title"
        | "subagent/descriptor"
        | "sandbox/mode"
        | "approval/policy"
        | "permission/preset"
        | "agent/inbox/spliced" => {
            record.kind = "metadata";
        }
        _ => {}
    }
    if state.inherited && typ != "session" {
        record.duplicate = true;
        record.turn = None;
        record.model = None;
        record.provider = None;
        record.context_window = None;
    }
    record
}

fn usage(data: &Value, usage: &Value) -> Option<(String, TraceTokens)> {
    if !usage["inputTokens"].is_u64() && !usage["outputTokens"].is_u64() {
        return None;
    }
    let cached = usage["cacheReadTokens"].as_u64().unwrap_or(0);
    let cache_write = usage["cacheWriteTokens"].as_u64().unwrap_or(0);
    // DSH counts uncached input, cache read and cache write as disjoint buckets.
    // The shared DTO counts ALL input, with cache buckets as subsets.
    Some((
        format!("step-{}-{}-{}", data["turn"], data["step"], data["attempt"]),
        TraceTokens {
            input: usage["inputTokens"]
                .as_u64()
                .unwrap_or(0)
                .saturating_add(cached)
                .saturating_add(cache_write),
            output: usage["outputTokens"].as_u64().unwrap_or(0),
            cached,
            cache_write,
            reasoning: usage["reasoningTokens"].as_u64().unwrap_or(0),
        },
    ))
}

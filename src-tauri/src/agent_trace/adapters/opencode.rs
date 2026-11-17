//! OpenCode sessions: normalized into a per-session JSONL snapshot before indexing.
//! 空实现：先固定契约，归一化规则由后续节点填充。

use crate::agent_trace::{dto::TraceSession, parser::ParserState};
use serde_json::Value;

use super::Record;

pub fn describe(_raw: &Value, _session: &mut TraceSession) -> bool {
    false
}

pub fn normalize(_raw: &Value, _line: u64, _state: &mut ParserState) -> Record {
    Record::default()
}

//! Evidence-first diagnostics shared by all application adapters.
use super::{analysis, dto::*, parser, store};
use rusqlite::{params, Connection};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_RECORDS: usize = 20_000;
pub fn records<T: DeserializeOwned>(
    db: &Connection,
    table: &str,
    id: &str,
    turn: Option<&str>,
) -> Result<(Vec<T>, u64), String> {
    if !["events", "tools"].contains(&table) {
        return Err("无效记录类型".into());
    }
    let filter = if table == "events" {
        " AND duplicate=0"
    } else {
        ""
    };
    let clause = format!("session=?1 AND (?2='' OR turn=?2){filter}");
    let total = db
        .query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE {clause}"),
            params![id, turn.unwrap_or("")],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let mut stmt = db
        .prepare(&format!(
            "SELECT data FROM {table} WHERE {clause} ORDER BY line LIMIT {MAX_RECORDS}"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![id, turn.unwrap_or("")], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let items = rows
        .map(|r| serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    Ok((items, total))
}

pub fn evidence_id(session: &str, line: u64) -> String {
    format!("{session}:L{line}")
}
fn finding(
    id: &str,
    category: &str,
    title: &str,
    detail: String,
    confidence: &str,
    lines: Vec<u64>,
) -> TraceReviewFinding {
    TraceReviewFinding {
        category: category.into(),
        title: title.into(),
        detail,
        confidence: confidence.into(),
        evidence_ids: lines.into_iter().map(|l| evidence_id(id, l)).collect(),
        ..Default::default()
    }
}

/// Only applied to an explicitly failed tool/error event, never arbitrary conversation.
pub fn error_category(text: &str) -> &'static str {
    let t = text.to_lowercase();
    for (label, needles) in [
        (
            "权限拒绝",
            vec![
                "permission denied",
                "access is denied",
                "unauthorized",
                "forbidden",
                "拒绝访问",
                "审批拒绝",
            ],
        ),
        ("限流", vec!["rate limit", "too many requests", "http 429"]),
        (
            "网络或超时",
            vec![
                "timed out",
                "timeout",
                "connection refused",
                "connection reset",
                "dns",
                "超时",
            ],
        ),
        (
            "命令不可用",
            vec![
                "command not found",
                "not recognized as",
                "无法将",
                "无法识别",
            ],
        ),
        (
            "路径不存在",
            vec![
                "no such file",
                "cannot find path",
                "path does not exist",
                "找不到路径",
                "系统找不到指定的文件",
            ],
        ),
        (
            "参数或格式错误",
            vec![
                "invalid argument",
                "validation error",
                "schema",
                "unexpected argument",
                "invalid json",
                "参数无效",
            ],
        ),
        (
            "验证失败",
            vec![
                "test failed",
                "tests failed",
                "error ts",
                "failed to compile",
                "test result: failed",
            ],
        ),
    ] {
        if needles.iter().any(|n| t.contains(n)) {
            return label;
        }
    }
    "未分类错误"
}

fn scalar(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(parser::short(s, 256)),
        Value::Number(_) | Value::Bool(_) => Some(v.to_string()),
        _ => None,
    }
}

/// Preserve application-specific semantics without pretending message links are agent links.
pub fn native(raw: &Value, line: u64, application: &str) -> TraceReviewNative {
    let data = if application == "codex" {
        &raw["payload"]
    } else if matches!(application, "deepseek-harness" | "dsh") {
        &raw["data"]
    } else {
        raw
    };
    let mut detail = serde_json::Map::new();
    for key in [
        "reason",
        "config",
        "policy",
        "mode",
        "preset",
        "label",
        "agentPreset",
        "sandbox_policy",
        "approval_policy",
        "reasoning_effort",
        "permissions",
        "status",
        "summary",
        "parentSession",
        "parentSessionId",
    ] {
        if let Some(v) = data.get(key).or_else(|| raw.get(key)) {
            detail.insert(key.into(), v.clone());
        }
    }
    let typ = raw["type"].as_str().unwrap_or("");
    let native_detail = if [
        "request/header",
        "request/context",
        "sandbox/mode",
        "approval/policy",
        "permission/preset",
        "agent/inbox/spliced",
        "subagent/descriptor",
        "step/start",
        "step/end",
        "turn_context",
        "summary",
        "file-history-snapshot",
    ]
    .contains(&typ)
    {
        data.to_string()
    } else {
        Value::Object(detail).to_string()
    };
    let mut detail = parser::short(&native_detail, 2000);
    if native_detail.chars().count() > 2000 {
        detail.push_str(" [字段预览截断，完整内容见原始证据]");
    }
    TraceReviewNative {
        line,
        turn_id: String::new(),
        timestamp: None,
        event_type: scalar(&raw["type"]).unwrap_or_default(),
        step: scalar(&data["step"]),
        attempt: scalar(&data["attempt"]),
        request_id: scalar(&raw["conversationRequestId"])
            .or_else(|| scalar(&raw["providerData"]["conversationRequestId"]))
            .or_else(|| scalar(&data["requestId"])),
        message_id: scalar(&raw["providerData"]["messageId"]).or_else(|| scalar(&raw["id"])),
        parent_message_id: if application == "workbuddy" {
            scalar(&raw["parentId"])
        } else {
            None
        },
        detail,
    }
}

pub fn build(db: &Connection, request: &TraceReviewRequest) -> Result<TraceReviewRules, String> {
    let id = &request.session_id;
    let a = analysis::analyze(db, id, request.turn_id.as_deref())?;
    let (events, event_count) =
        records::<TraceEvent>(db, "events", id, request.turn_id.as_deref())?;
    let (tools, tool_count) = records::<TraceTool>(db, "tools", id, request.turn_id.as_deref())?;
    let mut out = TraceReviewRules {
        revision: a.revision,
        event_count,
        tool_count,
        ..Default::default()
    };
    if event_count > events.len() as u64 || tool_count > tools.len() as u64 {
        out.warnings.push(format!(
            "规则扫描最多 {MAX_RECORDS} 条事件及工具，当前结果未覆盖完整范围。"
        ));
    }
    out.warnings.extend(a.diagnostics.warnings);
    let truncated = tools.iter().filter(|t| t.truncated).count();
    if truncated > 0 {
        out.warnings.push(format!("{truncated} 次工具参数或结果的索引预览被截断；文本分类和验证识别可能不完整，可打开原始证据。"));
    }
    out.availability = vec![
        format!(
            "工具结果：{} / {} 已配对",
            tools.iter().filter(|t| t.result_line.is_some()).count(),
            tool_count
        ),
        format!(
            "时间戳：{} / {} 已记录",
            events.iter().filter(|e| e.timestamp.is_some()).count(),
            event_count
        ),
        format!(
            "用量：{} 条；上下文压缩：{} 次",
            a.summary.usage_points, a.summary.compactions
        ),
        format!(
            "解析缺口：{} 未知事件、{} 损坏行、{} 超大行",
            a.diagnostics.unknown_events,
            a.diagnostics.malformed_lines,
            a.diagnostics.oversized_lines
        ),
    ];
    out.availability.push(match a.session.application.as_str() {
        "workbuddy" => "WorkBuddy：Turn 按用户消息推导；parentId 仅为消息关联；summary 不自动等于上下文压缩。",
        "deepseek-harness" => "AI4SE：显式 Turn；step/attempt 单独保留；继承种子与重复流片段不计入当前活动。",
        "dsh" => "DSH：显式 Turn；step/attempt 单独保留；继承种子与重复流片段不计入当前活动。",
        _ => "Codex：保留 turn_context、压缩与显式 agent 调用；没有记录的隐藏推理不可恢复。",
    }.into());
    let mut errors: BTreeMap<&str, Vec<u64>> = BTreeMap::new();
    for t in tools.iter().filter(|t| t.status == "failed") {
        errors
            .entry(error_category(&t.result))
            .or_default()
            .push(t.result_line.unwrap_or(t.call_line));
    }
    for e in events
        .iter()
        .filter(|e| e.kind == "error" && e.event_type != "assistant/attempt")
    {
        errors
            .entry(error_category(&e.text))
            .or_default()
            .push(e.line);
    }
    for (kind, mut lines) in errors {
        lines.sort_unstable();
        lines.dedup();
        out.findings.push(finding(
            id,
            "error",
            kind,
            format!(
                "{} 条明确失败记录；分类基于已记录错误文本，工具失败与错误事件可能描述同一故障。",
                lines.len()
            ),
            "heuristic",
            lines,
        ));
    }
    let mut chains: BTreeMap<String, Vec<&TraceTool>> = BTreeMap::new();
    let mut roots: BTreeMap<String, String> = BTreeMap::new();
    for t in &tools {
        if let Some(previous) = &t.retry_of {
            let root = roots
                .get(previous)
                .cloned()
                .unwrap_or_else(|| previous.clone());
            roots.insert(t.id.clone(), root.clone());
            chains.entry(root).or_default().push(t);
        }
    }
    for (root, chain) in chains {
        let first = tools.iter().find(|t| t.id == root);
        let last = chain.last().unwrap();
        let elapsed = first
            .and_then(|t| t.started_at)
            .zip(last.ended_at)
            .filter(|(s, e)| e >= s)
            .map(|(s, e)| format!("；跨度 {} ms", e - s))
            .unwrap_or_default();
        let mut lines: Vec<u64> = first.into_iter().map(|t| t.call_line).collect();
        lines.extend(chain.iter().map(|t| t.call_line));
        if let Some(line) = last.result_line {
            lines.push(line);
        }
        out.findings.push(finding(
            id,
            "recovery",
            if last.status == "success" {
                "同参数重试后恢复"
            } else {
                "重试链尚未观察到恢复"
            },
            format!(
                "{} 次后续尝试{elapsed}。成功仅指工具结果，不代表任务完成。",
                chain.len()
            ),
            "exact",
            lines,
        ));
    }
    let turns: BTreeSet<_> = tools.iter().map(|t| t.turn_id.as_str()).collect();
    for turn in turns {
        let current: Vec<_> = tools.iter().filter(|t| t.turn_id == turn).collect();
        let validations: Vec<_> = current.iter().filter(|t| t.validation.is_some()).collect();
        if !validations.is_empty() {
            out.findings.push(finding(
                id,
                "verification",
                "验证活动",
                format!(
                    "{} 次可识别验证，{} 次成功、{} 次失败；测试范围以命令和结果为准。",
                    validations.len(),
                    validations.iter().filter(|t| t.status == "success").count(),
                    validations.iter().filter(|t| t.status == "failed").count()
                ),
                "exact",
                validations
                    .iter()
                    .map(|t| t.result_line.unwrap_or(t.call_line))
                    .collect(),
            ));
        }
        if let Some(edit) = current.iter().rev().find(|t| {
            t.category == "write"
                || ["apply_patch", "edit_file", "write_file"]
                    .iter()
                    .any(|n| t.name.ends_with(n))
        }) {
            if !validations.iter().any(|t| t.call_line > edit.call_line) {
                out.findings.push(finding(id,"verification","最后一次可识别修改后未观察到验证", "当前范围没有后续验证命令；不能据此认定修改错误，也可能使用了未识别的验证方式。".into(),"heuristic",vec![edit.call_line]));
            }
        }
    }
    let repeated: Vec<_> = tools
        .iter()
        .filter(|t| t.repeated && t.retry_of.is_none())
        .collect();
    for (label, polling) in [("重复等待或轮询", true), ("重复读取或执行", false)] {
        let lines: Vec<_> = repeated
            .iter()
            .filter(|t| {
                let n = t.name.to_lowercase();
                (n.contains("wait") || n.contains("poll") || n.contains("sleep")) == polling
            })
            .map(|t| t.call_line)
            .collect();
        if !lines.is_empty() {
            out.findings.push(finding(
                id,
                "repetition",
                label,
                format!("{} 次同参数重复调用；未将其判定为无效工作。", lines.len()),
                "heuristic",
                lines,
            ));
        }
    }
    for (i, e) in events
        .iter()
        .enumerate()
        .filter(|(_, e)| e.kind == "compaction")
    {
        let mut lines = vec![e.line];
        if let Some(user) = events[..i].iter().rev().find(|e| e.kind == "user") {
            lines.insert(0, user.line);
        }
        lines.extend(
            events[i + 1..]
                .iter()
                .filter(|e| ["user", "assistant", "tool"].contains(&e.kind.as_str()))
                .take(3)
                .map(|e| e.line),
        );
        out.findings.push(finding(
            id,
            "context",
            "压缩前后检查点",
            "保留压缩前最近用户目标与后续行为，可交给 LLM 检查约束保持；时序关联不证明信息遗失。"
                .into(),
            "exact",
            lines,
        ));
    }
    // Read authoritative native records, not their possibly truncated index previews.
    let mut candidates = events
        .iter()
        .filter(|e| {
            e.kind == "context"
                || e.kind == "compaction"
                || (e.kind == "metadata" && !e.event_type.contains("chunk"))
                || (matches!(a.session.application.as_str(), "deepseek-harness" | "dsh")
                    && ["assistant/message", "assistant/attempt"].contains(&e.event_type.as_str()))
                || a.session.application == "workbuddy"
        })
        .peekable();
    let mut unreadable = 0;
    for e in candidates.by_ref().take(256) {
        match store::evidence(db, id, e.line, 0) {
            Ok(raw) if !raw.truncated => {
                if let Ok(raw) = serde_json::from_str::<Value>(&raw.text) {
                    let mut item = native(&raw, e.line, &a.session.application);
                    item.turn_id = e.turn_id.clone();
                    item.timestamp = e.timestamp;
                    out.native.push(item);
                }
            }
            _ => unreadable += 1,
        }
    }
    if candidates.peek().is_some() {
        out.warnings
            .push("原生语义明细展示前 256 条候选；完整原文仍可从原始事件查看。".into());
    }
    if unreadable > 0 {
        out.warnings.push(format!(
            "{unreadable} 条原生记录无法完整读取，未推断其字段。"
        ));
    }
    let mut attempts: BTreeMap<(String, String), Vec<&TraceReviewNative>> = BTreeMap::new();
    for n in &out.native {
        if let Some(step) = &n.step {
            let turn = events
                .iter()
                .find(|e| e.line == n.line)
                .map(|e| e.turn_id.clone())
                .unwrap_or_default();
            attempts.entry((turn, step.clone())).or_default().push(n);
        }
    }
    for ((turn, step), items) in attempts {
        let unique: BTreeSet<_> = items.iter().filter_map(|n| n.attempt.as_ref()).collect();
        out.steps.push(TraceReviewStep {
            turn_id: turn,
            step: step.clone(),
            attempts: unique.iter().map(|s| (*s).clone()).collect(),
            started_at: items
                .iter()
                .filter(|n| n.event_type == "step/start")
                .filter_map(|n| n.timestamp)
                .min(),
            ended_at: items
                .iter()
                .filter(|n| n.event_type == "step/end")
                .filter_map(|n| n.timestamp)
                .max(),
            lines: items.iter().map(|n| n.line).collect(),
        });
        if unique.len() > 1 {
            out.findings.push(finding(
                id,
                "attempt",
                "同一步骤记录了多次尝试",
                format!(
                    "Step {step}：{} 个不同 attempt；编号变化不单独证明重试原因。",
                    unique.len()
                ),
                "exact",
                items.iter().map(|n| n.line).collect(),
            ));
        }
    }
    let existing = super::insights::build(
        db,
        &TracePageRequest {
            session_id: id.clone(),
            turn_id: request.turn_id.clone(),
            limit: 500,
            ..Default::default()
        },
    )?;
    for f in existing
        .findings
        .into_iter()
        .filter(|f| ["adaptive", "loop", "large_output", "outlier"].contains(&f.kind.as_str()))
    {
        let category = if f.kind == "adaptive" {
            "recovery"
        } else if f.kind == "loop" {
            "repetition"
        } else {
            "resource"
        };
        out.findings.push(finding(
            id,
            category,
            &f.title,
            f.detail,
            &f.confidence,
            f.lines,
        ));
    }
    // Keep UI and IPC bounded, independently of the scan limit.
    if out.findings.len() > 500 {
        out.warnings
            .push("发现项超过 500 条，展示前 500 条。".into());
        out.findings.truncate(500);
    }
    for f in &mut out.findings {
        if f.evidence_ids.len() > 64 {
            f.detail.push_str(" 证据定位保留前 64 条。");
            f.evidence_ids.truncate(64);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_message_links_are_not_session_links() {
        let n = native(
            &serde_json::json!({"type":"message","parentId":"message-1","providerData":{"messageId":"response-2"},"conversationRequestId":"request-1"}),
            9,
            "workbuddy",
        );
        assert_eq!(n.parent_message_id.as_deref(), Some("message-1"));
        assert_eq!(n.message_id.as_deref(), Some("response-2"));
        assert_eq!(n.request_id.as_deref(), Some("request-1"));
    }
    #[test]
    fn harness_attempt_keeps_native_numbers() {
        let n = native(
            &serde_json::json!({"type":"assistant/attempt","data":{"step":3,"attempt":2,"reason":{"kind":"failed"}}}),
            4,
            "deepseek-harness",
        );
        assert_eq!(n.step.as_deref(), Some("3"));
        assert_eq!(n.attempt.as_deref(), Some("2"));
        assert!(n.detail.contains("failed"));
    }
    #[test]
    fn errors_are_classified_conservatively() {
        assert_eq!(error_category("Access is denied"), "权限拒绝");
        assert_eq!(error_category("Something happened"), "未分类错误");
    }
}

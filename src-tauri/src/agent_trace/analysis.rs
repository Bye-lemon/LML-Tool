use super::{adapters, dto::*, parser::PARSER_VERSION, store};
use rusqlite::{params, Connection};
use std::collections::BTreeMap;

fn duration(start: Option<i64>, end: Option<i64>) -> u64 {
    start
        .zip(end)
        .map(|(a, b)| b.saturating_sub(a).max(0) as u64)
        .unwrap_or(0)
}
fn union_ms(mut intervals: Vec<(i64, i64)>) -> u64 {
    intervals.sort_unstable();
    let mut merged: Option<(i64, i64)> = None;
    let mut total = 0u64;
    for (start, end) in intervals {
        if end < start {
            continue;
        }
        match merged {
            Some((a, b)) if start <= b => merged = Some((a, b.max(end))),
            Some((a, b)) => {
                total += duration(Some(a), Some(b));
                merged = Some((start, end))
            }
            None => merged = Some((start, end)),
        }
    }
    if let Some((a, b)) = merged {
        total += duration(Some(a), Some(b))
    }
    total
}
pub fn analyze(db: &Connection, id: &str, turn_id: Option<&str>) -> Result<TraceAnalysis, String> {
    let mut session = store::session(db, id)?;
    let state = store::checkpoint(db, id)?;
    let turn_id = turn_id.unwrap_or("");
    session.size_bytes = state.file_size;
    session.modified_at = state.modified;
    let mut stmt = db
        .prepare("SELECT data FROM turns WHERE session=?1 ORDER BY line")
        .map_err(|e| e.to_string())?;
    let turns = stmt
        .query_map([id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .map(|r| {
            r.map_err(|e| e.to_string())
                .and_then(|s| serde_json::from_str::<TraceTurn>(&s).map_err(|e| e.to_string()))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if !turn_id.is_empty() && !turns.iter().any(|t| t.id == turn_id) {
        return Err("找不到对应 Turn，请刷新会话".into());
    }
    let mut summary = TraceSummary::default();
    let mut stmt=db.prepare("SELECT kind,COUNT(*),MIN(ts),MAX(ts) FROM events WHERE session=?1 AND (?2='' OR turn=?2) AND duplicate=0 GROUP BY kind").map_err(|e|e.to_string())?;
    for row in stmt
        .query_map(params![id, turn_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u64>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get::<_, Option<i64>>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?
    {
        let (kind, count, start, end) = row.map_err(|e| e.to_string())?;
        summary.event_count += count;
        if ["user", "assistant"].contains(&kind.as_str()) {
            summary.message_count += count
        }
        if kind == "compaction" {
            summary.compactions += count
        }
        if kind == "error" {
            summary.error_events += count
        }
        if let Some(s) = start {
            summary.started_at = Some(summary.started_at.map_or(s, |v| v.min(s)))
        }
        if let Some(e) = end {
            summary.ended_at = Some(summary.ended_at.map_or(e, |v| v.max(e)))
        }
    }
    let active = turns
        .iter()
        .enumerate()
        .filter(|(_, t)| turn_id.is_empty() || t.id == turn_id)
        .filter_map(|(i, t)| {
            t.started_at.zip(
                t.ended_at
                    .or_else(|| turns.get(i + 1).and_then(|n| n.started_at))
                    .or(summary.ended_at),
            )
        })
        .collect();
    summary.active_ms = union_ms(active);
    let mut groups: BTreeMap<String, TraceToolGroup> = BTreeMap::new();
    let mut intervals = Vec::new();
    let mut stmt = db
        .prepare("SELECT data FROM tools WHERE session=?1 AND (?2='' OR turn=?2) ORDER BY line")
        .map_err(|e| e.to_string())?;
    for row in stmt
        .query_map(params![id, turn_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
    {
        let tool: TraceTool =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        summary.tool_count += 1;
        summary.failed_tools += u64::from(tool.status == "failed");
        summary.pending_tools += u64::from(tool.result_line.is_none());
        summary.repeated_tools += u64::from(tool.repeated);
        summary.retries += u64::from(tool.retry_of.is_some());
        summary.recovered_retries += u64::from(tool.retry_of.is_some() && tool.status == "success");
        let elapsed = duration(tool.started_at, tool.ended_at);
        summary.tool_sum_ms += elapsed;
        if let Some(pair) = tool.started_at.zip(tool.ended_at) {
            intervals.push(pair)
        }
        let g = groups.entry(tool.name.clone()).or_insert(TraceToolGroup {
            name: tool.name.clone(),
            ..Default::default()
        });
        g.count += 1;
        g.failed += u64::from(tool.status == "failed");
        g.duration_ms += elapsed;
    }
    summary.tool_wall_ms = union_ms(intervals);
    summary.tool_groups = groups.into_values().collect();
    summary
        .tool_groups
        .sort_by_key(|a| std::cmp::Reverse(a.count));
    let mut models: BTreeMap<String, TraceModelUsage> = BTreeMap::new();
    let mut pricing_buckets: BTreeMap<String, BTreeMap<Option<u64>, TraceTokens>> = BTreeMap::new();
    let mut stmt = db
        .prepare("SELECT data FROM usage WHERE session=?1 AND (?2='' OR turn=?2) ORDER BY line")
        .map_err(|e| e.to_string())?;
    for row in stmt
        .query_map(params![id, turn_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
    {
        let point: TraceUsage =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        summary.tokens.add(&point.tokens);
        summary.usage_points += 1;
        if let Some((n, w)) = point
            .context_tokens
            .zip(point.context_window)
            .filter(|(_, w)| *w > 0)
        {
            let ratio = n as f64 / w as f64;
            summary.peak_context_ratio =
                Some(summary.peak_context_ratio.map_or(ratio, |r| r.max(ratio)));
        }
        let band = match point.context_tokens {
            Some(n) if n > 272_000 => "long",
            Some(_) => "short",
            None => "unknown",
        };
        let key = format!(
            "{}\0{}\0{}\0{}",
            point.provider, point.model, point.service_tier, band
        );
        pricing_buckets
            .entry(key.clone())
            .or_default()
            .entry(point.context_tokens)
            .or_default()
            .add(&point.tokens);
        let model = models.entry(key).or_insert(TraceModelUsage {
            model: point.model,
            provider: point.provider,
            service_tier: point.service_tier,
            context_band: band.into(),
            context_known: true,
            ..Default::default()
        });
        model.tokens.add(&point.tokens);
        model.points += 1;
        model.context_known &= point.context_tokens.is_some();
        if let Some(n) = point.context_tokens {
            model.max_context_tokens = Some(model.max_context_tokens.map_or(n, |v| v.max(n)));
        }
    }
    summary.models = models
        .into_iter()
        .map(|(key, mut model)| {
            model.pricing_buckets = pricing_buckets
                .remove(&key)
                .unwrap_or_default()
                .into_iter()
                .map(|(context_tokens, tokens)| TracePricingBucket {
                    context_tokens,
                    tokens,
                })
                .collect();
            model
        })
        .collect();
    for model in &mut summary.models {
        model.session_long_context=db.query_row("SELECT EXISTS(SELECT 1 FROM usage WHERE session=?1 AND json_extract(data,'$.model')=?2 AND json_extract(data,'$.provider')=?3 AND json_extract(data,'$.contextTokens')>272000)",params![id,model.model,model.provider],|r|r.get(0)).map_err(|e|e.to_string())?;
    }
    // Logged first assistant/reasoning message is not the API's first token.
    if !turn_id.is_empty() {
        let first:Option<i64>=db.query_row("SELECT MIN(ts) FROM events WHERE session=?1 AND turn=?2 AND duplicate=0 AND kind IN ('assistant','reasoning')",params![id,turn_id],|r|r.get(0)).map_err(|e|e.to_string())?;
        summary.first_response_ms = summary
            .started_at
            .zip(first)
            .map(|(s, e)| e.saturating_sub(s).max(0) as u64);
    }
    let mut diagnostics = state.diagnostics;
    diagnostics.warnings = Vec::new();
    if session.application == "workbuddy" {
        diagnostics.warnings.push(
            "WorkBuddy Turn 按用户消息推导；消息完成不等于任务完成，未记录的执行终态保持未知"
                .into(),
        );
    }
    if matches!(session.application.as_str(), "deepseek-harness" | "dsh") {
        diagnostics.warnings.push("AI4SE / DSH 的流式片段与继承种子历史保留为证据，不重复累计消息、工具与用量；未知扩展事件不推断含义".into());
    }
    if diagnostics.pending_bytes > 0 {
        diagnostics
            .warnings
            .push("文件末尾记录尚未完整，或扫描期间仍有追加；这些字节等待下次刷新".into());
    }
    if diagnostics.unattributed_usage > 0 {
        diagnostics
            .warnings
            .push("部分累计用量缺少逐次记录，仅纳入全会话总量，未归给某个 Turn 或模型".into());
    }
    if summary.pending_tools > 0 {
        diagnostics
            .warnings
            .push("有工具调用尚无结果；日志不完整、仍在执行或中断均可能造成此情况".into());
    }
    if summary.usage_points == 0 {
        diagnostics
            .warnings
            .push(if adapters::records_usage(&session.application) {
                "当前范围没有可用 Token 记录；用量及费用未知".into()
            } else {
                format!(
                    "{} 的会话日志不含 Token 与费用字段；用量与成本保持未知",
                    adapters::label(&session.application)
                )
            });
    }
    if diagnostics.malformed_lines + diagnostics.oversized_lines > 0 {
        diagnostics
            .warnings
            .push("存在无法归一化的日志行，统计可能不完整；可在原始事件中定位".into());
    }
    Ok(TraceAnalysis {
        session,
        turns,
        summary,
        diagnostics,
        revision: format!("{}:{}:{}", PARSER_VERSION, state.offset, state.modified),
        parser_version: PARSER_VERSION,
    })
}

use super::{dto::*, insights, store};
use rusqlite::{params, Connection};

pub fn query(db: &Connection, request: &TraceExplorerRequest) -> Result<TraceExplorer, String> {
    query_bounded(db, request, 1000)
}

pub(super) fn query_bounded(
    db: &Connection,
    request: &TraceExplorerRequest,
    limit: u64,
) -> Result<TraceExplorer, String> {
    store::session(db, &request.session_id)?;
    let id = &request.session_id;
    let turn = request.turn_id.as_deref().unwrap_or("");
    let (start, end): (Option<i64>, Option<i64>) = db
        .query_row(
            "SELECT MIN(ts),MAX(ts) FROM events WHERE session=?1 AND (?2='' OR turn=?2)",
            params![id, turn],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let full_start = start.unwrap_or(0);
    let full_end = end.unwrap_or(full_start).max(full_start.saturating_add(1));
    let view_start = request
        .start
        .unwrap_or(full_start)
        .clamp(full_start, full_end);
    let view_end = request.end.unwrap_or(full_end).clamp(full_start, full_end);
    if view_end <= view_start {
        return Err("时间范围结束必须晚于开始".into());
    }
    const BUCKETS: usize = 120;
    let width = view_end.saturating_sub(view_start) as f64;
    let mut buckets: Vec<_> = (0..BUCKETS)
        .map(|i| TraceTimeBucket {
            start: view_start.saturating_add((width * i as f64 / BUCKETS as f64) as i64),
            end: view_start.saturating_add((width * (i + 1) as f64 / BUCKETS as f64) as i64),
            ..Default::default()
        })
        .collect();
    let index = |ts: i64| {
        (((ts.saturating_sub(view_start) as f64 / width) * BUCKETS as f64)
            .floor()
            .max(0.0) as usize)
            .min(BUCKETS - 1)
    };
    let visible = |a: Option<i64>, b: Option<i64>| {
        a.or(b)
            .map(|a| b.unwrap_or(a) >= view_start && a <= view_end)
            .unwrap_or(true)
    };
    let mut entries = Vec::new();
    let mut unknown_timestamps = 0;
    for fact in insights::facts(db, id, turn)? {
        let t = fact.span;
        if t.start.is_none() {
            unknown_timestamps += 1
        }
        if !visible(t.start, t.end) {
            continue;
        }
        if let Some(ts) = t
            .end
            .or(t.start)
            .filter(|t| *t >= view_start && *t <= view_end)
        {
            let b = &mut buckets[index(ts)];
            b.failures += u64::from(t.status == "failed");
            b.large_outputs += u64::from(t.output_chars >= 10_000);
        }
        entries.push(TraceMoment {
            id: format!("tool:{}", t.id),
            kind: "tool".into(),
            label: t.name,
            turn_id: t.turn_id,
            line: t.line,
            result_line: t.result_line,
            start: t.start,
            end: t.end,
            category: t.category,
            status: t.status,
            ..Default::default()
        });
    }
    let mut stmt = db
        .prepare("SELECT data FROM usage WHERE session=?1 AND (?2='' OR turn=?2) ORDER BY line")
        .map_err(|e| e.to_string())?;
    for row in stmt
        .query_map(params![id, turn], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
    {
        let p: TraceUsage =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if p.timestamp.is_none() {
            unknown_timestamps += 1
        }
        if !visible(p.timestamp, p.timestamp) {
            continue;
        }
        if let Some(ts) = p.timestamp {
            let bucket = &mut buckets[index(ts)];
            bucket.tokens.add(&p.tokens);
            bucket.requests += 1;
            if let Some(n) = p.context_tokens {
                bucket.context_max = Some(bucket.context_max.unwrap_or(0).max(n))
            }
            if let Some((n, w)) = p
                .context_tokens
                .zip(p.context_window)
                .filter(|(_, w)| *w > 0)
            {
                let ratio = n as f64 / w as f64;
                bucket.pressure_max = Some(bucket.pressure_max.unwrap_or(0.0).max(ratio));
            }
        }
        entries.push(TraceMoment {
            id: format!("usage:{}", p.line),
            kind: "usage".into(),
            label: if p.model.is_empty() {
                "未归因用量".into()
            } else {
                p.model
            },
            turn_id: p.turn_id,
            line: p.line,
            start: p.timestamp,
            end: p.timestamp,
            tokens: Some(p.tokens),
            context_tokens: p.context_tokens,
            context_window: p.context_window,
            ..Default::default()
        });
    }
    let mut stmt=db.prepare("SELECT data FROM events WHERE session=?1 AND (?2='' OR turn=?2) AND duplicate=0 AND kind IN ('user','error','compaction','plan','lifecycle') ORDER BY line").map_err(|e|e.to_string())?;
    for row in stmt
        .query_map(params![id, turn], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
    {
        let e: TraceEvent =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if e.timestamp.is_none() {
            unknown_timestamps += 1
        }
        if !visible(e.timestamp, e.timestamp) {
            continue;
        }
        if let Some(ts) = e.timestamp {
            let b = &mut buckets[index(ts)];
            b.compactions += u64::from(e.kind == "compaction");
            b.errors += u64::from(e.kind == "error");
        }
        entries.push(TraceMoment {
            id: format!("event:{}", e.line),
            kind: e.kind.clone(),
            label: match e.kind.as_str() {
                "error" => "错误记录",
                "compaction" => "上下文压缩",
                "plan" => "计划更新",
                "user" => "用户输入",
                _ => "执行状态",
            }
            .into(),
            turn_id: e.turn_id,
            line: e.line,
            start: e.timestamp,
            end: e.timestamp,
            ..Default::default()
        });
    }
    entries.sort_by_key(|e| (e.start.or(e.end).unwrap_or(i64::MAX), e.line));
    let total = entries.len() as u64;
    let entries = entries
        .into_iter()
        .skip(request.offset.min(usize::MAX as u64) as usize)
        .take(request.limit.clamp(1, limit) as usize)
        .collect();
    Ok(TraceExplorer {
        start,
        end,
        view_start,
        view_end,
        entries,
        total,
        unknown_timestamps,
        buckets,
    })
}

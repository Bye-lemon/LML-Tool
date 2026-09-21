use super::{dto::*, store};
use rusqlite::{params, Connection};
use std::collections::{BTreeMap, HashMap, HashSet};

pub struct ToolFact {
    pub span: TraceSpan,
    pub fingerprint: String,
    pub target: Option<String>,
    pub agent_ids: Vec<String>,
    pub retry_of: Option<String>,
}

pub fn facts(db: &Connection, id: &str, turn: &str) -> Result<Vec<ToolFact>, String> {
    let mut stmt=db.prepare("SELECT t.data,t.fingerprint,d.target,COALESCE(d.agent_ids,'[]'),COALESCE(d.output_chars,0) FROM tools t LEFT JOIN tool_details d ON t.session=d.session AND t.id=d.id WHERE t.session=?1 AND (?2='' OR t.turn=?2) ORDER BY t.line").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map(params![id, turn], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, u64>(4)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    rows.map(|row| {
        let (data, fingerprint, target, ids, output_chars) = row.map_err(|e| e.to_string())?;
        let t: TraceTool = serde_json::from_str(&data).map_err(|e| e.to_string())?;
        let duration_ms = t
            .started_at
            .zip(t.ended_at)
            .filter(|(a, b)| b >= a)
            .map(|(a, b)| (b - a) as u64);
        Ok(ToolFact {
            span: TraceSpan {
                id: t.id,
                turn_id: t.turn_id,
                name: t.name,
                category: t.category,
                status: t.status,
                line: t.call_line,
                result_line: t.result_line,
                start: t.started_at,
                end: t.ended_at,
                duration_ms,
                output_chars,
            },
            fingerprint,
            target,
            agent_ids: serde_json::from_str(&ids).map_err(|e| e.to_string())?,
            retry_of: t.retry_of,
        })
    })
    .collect()
}

fn finding(
    kind: &str,
    title: &str,
    detail: String,
    confidence: &str,
    tools: &[&ToolFact],
    occurrences: u64,
) -> TraceFinding {
    let first = tools[0];
    let last = tools[tools.len() - 1];
    let mut lines = Vec::new();
    for t in tools.iter().take(256) {
        lines.push(t.span.line);
        if let Some(l) = t.span.result_line {
            lines.push(l)
        }
    }
    TraceFinding {
        id: format!("{kind}:{}", first.span.id),
        kind: kind.into(),
        severity: if kind == "large_output" || kind == "outlier" {
            "medium"
        } else {
            "info"
        }
        .into(),
        title: title.into(),
        detail,
        confidence: confidence.into(),
        turn_id: first.span.turn_id.clone(),
        start: first.span.start,
        end: last.span.end.or(last.span.start),
        lines,
        tool_ids: tools.iter().take(256).map(|t| t.span.id.clone()).collect(),
        occurrences,
    }
}
fn percentile(values: &[u64], p: usize) -> Option<u64> {
    if values.is_empty() {
        None
    } else {
        Some(
            values[((values.len() * p).div_ceil(100))
                .saturating_sub(1)
                .min(values.len() - 1)],
        )
    }
}

pub fn build(db: &Connection, request: &TracePageRequest) -> Result<TraceInsights, String> {
    let id = &request.session_id;
    let turn = request.turn_id.as_deref().unwrap_or("");
    store::session(db, id)?;
    let tools = facts(db, id, turn)?;
    let by_id: HashMap<&str, usize> = tools
        .iter()
        .enumerate()
        .map(|(i, t)| (t.span.id.as_str(), i))
        .collect();
    let mut findings = Vec::new();
    let mut roots: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut root_for: HashMap<usize, usize> = HashMap::new();
    let mut mechanical = 0;
    for (i, t) in tools.iter().enumerate() {
        if let Some(previous) = t
            .retry_of
            .as_deref()
            .and_then(|id| by_id.get(id))
            .copied()
            .filter(|p| *p < i)
        {
            if tools[previous].span.turn_id != t.span.turn_id {
                continue;
            }
            let root = *root_for.get(&previous).unwrap_or(&previous);
            root_for.insert(i, root);
            let chain = roots.entry(root).or_insert_with(|| vec![root]);
            chain.push(i);
            mechanical += 1;
        }
    }
    for chain in roots.values() {
        let refs: Vec<_> = chain.iter().map(|i| &tools[*i]).collect();
        let recovered = refs.last().is_some_and(|t| t.span.status == "success");
        findings.push(finding(
            "retry",
            if recovered {
                "同参数重试后成功"
            } else {
                "同参数失败重试链"
            },
            format!(
                "{} 次调用，参数哈希一致；末次状态为 {}。这是重复执行证据，不等同于任务验收。{}",
                refs.len(),
                refs.last().unwrap().span.status,
                if refs.len() > 256 {
                    "证据链展示前 256 次调用。"
                } else {
                    ""
                }
            ),
            "exact",
            &refs,
            (refs.len() - 1) as u64,
        ));
    }
    let mut adaptive = 0;
    let mut recovered = HashSet::new();
    for (i, t) in tools
        .iter()
        .enumerate()
        .filter(|(_, t)| t.span.status == "success" && t.retry_of.is_none() && t.target.is_some())
    {
        let prior = (i.saturating_sub(8)..i).rev().find(|p| {
            let old = &tools[*p];
            old.span.status == "failed"
                && old.span.turn_id == t.span.turn_id
                && old.span.name == t.span.name
                && old.target == t.target
                && old.fingerprint != t.fingerprint
                && !recovered.contains(p)
                && old
                    .span
                    .end
                    .zip(t.span.start)
                    .is_some_and(|(a, b)| b >= a && b - a <= 300_000)
        });
        if let Some(p) = prior {
            recovered.insert(p);
            adaptive += 1;
            findings.push(finding("adaptive","可能的策略调整后恢复","同一 Turn、相同工具和可识别目标，失败后 5 分钟内改变参数并成功；最多回看 8 次调用。仅建立候选关联，不能证明修改导致成功。".into(),"heuristic",&[&tools[p],t],1));
        }
    }
    let mut loops = 0;
    let mut at = 0;
    while at < tools.len() {
        let mut found = None;
        for width in 1..=3 {
            if at + width * 3 > tools.len() {
                continue;
            }
            let same = |a: usize, b: usize| {
                tools[a].span.turn_id == tools[b].span.turn_id
                    && tools[a].fingerprint == tools[b].fingerprint
            };
            if !(0..width).all(|j| same(at + j, at + width + j) && same(at + j, at + width * 2 + j))
            {
                continue;
            }
            let mut repeats = 3;
            while at + width * (repeats + 1) <= tools.len()
                && (0..width).all(|j| same(at + j, at + width * repeats + j))
            {
                repeats += 1
            }
            found = Some((width, repeats));
            break;
        }
        if let Some((width, repeats)) = found {
            let refs: Vec<_> = tools[at..at + width * repeats].iter().collect();
            loops += 1;
            findings.push(finding("loop","重复调用序列",format!("长度为 {width} 的完整参数序列连续出现 {repeats} 次；可用于发现轮询或循环，不直接判定为浪费。{}",if refs.len()>256{"证据链展示前 256 次调用。"}else{""}),"exact",&refs,repeats as u64));
            at += width * repeats;
        } else {
            at += 1
        }
    }
    let mut groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, t) in tools.iter().enumerate() {
        groups.entry(t.span.name.clone()).or_default().push(i);
    }
    let mut durations = Vec::new();
    let mut outliers = 0;
    let mut large_outputs = 0;
    for (name, indices) in groups {
        let mut measured: Vec<_> = indices
            .iter()
            .copied()
            .filter(|i| tools[*i].span.duration_ms.is_some())
            .collect();
        measured.sort_by_key(|i| tools[*i].span.duration_ms);
        let values: Vec<_> = measured
            .iter()
            .map(|i| tools[*i].span.duration_ms.unwrap())
            .collect();
        let threshold = if values.len() >= 4 {
            let q1 = percentile(&values, 25).unwrap() as f64;
            let q3 = percentile(&values, 75).unwrap() as f64;
            Some(if q3 > q1 {
                q3 + 1.5 * (q3 - q1)
            } else {
                (q3 * 3.0).max(1000.0)
            })
        } else {
            None
        };
        let outlier_indices: Vec<_> = measured
            .iter()
            .copied()
            .filter(|i| threshold.is_some_and(|v| tools[*i].span.duration_ms.unwrap() as f64 > v))
            .collect();
        for i in &outlier_indices {
            let t = &tools[*i];
            findings.push(finding("outlier","工具耗时离群点",format!("耗时 {} ms，超过该工具当前范围的分布阈值 {:.0} ms；使用 Q3 + 1.5×IQR，样本不足 4 次不判定。",t.span.duration_ms.unwrap(),threshold.unwrap()),"statistical",&[t],1));
        }
        outliers += outlier_indices.len() as u64;
        let samples: Vec<_> = if measured.len() <= 128 {
            measured.clone()
        } else {
            (0..128)
                .map(|i| measured[i * (measured.len() - 1) / 127])
                .collect()
        };
        let mut group = TraceDurationGroup {
            name,
            calls: indices.len() as u64,
            measured: values.len() as u64,
            p50: percentile(&values, 50),
            p95: percentile(&values, 95),
            p99: percentile(&values, 99),
            min: values.first().copied(),
            max: values.last().copied(),
            mean: if values.is_empty() {
                None
            } else {
                Some(values.iter().map(|v| *v as f64).sum::<f64>() / values.len() as f64)
            },
            outlier_threshold: threshold,
            outlier_count: outlier_indices.len() as u64,
            points: samples.iter().map(|i| tools[*i].span.clone()).collect(),
            ..Default::default()
        };
        for i in indices {
            match tools[i].span.status.as_str() {
                "success" => group.success += 1,
                "failed" => group.failed += 1,
                "running" => group.pending += 1,
                _ => group.unknown += 1,
            }
        }
        durations.push(group);
    }
    durations.sort_by(|a, b| b.calls.cmp(&a.calls).then(a.name.cmp(&b.name)));
    for t in tools.iter().filter(|t| t.span.output_chars >= 10_000) {
        large_outputs += 1;
        findings.push(finding(
            "large_output",
            "工具输出较大",
            format!(
                "原始输出包含 {} 个字符；这不是 Token 数，可在统一时间轴查看后续请求的上下文变化。",
                t.span.output_chars
            ),
            "exact",
            &[t],
            1,
        ));
    }
    let mut stmt=db.prepare("SELECT category,SUM(bytes),COUNT(*) FROM footprints WHERE session=?1 AND (?2='' OR turn=?2) GROUP BY category ORDER BY SUM(bytes) DESC").map_err(|e|e.to_string())?;
    let mut context_sources = Vec::new();
    for row in stmt
        .query_map(params![id, turn], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u64>(1)?,
                r.get::<_, u64>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
    {
        let (category, bytes, records) = row.map_err(|e| e.to_string())?;
        let mut lines_stmt=db.prepare("SELECT line FROM footprints WHERE session=?1 AND (?2='' OR turn=?2) AND category=?3 ORDER BY bytes DESC LIMIT 16").map_err(|e|e.to_string())?;
        let lines = lines_stmt
            .query_map(params![id, turn, category], |r| r.get::<_, u64>(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        context_sources.push(TraceContextSource {
            category,
            bytes,
            estimated_tokens: bytes.div_ceil(4),
            records,
            lines,
        });
    }
    let total_bytes = context_sources.iter().map(|s| s.bytes).sum::<u64>();
    for source in context_sources.iter().filter(|s| {
        ["tool_output", "skills"].contains(&s.category.as_str())
            && total_bytes > 0
            && s.bytes as f64 / total_bytes as f64 >= 0.2
    }) {
        findings.push(TraceFinding{id:format!("footprint:{}",source.category),kind:"context".into(),severity:"info".into(),title:if source.category=="skills"{"Skill 文本来源占比较高"}else{"工具输出文本占比较高"}.into(),detail:"仅按已记录文本字节分布判断；不是当前模型 Prompt 的组成，也不能证明 Skill 未使用或这些文本全部进入下一次请求。可检查体积最大的来源行。".into(),confidence:"estimate".into(),turn_id:turn.into(),lines:source.lines.clone(),occurrences:source.records,..Default::default()});
    }
    let unclassified_records=db.query_row("SELECT COUNT(*) FROM events WHERE session=?1 AND (?2='' OR turn=?2) AND kind IN ('unknown','malformed','oversized')",params![id,turn],|r|r.get(0)).map_err(|e|e.to_string())?;
    findings.sort_by(|a, b| a.start.cmp(&b.start).then(a.id.cmp(&b.id)));
    let kind = request.kind.as_deref().unwrap_or("");
    let findings: Vec<_> = findings
        .into_iter()
        .filter(|f| kind.is_empty() || f.kind == kind)
        .collect();
    let total = findings.len() as u64;
    let findings = findings
        .into_iter()
        .skip(request.offset.min(usize::MAX as u64) as usize)
        .take(request.limit.clamp(1, 500) as usize)
        .collect();
    Ok(TraceInsights {
        findings,
        total,
        mechanical_retries: mechanical,
        adaptive_recoveries: adaptive,
        loops,
        large_outputs,
        outliers,
        durations,
        context_sources,
        unclassified_records,
    })
}

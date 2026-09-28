use super::{analysis, dto::*, insights, store};
use rusqlite::Connection;
use std::collections::{HashMap, HashSet, VecDeque};

/// Build only the explicitly connected family. Unrelated sessions are not indexed.
pub fn build(
    db: &mut Connection,
    id: &str,
    check: impl Fn() -> Result<(), String>,
) -> Result<TraceFamily, String> {
    let current = store::session(db, id)?;
    let mut sessions = {
        let mut stmt = db
            .prepare("SELECT data FROM sessions")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|r| {
            r.map_err(|e| e.to_string())
                .and_then(|s| serde_json::from_str::<TraceSession>(&s).map_err(|e| e.to_string()))
        })
        .collect::<Result<Vec<_>, _>>()?
    };
    sessions.retain(|s| s.application == current.application);
    // Native IDs may be repeated by imports. Prefer the selected copy, then the
    // most recently discovered original; never add their usage twice.
    sessions.sort_by(|a, b| {
        (b.id == current.id)
            .cmp(&(a.id == current.id))
            .then((a.source_id == "import").cmp(&(b.source_id == "import")))
            .then(b.modified_at.cmp(&a.modified_at))
    });
    let mut native: HashMap<String, TraceSession> = HashMap::new();
    let mut warnings = Vec::new();
    let mut duplicates = HashSet::new();
    for s in sessions {
        if s.native_id.is_empty() {
            continue;
        }
        if native.contains_key(&s.native_id) {
            duplicates.insert(s.native_id.clone());
        } else {
            native.insert(s.native_id.clone(), s);
        }
    }
    let mut queue = VecDeque::from([current.native_id.clone()]);
    let mut seen = HashSet::new();
    while let Some(id) = queue.pop_front() {
        check()?;
        if !seen.insert(id.clone()) {
            continue;
        }
        if let Some(s) = native.get(&id) {
            if let Some(p) = &s.parent_id {
                if native.contains_key(p) {
                    queue.push_back(p.clone())
                }
            }
            // Follow explicit tool target IDs even when the target log lacks
            // parent metadata. Bound indexing; metadata discovery stays cheap.
            if seen.len() <= 64 && store::index(db, &s.id, |_, _| check()).is_ok() {
                for fact in insights::facts(db, &s.id, "")? {
                    for target in fact.agent_ids {
                        if native.contains_key(&target) {
                            queue.push_back(target);
                        }
                    }
                }
            }
            check()?;
        }
        for s in native
            .values()
            .filter(|s| s.parent_id.as_deref() == Some(id.as_str()))
        {
            queue.push_back(s.native_id.clone())
        }
    }
    let total_sessions = seen.len() as u64;
    if seen.iter().any(|id| duplicates.contains(id)) {
        warnings.push("家族中存在同一会话的多份日志，仅选取一份，避免重复汇总".into());
    }
    let mut selected: Vec<_> = seen
        .into_iter()
        .filter_map(|id| native.remove(&id))
        .collect();
    if selected.is_empty() {
        selected.push(current.clone());
    }
    selected.sort_by(|a, b| {
        (b.id == current.id)
            .cmp(&(a.id == current.id))
            .then(a.started_at.cmp(&b.started_at))
            .then(a.id.cmp(&b.id))
    });
    if selected.len() > 64 {
        warnings.push(format!(
            "此关系网络有 {} 个会话，本次索引前 64 个（包含当前会话）；其余未计入。",
            selected.len()
        ));
        selected.truncate(64);
    }
    let included: HashMap<_, _> = selected
        .iter()
        .map(|s| (s.native_id.clone(), s.id.clone()))
        .collect();
    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    let mut unmatched_targets = 0;
    for session in selected {
        check()?;
        if let Some(parent) = &session.parent_id {
            if let Some(from) = included.get(parent) {
                edges.push(TraceAgentEdge {
                    from: from.clone(),
                    to: session.id.clone(),
                    kind: "parent".into(),
                    ..Default::default()
                })
            } else {
                warnings.push(format!("{} 的父会话不在当前来源中", session.title));
            }
        }
        let result = store::index(db, &session.id, |_, _| check())
            .and_then(|_| analysis::analyze(db, &session.id, None));
        // Cancellation must propagate instead of appearing as a node read error.
        check()?;
        match result {
            Ok(a) => {
                let intervals = a
                    .turns
                    .iter()
                    .enumerate()
                    .filter_map(|(i, t)| {
                        t.started_at
                            .zip(
                                t.ended_at
                                    .or_else(|| a.turns.get(i + 1).and_then(|t| t.started_at))
                                    .or(a.summary.ended_at),
                            )
                            .filter(|(s, e)| e >= s)
                            .map(|(start, end)| TraceAgentInterval {
                                turn_id: t.id.clone(),
                                start,
                                end,
                                completed: t.ended_at.is_some(),
                            })
                    })
                    .collect();
                for f in insights::facts(db, &session.id, "")? {
                    let name = f.span.name.to_ascii_lowercase();
                    for target in f.agent_ids {
                        if let Some(to) = included.get(&target).filter(|to| *to != &session.id) {
                            edges.push(TraceAgentEdge {
                                from: session.id.clone(),
                                to: to.clone(),
                                kind: if name.contains("wait") {
                                    "wait"
                                } else if name.contains("spawn") {
                                    "spawn"
                                } else if name.contains("send") || name.contains("followup") {
                                    "message"
                                } else {
                                    "call"
                                }
                                .into(),
                                line: Some(f.span.line),
                                start: f.span.start,
                                end: f.span.end,
                                status: f.span.status.clone(),
                            });
                        } else {
                            unmatched_targets += 1;
                        }
                    }
                }
                nodes.push(TraceAgentNode {
                    session: a.session,
                    tokens: a.summary.tokens,
                    tool_count: a.summary.tool_count,
                    intervals,
                    indexed: true,
                    error: None,
                });
            }
            Err(e) => nodes.push(TraceAgentNode {
                session,
                tokens: TraceTokens::default(),
                tool_count: 0,
                intervals: Vec::new(),
                indexed: false,
                error: Some(e),
            }),
        }
    }
    if unmatched_targets > 0 {
        warnings.push(format!(
            "{unmatched_targets} 个工具目标无法与当前已发现的会话 ID 对应，未绘制推测连接。"
        ));
    }
    warnings.sort();
    warnings.dedup();
    warnings.truncate(100);
    edges.sort_by(|a, b| {
        a.from
            .cmp(&b.from)
            .then(a.to.cmp(&b.to))
            .then(a.line.cmp(&b.line))
    });
    Ok(TraceFamily {
        nodes,
        edges,
        warnings,
        unmatched_targets,
        total_sessions: total_sessions.max(1),
    })
}

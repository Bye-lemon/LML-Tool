use super::{analysis, catalog, dto::*, explorer, family, insights, store};
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    path::PathBuf,
};

#[test]
fn inspector_resolves_exact_call_line_in_its_session() {
    let mut events = start();
    events.extend(call("first", json!({"cmd":"cargo test"}), 2, 9, false));
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let request = TracePageRequest {
        session_id: id.clone(),
        turn_id: None,
        offset: 0,
        limit: 10,
        kind: None,
        query: None,
    };
    let (tools, _) = store::page::<TraceTool>(&db, &request, "tools").unwrap();
    let tool = store::tool_at_line(&db, &id, tools[0].call_line).unwrap();
    assert_eq!(tool.id, "first");
    assert_eq!(tool.status, "failed");
    assert!(store::tool_at_line(&db, "unregistered-session", tool.call_line).is_err());
    assert!(store::tool_at_line(&db, &id, 99999).is_err());
}

struct Fixture {
    root: PathBuf,
    path: PathBuf,
}

fn call(id: &str, args: Value, start_second: u64, end_second: u64, success: bool) -> Vec<Value> {
    vec![
        event(
            "response_item",
            json!({"type":"function_call","call_id":id,"name":"exec_command","arguments":args.to_string()}),
            start_second,
        ),
        event(
            "response_item",
            json!({"type":"function_call_output","call_id":id,"output":if success{"Process exited with code 0"}else{"Process exited with code 1"}}),
            end_second,
        ),
    ]
}

#[test]
fn unified_window_keeps_crossing_spans_and_full_usage_when_entries_are_paged() {
    let mut e = start();
    e.extend(call("cross", json!({"cmd":"cargo test"}), 2, 9, true));
    e.extend([
        usage(100, 40, 20, 4),
        usage(160, 60, 30, 6),
        event("event_msg", json!({"type":"context_compacted"}), 5),
        event("event_msg", json!({"type":"error","message":"failed"}), 7),
    ]);
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let base = super::parser::timestamp(&json!("2026-09-15T00:00:00Z")).unwrap();
    let r = TraceExplorerRequest {
        session_id: id,
        turn_id: Some("a".into()),
        start: Some(base + 3000),
        end: Some(base + 8000),
        offset: 0,
        limit: 1,
    };
    let first = explorer::query(&db, &r).unwrap();
    assert_eq!(first.entries.len(), 1);
    assert_eq!(first.entries[0].line, 4);
    assert_eq!(first.total, 5);
    assert_eq!(
        first.buckets.iter().map(|b| b.tokens.input).sum::<u64>(),
        160
    );
    assert_eq!(first.buckets.iter().map(|b| b.compactions).sum::<u64>(), 1);
    assert_eq!(first.buckets.iter().map(|b| b.errors).sum::<u64>(), 1);
    let second = explorer::query(&db, &TraceExplorerRequest { offset: 1, ..r }).unwrap();
    assert_ne!(first.entries[0].id, second.entries[0].id);
}

#[test]
fn diagnostic_chains_distinguish_exact_retries_candidate_recovery_and_turn_boundaries() {
    let mut e = start();
    e.extend(call(
        "failed",
        json!({"cmd":"cargo test","workdir":"D:/a"}),
        2,
        3,
        false,
    ));
    e.extend(call(
        "adjusted",
        json!({"cmd":"cargo test --offline","workdir":"D:/a"}),
        4,
        5,
        true,
    ));
    e.extend(call(
        "other-target",
        json!({"cmd":"cargo test --offline","workdir":"D:/b"}),
        6,
        7,
        true,
    ));
    e.extend(call("r1", json!({"cmd":"npm test"}), 8, 9, false));
    e.extend(call("r2", json!({"cmd":"npm test"}), 10, 11, false));
    e.extend(call("r3", json!({"cmd":"npm test"}), 12, 13, true));
    e.push(event("event_msg", json!({"type":"task_complete"}), 14));
    e.push(event(
        "event_msg",
        json!({"type":"task_started","turn_id":"b"}),
        15,
    ));
    e.extend(call("other-turn", json!({"cmd":"npm test"}), 16, 17, true));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let request = TracePageRequest {
        session_id: id,
        limit: 100,
        ..Default::default()
    };
    let d = insights::build(&db, &request).unwrap();
    assert_eq!(d.adaptive_recoveries, 1);
    assert_eq!(d.mechanical_retries, 2);
    assert_eq!(d.loops, 1);
    let chain = d.findings.iter().find(|f| f.kind == "retry").unwrap();
    assert_eq!(chain.tool_ids, vec!["r1", "r2", "r3"]);
    assert_eq!(
        d.findings
            .iter()
            .find(|f| f.kind == "adaptive")
            .unwrap()
            .confidence,
        "heuristic"
    );
    let scoped = insights::build(
        &db,
        &TracePageRequest {
            turn_id: Some("b".into()),
            ..request
        },
    )
    .unwrap();
    assert_eq!(scoped.mechanical_retries, 0);
    assert_eq!(scoped.adaptive_recoveries, 0);
    assert_eq!(scoped.loops, 0);
}

#[test]
fn duration_outliers_and_large_outputs_retain_full_record_facts() {
    let mut e = start();
    for i in 0..5 {
        e.extend(call(
            &format!("c{i}"),
            json!({"cmd":format!("read {i}")}),
            i * 3 + 2,
            i * 3 + 3,
            true,
        ));
    }
    e.extend(call("slow", json!({"cmd":"read slow"}), 20, 50, true));
    e.push(event(
        "response_item",
        json!({"type":"function_call","call_id":"large","name":"read_file","arguments":"file"}),
        51,
    ));
    e.push(event(
        "response_item",
        json!({"type":"function_call_output","call_id":"large","output":"x".repeat(12000)}),
        52,
    ));
    e.push(event("response_item",json!({"type":"function_call_output","call_id":"orphan","output":"Process exited with code 0"}),53));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let d = insights::build(
        &db,
        &TracePageRequest {
            session_id: id,
            limit: 100,
            ..Default::default()
        },
    )
    .unwrap();
    let exec = d
        .durations
        .iter()
        .find(|g| g.name == "exec_command")
        .unwrap();
    assert_eq!(exec.p50, Some(1000));
    assert_eq!(exec.p95, Some(30000));
    assert_eq!(exec.outlier_count, 1);
    assert_eq!(d.large_outputs, 1);
    let big = d
        .findings
        .iter()
        .find(|f| f.kind == "large_output")
        .unwrap();
    assert!(big.detail.contains("12000"));
    assert_eq!(
        d.durations
            .iter()
            .find(|g| g.name == "未配对调用")
            .unwrap()
            .measured,
        0
    );
    assert!(
        d.context_sources
            .iter()
            .find(|s| s.category == "tool_output")
            .unwrap()
            .bytes
            > 12000
    );
}

#[test]
fn context_footprints_are_estimates_and_rebuild_does_not_duplicate_them() {
    let base = "base<skills_instructions>技能</skills_instructions>end";
    let mut e = start();
    e[0]["payload"]["base_instructions"] = json!({"text":base});
    e.push(event(
        "event_msg",
        json!({"type":"user_message","message":"hello"}),
        2,
    ));
    e.push(event(
        "response_item",
        json!({"type":"message","role":"user","content":[{"type":"input_text","text":"hello"}]}),
        2,
    ));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let r = TracePageRequest {
        session_id: id.clone(),
        limit: 100,
        ..Default::default()
    };
    let d = insights::build(&db, &r).unwrap();
    assert_eq!(
        d.context_sources
            .iter()
            .find(|s| s.category == "user")
            .unwrap()
            .records,
        1
    );
    assert_eq!(
        d.context_sources
            .iter()
            .filter(|s| ["instructions", "skills"].contains(&s.category.as_str()))
            .map(|s| s.bytes)
            .sum::<u64>(),
        base.len() as u64
    );
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .total(),
        0
    );
    db.execute(
        "UPDATE checkpoints SET data=json_set(data,'$.version',0)",
        [],
    )
    .unwrap();
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        insights::build(&db, &r)
            .unwrap()
            .context_sources
            .iter()
            .map(|s| s.bytes)
            .sum::<u64>(),
        d.context_sources.iter().map(|s| s.bytes).sum::<u64>()
    );
}

#[test]
fn family_links_only_known_ids_and_aligns_parent_child_absolute_times() {
    let mut parent = start();
    parent[0]["payload"]["id"] = json!("parent");
    parent.push(event(
        "response_item",
        json!({"type":"function_call","call_id":"spawn","name":"spawn_agent","arguments":"{}"}),
        2,
    ));
    parent.push(event("response_item",json!({"type":"function_call_output","call_id":"spawn","output":"{\"agent_id\":\"child\"}"}),3));
    parent.push(event("response_item",json!({"type":"function_call","call_id":"wait","name":"wait_agent","arguments":"{\"ids\":[\"child\",\"missing\"]}"}),4));
    parent.push(event(
        "response_item",
        json!({"type":"function_call_output","call_id":"wait","output":"done"}),
        9,
    ));
    parent.push(event("event_msg", json!({"type":"task_complete"}), 10));
    parent.push(usage(100, 0, 10, 10));
    let f = Fixture::new(parent);
    let mut db = f.db();
    let id = f.register(&db);
    let mut child = start();
    child[0]["payload"]["id"] = json!("child");
    child[0]["payload"]["parent_thread_id"] = json!("parent");
    child[1]["timestamp"] = json!("2026-09-15T00:00:03Z");
    child.push(event("event_msg", json!({"type":"task_complete"}), 8));
    child.push(usage(50, 0, 5, 8));
    let c = Fixture::new(child);
    c.register(&db);
    let a = family::build(&mut db, &id, || Ok(())).unwrap();
    assert_eq!(a.nodes.len(), 2);
    assert_eq!(a.edges.iter().filter(|e| e.kind == "parent").count(), 1);
    assert_eq!(a.edges.iter().filter(|e| e.kind == "spawn").count(), 1);
    assert_eq!(a.edges.iter().filter(|e| e.kind == "wait").count(), 1);
    assert_eq!(a.unmatched_targets, 1);
    assert_eq!(a.nodes.iter().map(|n| n.tokens.input).sum::<u64>(), 150);
    let parent = a
        .nodes
        .iter()
        .find(|n| n.session.native_id == "parent")
        .unwrap();
    let child = a
        .nodes
        .iter()
        .find(|n| n.session.native_id == "child")
        .unwrap();
    assert!(child.intervals[0].start > parent.intervals[0].start);
    assert!(child.intervals[0].end < parent.intervals[0].end);
    assert!(family::build(&mut db, &id, || Err("cancelled".into())).is_err());
}

#[test]
fn family_discovers_explicit_targets_without_parent_metadata() {
    let mut parent = start();
    parent.push(event(
        "response_item",
        json!({"type":"function_call","call_id":"spawn","name":"spawn_agent","arguments":"{}"}),
        2,
    ));
    parent.push(event("response_item", json!({"type":"function_call_output","call_id":"spawn","output":"{\"agent_id\":\"orphan-child\"}"}), 3));
    let f = Fixture::new(parent);
    let mut db = f.db();
    let id = f.register(&db);
    let mut child = start();
    child[0]["payload"]["id"] = json!("orphan-child");
    let c = Fixture::new(child);
    c.register(&db);
    let a = family::build(&mut db, &id, || Ok(())).unwrap();
    assert_eq!(a.nodes.len(), 2);
    assert!(a.edges.iter().any(|e| e.kind == "spawn"));
    assert!(!a.edges.iter().any(|e| e.kind == "parent"));
    assert_eq!(a.unmatched_targets, 0);
}
impl Fixture {
    fn new(events: Vec<Value>) -> Self {
        let root =
            std::env::temp_dir().join(format!("lml-trace-test-{:032x}", rand::random::<u128>()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("rollout-test.jsonl");
        let mut file = File::create(&path).unwrap();
        for v in events {
            writeln!(file, "{v}").unwrap()
        }
        Self { root, path }
    }
    fn db(&self) -> rusqlite::Connection {
        store::open_at(&self.root).unwrap()
    }
    fn register(&self, db: &rusqlite::Connection) -> String {
        let d = catalog::describe(&self.path, "test", false).unwrap();
        catalog::register(db, &d).unwrap();
        d.id
    }
    fn append(&self, v: Value) {
        writeln!(
            OpenOptions::new().append(true).open(&self.path).unwrap(),
            "{v}"
        )
        .unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn event(t: &str, p: Value, second: u64) -> Value {
    json!({"timestamp":format!("2026-09-15T00:00:{second:02}Z"),"type":t,"payload":p})
}
fn header() -> Value {
    event(
        "session_meta",
        json!({"id":"test-session","cwd":"D:\\project","model_provider":"openai"}),
        0,
    )
}
fn start() -> Vec<Value> {
    vec![
        header(),
        event("event_msg", json!({"type":"task_started","turn_id":"a"}), 1),
        event(
            "turn_context",
            json!({"turn_id":"a","model":"gpt-5.4","effort":"high"}),
            1,
        ),
    ]
}
fn usage(input: u64, cached: u64, output: u64, second: u64) -> Value {
    event(
        "event_msg",
        json!({"type":"token_count","info":{"total_token_usage":{"input_tokens":input,"cached_input_tokens":cached,"output_tokens":output},"last_token_usage":{"input_tokens":input,"cached_input_tokens":cached,"output_tokens":output},"model_context_window":1000}}),
        second,
    )
}

#[test]
fn incremental_tokens_do_not_double_count_cumulative_snapshots() {
    let mut events = start();
    events.extend([usage(100, 40, 20, 2), usage(100, 40, 20, 3)]);
    let f = Fixture::new(events);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let first = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(first.summary.tokens.input, 100);
    assert_eq!(first.summary.tokens.cached, 40);
    assert_eq!(first.summary.usage_points, 1);
    f.append(usage(160, 60, 30, 4));
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.tokens.input, 160);
    assert_eq!(a.summary.tokens.output, 30);
    assert_eq!(a.summary.usage_points, 2);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        160
    );
}
#[test]
fn pairs_tools_distinguishes_unknown_failure_and_recovery() {
    let mut events = start();
    for (id, result, sec) in [
        ("c1", "Process exited with code 1", 2),
        ("c2", "Process exited with code 0", 4),
        ("c3", "ordinary output", 6),
    ] {
        events.push(event("response_item",json!({"type":"function_call","call_id":id,"name":"exec_command","arguments":"cargo test"}),sec));
        events.push(event(
            "response_item",
            json!({"type":"function_call_output","call_id":id,"output":result}),
            sec + 1,
        ));
    }
    events.push(event("event_msg", json!({"type":"task_complete"}), 9));
    let f = Fixture::new(events);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.tool_count, 3);
    assert_eq!(a.summary.failed_tools, 1);
    assert_eq!(a.summary.retries, 1);
    assert_eq!(a.summary.recovered_retries, 1);
    assert_eq!(a.turns[0].status, "completed");
    assert_eq!(a.summary.tool_sum_ms, 3000);
    let (tools, _) = store::page::<TraceTool>(
        &db,
        &TracePageRequest {
            session_id: id,
            limit: 50,
            ..Default::default()
        },
        "tools",
    )
    .unwrap();
    assert_eq!(tools[2].status, "unknown");
}
#[test]
fn incomplete_tail_is_retried_and_invalid_rows_do_not_hide_following_events() {
    let f = Fixture::new(start());
    let mut db = f.db();
    let id = f.register(&db);
    let mut file = OpenOptions::new().append(true).open(&f.path).unwrap();
    write!(file, "broken json\n{{\"type\":\"event_msg\",").unwrap();
    drop(file);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.diagnostics.malformed_lines, 1);
    assert!(a.diagnostics.pending_bytes > 0);
    writeln!(
        OpenOptions::new().append(true).open(&f.path).unwrap(),
        "\"payload\":{{\"type\":\"user_message\",\"message\":\"你好\"}}}}"
    )
    .unwrap();
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.message_count, 1);
    assert_eq!(a.diagnostics.pending_bytes, 0);
}
#[test]
fn duplicate_message_envelopes_are_retained_as_evidence_but_not_counted_twice() {
    let mut e = start();
    e.extend([event("event_msg",json!({"type":"user_message","message":"fix it"}),2),event("response_item",json!({"type":"message","role":"user","content":[{"type":"input_text","text":"fix it"}]}),2)]);
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.message_count, 1);
    assert_eq!(a.diagnostics.duplicate_events, 1);
    let raw = store::evidence(&db, &id, 5, 0).unwrap();
    assert!(raw.text.contains("input_text"));
    assert_eq!(raw.line, 5);
}
#[test]
fn rewriting_source_rebuilds_index_and_cancellation_rolls_back() {
    let mut e = start();
    e.push(usage(100, 0, 10, 2));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    f.append(usage(200, 0, 20, 3));
    assert!(store::index(&mut db, &id, |_, _| Err("cancelled".into())).is_err());
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        100
    );
    let mut file = File::create(&f.path).unwrap();
    for v in start().into_iter().chain([usage(50, 0, 5, 2)]) {
        writeln!(file, "{v}").unwrap()
    }
    drop(file);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        50
    );
}
#[test]
fn missing_history_usage_is_not_falsely_attributed_to_current_model() {
    let mut e = start();
    e.push(event("event_msg",json!({"type":"token_count","info":{"total_token_usage":{"input_tokens":1000,"output_tokens":100},"last_token_usage":{"input_tokens":100,"output_tokens":10}}}),2));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let whole = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(whole.summary.tokens.input, 1000);
    assert!(whole.summary.models[0].model.is_empty());
    assert_eq!(
        analysis::analyze(&db, &id, Some("a"))
            .unwrap()
            .summary
            .tokens
            .input,
        0
    );
}
#[test]
fn independent_turns_exclude_inter_turn_idle_time() {
    let mut e = start();
    e.extend([
        event("event_msg", json!({"type":"task_complete"}), 3),
        event(
            "event_msg",
            json!({"type":"task_started","turn_id":"b"}),
            20,
        ),
        event("event_msg", json!({"type":"task_complete"}), 22),
    ]);
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.turns.len(), 2);
    assert_eq!(a.summary.active_ms, 4000);
}

#[test]
fn modern_usage_and_legacy_snapshot_share_one_counter() {
    let mut e = start();
    let tokens = json!({"input_tokens":100,"cached_input_tokens":40,"output_tokens":20});
    e.push(event(
        "token_usage_record",
        json!({"turn_id":"a","usage":tokens,"thread_token_usage":tokens}),
        2,
    ));
    e.push(usage(100, 40, 20, 3));
    let f = Fixture::new(e);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.tokens.input, 100);
    assert_eq!(a.summary.usage_points, 1);
    assert_eq!(a.summary.models[0].model, "gpt-5.4");
    assert_eq!(a.summary.peak_context_ratio, Some(0.1));
}

#[test]
fn oversized_record_is_bounded_and_does_not_hide_following_usage() {
    let f = Fixture::new(start());
    let mut db = f.db();
    let id = f.register(&db);
    let mut file = OpenOptions::new().append(true).open(&f.path).unwrap();
    file.write_all(&vec![b'x'; store::MAX_LINE_BYTES as usize + 1])
        .unwrap();
    writeln!(file).unwrap();
    drop(file);
    f.append(usage(100, 0, 10, 4));
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.diagnostics.oversized_lines, 1);
    assert_eq!(a.summary.tokens.input, 100);
}

#[test]
fn valid_final_record_without_newline_is_indexed_and_growth_rebuilds() {
    let f = Fixture::new(start());
    let mut db = f.db();
    let id = f.register(&db);
    write!(
        OpenOptions::new().append(true).open(&f.path).unwrap(),
        "{}",
        usage(100, 40, 20, 2)
    )
    .unwrap();
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        100
    );
    writeln!(OpenOptions::new().append(true).open(&f.path).unwrap()).unwrap();
    f.append(usage(150, 50, 30, 3));
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        150
    );
}

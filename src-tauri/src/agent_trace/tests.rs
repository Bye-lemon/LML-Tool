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

#[test]
fn resource_map_extracts_files_from_codex_orchestration_calls() {
    let mut events = start();
    events.push(event("turn_context", json!({"cwd":"D:/repo"}), 2));
    events.push(event("response_item", json!({"type":"custom_tool_call","call_id":"wrapped","name":"functions.exec","input":r#"await tools.exec_command({cmd: "Get-Content src/main.rs", workdir: "D:/repo"}); await tools.apply_patch("*** Begin Patch\n*** Update File: src/lib.rs\n*** End Patch");"#}), 3));
    events.push(event(
        "response_item",
        json!({"type":"custom_tool_call_output","call_id":"wrapped","output":"done"}),
        4,
    ));
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let map = super::resources::query(&db, &id, None).unwrap();
    let read = map
        .resources
        .iter()
        .find(|r| r.label == "D:/repo/src/main.rs")
        .unwrap();
    assert_eq!(read.touches[0].operation, "read");
    assert_eq!(read.touches[0].tool, "functions.exec");
    assert!(map
        .resources
        .iter()
        .any(|r| r.label == "D:/repo/src/lib.rs" && r.touches[0].operation == "write"));
}

#[test]
fn resource_map_keeps_full_paths_turn_scope_and_result_status_after_reindex() {
    let mut events = start();
    let long_path = format!("src/{}.rs", "x".repeat(4010));
    events.push(event("response_item", json!({"type":"function_call","call_id":"read","name":"read_file","arguments":json!({"file_path":long_path}).to_string()}), 2));
    events.push(event("response_item", json!({"type":"function_call_output","call_id":"read","output":"Process exited with code 1"}), 3));
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let map = super::resources::query(&db, &id, Some("a")).unwrap();
    let file = map.resources.iter().find(|r| r.kind == "file").unwrap();
    assert!(file.label.ends_with(".rs"));
    assert_eq!(file.touches.len(), 1);
    assert_eq!(file.touches[0].status, "failed");
    assert!(super::resources::query(&db, &id, Some("not-a-turn"))
        .unwrap()
        .resources
        .is_empty());
    assert!(super::resources::query(&db, "not-a-session", None).is_err());
    let mut checkpoint = store::checkpoint(&db, &id).unwrap();
    checkpoint.version = 0;
    db.execute(
        "UPDATE checkpoints SET data=?1 WHERE session=?2",
        rusqlite::params![serde_json::to_string(&checkpoint).unwrap(), id],
    )
    .unwrap();
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let rebuilt = super::resources::query(&db, &id, None).unwrap();
    assert_eq!(rebuilt.total_touches, map.total_touches);
    assert_eq!(rebuilt.tool_count, 1);
}

#[test]
fn replay_exposes_prompt_positions_without_copying_prompt_text() {
    let mut events = start();
    events.push(event(
        "event_msg",
        json!({"type":"user_message","message":"private-user-content"}),
        2,
    ));
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let timeline = explorer::query(
        &db,
        &TraceExplorerRequest {
            session_id: id,
            limit: 100,
            ..Default::default()
        },
    )
    .unwrap();
    let prompt = timeline.entries.iter().find(|e| e.kind == "user").unwrap();
    assert_eq!(prompt.label, "用户输入");
    assert!(!serde_json::to_string(prompt)
        .unwrap()
        .contains("private-user-content"));
}

#[test]
fn resource_snapshot_keeps_full_history_and_call_time_directories() {
    let mut events = start();
    for i in 0..205 {
        events.push(event("response_item", json!({"type":"function_call","call_id":format!("r{i}"),"name":"read_file","arguments":"{\"path\":\"src/main.rs\"}"}), 2));
        events.push(event("response_item", json!({"type":"function_call_output","call_id":format!("r{i}"),"output":"Process exited with code 0"}), 3));
    }
    events.push(event(
        "turn_context",
        json!({"turn_id":"b","cwd":"D:/other"}),
        4,
    ));
    events.push(event("response_item", json!({"type":"function_call","call_id":"other","name":"read_file","arguments":"{\"path\":\"src/main.rs\"}"}), 5));
    // A later directory must not alter the resource recorded for the call.
    events.push(event(
        "turn_context",
        json!({"turn_id":"b","cwd":"D:/later"}),
        6,
    ));
    events.push(event("response_item", json!({"type":"function_call_output","call_id":"other","output":"Process exited with code 0"}), 7));
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let snapshot = super::resources::query(&db, &id, None).unwrap();
    let file = snapshot
        .resources
        .iter()
        .find(|r| r.label == "D:/project/src/main.rs")
        .unwrap();
    assert_eq!(file.calls, 205);
    assert_eq!(file.touches.len(), 205);
    assert!(snapshot
        .resources
        .iter()
        .any(|r| r.label == "D:/other/src/main.rs"));
    assert!(!snapshot
        .resources
        .iter()
        .any(|r| r.label == "D:/later/src/main.rs"));
    assert_eq!(
        snapshot.revision,
        analysis::analyze(&db, &id, None).unwrap().revision
    );
    assert_eq!(
        snapshot
            .replay
            .entries
            .iter()
            .filter(|e| e.kind == "tool")
            .count(),
        206
    );
}

#[test]
fn resource_snapshot_collects_over_one_page_in_one_query() {
    let mut events = start();
    for i in 0..1100 {
        events.push(event("response_item", json!({"type":"function_call","call_id":format!("r{i}"),"name":"read_file","arguments":"{\"path\":\"src/main.rs\"}"}), 2));
    }
    let fixture = Fixture::new(events);
    let mut db = fixture.db();
    let id = fixture.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let snapshot = super::resources::query(&db, &id, None).unwrap();
    assert_eq!(
        snapshot
            .replay
            .entries
            .iter()
            .filter(|e| e.kind == "tool")
            .count(),
        1100
    );
    assert_eq!(snapshot.replay.entries.len() as u64, snapshot.replay.total);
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
    fn register_application(&self, db: &rusqlite::Connection, application: &str) -> String {
        let descriptor = super::adapters::describe(&self.path, "test", application, false).unwrap();
        catalog::register(db, &descriptor).unwrap();
        descriptor.id
    }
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

#[test]
fn review_packets_preserve_raw_evidence_and_detect_unindexed_source_changes() {
    use super::{review, review_rules};
    let mut events = start();
    events.push(event(
        "event_msg",
        json!({"type":"user_message","message":"保留历史约束并修复测试"}),
        2,
    ));
    events.extend(call("failed", json!({"cmd":"cargo test"}), 3, 4, false));
    events.extend(call("recovered", json!({"cmd":"cargo test"}), 5, 6, true));
    events.push(event("event_msg", json!({"type":"context_compacted"}), 7));
    let f = Fixture::new(events);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let request = TraceReviewRequest {
        session_id: id.clone(),
        turn_id: Some("a".into()),
        mode: "full".into(),
        ..Default::default()
    };
    let rules = review_rules::build(&db, &request).unwrap();
    assert!(rules.findings.iter().any(|f| f.category == "recovery"));
    assert!(rules.findings.iter().any(|f| f.category == "verification"));
    assert!(rules.findings.iter().any(|f| f.category == "context"));
    let cfg = crate::llm::LlmSettings {
        base_url: "http://127.0.0.1:9999".into(),
        model: "test".into(),
        api_key: "DO_NOT_SERIALIZE".into(),
    };
    let packet = review::prepare_with_config(&db, request, None, &cfg, || Ok(())).unwrap();
    assert!(!serde_json::to_string(&packet)
        .unwrap()
        .contains("DO_NOT_SERIALIZE"));
    assert!(packet
        .evidence
        .iter()
        .any(|e| e.text.contains("user_message")));
    assert!(!review::stale(&db, &packet.snapshots));
    let output=json!({"summary":"存在验证记录，产物待验收","findings":[{"category":"completion","title":"验证证据","detail":"仅工具成功","confidence":"unknown","evidenceIds":[packet.evidence[0].id],"recommendation":"验收产物","verification":"检查最终状态"}]}).to_string();
    let packet_id = packet.id.clone();
    review::save(&db, packet, &output).unwrap();
    assert!(review::load_packet(&db, &packet_id).is_err());
    f.append(event(
        "event_msg",
        json!({"type":"user_message","message":"补充要求"}),
        8,
    ));
    let history = review::reports(&db, &id).unwrap();
    assert!(history[0].stale);
    assert!(history[0]
        .evidence
        .iter()
        .any(|e| e.text.contains("user_message")));
}

#[test]
fn review_native_semantics_work_for_buddy_and_harness() {
    use super::{review, review_rules};
    let buddy = Fixture::new(vec![
        buddy_message("u1", "user", "检查"),
        json!({"type":"message","sessionId":"shared-native-id","id":"a1","parentId":"u1","role":"assistant","timestamp":1789430400000u64,"providerData":{"messageId":"r1"},"content":[{"type":"output_text","text":"完成"}]}),
        json!({"type":"summary","sessionId":"shared-native-id","summary":"用户要求保持不变"}),
    ]);
    let harness = Fixture::new(vec![
        json!({"type":"session","id":"h","version":1,"cwd":"D:/project"}),
        harness_event("turn/start", 1, json!({"turn":1})),
        harness_event("step/start", 2, json!({"turn":1,"step":1})),
        harness_event(
            "assistant/attempt",
            3,
            json!({"turn":1,"step":1,"attempt":1,"message":{"content":[{"type":"text","text":"timeout"}]}}),
        ),
        harness_event(
            "assistant/message",
            4,
            json!({"turn":1,"step":1,"attempt":2,"message":{"content":[{"type":"text","text":"ok"}]}}),
        ),
        harness_event("step/end", 5, json!({"turn":1,"step":1})),
        harness_event("approval/policy", 6, json!({"rules":["ask-before-write"]})),
    ]);
    for (fixture, app) in [(&buddy, "workbuddy"), (&harness, "deepseek-harness")] {
        let mut db = fixture.db();
        let id = fixture.register_application(&db, app);
        store::index(&mut db, &id, |_, _| Ok(())).unwrap();
        let request = TraceReviewRequest {
            session_id: id,
            mode: "constraints".into(),
            ..Default::default()
        };
        let rules = review_rules::build(&db, &request).unwrap();
        if app == "workbuddy" {
            assert!(rules
                .native
                .iter()
                .any(|n| n.parent_message_id.as_deref() == Some("u1")));
            assert!(rules
                .native
                .iter()
                .any(|n| n.detail.contains("用户要求保持不变")));
        } else {
            assert_eq!(rules.steps.len(), 1);
            assert_eq!(rules.steps[0].attempts, vec!["1", "2"]);
            assert_eq!(
                rules.steps[0].ended_at.unwrap() - rules.steps[0].started_at.unwrap(),
                3000
            );
            assert!(rules
                .native
                .iter()
                .any(|n| n.detail.contains("ask-before-write")));
        }
        let packet = review::prepare_with_config(
            &db,
            request,
            None,
            &crate::llm::LlmSettings {
                base_url: "http://localhost:9999".into(),
                model: "test".into(),
                ..Default::default()
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(packet.application, app);
        assert!(!packet.evidence.is_empty());
    }
}

#[test]
fn review_preparation_cancellation_does_not_save_partial_packet() {
    let f = Fixture::new(start());
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let result = super::review::prepare_with_config(
        &db,
        TraceReviewRequest {
            session_id: id,
            mode: "full".into(),
            ..Default::default()
        },
        None,
        &crate::llm::LlmSettings {
            base_url: "http://localhost:9999".into(),
            model: "test".into(),
            ..Default::default()
        },
        || Err("cancelled".into()),
    );
    assert_eq!(result.unwrap_err(), "cancelled");
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM trace_review_packets", [], |r| r
            .get::<_, u64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn review_family_keeps_per_session_evidence_and_excludes_other_applications() {
    use super::review;
    let f = Fixture::new(start());
    let mut db = f.db();
    let parent = f.register(&db);
    let mut child_events = start();
    child_events[0]["payload"]["id"] = json!("child-review");
    child_events[0]["payload"]["parent_session_id"] = json!("test-session");
    let child_fixture = Fixture::new(child_events);
    let child = child_fixture.register(&db);
    // Explicit metadata as used by the common family model.
    let mut descriptor = store::session(&db, &child).unwrap();
    descriptor.parent_id = Some("test-session".into());
    catalog::register(&db, &descriptor).unwrap();
    let other = Fixture::new(vec![buddy_message("u", "user", "other-app-private")]);
    other.register_application(&db, "workbuddy");
    let relatives = family::build(&mut db, &parent, || Ok(())).unwrap();
    assert_eq!(relatives.nodes.len(), 2);
    let packet = review::prepare_with_config(
        &db,
        TraceReviewRequest {
            session_id: parent.clone(),
            turn_id: Some("a".into()),
            mode: "collaboration".into(),
            include_family: true,
            ..Default::default()
        },
        Some(&relatives),
        &crate::llm::LlmSettings {
            base_url: "http://localhost:9999".into(),
            model: "test".into(),
            ..Default::default()
        },
        || Ok(()),
    )
    .unwrap();
    assert_eq!(packet.snapshots.len(), 2);
    assert!(!packet.relationships.is_empty());
    assert!(packet.evidence.iter().any(|e| e.session_id == child));
    assert!(packet.evidence.iter().any(|e| e.session_id == parent));
    assert!(!serde_json::to_string(&packet)
        .unwrap()
        .contains("other-app-private"));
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
fn pricing_buckets_preserve_request_context_and_isolate_provider_long_context() {
    let mut events = start();
    events.extend([
        usage(100, 0, 10, 2),
        usage(200, 0, 20, 3),
        usage(300000, 0, 30, 4),
    ]);
    let f = Fixture::new(events);
    let mut db = f.db();
    let id = f.register(&db);
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    db.execute(
        "UPDATE usage SET data=json_set(data,'$.provider','private') WHERE session=?1 AND line=6",
        [&id],
    )
    .unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    let standard = a
        .summary
        .models
        .iter()
        .find(|m| m.provider == "openai")
        .unwrap();
    assert!(!standard.session_long_context);
    assert_eq!(standard.pricing_buckets.len(), 2);
    assert_eq!(
        standard
            .pricing_buckets
            .iter()
            .map(|b| b.tokens.input)
            .sum::<u64>(),
        standard.tokens.input
    );
    assert!(standard
        .pricing_buckets
        .iter()
        .any(|b| b.context_tokens == Some(100)));
    assert!(standard
        .pricing_buckets
        .iter()
        .any(|b| b.context_tokens == Some(200)));
    assert!(
        a.summary
            .models
            .iter()
            .find(|m| m.provider == "private")
            .unwrap()
            .session_long_context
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

fn buddy_message(id: &str, role: &str, text: &str) -> Value {
    json!({"type":"message","id":id,"sessionId":"shared-native-id","cwd":"D:/project","timestamp":1789430400000u64,"role":role,"content":[{"type":"input_text","text":text}]})
}
fn harness_event(typ: &str, seq: u64, data: Value) -> Value {
    json!({"type":typ,"seq":seq,"time":1789430400000u64+seq*1000,"data":data})
}
#[test]
fn workbuddy_pairs_native_calls_and_deduplicates_request_usage() {
    let provider = json!({"model":"custom/model","conversationRequestId":"turn-request","messageId":"request-1","usage":{"inputTokens":100,"outputTokens":20,"inputTokensDetails":[{"cached_tokens":40}],"outputTokensDetails":[{"reasoning_tokens":5}]}});
    let f = Fixture::new(vec![
        buddy_message("u1", "user", "inspect"),
        json!({"type":"function_call","id":"c","sessionId":"shared-native-id","timestamp":1789430401000u64,"name":"read","callId":"call-1","arguments":"{}","providerData":provider}),
        json!({"type":"function_call_result","timestamp":1789430402000u64,"sessionId":"shared-native-id","name":"read","callId":"call-1","status":"completed","output":[{"type":"input_text","text":"ok"}]}),
        json!({"type":"message","role":"assistant","id":"a1","sessionId":"shared-native-id","timestamp":1789430403000u64,"providerData":provider,"content":[{"type":"output_text","text":"done"}]}),
        json!({"type":"message","role":"assistant","id":"a2","sessionId":"shared-native-id","timestamp":1789430404000u64,"providerData":{"conversationRequestId":"turn-request","messageId":"request-2","model":"custom/model","usage":{"inputTokens":30,"outputTokens":5}},"content":[{"type":"output_text","text":"another call"}]}),
        buddy_message("u2", "user", "next"),
    ]);
    let mut db = f.db();
    let id = f.register_application(&db, "workbuddy");
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.session.application, "workbuddy");
    assert_eq!(a.turns.len(), 2);
    assert!(a
        .turns
        .iter()
        .all(|t| t.status == "unknown" && t.ended_at.is_none()));
    assert_eq!(a.summary.usage_points, 2);
    assert_eq!(a.summary.tokens.input, 130);
    assert_eq!(a.summary.tokens.cached, 40);
    assert_eq!(a.summary.tool_count, 1);
    let call = store::tool_at_line(&db, &id, 2).unwrap();
    assert_eq!(call.result_line, Some(3));
    assert_eq!(call.status, "success");
    assert!(store::evidence(&db, &id, 2, 0)
        .unwrap()
        .text
        .contains("callId"));
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &id, None)
            .unwrap()
            .summary
            .tokens
            .input,
        130
    );
}
#[test]
fn harness_uses_explicit_turns_and_disjoint_tokens_with_stream_replacement() {
    let f = Fixture::new(vec![
        json!({"type":"session","version":0,"id":"shared-native-id","createdAt":1789430400000u64,"cwd":"D:/project"}),
        harness_event(
            "request/context",
            0,
            json!({"model":"deepseek-v4","provider":"custom"}),
        ),
        harness_event("turn/start", 0, json!({"turn":1})),
        harness_event(
            "request/context",
            1,
            json!({"model":"deepseek-v4","provider":"custom","contextWindow":1000}),
        ),
        harness_event(
            "user/message",
            2,
            json!({"content":[{"type":"text","text":"inspect"}]}),
        ),
        harness_event(
            "assistant/chunk",
            3,
            json!({"turn":1,"step":1,"chunk":{"type":"usage","usage":{"inputTokens":20,"cacheReadTokens":80,"outputTokens":8}}}),
        ),
        harness_event(
            "assistant/message",
            4,
            json!({"turn":1,"step":1,"message":{"role":"assistant","content":[{"type":"text","text":"done"}]},"usage":{"inputTokens":20,"cacheReadTokens":80,"cacheWriteTokens":5,"outputTokens":10,"reasoningTokens":3}}),
        ),
        harness_event(
            "tool/call",
            5,
            json!({"turn":1,"step":1,"callId":"c1","name":"read","arguments":"{}"}),
        ),
        harness_event(
            "tool/result",
            6,
            json!({"message":{"content":[{"type":"tool-result","toolCallId":"c1","isError":true,"content":[{"type":"text","text":"missing"}]}]}}),
        ),
        harness_event(
            "turn/end",
            7,
            json!({"turn":1,"reason":{"kind":"completed"}}),
        ),
        harness_event("plugin/unknown", 8, json!({"value":1})),
    ]);
    let mut db = f.db();
    let id = f.register_application(&db, "deepseek-harness");
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.turns.len(), 1);
    assert_eq!(a.turns[0].status, "completed");
    assert_eq!(a.summary.usage_points, 1);
    assert_eq!(a.summary.tokens.input, 105);
    assert_eq!(a.summary.tokens.output, 10);
    assert_eq!(a.summary.tokens.cached, 80);
    assert_eq!(a.summary.failed_tools, 1);
    assert_eq!(a.diagnostics.unknown_events, 1);
    assert_eq!(a.turns[0].model, "deepseek-v4");
}
#[test]
fn harness_seed_history_is_evidence_without_duplicate_billing() {
    let f = Fixture::new(vec![
        json!({"type":"session","version":0,"id":"child","parentSession":"parent","createdAt":1789430400000u64}),
        harness_event("turn/start", 0, json!({"turn":1})),
        harness_event(
            "assistant/message",
            1,
            json!({"turn":1,"step":1,"message":{"content":[{"type":"text","text":"inherited"}]},"usage":{"inputTokens":1000,"outputTokens":50}}),
        ),
        harness_event("session/end-seed", 2, json!({})),
        harness_event("turn/start", 3, json!({"turn":2})),
        harness_event(
            "assistant/message",
            4,
            json!({"turn":2,"step":1,"message":{"content":[{"type":"text","text":"own"}]},"usage":{"inputTokens":10,"outputTokens":5}}),
        ),
    ]);
    let mut db = f.db();
    let id = f.register_application(&db, "deepseek-harness");
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(a.summary.tokens.input, 10);
    assert_eq!(a.summary.message_count, 1);
    assert_eq!(a.turns.len(), 1);
    assert_eq!(a.session.parent_id.as_deref(), Some("parent"));
    assert!(store::evidence(&db, &id, 3, 0)
        .unwrap()
        .text
        .contains("inherited"));
}
#[test]
fn concatenated_zstd_frames_refresh_and_retain_original_evidence() {
    let f = Fixture::new(vec![]);
    let compressed = f.root.join("session.jsonl.zstd");
    let events = vec![
        json!({"type":"session","version":0,"id":"compressed","createdAt":1789430400000u64}),
        harness_event("turn/start", 0, json!({"turn":1})),
        harness_event(
            "user/message",
            1,
            json!({"content":[{"type":"text","text":"hello"}]}),
        ),
    ];
    let mut output = File::create(&compressed).unwrap();
    for event in events {
        output
            .write_all(&zstd::stream::encode_all(format!("{event}\n").as_bytes(), 1).unwrap())
            .unwrap();
    }
    drop(output);
    let mut db = f.db();
    let d = super::adapters::describe(&compressed, "test", "deepseek-harness", false).unwrap();
    catalog::register(&db, &d).unwrap();
    store::index(&mut db, &d.id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &d.id, None)
            .unwrap()
            .summary
            .message_count,
        1
    );
    assert!(store::evidence(&db, &d.id, 3, 0)
        .unwrap()
        .text
        .contains("hello"));
    let event = harness_event(
        "turn/end",
        2,
        json!({"turn":1,"reason":{"kind":"completed"}}),
    );
    OpenOptions::new()
        .append(true)
        .open(&compressed)
        .unwrap()
        .write_all(&zstd::stream::encode_all(format!("{event}\n").as_bytes(), 1).unwrap())
        .unwrap();
    assert!(store::evidence(&db, &d.id, 3, 0).is_err());
    store::index(&mut db, &d.id, |_, _| Ok(())).unwrap();
    assert_eq!(
        analysis::analyze(&db, &d.id, None).unwrap().turns[0].status,
        "completed"
    );
    assert!(store::evidence(&db, &d.id, 4, 0)
        .unwrap()
        .text
        .contains("turn/end"));
}
#[test]
fn application_sources_and_families_do_not_collide() {
    let f = Fixture::new(vec![buddy_message("u1", "user", "hello")]);
    let mut db = f.db();
    let id = f.register_application(&db, "workbuddy");
    let mut other = store::session(&db, &id).unwrap();
    other.id = "other-app".into();
    other.application = "deepseek-harness".into();
    other.parent_id = Some(other.native_id.clone());
    other.native_id = "child".into();
    catalog::register(&db, &other).unwrap();
    assert_eq!(
        family::build(&mut db, &id, || Ok(())).unwrap().nodes.len(),
        1
    );
    let first = catalog::add_source_for(&db, &f.root, "WorkBuddy", "workbuddy").unwrap();
    let second = catalog::add_source_for(&db, &f.root, "AI4SE", "deepseek-harness").unwrap();
    assert_ne!(first, second);
    assert!(super::adapters::describe(&f.path, "test", "deepseek-harness", false).is_err());
    assert!(catalog::add_source_for(&db, &f.root, "Unknown", "unknown").is_err());
}
#[test]
fn catalog_default_sources_follow_the_registry_view() {
    let root = std::env::temp_dir().join(format!("lml-trace-view-{:032x}", rand::random::<u128>()));
    let present = root.join("sessions");
    let missing = root.join("absent");
    let registered = root.join("registered");
    for path in [&present, &registered] {
        std::fs::create_dir_all(path).unwrap();
    }
    let db = store::open_at(&root).unwrap();
    catalog::add_source_for(&db, &registered, "用户目录", "opencode").unwrap();
    let view = [
        catalog::HarnessSessions {
            application: "claude",
            sessions_dir: present.clone(),
            label: None,
        },
        catalog::HarnessSessions {
            application: "opencode",
            sessions_dir: missing.clone(),
            label: None,
        },
    ];
    let scan = catalog::scan(&db, || Ok(()), &view).unwrap();
    let claude = scan
        .sources
        .iter()
        .find(|s| s.application == "claude")
        .unwrap();
    assert!(claude.available);
    assert_eq!(PathBuf::from(&claude.path), present.canonicalize().unwrap());
    let opencode = scan
        .sources
        .iter()
        .find(|s| s.application == "opencode")
        .unwrap();
    assert!(!opencode.available);
    assert_eq!(PathBuf::from(&opencode.path), missing);
    let user = scan.sources.iter().find(|s| s.label == "用户目录").unwrap();
    assert!(user.available);
    assert_eq!(user.application, "opencode");
    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}
/// OpenCode 的会话在数据目录的 SQLite 库里，按文件遍历得到 0 条；扫描要按库读。
#[test]
fn opencode_source_lists_sessions_from_its_database() {
    let root = std::env::temp_dir().join(format!("lml-trace-open-{:032x}", rand::random::<u128>()));
    let data = root.join("opencode");
    std::fs::create_dir_all(&data).unwrap();
    let database = data.join("opencode.db");
    {
        let db = rusqlite::Connection::open(&database).unwrap();
        db.execute_batch(
            "CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, directory TEXT, model TEXT, time_created INTEGER, time_updated INTEGER);
             CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
             CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);",
        )
        .unwrap();
        for (id, title, model, created) in [
            ("ses_a", "第一个", "plain-model", 1_789_799_419_000i64),
            (
                "ses_b",
                "第二个",
                r#"{"id":"deepseek-v4.1-flash","providerID":"dhc-htss"}"#,
                1_789_799_420_000i64,
            ),
        ] {
            db.execute(
                "INSERT INTO session(id,title,directory,model,time_created,time_updated) VALUES (?1,?2,'/work/demo',?3,?4,?4)",
                rusqlite::params![id, title, model, created],
            )
            .unwrap();
        }
        db.execute(
            "INSERT INTO message(id,session_id,time_created,data) VALUES ('msg_a','ses_a',1789799419754,?1)",
            rusqlite::params![
                r#"{"role":"assistant","tokens":{"input":1000,"output":200,"reasoning":50,"cache":{"read":300,"write":40}}}"#
            ],
        )
        .unwrap();
    }

    let index = store::open_at(&root.join("index")).unwrap();
    let view = [catalog::HarnessSessions {
        application: "opencode",
        sessions_dir: data.clone(),
        label: None,
    }];
    let scan = catalog::scan(&index, || Ok(()), &view).unwrap();
    assert_eq!(scan.sessions.len(), 2, "{:?}", scan.warnings);
    let source = scan
        .sources
        .iter()
        .find(|source| source.application == "opencode")
        .unwrap();
    assert!(source.available);
    assert_eq!(scan.sessions[0].native_id, "ses_b", "按修改时间倒序");
    assert_eq!(scan.sessions[0].title, "第二个");
    assert_eq!(scan.sessions[0].model, "deepseek-v4.1-flash");
    assert_eq!(scan.sessions[0].provider, "dhc-htss");
    assert_eq!(scan.sessions[0].source_id, source.id);
    assert_eq!(scan.sessions[0].modified_at, 1_789_799_420_000);
    assert_eq!(scan.sessions[1].native_id, "ses_a");
    assert_eq!(scan.sessions[1].model, "plain-model");
    assert_eq!(scan.sessions[1].provider, "");
    assert_eq!(
        PathBuf::from(&scan.sessions[1].path),
        database.canonicalize().unwrap()
    );
    assert_eq!(
        scan.sessions[1].original_path,
        Some(scan.sessions[1].path.clone())
    );

    // 会话行只带元数据；Token 在 message 行里，经展开与归一后落进共享 Tokens 模型。
    let connection = super::adapters::opencode::open(&database).unwrap();
    let lines = super::adapters::opencode::lines(&connection, "ses_a").unwrap();
    let mut state = super::parser::ParserState::default();
    let mut tokens = TraceTokens::default();
    for (index, raw) in lines.iter().enumerate() {
        if let Some((_, folded)) =
            super::adapters::opencode::normalize(raw, index as u64 + 1, &mut state).usage
        {
            tokens = folded;
        }
    }
    assert_eq!(tokens.input, 1340);
    assert_eq!(tokens.cached, 300);
    assert_eq!(tokens.cache_write, 40);
    assert_eq!(tokens.output, 250);
    assert_eq!(tokens.reasoning, 50);

    drop(index);
    let _ = std::fs::remove_dir_all(&root);
}

/// OpenCode 没有按会话的日志文件：index 先展开成 decoded 快照，再走共享解析。
#[test]
fn opencode_session_indexes_through_a_decoded_snapshot() {
    let root =
        std::env::temp_dir().join(format!("lml-trace-oc-idx-{:032x}", rand::random::<u128>()));
    let data = root.join("opencode");
    std::fs::create_dir_all(&data).unwrap();
    let database = data.join("opencode.db");
    const CREATED: i64 = 1_789_799_419_754;
    {
        let db = rusqlite::Connection::open(&database).unwrap();
        db.execute_batch(
            "CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, directory TEXT, model TEXT, time_created INTEGER, time_updated INTEGER);
             CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
             CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);",
        )
        .unwrap();
        db.execute(
            "INSERT INTO session(id,title,directory,model,time_created,time_updated) VALUES ('ses_index','索引测试','/work/demo',?1,?2,?2)",
            rusqlite::params![r#"{"id":"deepseek-v4.1-flash","providerID":"dhc-htss"}"#, CREATED],
        )
        .unwrap();
        db.execute(
            "INSERT INTO message(id,session_id,time_created,data) VALUES ('msg_u','ses_index',?1,'{\"role\":\"user\"}')",
            rusqlite::params![CREATED + 10],
        )
        .unwrap();
        db.execute(
            "INSERT INTO message(id,session_id,time_created,data) VALUES ('msg_a','ses_index',?1,?2)",
            rusqlite::params![
                CREATED + 20,
                r#"{"role":"assistant","tokens":{"input":1000,"output":200,"reasoning":50,"cache":{"read":300,"write":40}}}"#
            ],
        )
        .unwrap();
        for (id, message, created, data) in [
            ("prt_1".to_string(), "msg_u", CREATED + 11, r#"{"type":"text","text":"跑一下测试"}"#.to_string()),
            ("prt_2".to_string(), "msg_a", CREATED + 21, r#"{"type":"text","text":"好的"}"#.to_string()),
            (
                "prt_3".to_string(),
                "msg_a",
                CREATED + 22,
                r#"{"type":"tool","callID":"call_1","tool":"bash","state":{"status":"completed","input":{"command":"cargo test"},"output":"ok","time":{"start":1789799419773,"end":1789799419900}}}"#.to_string(),
            ),
        ] {
            db.execute(
                "INSERT INTO part(id,message_id,session_id,time_created,data) VALUES (?1,?2,'ses_index',?3,?4)",
                rusqlite::params![format!("part-{id}"), message, created, data],
            )
            .unwrap();
        }
    }

    let path = database.canonicalize().unwrap();
    let descriptor = {
        let connection = super::adapters::opencode::open(&path).unwrap();
        super::adapters::opencode::sessions(&connection, &path).unwrap()[0].clone()
    };
    let mut index = store::open_at(&root.join("index")).unwrap();
    catalog::register(&index, &descriptor).unwrap();
    index_session(&mut index, &descriptor.id);

    let events = count(&index, "events", &descriptor.id);
    assert!(events >= 5, "events={events}");
    let usage = count(&index, "usage", &descriptor.id);
    assert_eq!(usage, 1);
    let data: String = index
        .query_row(
            "SELECT data FROM usage WHERE session=?1",
            [&descriptor.id],
            |r| r.get(0),
        )
        .unwrap();
    let usage: TraceUsage = serde_json::from_str(&data).unwrap();
    assert_eq!(usage.tokens.input, 1340);
    assert_eq!(usage.tokens.cached, 300);
    assert_eq!(usage.tokens.cache_write, 40);
    assert_eq!(usage.tokens.output, 250);
    assert_eq!(usage.tokens.reasoning, 50);
    assert!(
        super::analysis::analyze(&index, &descriptor.id, None)
            .unwrap()
            .summary
            .tool_count
            >= 1
    );

    let decoded = root.join("index").join("decoded");
    let snapshots = snapshot_files(&decoded, &descriptor.id);
    assert_eq!(snapshots.len(), 1, "{snapshots:?}");
    let indexed = store::session(&index, &descriptor.id).unwrap();
    assert!(
        PathBuf::from(&indexed.path).ends_with(&snapshots[0]),
        "{}",
        indexed.path
    );

    // 数据库没变，第二次索引直接复用同一份快照与检查点。
    index_session(&mut index, &descriptor.id);
    assert_eq!(count(&index, "events", &descriptor.id), events);
    assert_eq!(snapshot_files(&decoded, &descriptor.id).len(), 1);

    // 库里追加一条消息后重新索引：快照换新的，旧快照与 .partial 都不留。
    {
        let db = rusqlite::Connection::open(&database).unwrap();
        db.execute(
            "INSERT INTO part(id,message_id,session_id,time_created,data) VALUES ('part-late','msg_a','ses_index',?1,'{\"type\":\"text\",\"text\":\"再补一句\"}')",
            rusqlite::params![CREATED + 30],
        )
        .unwrap();
    }
    index_session(&mut index, &descriptor.id);
    assert_eq!(count(&index, "events", &descriptor.id), events + 1);
    let after = snapshot_files(&decoded, &descriptor.id);
    assert_eq!(after.len(), 1, "{after:?}");
    let grown = store::session(&index, &descriptor.id).unwrap();
    assert!(
        PathBuf::from(&grown.path).ends_with(&after[0]),
        "{}",
        grown.path
    );

    drop(index);
    let _ = std::fs::remove_dir_all(&root);
}

fn index_session(db: &mut rusqlite::Connection, id: &str) {
    store::index(db, id, |_, _| Ok(())).unwrap();
}

fn count(db: &rusqlite::Connection, table: &str, session: &str) -> u64 {
    db.query_row(
        &format!("SELECT COUNT(*) FROM {table} WHERE session=?1"),
        [session],
        |r| r.get(0),
    )
    .unwrap()
}

/// 该会话在 decoded 目录下的快照文件名；顺带确认没有 .partial 残留。
fn snapshot_files(decoded: &std::path::Path, session: &str) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(decoded)
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(&format!("{session}-")))
        .collect();
    assert!(
        !names.iter().any(|name| name.ends_with(".partial")),
        "{names:?}"
    );
    names.sort();
    names
}

/// Claude 走同一条共享路径：transcripts 的 JSONL 直接进解析器，没有 Token 行就不造用量。
#[test]
fn claude_transcript_indexes_through_the_shared_path() {
    let root =
        std::env::temp_dir().join(format!("lml-trace-claude-{:032x}", rand::random::<u128>()));
    std::fs::create_dir_all(&root).unwrap();
    let file = root.join("ses_0118a5a15ffexJBiA4FODYdOLz.jsonl");
    let lines = [
        r#"{"type":"user","timestamp":"2026-08-11T01:35:15.874Z","content":"帮我调查 Evomap"}"#,
        r#"{"type":"tool_use","timestamp":"2026-08-11T01:36:23.580Z","tool_name":"web_search","tool_input":{"query":"Evomap"}}"#,
        r#"{"type":"tool_result","timestamp":"2026-08-11T01:36:25.292Z","tool_name":"web_search","tool_input":{"query":"Evomap"},"tool_output":{"results":["evomap.ai"]}}"#,
        r#"{"type":"user","timestamp":"2026-08-11T01:40:00.000Z","content":"再看他们的定价"}"#,
    ];
    std::fs::write(&file, format!("{}\n", lines.join("\n"))).unwrap();

    let mut db = store::open_at(&root.join("index")).unwrap();
    let descriptor = super::adapters::describe(&file, "test", "claude", false).unwrap();
    assert_eq!(descriptor.native_id, "ses_0118a5a15ffexJBiA4FODYdOLz");
    catalog::register(&db, &descriptor).unwrap();
    index_session(&mut db, &descriptor.id);

    let analyzed = super::analysis::analyze(&db, &descriptor.id, None).unwrap();
    assert!(analyzed.summary.event_count >= 4, "{:?}", analyzed.summary);
    assert!(analyzed.summary.tool_count >= 1);
    assert_eq!(
        analyzed.summary.usage_points, 0,
        "transcripts 没有逐次 Token，不能造出用量"
    );
    assert!(analyzed
        .diagnostics
        .warnings
        .iter()
        .any(|w| w.contains("Token")));
    assert!(store::evidence(&db, &descriptor.id, 1, 0)
        .unwrap()
        .text
        .contains("Evomap"));

    drop(db);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn applications_cover_six_log_kinds_and_report_usage_support() {
    assert_eq!(
        super::adapters::APPLICATIONS,
        [
            "codex",
            "workbuddy",
            "deepseek-harness",
            "dsh",
            "claude",
            "opencode"
        ]
    );
    for application in super::adapters::APPLICATIONS {
        assert!(super::adapters::validate(application).is_ok());
        assert!(!super::adapters::label(application).is_empty());
    }
    assert!(!super::adapters::records_usage("claude"));
    assert!(super::adapters::records_usage("opencode"));
}
#[test]
fn claude_session_without_usage_prices_as_unknown() {
    let f = Fixture::new(vec![
        json!({"type":"user","timestamp":"2026-09-15T00:00:01.000Z","content":"检查日志"}),
        json!({"type":"tool_use","timestamp":"2026-09-15T00:00:02.000Z","tool_name":"Read","tool_input":{"path":"a.jsonl"}}),
        json!({"type":"tool_result","timestamp":"2026-09-15T00:00:03.000Z","tool_name":"Read","tool_input":{"path":"a.jsonl"},"tool_output":"ok"}),
    ]);
    let mut db = f.db();
    let id = f.register_application(&db, "claude");
    store::index(&mut db, &id, |_, _| Ok(())).unwrap();
    let analyzed = analysis::analyze(&db, &id, None).unwrap();
    assert_eq!(analyzed.summary.usage_points, 0);
    assert_eq!(
        analyzed.summary.tokens.input + analyzed.summary.tokens.output,
        0
    );
    assert!(analyzed
        .diagnostics
        .warnings
        .iter()
        .any(|w| w.contains("Token")));
    let cost = super::cost::calculate_indexed(
        &analyzed.summary,
        &super::cost::PriceIndex::new(Vec::new()),
    );
    assert_eq!(cost.usd, None);
    assert!(!cost.complete);
    assert!(cost.rows.is_empty());
}
#[test]
fn legacy_codex_catalog_rows_remain_readable() {
    let f = Fixture::new(start());
    let db = f.db();
    let id = f.register(&db);
    db.execute(
        "UPDATE sessions SET data=json_remove(data,'$.application','$.originalPath') WHERE id=?1",
        [&id],
    )
    .unwrap();
    assert_eq!(store::session(&db, &id).unwrap().application, "codex");
}

/// Optional local integration check: prints only counts, never conversation content.
#[test]
#[ignore = "requires an explicitly selected local log via LML_TRACE_SMOKE_FILE and LML_TRACE_SMOKE_APP"]
fn local_application_log_smoke() {
    let file = PathBuf::from(std::env::var("LML_TRACE_SMOKE_FILE").expect("select a log"));
    let application = std::env::var("LML_TRACE_SMOKE_APP").expect("select an application");
    let f = Fixture::new(vec![]);
    let mut db = f.db();
    let descriptor = super::adapters::describe(&file, "test", &application, false).unwrap();
    catalog::register(&db, &descriptor).unwrap();
    store::index(&mut db, &descriptor.id, |_, _| Ok(())).unwrap();
    let a = analysis::analyze(&db, &descriptor.id, None).unwrap();
    assert!(a.summary.event_count > 0);
    assert!(a.summary.tool_count > 0);
    assert!(a.summary.usage_points > 0);
    let starts: u64 = db.query_row("SELECT COUNT(*) FROM events WHERE session=?1 AND kind='lifecycle' AND duplicate=0 AND json_extract(data,'$.eventType')='turn/start'", [&descriptor.id], |r|r.get(0)).unwrap();
    if application == "deepseek-harness" {
        println!("explicit_turn_starts={starts}");
    }
    assert!(!store::evidence(&db, &descriptor.id, 1, 0)
        .unwrap()
        .text
        .is_empty());
    println!("app={} turns={} events={} tools={} usage_points={} input={} cached={} output={} unknown_events={}",application,a.turns.len(),a.summary.event_count,a.summary.tool_count,a.summary.usage_points,a.summary.tokens.input,a.summary.tokens.cached,a.summary.tokens.output,a.diagnostics.unknown_events);
}

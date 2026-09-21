//! Additional facts extracted while the complete source record is available.
//! No command text is executed. Estimates are text footprints, not API usage.
use super::{dto::TraceEvent, parser};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

pub fn target(arguments: &str) -> Option<String> {
    let v = serde_json::from_str::<Value>(arguments).ok()?;
    for key in ["file_path", "filePath", "path", "url", "filename"] {
        if let Some(s) = v[key].as_str().filter(|s| !s.is_empty()) {
            return Some(parser::digest(format!("{key}:{s}")));
        }
    }
    // Deliberately conservative: only known validation commands get a family.
    // Same command family is a heuristic target, not proof of equal intent.
    let cmd = v["cmd"].as_str().or_else(|| v["command"].as_str())?;
    let words: Vec<_> = cmd.split_whitespace().take(3).collect();
    let family = if words.starts_with(&["cargo", "test"]) {
        "cargo test"
    } else if words.starts_with(&["npm", "test"]) || words.starts_with(&["npm.cmd", "test"]) {
        "npm test"
    } else if words.starts_with(&["npm", "run", "typecheck"])
        || words.starts_with(&["npm.cmd", "run", "typecheck"])
    {
        "npm run typecheck"
    } else if words
        .first()
        .is_some_and(|w| ["pytest", "vitest"].contains(w))
    {
        words[0]
    } else {
        return None;
    };
    Some(parser::digest(format!(
        "{family}:{}",
        v["workdir"]
            .as_str()
            .or_else(|| v["cwd"].as_str())
            .unwrap_or("")
    )))
}

fn collect_ids(v: &Value, ids: &mut Vec<String>, depth: usize) {
    if depth > 5 || ids.len() >= 128 {
        return;
    }
    if let Some(o) = v.as_object() {
        for (k, v) in o {
            if [
                "agent_id",
                "agentId",
                "thread_id",
                "threadId",
                "receiver_thread_id",
                "receiver_thread_ids",
                "receiverThreadId",
                "receiverThreadIds",
                "agent_ids",
                "ids",
                "target",
            ]
            .contains(&k.as_str())
            {
                if let Some(s) = v.as_str() {
                    if s.len() <= 200 {
                        ids.push(s.into());
                    }
                }
                if let Some(a) = v.as_array() {
                    ids.extend(
                        a.iter()
                            .filter_map(Value::as_str)
                            .take(128)
                            .filter(|s| s.len() <= 200)
                            .map(str::to_owned),
                    );
                }
            } else if matches!(k.as_str(), "result" | "output" | "data") {
                collect_ids(v, ids, depth + 1);
            }
        }
    }
}

pub fn tool(
    db: &Connection,
    session: &str,
    id: &str,
    name: &str,
    arguments: &str,
    output: Option<&str>,
    record: &Value,
) -> Result<(), String> {
    let mut ids = Vec::new();
    let name = name.to_ascii_lowercase();
    if [
        "agent",
        "spawn",
        "wait",
        "collab",
        "send_message",
        "send_input",
        "followup",
    ]
    .iter()
    .any(|s| name.contains(s))
    {
        if let Ok(v) = serde_json::from_str::<Value>(arguments) {
            collect_ids(&v, &mut ids, 0);
        }
        if let Some(output) = output {
            if let Ok(v) = serde_json::from_str::<Value>(output) {
                collect_ids(&v, &mut ids, 0);
            }
        }
        collect_ids(record, &mut ids, 0);
    }
    let previous: Option<String> = db
        .query_row(
            "SELECT agent_ids FROM tool_details WHERE session=?1 AND id=?2",
            params![session, id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(previous) = previous {
        ids.extend(serde_json::from_str::<Vec<String>>(&previous).map_err(|e| e.to_string())?);
    }
    ids.sort();
    ids.dedup();
    ids.truncate(128);
    let target = target(arguments);
    db.execute("INSERT INTO tool_details(session,id,target,agent_ids,output_chars) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(session,id) DO UPDATE SET target=COALESCE(excluded.target,tool_details.target),agent_ids=CASE WHEN excluded.agent_ids='[]' THEN tool_details.agent_ids ELSE excluded.agent_ids END,output_chars=MAX(tool_details.output_chars,excluded.output_chars)",params![session,id,target,serde_json::to_string(&ids).map_err(|e|e.to_string())?,output.map(|s|s.chars().count() as u64).unwrap_or(0)]).map_err(|e|e.to_string())?;
    Ok(())
}

fn tagged_parts(text: &str) -> Vec<(&'static str, usize)> {
    let mut parts = Vec::new();
    let mut remainder = text.to_owned();
    for (tag, category) in [
        ("skills_instructions", "skills"),
        ("environment_context", "environment"),
    ] {
        let start_tag = format!("<{tag}>");
        let end_tag = format!("</{tag}>");
        while let Some(start) = remainder.find(&start_tag) {
            let Some(end) = remainder[start..]
                .find(&end_tag)
                .map(|n| start + n + end_tag.len())
            else {
                break;
            };
            parts.push((category, end - start));
            remainder.replace_range(start..end, "");
        }
    }
    parts.push(("instructions", remainder.len()));
    parts
}

pub fn footprint(
    db: &Connection,
    session: &str,
    event: &TraceEvent,
    raw: &Value,
) -> Result<(), String> {
    if event.duplicate {
        return Ok(());
    }
    let p = &raw["payload"];
    let parts = if raw["type"] == "session_meta" {
        tagged_parts(&parser::text(&p["base_instructions"]))
    } else if event.kind == "user"
        && (event.text.contains("<skills_instructions>")
            || event.text.contains("<environment_context>"))
    {
        tagged_parts(&event.text)
    } else {
        let category = match event.kind.as_str() {
            "user" => "user",
            "assistant" => "assistant",
            "reasoning" => "reasoning",
            "system" | "developer" => "instructions",
            "tool" => "tool_input",
            "tool_result" => "tool_output",
            _ => return Ok(()),
        };
        // Tool previews are bounded: obtain the original untruncated field here.
        let item = if p["item"].is_object() { &p["item"] } else { p };
        let bytes = if event.kind == "tool" {
            item.get("arguments")
                .or_else(|| item.get("input"))
                .or_else(|| item.get("command"))
                .map(|v| {
                    v.as_str()
                        .map(str::len)
                        .unwrap_or_else(|| v.to_string().len())
                })
                .unwrap_or(0)
        } else if event.kind == "tool_result" {
            item.get("output")
                .or_else(|| item.get("result"))
                .or_else(|| item.get("aggregated_output"))
                .or_else(|| item.get("content"))
                .map(|v| {
                    v.as_str()
                        .map(str::len)
                        .unwrap_or_else(|| v.to_string().len())
                })
                .unwrap_or(0)
        } else {
            event.text.len()
        };
        vec![(category, bytes)]
    };
    for (category, bytes) in parts.into_iter().filter(|(_, b)| *b > 0) {
        db.execute("INSERT INTO footprints(session,line,turn,category,bytes) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(session,line,category) DO UPDATE SET bytes=bytes+excluded.bytes",params![session,event.line,event.turn_id,category,bytes as u64]).map_err(|e|e.to_string())?;
    }
    Ok(())
}

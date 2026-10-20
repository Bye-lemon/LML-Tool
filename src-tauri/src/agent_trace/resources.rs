//! Resource facts from explicit fields, patch headers, and supported literal command operands.
use super::{dto::*, parser, store};
use rusqlite::{params, Connection};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

fn path_label(path: &str, cwd: &str) -> String {
    let path = path.replace('\\', "/");
    let absolute = path.starts_with('/') || path.as_bytes().get(1) == Some(&b':');
    let joined = if absolute || cwd.is_empty() {
        path
    } else {
        format!("{}/{path}", cwd.replace('\\', "/").trim_end_matches('/'))
    };
    let mut parts: Vec<&str> = Vec::new();
    for (index, part) in joined.split('/').enumerate() {
        match part {
            "" if index > 0 && !(index == 1 && joined.starts_with("//")) => {}
            "." => {}
            ".." if parts
                .last()
                .is_some_and(|p| *p != ".." && !p.is_empty() && !p.ends_with(':')) =>
            {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    let normalized = parts.join("/");
    if normalized.ends_with(':') && joined.as_bytes().get(2) == Some(&b'/') {
        format!("{normalized}/")
    } else {
        normalized
    }
}

#[cfg(test)]
pub fn index(
    db: &Connection,
    session: &str,
    tool: &str,
    name: &str,
    arguments: &str,
) -> Result<(), String> {
    index_at(db, session, tool, name, arguments, "")
}

// Decode only literal strings. Dynamic JavaScript and shell expansions are never evaluated.
fn literal(source: &str) -> Option<(String, usize)> {
    let quote = source.chars().next()?;
    if !['\"', '\''].contains(&quote) {
        return None;
    }
    let mut escaped = false;
    for (i, c) in source.char_indices().skip(1) {
        if !escaped && c == quote {
            let raw = &source[..=i];
            let value = if quote == '\"' {
                serde_json::from_str::<String>(raw).ok()?
            } else {
                raw[1..raw.len() - 1]
                    .replace("\\'", "'")
                    .replace("\\\\", "\\")
            };
            return Some((value, i + 1));
        }
        escaped = c == '\\' && !escaped;
    }
    None
}

fn shell_files(command: &str) -> Vec<(String, &'static str)> {
    let mut result = Vec::new();
    // Recognize literal operands of a small set of file-oriented commands.
    // Unknown commands, variables, wildcards, and script expressions remain unresolved.
    let mut segments = Vec::new();
    let mut tokens = Vec::new();
    let mut token = String::new();
    let mut quote = None;
    for c in command.chars() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            } else {
                token.push(c);
            }
        } else if c == '\'' || c == '"' {
            quote = Some(c);
        } else if [';', '|', '\n', '&'].contains(&c) {
            if !token.is_empty() {
                tokens.push(std::mem::take(&mut token));
            }
            if !tokens.is_empty() {
                segments.push(std::mem::take(&mut tokens));
            }
        } else if c.is_whitespace() {
            if !token.is_empty() {
                tokens.push(std::mem::take(&mut token));
            }
        } else {
            token.push(c);
        }
    }
    if quote.is_some() {
        return result;
    }
    if !token.is_empty() {
        tokens.push(token);
    }
    if !tokens.is_empty() {
        segments.push(tokens);
    }
    for tokens in segments {
        let Some(verb) = tokens.first() else {
            continue;
        };
        let lower = verb.to_ascii_lowercase();
        let operation = match lower.as_str() {
            "get-content" | "gc" | "cat" | "type" | "head" | "tail" => "read",
            "rg" | "grep" | "get-childitem" | "ls" | "dir" => "search",
            "out-file" => "write",
            _ => continue,
        };
        let mut skip = false;
        let mut pattern = lower == "rg" || lower == "grep";
        let files_mode = tokens.iter().any(|t| t == "--files");
        let mut end_options = false;
        for token in tokens.iter().skip(1) {
            if skip {
                skip = false;
                continue;
            }
            if token == "--" {
                end_options = true;
                continue;
            }
            if !end_options && token.starts_with('-') {
                skip = [
                    "-n",
                    "-c",
                    "-encoding",
                    "-totalcount",
                    "-tail",
                    "-first",
                    "-last",
                    "-g",
                    "--glob",
                    "-t",
                    "--type",
                    "-m",
                    "--max-count",
                    "-A",
                    "-B",
                    "-C",
                ]
                .contains(&token.as_str())
                    && !(["rg", "grep"].contains(&lower.as_str())
                        && ["-n", "-c"].contains(&token.as_str()));
                if ["-e", "--regexp"].contains(&token.as_str()) {
                    skip = true;
                    pattern = false;
                }
                continue;
            }
            if pattern && !files_mode {
                pattern = false;
                continue;
            }
            if token.chars().any(|c| "$*?{}()<>`".contains(c)) {
                continue;
            }
            if !token.is_empty() && !token.chars().all(|c| c.is_ascii_digit()) {
                result.push((token.clone(), operation));
            }
        }
    }
    result
}

// Find literal tools.foo({...}) calls in the orchestration wrapper, without running JS.
fn wrapped_calls(source: &str) -> Vec<(String, Value)> {
    let mut calls = Vec::new();
    let mut offset = 0;
    while offset < source.len() {
        let tail = &source[offset..];
        if tail.starts_with("//") {
            offset += tail.find('\n').unwrap_or(tail.len());
            continue;
        }
        if tail.starts_with("/*") {
            offset += tail.find("*/").map_or(tail.len(), |end| end + 2);
            continue;
        }
        if let Some(stripped) = tail.strip_prefix('`') {
            offset += stripped.find('`').map_or(tail.len(), |end| end + 2);
            continue;
        }
        if let Some((_, used)) = literal(tail) {
            offset += used;
            continue;
        }
        if let Some(after) = tail.strip_prefix("tools.") {
            let end = after
                .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .unwrap_or(after.len());
            let name = &after[..end];
            let args = after[end..].trim_start();
            if let Some(args) = args.strip_prefix('(').map(str::trim_start) {
                if let Some((value, used)) = literal(args) {
                    if args[used..].trim_start().starts_with(')') {
                        calls.push((name.to_owned(), Value::String(value)));
                    }
                } else if let Some(stripped) = args.strip_prefix('{') {
                    let mut stream = serde_json::Deserializer::from_str(args).into_iter::<Value>();
                    if let Some(Ok(value)) = stream.next() {
                        if args[stream.byte_offset()..].trim_start().starts_with(')') {
                            calls.push((name.to_owned(), value));
                        }
                        offset += tail.chars().next().unwrap().len_utf8();
                        continue;
                    }
                    let mut fields = serde_json::Map::new();
                    let mut rest = stripped;
                    loop {
                        rest = rest.trim_start();
                        let (key, used) = if let Some(pair) = literal(rest) {
                            pair
                        } else {
                            let end = rest
                                .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                                .unwrap_or(rest.len());
                            if end == 0 {
                                break;
                            }
                            (rest[..end].to_owned(), end)
                        };
                        let Some(value_source) = rest[used..].trim_start().strip_prefix(':') else {
                            break;
                        };
                        let value_source = value_source.trim_start();
                        let (value, used) = if let Some((value, used)) = literal(value_source) {
                            (Value::String(value), used)
                        } else {
                            let mut stream = serde_json::Deserializer::from_str(value_source)
                                .into_iter::<Value>();
                            let Some(Ok(value)) = stream.next() else {
                                break;
                            };
                            (value, stream.byte_offset())
                        };
                        rest = value_source[used..].trim_start();
                        if !rest.starts_with([',', '}']) {
                            break;
                        }
                        fields.insert(key, value);
                        if let Some(next) = rest.strip_prefix(',') {
                            rest = next;
                        } else {
                            break;
                        }
                    }
                    if !fields.is_empty()
                        && rest
                            .strip_prefix('}')
                            .is_some_and(|tail| tail.trim_start().starts_with(')'))
                    {
                        calls.push((name.to_owned(), Value::Object(fields)));
                    }
                }
            }
        }
        offset += tail.chars().next().unwrap().len_utf8();
    }
    calls
}

pub fn index_at(
    db: &Connection,
    session: &str,
    tool: &str,
    name: &str,
    arguments: &str,
    context_cwd: &str,
) -> Result<(), String> {
    if name == "functions.exec" || name == "exec" {
        let source =
            serde_json::from_str::<String>(arguments).unwrap_or_else(|_| arguments.to_owned());
        for (nested_name, args) in wrapped_calls(&source) {
            if nested_name != "exec" && nested_name != "functions.exec" {
                index_at(
                    db,
                    session,
                    tool,
                    &nested_name,
                    &args.to_string(),
                    context_cwd,
                )?;
            }
        }
    }
    // Structured nested resources (web requests, multi-file tools) retain this call's evidence.
    let structured = serde_json::from_str::<Value>(arguments).unwrap_or(Value::Null);
    let nested_cwd = structured["workdir"]
        .as_str()
        .or_else(|| structured["cwd"].as_str())
        .unwrap_or(context_cwd);
    let nested_cwd = path_label(nested_cwd, context_cwd);
    if let Some(object) = structured.as_object() {
        for nested in object.values() {
            match nested {
                Value::Object(_) => {
                    index_at(db, session, tool, name, &nested.to_string(), &nested_cwd)?
                }
                Value::Array(items) => {
                    for item in items.iter().filter(|v| v.is_object()) {
                        index_at(db, session, tool, name, &item.to_string(), &nested_cwd)?;
                    }
                }
                _ => {}
            }
        }
    }
    // Result records often omit arguments: keep facts extracted from the call.
    let value = serde_json::from_str::<Value>(arguments).unwrap_or(Value::Null);
    let cwd = value["workdir"]
        .as_str()
        .or_else(|| value["cwd"].as_str())
        .unwrap_or(context_cwd);
    let cwd = path_label(cwd, context_cwd);
    let category = parser::category(name);
    let mut facts: BTreeSet<(String, String, String)> = BTreeSet::new();
    let mut add = |kind: &str, label: String, op: &str| {
        if !label.trim().is_empty() && label.len() <= 4096 {
            facts.insert((kind.into(), label, op.into()));
        }
    };
    // Every paired call has a tool node, including calls whose resource cannot be inferred.
    add(
        if category == "mcp" {
            "mcp"
        } else if category == "agent" {
            "agent"
        } else {
            "tool"
        },
        name.into(),
        "call",
    );
    let operation = match category {
        "read" => "read",
        "write" => "write",
        "search" => "search",
        _ => "reference",
    };
    for key in [
        "file_path",
        "filePath",
        "path",
        "filename",
        "file",
        "target_file",
    ] {
        if let Some(path) = value[key].as_str().filter(|p| !p.trim().is_empty()) {
            if !path.contains("://") {
                add("file", path_label(path, &cwd), operation);
            }
        }
    }
    for key in ["paths", "files", "file_paths", "referenced_image_paths"] {
        if let Some(paths) = value[key].as_array() {
            for path in paths.iter().filter_map(Value::as_str) {
                add("file", path_label(path, &cwd), operation);
            }
        }
    }
    // apply_patch is a freeform tool: only its explicit patch headers are paths.
    if name.ends_with("apply_patch") {
        let patch = value
            .as_str()
            .or_else(|| value["patch"].as_str())
            .or_else(|| value["input"].as_str())
            .unwrap_or(arguments);
        for line in patch.lines() {
            for prefix in [
                "*** Add File: ",
                "*** Update File: ",
                "*** Delete File: ",
                "*** Move to: ",
            ] {
                if let Some(path) = line.strip_prefix(prefix) {
                    add("file", path_label(path.trim(), &cwd), "write");
                }
            }
        }
    }
    for key in ["url", "uri", "ref_id"] {
        if let Some(host) = value[key]
            .as_str()
            .and_then(|u| reqwest::Url::parse(u).ok())
            .and_then(|u| u.host_str().map(str::to_owned))
        {
            add("web", host, "reference");
        }
    }
    if category == "shell" {
        if let Some(command) = value["cmd"].as_str().or_else(|| value["command"].as_str()) {
            for (path, op) in shell_files(command) {
                add("file", path_label(&path, &cwd), op);
            }
        }
    }
    if category == "shell" {
        if let Some(verb) = value["cmd"]
            .as_str()
            .or_else(|| value["command"].as_str())
            .and_then(|s| s.split_whitespace().next())
        {
            if verb.len() <= 80
                && verb
                    .chars()
                    .all(|c| c.is_alphanumeric() || "_.-".contains(c))
            {
                add("command", verb.into(), "call");
            }
        }
    }
    if let Some(skill) = value["skill"].as_str() {
        add("skill", skill.into(), "reference");
    }
    for (kind, label, operation) in facts {
        db.execute("INSERT OR IGNORE INTO resource_touches(session,tool,kind,label,operation) VALUES(?1,?2,?3,?4,?5)", params![session,tool,kind,label,operation]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn query(
    db: &Connection,
    session_id: &str,
    turn: Option<&str>,
) -> Result<TraceResources, String> {
    store::session(db, session_id)?;
    let turn = turn.unwrap_or("");
    let total: u64 = db.query_row("SELECT COUNT(*) FROM resource_touches r JOIN tools t ON r.session=t.session AND r.tool=t.id WHERE t.session=?1 AND (?2='' OR t.turn=?2)", params![session_id,turn], |r| r.get(0)).map_err(|e|e.to_string())?;
    let tool_count = db
        .query_row(
            "SELECT COUNT(*) FROM tools WHERE session=?1 AND (?2='' OR turn=?2)",
            params![session_id, turn],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let mut stmt = db.prepare("SELECT r.kind,r.label,r.operation,t.data FROM resource_touches r JOIN tools t ON r.session=t.session AND r.tool=t.id WHERE t.session=?1 AND (?2='' OR t.turn=?2) ORDER BY t.line,r.kind,r.label LIMIT 20000").map_err(|e|e.to_string())?;
    let mut resources: BTreeMap<(String, String), TraceResource> = BTreeMap::new();
    let mut omitted_details = false;
    let mut unresolved_paths = false;
    let rows = stmt
        .query_map(params![session_id, turn], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (kind, label, operation, data) = row.map_err(|e| e.to_string())?;
        if kind == "file" && !label.starts_with('/') && label.as_bytes().get(1) != Some(&b':') {
            unresolved_paths = true;
        }
        // Windows paths are case insensitive; preserve the first recorded spelling.
        let key = (
            kind.clone(),
            if kind == "file" {
                label.to_lowercase()
            } else {
                label.clone()
            },
        );
        if resources.len() >= 2000 && !resources.contains_key(&key) {
            omitted_details = true;
            continue;
        }
        let resource = resources.entry(key).or_insert_with(|| TraceResource {
            id: parser::digest(format!("{kind}:{label}")),
            kind,
            label,
            ..Default::default()
        });
        resource.calls += 1;
        let tool: TraceTool = serde_json::from_str(&data).map_err(|e| e.to_string())?;
        resource.touches.push(TraceResourceTouch {
            line: tool.call_line,
            tool: tool.name,
            operation,
            status: tool.status,
            start: tool.started_at,
            end: tool.ended_at,
        });
    }
    let mut warnings = Vec::new();
    if unresolved_paths {
        warnings.push("部分相对路径缺少调用时的工作目录，保留原路径，未推断项目归属。".into());
    }
    if total > 20000 {
        warnings.push(format!(
            "当前范围有 {total} 条资源关联，地图仅处理前 20,000 条；请缩小到单个 Turn 查看。"
        ));
    }
    if omitted_details {
        warnings.push("最多展示 2,000 个资源；请缩小到单个 Turn 查看。".into());
    }
    Ok(TraceResources {
        revision: {
            let state = store::checkpoint(db, session_id)?;
            format!(
                "{}:{}:{}",
                parser::PARSER_VERSION,
                state.offset,
                state.modified
            )
        },
        replay: super::explorer::query_bounded(
            db,
            &TraceExplorerRequest {
                session_id: session_id.into(),
                turn_id: (!turn.is_empty()).then(|| turn.into()),
                limit: 20000,
                ..Default::default()
            },
            20000,
        )?,
        resources: resources.into_values().collect(),
        total_touches: total,
        tool_count,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn indexes_wrapped_literal_commands_and_patch_without_executing_code() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE resource_touches(session TEXT,tool TEXT,kind TEXT,label TEXT,operation TEXT,PRIMARY KEY(session,tool,kind,label,operation));").unwrap();
        let code = r#"await tools.exec_command({cmd: "Get-Content 'src/main.rs'; rg -n pattern src/lib.rs", workdir: "D:/repo"}); await tools.apply_patch("*** Begin Patch\n*** Update File: src/app.rs\n*** End Patch");"#;
        index_at(&db, "s", "c", "functions.exec", code, "D:/repo").unwrap();
        let labels: Vec<String> = db
            .prepare("SELECT label FROM resource_touches WHERE kind='file' ORDER BY label")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            labels,
            vec![
                "D:/repo/src/app.rs",
                "D:/repo/src/lib.rs",
                "D:/repo/src/main.rs"
            ]
        );
        assert!(wrapped_calls(
            r#"// tools.read_file({path: "fake.rs"})
            const sample = 'tools.read_file({path: "fake.rs"})';
            await tools.read_file({path: "prefix" + variable});"#
        )
        .is_empty());
        assert!(shell_files("echo secret.txt; Get-Content $file; cat *.rs").is_empty());
    }
    #[test]
    fn resolves_relative_directories_and_preserves_unc_roots() {
        assert_eq!(path_label("src/main.rs", "D://repo"), "D:/repo/src/main.rs");
        assert_eq!(path_label("../other", "D:/repo"), "D:/other");
        assert_eq!(path_label("a.rs", "//server/share"), "//server/share/a.rs");
        assert_eq!(path_label("D:/", ""), "D:/");
    }
    #[test]
    fn explicit_paths_and_patch_headers_only() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE resource_touches(session TEXT,tool TEXT,kind TEXT,label TEXT,operation TEXT,PRIMARY KEY(session,tool,kind,label,operation));").unwrap();
        index(
            &db,
            "s",
            "a",
            "read_file",
            r#"{"path":"src/../src/main.rs","cwd":"D:\\repo"}"#,
        )
        .unwrap();
        index(
            &db,
            "s",
            "b",
            "apply_patch",
            "*** Begin Patch\n*** Update File: src/main.rs\n@@\n+secret\n*** End Patch",
        )
        .unwrap();
        index(&db, "s", "a", "read_file", "").unwrap();
        index(
            &db,
            "s",
            "c",
            "exec_command",
            r#"{"cmd":"echo secret.txt --token=secret"}"#,
        )
        .unwrap();
        let labels: Vec<String> = db
            .prepare("SELECT label FROM resource_touches ORDER BY label")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert!(labels.contains(&"D:/repo/src/main.rs".into()));
        assert!(labels.contains(&"src/main.rs".into()));
        assert!(!labels.iter().any(|s| s.contains("secret")));
        assert_eq!(
            labels
                .iter()
                .filter(|s| *s == "D:/repo/src/main.rs")
                .count(),
            1
        );
    }
}

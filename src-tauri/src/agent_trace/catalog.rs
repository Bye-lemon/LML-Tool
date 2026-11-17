use super::{adapters, dto::*, parser, store};
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

fn default_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|p| p.join(".codex")))
}
pub fn add_source_for(
    db: &Connection,
    path: &Path,
    label: &str,
    application: &str,
) -> Result<String, String> {
    adapters::validate(application)?;
    let canonical = path.canonicalize().map_err(|e| e.to_string())?;
    if !canonical.is_dir() {
        return Err("来源必须是目录".into());
    }
    let path = canonical.to_string_lossy();
    let id = if application == "codex" {
        parser::digest(path.as_bytes())
    } else {
        parser::digest(format!("{application}\0{path}"))
    };
    db.execute(
        "INSERT OR IGNORE INTO sources(id,path,label) VALUES(?1,?2,?3)",
        params![id, path, label],
    )
    .map_err(|e| e.to_string())?;
    db.execute(
        "INSERT OR REPLACE INTO source_applications(source,application) VALUES(?1,?2)",
        params![id, application],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}
pub fn describe(path: &Path, source: &str, archived: bool) -> Result<TraceSession, String> {
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err("来源不是文件".into());
    }
    let metadata = path.metadata().map_err(|e| e.to_string())?;
    let reader = BufReader::new(adapters::reader(&path)?.take(256 * 1024));
    let mut descriptor = TraceSession {
        application: "codex".into(),
        original_path: adapters::compressed(&path).then(|| path.to_string_lossy().into()),
        id: parser::digest(path.to_string_lossy().as_bytes()),
        source_id: source.into(),
        path: path.to_string_lossy().into_owned(),
        size_bytes: metadata.len(),
        modified_at: store::modified(&metadata),
        archived,
        ..Default::default()
    };
    let mut recognized = false;
    for line in reader.lines().take(256) {
        let line = line.map_err(|e| e.to_string())?;
        let line = line.trim_start_matches('\u{feff}');
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let p = &value["payload"];
        if value["type"] == "session_meta" {
            recognized = true;
            descriptor.native_id = p["id"]
                .as_str()
                .or_else(|| p["session_id"].as_str())
                .unwrap_or_default()
                .into();
            descriptor.project = p["cwd"].as_str().unwrap_or_default().into();
            descriptor.model = p["model"].as_str().unwrap_or_default().into();
            descriptor.provider = p["model_provider"].as_str().unwrap_or_default().into();
            descriptor.cli_version = p["cli_version"].as_str().unwrap_or_default().into();
            descriptor.started_at = parser::timestamp(&value["timestamp"]);
            descriptor.parent_id = p["parent_thread_id"]
                .as_str()
                .or_else(|| p["source"]["subagent"]["thread_spawn"]["parent_thread_id"].as_str())
                .or_else(|| p["source"]["subagent"]["parent_thread_id"].as_str())
                .map(str::to_owned);
            descriptor.agent_name = p["agent_nickname"]
                .as_str()
                .or_else(|| p["source"]["subagent"]["thread_spawn"]["agent_nickname"].as_str())
                .map(str::to_owned);
        }
        if value["type"] == "turn_context" {
            recognized = true;
            if descriptor.model.is_empty() {
                descriptor.model = p["model"].as_str().unwrap_or_default().into();
            }
        }
        if descriptor.title.is_empty()
            && ((value["type"] == "event_msg" && p["type"] == "user_message")
                || (value["type"] == "response_item" && p["role"] == "user"))
        {
            let title = parser::text(p);
            let title = title.split("## My request:").last().unwrap_or(&title);
            descriptor.title = parser::short(&title.replace(['\r', '\n'], " "), 160);
        }
    }
    if !recognized {
        return Err("文件头未包含 Codex session_meta 或 turn_context".into());
    }
    if descriptor.title.is_empty() {
        descriptor.title = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
    }
    Ok(descriptor)
}
pub fn register(db: &Connection, descriptor: &TraceSession) -> Result<(), String> {
    let mut descriptor = descriptor.clone();
    if descriptor.original_path.as_deref() == Some(descriptor.path.as_str()) {
        let previous: Option<String> = db
            .query_row(
                "SELECT data FROM sessions WHERE id=?1",
                [&descriptor.id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(previous) = previous {
            let previous: TraceSession =
                serde_json::from_str(&previous).map_err(|e| e.to_string())?;
            if previous.original_path == descriptor.original_path {
                descriptor.path = previous.path;
            }
        }
    }
    db.execute("INSERT INTO sessions(id,source,path,data) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET data=excluded.data,source=excluded.source,path=excluded.path",params![descriptor.id,descriptor.source_id,descriptor.path,serde_json::to_string(&descriptor).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}
fn titles(home: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Ok(file) = File::open(home.join("session_index.jsonl")) {
        let mut reader = BufReader::new(file.take(32 * 1024 * 1024));
        while let Ok((line, bytes, _)) = store::bounded_line(&mut reader) {
            if bytes == 0 {
                break;
            }
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&line) {
                if let (Some(id), Some(title)) = (
                    v["id"].as_str(),
                    v["thread_name"].as_str().or_else(|| v["title"].as_str()),
                ) {
                    map.insert(id.into(), parser::short(title, 160));
                }
            }
        }
    }
    map
}
/// 一台 Harness 的默认会话目录；条目由调用方按注册表构造。
pub struct HarnessSessions {
    pub application: &'static str,
    pub sessions_dir: PathBuf,
    /// 来源显示名；缺省按应用名生成「X 本机会话」。
    pub label: Option<&'static str>,
}
/// 目录存在就登记来源，不存在时保留 available=false 的条目。
fn default_source(
    db: &Connection,
    sources: &mut Vec<TraceSource>,
    application: &str,
    label: &str,
    path: &Path,
) -> Result<(), String> {
    if path.is_dir() {
        add_source_for(db, path, label, application)?;
    } else {
        sources.push(TraceSource {
            application: application.into(),
            id: path.to_string_lossy().into_owned(),
            label: label.into(),
            path: path.to_string_lossy().into_owned(),
            available: false,
        });
    }
    Ok(())
}
/// OpenCode 没有按会话的日志文件：直接读数据目录里的 SQLite 库并逐条登记。
/// 打不开时只记警告，其它来源照常扫描。
fn opencode_sessions(
    db: &Connection,
    source: &TraceSource,
    database: &Path,
    sessions: &mut Vec<TraceSession>,
    files_seen: &mut HashSet<String>,
    warnings: &mut Vec<String>,
    budget: &mut (usize, usize),
) -> Result<(), String> {
    let found = adapters::opencode::open(database)
        .and_then(|connection| adapters::opencode::sessions(&connection, database));
    let found = match found {
        Ok(found) => found,
        Err(error) => {
            warnings.push(format!("{}：{error}", adapters::label(&source.application)));
            return Ok(());
        }
    };
    for mut descriptor in found {
        if !files_seen.insert(descriptor.id.clone()) {
            continue;
        }
        if budget.1 >= 10_000 {
            warnings.push(format!(
                "{} 扫描达到 10,000 个会话的上限；可选择更具体的来源目录",
                adapters::label(&source.application)
            ));
            break;
        }
        descriptor.source_id = source.id.clone();
        register(db, &descriptor)?;
        budget.1 += 1;
        sessions.push(descriptor);
    }
    Ok(())
}

pub fn scan(
    db: &Connection,
    check: impl Fn() -> Result<(), String>,
    view: &[HarnessSessions],
) -> Result<TraceCatalog, String> {
    let mut sources = Vec::new();
    let mut name_index = HashMap::new();
    if let Some(home) = default_home() {
        name_index = titles(&home);
    }
    for harness in view {
        let label = match harness.label {
            Some(label) => label.to_string(),
            None => format!("{} 本机会话", adapters::label(harness.application)),
        };
        default_source(
            db,
            &mut sources,
            harness.application,
            &label,
            &harness.sessions_dir,
        )?;
        if harness.application == "codex" {
            // 归档目录与 sessions 同级，注册表只登记 sessionsDir。
            let archived = harness.sessions_dir.with_file_name("archived_sessions");
            default_source(db, &mut sources, "codex", "Codex 已归档", &archived)?;
        }
    }
    let mut stmt = db
        .prepare("SELECT s.id,s.path,s.label,COALESCE(a.application,'codex') FROM sources s LEFT JOIN source_applications a ON a.source=s.id ORDER BY s.label")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(TraceSource {
                application: r.get(3)?,
                id: r.get(0)?,
                path: r.get(1)?,
                label: r.get(2)?,
                available: true,
            })
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let mut source = row.map_err(|e| e.to_string())?;
        source.available = Path::new(&source.path).is_dir();
        sources.push(source);
    }
    let mut sessions = Vec::new();
    let mut warnings = Vec::new();
    let mut visited = HashSet::new();
    let mut files_seen = HashSet::new();
    let mut budgets: HashMap<String, (usize, usize)> = HashMap::new();
    for source in &sources {
        if !source.available {
            continue;
        }
        let budget = budgets.entry(source.application.clone()).or_default();
        if source.application == "opencode" {
            // OpenCode 把会话存在数据目录的 SQLite 库里；按文件遍历只会得到 0 条。
            let database = Path::new(&source.path).join("opencode.db");
            if database.is_file() {
                check()?;
                opencode_sessions(
                    db,
                    source,
                    &database,
                    &mut sessions,
                    &mut files_seen,
                    &mut warnings,
                    budget,
                )?;
                continue;
            }
        }
        let root = PathBuf::from(&source.path);
        let mut stack = vec![root.clone()];
        while let Some(dir) = stack.pop() {
            check()?;
            let Ok(canon) = dir.canonicalize() else {
                continue;
            };
            if !canon.starts_with(&root) || !visited.insert((source.application.clone(), canon)) {
                continue;
            }
            let entries = match std::fs::read_dir(&dir) {
                Ok(e) => e,
                Err(_) => {
                    warnings.push(format!("无法读取目录：{}", dir.display()));
                    continue;
                }
            };
            for entry in entries.flatten() {
                budget.0 += 1;
                if budget.0 > 100_000 || budget.1 >= 10_000 {
                    warnings.push(format!(
                        "{} 扫描达到 100,000 项或 10,000 个会话的上限；可选择更具体的来源目录",
                        adapters::label(&source.application)
                    ));
                    stack.clear();
                    break;
                }
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                if kind.is_symlink() {
                    continue;
                }
                let path = entry.path();
                if kind.is_dir() {
                    stack.push(path)
                } else if kind.is_file() && adapters::supported(&path) {
                    check()?;
                    match adapters::describe(
                        &path,
                        &source.id,
                        &source.application,
                        source.label.contains("归档")
                            || path.to_string_lossy().contains("archived_sessions"),
                    ) {
                        Ok(mut descriptor) => {
                            if !files_seen.insert(descriptor.id.clone()) {
                                continue;
                            }
                            if let Some(title) = name_index
                                .get(&descriptor.native_id)
                                .filter(|_| descriptor.application == "codex")
                            {
                                descriptor.title = title.clone();
                            }
                            register(db, &descriptor)?;
                            budget.1 += 1;
                            sessions.push(descriptor);
                        }
                        Err(error) => {
                            if warnings.len() < 40 {
                                warnings.push(format!(
                                    "{}：{error}",
                                    path.file_name().unwrap_or_default().to_string_lossy()
                                ));
                            }
                        }
                    }
                }
            }
        }
    }
    let mut stmt = db
        .prepare("SELECT data FROM sessions WHERE source IN ('import','winui-import')")
        .map_err(|e| e.to_string())?;
    for row in stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
    {
        let data = row.map_err(|e| e.to_string())?;
        let mut descriptor: TraceSession =
            serde_json::from_str(&data).map_err(|e| e.to_string())?;
        if let Ok(meta) = Path::new(
            descriptor
                .original_path
                .as_deref()
                .unwrap_or(&descriptor.path),
        )
        .metadata()
        {
            descriptor.size_bytes = meta.len();
            descriptor.modified_at = store::modified(&meta);
            if files_seen.insert(descriptor.id.clone()) {
                sessions.push(descriptor);
            }
        }
    }
    sessions.sort_by_key(|a| std::cmp::Reverse(a.modified_at));
    Ok(TraceCatalog {
        sources,
        sessions,
        warnings,
    })
}

use crate::agent_trace::{analysis, catalog, dto::*, parser, store};
use crate::agent_trace::{explorer, family, insights};
use crate::task_manager::{manager, TaskError, TaskKind};
use rusqlite::OptionalExtension;
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use tauri_plugin_dialog::DialogExt;

static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn codex_trace_explorer(request: TraceExplorerRequest) -> Result<TraceExplorer, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        explorer::query(&tx, &request)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn codex_trace_insights(request: TracePageRequest) -> Result<TraceInsights, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        insights::build(&tx, &request)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn codex_trace_family(session_id: String) -> Result<TraceFamily, TaskError> {
    manager()?
        .submit(TaskKind::AgentTrace, move |ctx| {
            let _guard = INDEX_LOCK
                .try_lock()
                .map_err(|_| TaskError::busy("另一项 Trace 索引正在进行，请稍后重试"))?;
            let mut db = store::open().map_err(TaskError::failed)?;
            family::build(&mut db, &session_id, || {
                ctx.checkpoint().map_err(|e| e.message)
            })
            .map_err(TaskError::failed)
        })?
        .result()
        .await
}

#[tauri::command]
pub async fn codex_trace_scan() -> Result<TraceCatalog, TaskError> {
    manager()?
        .submit(TaskKind::AgentTrace, |ctx| {
            let db = store::open().map_err(TaskError::failed)?;
            let result = catalog::scan(&db, || ctx.checkpoint().map_err(|e| e.message));
            ctx.checkpoint()?;
            result.map_err(TaskError::failed)
        })?
        .result()
        .await
}

#[tauri::command]
pub async fn codex_trace_analyze(
    session_id: String,
    turn_id: Option<String>,
) -> Result<TraceAnalysis, TaskError> {
    manager()?
        .submit(TaskKind::AgentTrace, move |ctx| {
            let _guard = INDEX_LOCK
                .try_lock()
                .map_err(|_| TaskError::busy("另一个 Trace 正在建立索引，请稍后重试"))?;
            let mut db = store::open().map_err(TaskError::failed)?;
            let indexed = store::index(&mut db, &session_id, |done, total| {
                ctx.checkpoint().map_err(|e| e.message)?;
                ctx.progress(if total == 0 {
                    1.0
                } else {
                    done as f64 / total as f64
                });
                Ok(())
            });
            ctx.checkpoint()?;
            indexed.map_err(TaskError::failed)?;
            analysis::analyze(&db, &session_id, turn_id.as_deref()).map_err(TaskError::failed)
        })?
        .result()
        .await
}

#[tauri::command]
pub async fn codex_trace_events(request: TracePageRequest) -> Result<TraceEventPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "events")?;
        Ok(TraceEventPage { items, total })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn codex_trace_tools(request: TracePageRequest) -> Result<TraceToolPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "tools")?;
        Ok(TraceToolPage { items, total })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn codex_trace_usage(request: TracePageRequest) -> Result<TraceUsagePage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "usage")?;
        Ok(TraceUsagePage { items, total })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn codex_trace_evidence(
    session_id: String,
    line: u64,
    offset: u64,
) -> Result<TraceEvidence, String> {
    tauri::async_runtime::spawn_blocking(move || {
        store::evidence(&store::open()?, &session_id, line, offset)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn imported(path: &Path, name: &str) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    if !(lower.ends_with(".jsonl") || lower.ends_with(".zstd") || lower.ends_with(".zst")) {
        return Err("仅支持 Codex JSONL / Zstd 日志".into());
    }
    let path = if lower.ends_with(".zstd") || lower.ends_with(".zst") {
        let directory = store::root().join("imports");
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let decoded = directory.join(format!("{:032x}.jsonl", rand::random::<u128>()));
        let mut decoder =
            zstd::stream::read::Decoder::new(File::open(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?
                .take(store::MAX_SOURCE_BYTES + 1);
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&decoded)
            .map_err(|e| e.to_string())?;
        let size = std::io::copy(&mut decoder, &mut output).map_err(|e| e.to_string())?;
        if size > store::MAX_SOURCE_BYTES {
            return Err("Zstd 解压超过 4 GiB，已停止；未分析部分文件".into());
        }
        output.flush().map_err(|e| e.to_string())?;
        decoded
    } else {
        path.to_path_buf()
    };
    let db = store::open()?;
    let mut descriptor = catalog::describe(&path, "import", false)?;
    if descriptor.title.starts_with("rollout-") || descriptor.title.len() > 150 {
        descriptor.title = parser::short(name, 160);
    }
    let id = descriptor.id.clone();
    catalog::register(&db, &descriptor)?;
    Ok(id)
}

/// The path is obtained inside the native picker. Renderer input never grants
/// arbitrary filesystem read access, and all subsequent reads use catalog IDs.
#[tauri::command]
pub async fn codex_trace_pick(
    app: tauri::AppHandle,
    kind: String,
) -> Result<Option<String>, String> {
    if kind != "file" && kind != "directory" {
        return Err("无效选择类型".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if kind == "directory" {
            let Some(path) = app
                .dialog()
                .file()
                .set_title("选择 Codex 会话目录")
                .blocking_pick_folder()
            else {
                return Ok(None);
            };
            let path = path.into_path().map_err(|e| e.to_string())?;
            catalog::add_source(&store::open()?, &path, "自定义 Codex 来源").map(Some)
        } else {
            let Some(path) = app
                .dialog()
                .file()
                .set_title("导入 Codex Trace")
                .add_filter("Codex 日志", &["jsonl", "zstd", "zst"])
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            let path = path.into_path().map_err(|e| e.to_string())?;
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            imported(&path, &name).map(Some)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

struct Upload {
    path: PathBuf,
    name: String,
    size: u64,
}
fn uploads() -> &'static Mutex<HashMap<String, Upload>> {
    static UPLOADS: OnceLock<Mutex<HashMap<String, Upload>>> = OnceLock::new();
    UPLOADS.get_or_init(|| Mutex::new(HashMap::new()))
}
#[tauri::command]
pub fn codex_trace_upload_begin(name: String) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    if !(lower.ends_with(".jsonl") || lower.ends_with(".zstd") || lower.ends_with(".zst")) {
        return Err("仅支持 .jsonl / .zstd / .zst 文件".into());
    }
    let mut uploads = uploads().lock().map_err(|e| e.to_string())?;
    if uploads.len() >= 4 {
        return Err("已有 4 个文件正在导入".into());
    }
    let id = format!("{:032x}", rand::random::<u128>());
    let directory = store::root().join("imports");
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let path = directory.join(format!("{id}.upload"));
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    uploads.insert(
        id.clone(),
        Upload {
            path,
            name: parser::short(&name, 240),
            size: 0,
        },
    );
    Ok(id)
}
#[tauri::command]
pub fn codex_trace_upload_chunk(id: String, offset: u64, bytes: Vec<u8>) -> Result<(), String> {
    if bytes.len() > 512 * 1024 {
        return Err("上传分片超过 512 KiB".into());
    }
    let mut uploads = uploads().lock().map_err(|e| e.to_string())?;
    let upload = uploads.get_mut(&id).ok_or("导入已过期")?;
    if offset != upload.size {
        return Err("上传偏移不匹配，请重新导入".into());
    }
    if upload.size + bytes.len() as u64 > store::MAX_SOURCE_BYTES {
        return Err("导入文件超过 4 GiB".into());
    }
    OpenOptions::new()
        .append(true)
        .open(&upload.path)
        .map_err(|e| e.to_string())?
        .write_all(&bytes)
        .map_err(|e| e.to_string())?;
    upload.size += bytes.len() as u64;
    Ok(())
}
#[tauri::command]
pub async fn codex_trace_upload_finish(id: String, abort: bool) -> Result<Option<String>, String> {
    let upload = uploads()
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&id)
        .ok_or("导入已过期")?;
    tauri::async_runtime::spawn_blocking(move || {
        if abort {
            let _ = std::fs::remove_file(upload.path);
            return Ok(None);
        }
        let ext = if upload.name.to_ascii_lowercase().ends_with(".jsonl") {
            "jsonl"
        } else {
            "zstd"
        };
        let path = upload.path.with_extension(ext);
        std::fs::rename(&upload.path, &path).map_err(|e| e.to_string())?;
        imported(&path, &upload.name).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn codex_trace_prices() -> Result<Vec<TracePrice>, String> {
    let db = store::open()?;
    let data: Option<String> = db
        .query_row("SELECT data FROM settings WHERE key='prices'", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    data.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
        .map(|v| v.unwrap_or_default())
}
#[tauri::command]
pub fn codex_trace_save_prices(prices: Vec<TracePrice>) -> Result<(), String> {
    if prices.len() > 100 {
        return Err("最多保存 100 个模型价格".into());
    }
    for p in &prices {
        if p.model.trim().is_empty()
            || p.model.len() > 160
            || ![
                p.input,
                p.cached,
                p.output,
                p.cache_write.unwrap_or(0.0),
                p.long_input_multiplier,
                p.long_output_multiplier,
            ]
            .iter()
            .all(|n| n.is_finite() && *n >= 0.0 && *n <= 1_000_000.0)
        {
            return Err("模型名或价格无效".into());
        }
    }
    store::open()?.execute("INSERT INTO settings(key,data) VALUES('prices',?1) ON CONFLICT(key) DO UPDATE SET data=excluded.data",[serde_json::to_string(&prices).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}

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
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

fn workbench_query(query: &str) -> Result<String, String> {
    if query.len() > 8192 {
        return Err("工作台上下文过长".into());
    }
    let input =
        tauri::Url::parse(&format!("https://localhost/?{query}")).map_err(|e| e.to_string())?;
    let mut output = tauri::Url::parse("https://localhost/").map_err(|e| e.to_string())?;
    for key in ["session", "turn", "tab"] {
        if let Some((_, value)) = input.query_pairs().find(|(name, _)| name == key) {
            if key == "tab"
                && ![
                    "overview",
                    "timeline",
                    "tokens",
                    "diagnostics",
                    "agents",
                    "raw",
                ]
                .contains(&value.as_ref())
            {
                continue;
            }
            output.query_pairs_mut().append_pair(key, &value);
        }
    }
    Ok(output.query().unwrap_or("").to_string())
}

static WORKBENCH_WINDOW_LOCK: Mutex<()> = Mutex::new(());
static WORKBENCH_CONTEXT: Mutex<Option<String>> = Mutex::new(None);
const WORKBENCH_SCROLLBAR_STYLE: tauri::webview::ScrollBarStyle =
    tauri::webview::ScrollBarStyle::FluentOverlay;

#[tauri::command]
pub fn codex_workbench_context() -> Result<Option<String>, String> {
    Ok(WORKBENCH_CONTEXT.lock().map_err(|e| e.to_string())?.clone())
}

#[tauri::command]
pub async fn open_codex_workbench(app: tauri::AppHandle, query: String) -> Result<(), String> {
    let query = workbench_query(&query)?;
    crate::audit::audit_log(
        "open_codex_workbench",
        serde_json::json!({ "stage": "requested" }),
    );
    // WebView2 construction must not block the Windows event-loop thread.
    let result = crate::blocking::run(move || {
        let _guard = WORKBENCH_WINDOW_LOCK.lock().map_err(|e| e.to_string())?;
        *WORKBENCH_CONTEXT.lock().map_err(|e| e.to_string())? = Some(query.clone());
        let window = if let Some(window) = app.get_webview_window("codex-workbench") {
            window
                .emit("codex-workbench-context", &query)
                .map_err(|e| e.to_string())?;
            window
        } else {
            crate::audit::audit_log(
                "open_codex_workbench",
                serde_json::json!({ "stage": "creating" }),
            );
            let window = tauri::WebviewWindowBuilder::new(
                &app,
                "codex-workbench",
                tauri::WebviewUrl::App(format!("index.html#/workbench/codex?{query}").into()),
            )
            .title("Codex 工作台")
            .inner_size(1600.0, 1000.0)
            .min_inner_size(760.0, 600.0)
            .decorations(true)
            // WebView2 environments sharing the app data directory must use
            // the same scrollbar style as the main window in tauri.conf.json.
            .scroll_bar_style(WORKBENCH_SCROLLBAR_STYLE)
            .visible(true)
            .focused(true)
            .skip_taskbar(false)
            .center()
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| format!("创建独立工作台失败：{e}"))?;
            crate::audit::audit_log(
                "open_codex_workbench",
                serde_json::json!({ "stage": "created" }),
            );
            window
        };
        window
            .unminimize()
            .map_err(|e| format!("恢复工作台窗口失败：{e}"))?;
        window
            .show()
            .map_err(|e| format!("显示工作台窗口失败：{e}"))?;
        window
            .set_focus()
            .map_err(|e| format!("激活工作台窗口失败：{e}"))?;
        // Wry queues dynamic creation: build/show can succeed before the native
        // window exists. A synchronous getter observes the actual creation result.
        let visible = window
            .is_visible()
            .map_err(|e| format!("工作台原生窗口未能创建，请重启工具箱后重试：{e}"))?;
        if !visible {
            return Err("工作台窗口仍不可见，请重启工具箱后重试".to_string());
        }
        crate::audit::audit_log(
            "open_codex_workbench",
            serde_json::json!({
                "stage": "window_state",
                "visible": visible,
                "minimized": window.is_minimized().ok(),
                "position": window.outer_position().ok(),
                "size": window.outer_size().ok(),
            }),
        );
        Ok(())
    })
    .await
    .and_then(|result| result);
    match &result {
        Ok(()) => crate::audit::audit_log(
            "open_codex_workbench",
            serde_json::json!({ "stage": "shown" }),
        ),
        Err(error) => crate::audit::audit_log(
            "open_codex_workbench",
            serde_json::json!({ "stage": "failed", "error": error }),
        ),
    }
    result
}

#[tauri::command]
pub async fn codex_trace_tool(session_id: String, line: u64) -> Result<TraceTool, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        store::tool_at_line(&db, &session_id, line)
    })
    .await?
}

static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn codex_trace_explorer(request: TraceExplorerRequest) -> Result<TraceExplorer, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        explorer::query(&tx, &request)
    })
    .await?
}

#[tauri::command]
pub async fn codex_trace_insights(request: TracePageRequest) -> Result<TraceInsights, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        insights::build(&tx, &request)
    })
    .await?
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
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "events")?;
        Ok(TraceEventPage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn codex_trace_tools(request: TracePageRequest) -> Result<TraceToolPage, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "tools")?;
        Ok(TraceToolPage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn codex_trace_usage(request: TracePageRequest) -> Result<TraceUsagePage, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "usage")?;
        Ok(TraceUsagePage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn codex_trace_evidence(
    session_id: String,
    line: u64,
    offset: u64,
) -> Result<TraceEvidence, String> {
    crate::blocking::run(move || store::evidence(&store::open()?, &session_id, line, offset))
        .await?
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
    crate::blocking::run(move || {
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
    .await?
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
    crate::blocking::run(move || {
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
    .await?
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
#[cfg(test)]
mod workbench_tests {
    use super::workbench_query;
    #[test]
    fn workbench_and_main_share_webview2_scrollbar_options() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let main = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == "main")
            .unwrap();
        let style = match super::WORKBENCH_SCROLLBAR_STYLE {
            tauri::webview::ScrollBarStyle::FluentOverlay => "fluentOverlay",
            _ => "default",
        };
        assert_eq!(main["scrollBarStyle"].as_str().unwrap_or("default"), style);
    }
    #[test]
    fn codex_workbench_context_keeps_only_encoded_scope() {
        let query =
            workbench_query("session=a%26b&turn=x%23y&tab=agents&url=https://evil.test").unwrap();
        assert_eq!(query, "session=a%26b&turn=x%23y&tab=agents");
        assert_eq!(workbench_query("tab=unsupported").unwrap(), "");
        assert!(workbench_query(&"x".repeat(8193)).is_err());
    }
}

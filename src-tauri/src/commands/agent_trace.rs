use crate::agent_trace::{adapters, analysis, catalog, dto::*, parser, store};
use crate::agent_trace::{explorer, family, insights, review, review_rules};
use crate::task_manager::{manager, TaskError, TaskKind};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn agent_trace_pricing(
    summary: TraceSummary,
    context: Option<crate::agent_trace::cost::PriceContext>,
) -> Result<crate::agent_trace::cost::CostTotal, String> {
    if summary.models.len() > 10000 {
        return Err("计价输入超过容量限制".into());
    }
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        let index = crate::agent_trace::cost::snapshot(&tx, context.as_ref())?;
        Ok(crate::agent_trace::cost::calculate_indexed(
            &summary, &index,
        ))
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_match_price(
    model: String,
    provider: String,
    context: Option<crate::agent_trace::cost::PriceContext>,
) -> Result<Option<crate::agent_trace::cost::ResolvedPrice>, String> {
    if model.len() > 1024 || provider.len() > 1024 {
        return Err("模型或服务商名称过长".into());
    }
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        let index = crate::agent_trace::cost::snapshot(&tx, context.as_ref())?;
        let usage = TraceModelUsage {
            model,
            provider,
            ..Default::default()
        };
        Ok(index.select(&usage).cloned())
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_tool(session_id: String, line: u64) -> Result<TraceTool, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        store::tool_at_line(&db, &session_id, line)
    })
    .await?
}

static INDEX_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn agent_trace_review_rules(
    request: TraceReviewRequest,
) -> Result<TraceReviewRules, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        review_rules::build(&tx, &request)
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_review_prepare(
    request: TraceReviewRequest,
) -> Result<TraceReviewPacket, TaskError> {
    manager()?
        .submit(TaskKind::AgentTrace, move |ctx| {
            review::validate_request(&request).map_err(TaskError::invalid_input)?;
            let _guard = INDEX_LOCK
                .try_lock()
                .map_err(|_| TaskError::busy("另一项 Trace 索引正在进行"))?;
            let mut db = store::open().map_err(TaskError::failed)?;
            store::index(&mut db, &request.session_id, |_, _| {
                ctx.checkpoint().map_err(|e| e.message)
            })
            .map_err(TaskError::failed)?;
            let relatives = if request.include_family {
                Some(
                    family::build(&mut db, &request.session_id, || {
                        ctx.checkpoint().map_err(|e| e.message)
                    })
                    .map_err(TaskError::failed)?,
                )
            } else {
                None
            };
            let tx = db
                .unchecked_transaction()
                .map_err(|e| TaskError::failed(e.to_string()))?;
            let packet = review::prepare(&tx, request, relatives.as_ref(), || {
                ctx.checkpoint().map_err(|e| e.message)
            })
            .map_err(TaskError::failed)?;
            ctx.checkpoint()?;
            tx.commit().map_err(|e| TaskError::failed(e.to_string()))?;
            Ok(packet)
        })?
        .result()
        .await
}

type ReviewCancellation = std::sync::Arc<std::sync::atomic::AtomicBool>;
static ACTIVE_REVIEW: Mutex<Option<(String, ReviewCancellation)>> = Mutex::new(None);
static CANCELLED_REVIEWS: Mutex<Vec<String>> = Mutex::new(Vec::new());
struct ReviewGuard;
impl Drop for ReviewGuard {
    fn drop(&mut self) {
        *ACTIVE_REVIEW.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

#[tauri::command]
pub fn agent_trace_review_cancel(packet_id: String) -> bool {
    let active = ACTIVE_REVIEW.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, flag)) = active.as_ref().filter(|(id, _)| id == &packet_id) {
        flag.store(true, std::sync::atomic::Ordering::Release);
        true
    } else {
        // IPC cancellation may arrive before the run command has registered.
        if packet_id.len() != 32 || !packet_id.chars().all(|c| c.is_ascii_hexdigit()) {
            return false;
        }
        let mut cancelled = CANCELLED_REVIEWS.lock().unwrap_or_else(|e| e.into_inner());
        if cancelled.len() >= 64 {
            cancelled.remove(0);
        }
        if !cancelled.contains(&packet_id) {
            cancelled.push(packet_id);
        }
        true
    }
}

#[tauri::command]
pub async fn agent_trace_review_run(packet_id: String) -> Result<TraceReviewReport, TaskError> {
    let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let mut active = ACTIVE_REVIEW.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_some() {
            return Err(TaskError::busy("另一项 LLM 复盘正在运行"));
        }
        let mut cancelled = CANCELLED_REVIEWS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = cancelled.iter().position(|id| id == &packet_id) {
            cancelled.remove(index);
            return Err(TaskError::cancelled());
        }
        *active = Some((packet_id.clone(), flag.clone()));
    }
    let guard = ReviewGuard;
    let runtime = tokio::runtime::Handle::current();
    manager()?
        .submit_with_cancellation(TaskKind::AgentTrace, flag, move |ctx| {
            let _guard = guard;
            ctx.checkpoint()?;
            let packet =
                review::load_packet(&store::open().map_err(TaskError::failed)?, &packet_id)
                    .map_err(TaskError::failed)?;
            let cfg = crate::llm::load_settings().map_err(TaskError::failed)?;
            let text=runtime.block_on(async {
            let future=review::invoke(&packet,&cfg);
            tokio::pin!(future);
            loop { tokio::select! {
                result=&mut future => return result.map_err(TaskError::failed),
                _=tokio::time::sleep(std::time::Duration::from_millis(150)) => {ctx.checkpoint()?;}
            }}
        })?;
            ctx.checkpoint()?;
            review::save(&store::open().map_err(TaskError::failed)?, packet, &text)
                .map_err(TaskError::failed)
        })?
        .result()
        .await
}

#[tauri::command]
pub async fn agent_trace_review_reports(
    session_id: String,
) -> Result<Vec<TraceReviewReport>, String> {
    crate::blocking::run(move || review::reports(&store::open()?, &session_id)).await?
}

#[tauri::command]
pub async fn agent_trace_resources(
    session_id: String,
    turn_id: Option<String>,
) -> Result<TraceResources, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        crate::agent_trace::resources::query(&tx, &session_id, turn_id.as_deref())
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_explorer(request: TraceExplorerRequest) -> Result<TraceExplorer, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        explorer::query(&tx, &request)
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_insights(request: TracePageRequest) -> Result<TraceInsights, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
        insights::build(&tx, &request)
    })
    .await?
}

#[tauri::command]
pub async fn agent_trace_family(session_id: String) -> Result<TraceFamily, TaskError> {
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

/// 默认来源目录：与 Harness 注册表的五条内置定义一致，DSH 不在注册表内沿用既有目录。
fn harness_sessions() -> Vec<catalog::HarnessSessions> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let codex = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"));
    [
        ("codex", codex.join("sessions")),
        ("workbuddy", home.join(".workbuddy/projects")),
        ("deepseek-harness", home.join(".ai4se/sessions")),
        ("claude", home.join(".claude/projects")),
        ("opencode", home.join(".local/share/opencode")),
        ("dsh", home.join(".dsh")),
    ]
    .into_iter()
    .map(|(application, sessions_dir)| catalog::HarnessSessions {
        application,
        sessions_dir,
    })
    .collect()
}

#[tauri::command]
pub async fn agent_trace_scan() -> Result<TraceCatalog, TaskError> {
    manager()?
        .submit(TaskKind::AgentTrace, |ctx| {
            let db = store::open().map_err(TaskError::failed)?;
            let result = catalog::scan(
                &db,
                || ctx.checkpoint().map_err(|e| e.message),
                &harness_sessions(),
            );
            ctx.checkpoint()?;
            result.map_err(TaskError::failed)
        })?
        .result()
        .await
}

#[tauri::command]
pub async fn agent_trace_analyze(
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
pub async fn agent_trace_events(request: TracePageRequest) -> Result<TraceEventPage, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "events")?;
        Ok(TraceEventPage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn agent_trace_tools(request: TracePageRequest) -> Result<TraceToolPage, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "tools")?;
        Ok(TraceToolPage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn agent_trace_usage(request: TracePageRequest) -> Result<TraceUsagePage, String> {
    crate::blocking::run(move || {
        let db = store::open()?;
        let (items, total) = store::page(&db, &request, "usage")?;
        Ok(TraceUsagePage { items, total })
    })
    .await?
}
#[tauri::command]
pub async fn agent_trace_evidence(
    session_id: String,
    line: u64,
    offset: u64,
) -> Result<TraceEvidence, String> {
    crate::blocking::run(move || store::evidence(&store::open()?, &session_id, line, offset))
        .await?
}

fn imported(path: &Path, name: &str, application: Option<&str>) -> Result<String, String> {
    if !adapters::supported(Path::new(name)) {
        return Err("仅支持 JSONL / Zstd 日志".into());
    }
    if let Some(app) = application {
        adapters::validate(app)?;
    }
    let mut matches = Vec::new();
    for app in adapters::APPLICATIONS {
        if application.is_some_and(|selected| selected != app) {
            continue;
        }
        if let Ok(descriptor) = adapters::describe(path, "import", app, false) {
            matches.push(descriptor);
        }
    }
    if matches.len() > 1 {
        return Err("此日志格式同时匹配 AI4SE 与 DSH。请先在会话库选择应用，再导入文件。".into());
    }
    let descriptor = matches
        .pop()
        .ok_or("日志格式与所选应用不匹配，或文件无法读取。支持 Codex、WorkBuddy、AI4SE、DSH。")?;
    let id = descriptor.id.clone();
    catalog::register(&store::open()?, &descriptor)?;
    Ok(id)
}

/// The path is obtained inside the native picker. Renderer input never grants
/// arbitrary filesystem read access, and all subsequent reads use catalog IDs.
#[tauri::command]
pub async fn agent_trace_pick(
    app: tauri::AppHandle,
    kind: String,
    application: Option<String>,
) -> Result<Option<String>, String> {
    if kind != "file" && kind != "directory" {
        return Err("无效选择类型".into());
    }
    if let Some(app) = &application {
        adapters::validate(app)?;
    }
    crate::blocking::run(move || {
        if kind == "directory" {
            let application = application.as_deref().ok_or("请先选择目录所属应用")?;
            let Some(path) = app
                .dialog()
                .file()
                .set_title(format!("选择 {} 会话目录", adapters::label(application)))
                .blocking_pick_folder()
            else {
                return Ok(None);
            };
            let path = path.into_path().map_err(|e| e.to_string())?;
            catalog::add_source_for(
                &store::open()?,
                &path,
                &format!("自定义 {} 来源", adapters::label(application)),
                application,
            )
            .map(Some)
        } else {
            let Some(path) = app
                .dialog()
                .file()
                .set_title("导入 Agent 会话日志")
                .add_filter("Agent 日志", &["jsonl", "zstd", "zst"])
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            let path = path.into_path().map_err(|e| e.to_string())?;
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            imported(&path, &name, application.as_deref()).map(Some)
        }
    })
    .await?
}

struct Upload {
    application: Option<String>,
    path: PathBuf,
    name: String,
    size: u64,
}
fn uploads() -> &'static Mutex<HashMap<String, Upload>> {
    static UPLOADS: OnceLock<Mutex<HashMap<String, Upload>>> = OnceLock::new();
    UPLOADS.get_or_init(|| Mutex::new(HashMap::new()))
}
#[tauri::command]
pub fn agent_trace_upload_begin(
    name: String,
    application: Option<String>,
) -> Result<String, String> {
    let lower = name.to_ascii_lowercase();
    if !(lower.ends_with(".jsonl") || lower.ends_with(".zstd") || lower.ends_with(".zst")) {
        return Err("仅支持 .jsonl / .zstd / .zst 文件".into());
    }
    if let Some(app) = &application {
        adapters::validate(app)?;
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
            application,
            path,
            name: parser::short(&name, 240),
            size: 0,
        },
    );
    Ok(id)
}
#[tauri::command]
pub fn agent_trace_upload_chunk(id: String, offset: u64, bytes: Vec<u8>) -> Result<(), String> {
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
pub async fn agent_trace_upload_finish(id: String, abort: bool) -> Result<Option<String>, String> {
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
        imported(&path, &upload.name, upload.application.as_deref()).map(Some)
    })
    .await?
}

#[tauri::command]
pub fn agent_trace_prices() -> Result<Vec<TracePrice>, String> {
    crate::agent_trace::pricing::prices(&store::open()?)
}
#[tauri::command]
pub fn agent_trace_price_status() -> Result<TracePriceStatus, String> {
    crate::agent_trace::pricing::status()
}
#[tauri::command]
pub async fn agent_trace_update_prices() -> Result<TracePriceStatus, String> {
    crate::agent_trace::pricing::update().await
}
#[tauri::command]
pub fn agent_trace_save_prices(prices: Vec<TracePrice>) -> Result<(), String> {
    crate::agent_trace::pricing::save(prices)
}

#[tauri::command]
pub fn agent_trace_price_policy() -> Result<TracePricePolicy, String> {
    crate::agent_trace::pricing::policy(&store::open()?)
}

#[tauri::command]
pub fn agent_trace_save_price_policy(policy: TracePricePolicy) -> Result<(), String> {
    crate::agent_trace::pricing::save_policy(&store::open()?, policy)
}

//! Generic resources deliberately live outside the inference-verified embedding cache.
use crate::activity::{begin_transfer, TransferHandle};
use crate::task_manager::TaskError;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    sync::{Arc, Mutex},
    time::Duration,
};
#[path = "model_resources_hubs.rs"]
mod hubs;
#[path = "model_resources_library.rs"]
mod library;
#[path = "model_memory.rs"]
pub(crate) mod memory;
#[path = "model_meta_cache.rs"]
mod meta_cache;
#[path = "model_resources_xet.rs"]
mod xet;

static TAG_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Default)]
pub struct ModelResourcesState {
    active: Arc<Mutex<HashSet<String>>>,
    cancelled: Arc<Mutex<HashSet<String>>>,
    pub(super) meta_cache: meta_cache::MetaCache,
    pub(super) memory_cache: memory::ModelMemoryCache,
}
impl ModelResourcesState {
    fn cancelled(&self, job: &str) -> bool {
        self.cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(job)
    }
    #[cfg(test)]
    fn mark_cancelled(&self, job: &str) {
        self.cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(job.to_owned());
    }
    #[cfg(test)]
    fn clear_cancelled(&self, job: &str) {
        self.cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(job);
    }
    fn job(&self, id: &str) -> Result<Job, String> {
        if !self
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.to_owned())
        {
            return Err("该资源已有任务运行".into());
        }
        Ok(Job {
            id: id.to_owned(),
            state: self.clone(),
        })
    }
    fn cancel_if_active(&self, id: &str) {
        let running = self
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(id);
        if running {
            self.cancelled
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(id.to_owned());
        }
    }
}
const OLLAMA_DELETE_SCOPE: &str = "ollama-delete";

fn delete_subject(base: &str, model: &str, digest: &str) -> String {
    json!([base, model, digest]).to_string()
}

fn delete_token(base: &str, model: &str, digest: &str) -> Result<String, String> {
    crate::confirm_token::issue(OLLAMA_DELETE_SCOPE, &delete_subject(base, model, digest))
}

fn consume_delete_token(token: &str, base: &str, model: &str, digest: &str) -> Result<(), String> {
    crate::confirm_token::consume(
        OLLAMA_DELETE_SCOPE,
        &delete_subject(base, model, digest),
        token,
    )
}
fn field<'a>(v: &'a Value, name: &str) -> Result<&'a str, String> {
    v.get(name)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("缺少 {name}"))
}
fn safe_path(value: &str) -> bool {
    !value.is_empty()
        && value.len() < 512
        && value.split('/').all(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
        })
}
fn pinned(value: &str) -> bool {
    value.len() == 40 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn windows_relative_path(value: &str) -> bool {
    safe_path(value)
        && value.split('/').all(|segment| {
            if segment.ends_with('.') || segment.len() > 255 {
                return false;
            }
            let stem = segment.split('.').next().unwrap_or("").to_ascii_uppercase();
            !matches!(
                stem.as_str(),
                "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$"
            ) && !(stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && matches!(stem.as_bytes()[3], b'1'..=b'9'))
        })
}
fn snapshot_paths(
    root: &std::path::Path,
    repository: &str,
    revision: &str,
    file: &str,
) -> Result<(std::path::PathBuf, std::path::PathBuf), String> {
    if !windows_relative_path(repository) || !windows_relative_path(file) || !pinned(revision) {
        return Err("仓库或文件包含 Windows 保留名称、不支持的路径或无效提交版本".into());
    }
    let snapshot = root.join("snapshots").join(repository).join(revision);
    let target = snapshot.join(file);
    regular_cache_path(&target)?;
    Ok((snapshot, target))
}
fn valid_content_range(value: &str, offset: u64, size: u64) -> bool {
    let Some((range, total)) = value.strip_prefix("bytes ").and_then(|s| s.split_once('/')) else {
        return false;
    };
    let Some((start, end)) = range.split_once('-') else {
        return false;
    };
    matches!((start.parse::<u64>(), end.parse::<u64>(), total.parse::<u64>()), (Ok(start), Ok(end), Ok(total)) if start == offset && total == size && end >= start && end < size)
}
fn endpoint(value: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(value.trim()).map_err(|e| e.to_string())?;
    if url.scheme() != "http"
        || !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(
            "首版仅连接本机 HTTP Ollama 服务，请填写主机及端口，不含路径、凭据或查询参数".into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}
fn root() -> Result<std::path::PathBuf, String> {
    let path = super::nlp_cache::cache_root()?.join("model-resources");
    regular_cache_path(&path)?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path)
}
fn regular_cache_path(path: &std::path::Path) -> Result<(), String> {
    // Check existing ancestors too: a regular leaf can still traverse a junction.
    for ancestor in path.ancestors() {
        super::nlp_embedding::regular(ancestor)?;
    }
    Ok(())
}
fn client(local: bool) -> Result<reqwest::Client, String> {
    let builder = if local {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
    } else {
        super::network_proxy::builder_for(&super::network_proxy::get_network_proxy()?)?
    };
    builder
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())
}
async fn bounded_bytes(mut response: reqwest::Response) -> Result<Vec<u8>, String> {
    if !response.status().is_success() {
        return Err(format!("服务返回 HTTP {}", response.status()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > 24 * 1024 * 1024 {
            return Err("响应超过 24 MiB 限制".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
async fn bounded_json(response: reqwest::Response) -> Result<Value, String> {
    serde_json::from_slice(&bounded_bytes(response).await?).map_err(|e| e.to_string())
}
async fn listing(state: &ModelResourcesState, request: &Value) -> Result<Value, String> {
    let repo = field(request, "repository")?;
    let revision = field(request, "revision")?;
    if !safe_path(repo) || !safe_path(revision) {
        return Err("仓库及版本只允许字母、数字、短横线、下划线、点及路径分隔符".into());
    }
    let source = hubs::source(request)?;
    let cached = meta_cache::allowed(request);
    let cache_key = meta_cache::key(&["listing", source, repo, revision]);
    if cached {
        if let Some(value) = state.meta_cache.get(&cache_key) {
            return Ok(value);
        }
    }
    if source == "modelscope" {
        let mut result = hubs::modelscope_listing(repo, revision).await?;
        if cached {
            state.meta_cache.put(&cache_key, result.clone());
        }
        return Ok(std::mem::take(&mut result));
    }
    let origin = hubs::origin(source)?;
    let response = client(false)?
        .get(format!(
            "{origin}/api/models/{repo}/revision/{revision}?blobs=true"
        ))
        .send()
        .await
        .map_err(|error| format!("请求 {source} 清单失败：{error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("请求 {source} 清单返回 HTTP {}", status.as_u16()));
    }
    let mut result = bounded_json(response).await?;
    if !pinned(field(&result, "sha")?) {
        return Err("服务未返回有效的固定提交版本".into());
    }
    result["source"] = json!(source);
    if cached {
        state.meta_cache.put(&cache_key, result.clone());
    }
    Ok(result)
}
async fn cancellable<T, E: std::fmt::Display>(
    state: &ModelResourcesState,
    id: &str,
    future: impl std::future::Future<Output = Result<T, E>>,
) -> Result<T, String> {
    tokio::pin!(future);
    loop {
        if state.cancelled(id) {
            return Err("任务已取消；已下载内容保留，服务端任务状态以服务端为准".into());
        }
        tokio::select! {
            result = &mut future => return result.map_err(|error| error.to_string()),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    }
}
/// Mirror one progress event into the unified activity feed. The feed is a side
/// channel: it never holds a caller lock and never changes the transfer itself.
fn report(activity: Option<&TransferHandle>, value: &Value) {
    let Some(activity) = activity else {
        return;
    };
    let (Some(completed), Some(total)) = (value["completed"].as_u64(), value["total"].as_u64())
    else {
        return;
    };
    if total == 0 {
        return;
    }
    activity.progress(Some(completed.min(total) as f64 / total as f64));
}
fn emit(
    channel: &Option<tauri::ipc::Channel<Value>>,
    activity: Option<&TransferHandle>,
    value: Value,
) {
    report(activity, &value);
    if let Some(c) = channel {
        let _ = c.send(value);
    }
}
struct Job {
    id: String,
    state: ModelResourcesState,
}
impl Drop for Job {
    fn drop(&mut self) {
        self.state
            .active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id);
        self.state
            .cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id);
    }
}

fn download_engine(request: &Value) -> Result<&str, String> {
    match request.get("downloadEngine") {
        None => Ok("auto"),
        Some(Value::String(value)) if matches!(value.as_str(), "auto" | "http") => Ok(value),
        _ => Err("不支持的下载方式".into()),
    }
}

fn transfer_cancelled(error: &str) -> bool {
    error.starts_with("任务已取消") || error.starts_with("已取消") || error.starts_with("已断开")
}
fn transfer_detail(request: &Value) -> Option<String> {
    match request["action"].as_str()? {
        "hf-download" => Some(format!(
            "{} / {}",
            request["repository"].as_str()?,
            request["file"].as_str()?
        )),
        "library-download" => Some(request["model"].as_str()?.to_owned()),
        _ => None,
    }
}
/// The activity cancel closure only writes the same cancelled entry the
/// existing cancel action writes, for the id the running download owns.
fn transfer_cancel(
    state: &ModelResourcesState,
    request: &Value,
) -> Option<Arc<dyn Fn() + Send + Sync>> {
    let id = match request["action"].as_str()? {
        "hf-download" => hubs::resource_id(
            hubs::source(request).ok()?,
            request["repository"].as_str()?,
            request["revision"].as_str()?,
            request["file"].as_str()?,
        ),
        "library-download" => {
            let (repo, tag) = library::model_name(request["model"].as_str()?).ok()?;
            format!(
                "ollama-library:{repo}:{tag}@{}",
                request["digest"].as_str()?
            )
        }
        _ => return None,
    };
    let state = state.clone();
    Some(Arc::new(move || {
        // Both guards are released before the activity feed is touched, so the
        // panel list() can never wait on a table this closure holds.
        state.cancel_if_active(&id);
    }))
}

fn xet_fallback_reason(
    source: &str,
    offset: u64,
    size: u64,
    trusted_hash: bool,
    proxy: &super::network_proxy::ProxyMode,
) -> Option<&'static str> {
    if source != "huggingface" {
        Some("当前下载源使用标准 HTTP 协议")
    } else if offset > 0 {
        Some("已有 HTTP 下载进度，继续断点续传")
    } else if !trusted_hash || size < 8 * 1024 * 1024 {
        Some("小文件或缺少可信 SHA-256，使用标准 HTTP")
    } else if !matches!(proxy, super::network_proxy::ProxyMode::System) {
        Some("为遵守应用的自定义代理或直连设置，使用标准 HTTP")
    } else {
        None
    }
}

async fn download(
    state: &ModelResourcesState,
    request: &Value,
    channel: &Option<tauri::ipc::Channel<Value>>,
    activity: Option<&TransferHandle>,
) -> Result<Value, String> {
    let engine = download_engine(request)?;
    let revision = field(request, "revision")?;
    if !pinned(revision) {
        return Err("下载需要固定的 40 位提交 SHA".into());
    }
    let repo = field(request, "repository")?;
    let source = hubs::source(request)?;
    let file = field(request, "file")?;
    if !safe_path(file) {
        return Err("不支持该文件路径".into());
    }
    let id = hubs::resource_id(source, repo, revision, file);
    let _guard = state.job(&id)?;
    let listing = cancellable(state, &id, listing(state, request)).await?;
    if field(&listing, "sha")? != revision {
        return Err("仓库提交版本发生变化".into());
    }
    let remote = listing["siblings"]
        .as_array()
        .and_then(|files| files.iter().find(|v| v["rfilename"] == file))
        .ok_or("固定版本内不存在该文件")?;
    let size = remote["lfs"]["size"]
        .as_u64()
        .or(remote["size"].as_u64())
        .ok_or("服务未提供文件大小，无法校验")?;
    if size > 100 * 1024 * 1024 * 1024 {
        return Err("单文件超过 100 GiB 上限".into());
    }
    let expected_hash = remote["lfs"]["sha256"]
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    let key = format!("{:x}", crate::hash::hexd(Sha256::digest(id.as_bytes())));
    let directory = root()?;
    let part = directory.join(format!("{key}.part"));
    let snapshot_root = if source == "modelscope" {
        directory.join("modelscope")
    } else {
        directory.clone()
    };
    let (snapshot, target) = snapshot_paths(&snapshot_root, repo, revision, file)?;
    if listing["siblings"].as_array().is_some_and(|files| {
        files
            .iter()
            .filter_map(|v| v["rfilename"].as_str())
            .any(|name| name != file && name.eq_ignore_ascii_case(file))
    }) {
        return Err("该仓库含仅大小写不同的文件名，无法在 Windows 快照中安全保存".into());
    }
    let record = directory.join(format!("{key}.json"));
    for path in [&part, &target, &record] {
        regular_cache_path(path)?;
    }
    if target.exists() {
        return Err("该文件已完成下载，请在记录中查看".into());
    }
    let parent = target.parent().ok_or("文件缺少父目录")?;
    regular_cache_path(parent)?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    regular_cache_path(parent)?;
    // Preserve old flat-cache data; only copy it to the resumable staging file.
    let legacy = directory.join(format!("{key}.data"));
    regular_cache_path(&legacy)?;
    if !part.exists() && legacy.is_file() {
        if fs::metadata(&legacy).map_err(|e| e.to_string())?.len() != size {
            return Err("旧缓存大小与固定版本不一致，未复制或删除旧文件".into());
        }
        let mut source = fs::File::open(&legacy).map_err(|e| e.to_string())?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&part)
            .map_err(|e| e.to_string())?;
        // This buffer lives across await points. Allocate directly on the heap:
        // an inline MiB array makes the entire Tauri command future exceed the
        // Windows UI thread's default stack even for unrelated command actions.
        let mut buffer = vec![0u8; 1024 * 1024];
        loop {
            if state.cancelled(&id) {
                return Err("已取消；旧缓存保留，可恢复复制后的内容".into());
            }
            let n = source.read(&mut buffer).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            tokio::task::yield_now().await;
        }
        output.sync_all().map_err(|e| e.to_string())?;
    }
    let mut offset = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if offset > size {
        return Err("已有临时文件大于远端文件，请检查缓存".into());
    }
    let mut metadata = json!({"id": id, "source": source, "repository": repo, "revision": revision, "file": file, "size": size, "sha256": expected_hash, "path": target, "snapshotDirectory": snapshot, "status": "partial", "transferEngine":"http"});
    fs::write(
        &record,
        serde_json::to_vec_pretty(&metadata).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    if engine == "auto" && offset < size {
        let proxy = super::network_proxy::get_network_proxy()?;
        let fallback = if let Some(reason) =
            xet_fallback_reason(source, offset, size, expected_hash.is_some(), &proxy.mode)
        {
            Some(reason.to_owned())
        } else {
            let url = hubs::download_url(source, repo, revision, file)?;
            // Keep the third-party transfer state out of the Tauri IPC future's stack.
            match Box::pin(xet::try_download(
                state, &id, &url, size, &part, channel, activity,
            ))
            .await?
            {
                xet::XetOutcome::Downloaded => {
                    offset = size;
                    metadata["transferEngine"] = json!("xet");
                    fs::write(
                        &record,
                        serde_json::to_vec_pretty(&metadata).map_err(|e| e.to_string())?,
                    )
                    .map_err(|e| e.to_string())?;
                    None
                }
                xet::XetOutcome::Fallback(reason) => Some(reason),
            }
        };
        if let Some(reason) = fallback {
            emit(
                channel,
                activity,
                json!({"status":"http-fallback","engine":"http","message":reason,"completed":offset,"total":size}),
            );
        }
    }
    if offset < size {
        let request = client(false)?
            .get(hubs::download_url(source, repo, revision, file)?)
            .header(reqwest::header::RANGE, format!("bytes={offset}-"))
            .send();
        let mut response = cancellable(state, &id, request).await?;
        if !response.status().is_success() {
            return Err(format!("下载返回 HTTP {}", response.status()));
        }
        if response.status() == reqwest::StatusCode::PARTIAL_CONTENT
            || response
                .headers()
                .contains_key(reqwest::header::CONTENT_RANGE)
        {
            let range = response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if !valid_content_range(range, offset, size) {
                return Err("续传范围与固定文件不一致".into());
            }
        } else {
            offset = 0;
        }
        regular_cache_path(&part)?;
        let mut output = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(offset == 0)
            .append(offset > 0)
            .open(&part)
            .map_err(|e| e.to_string())?;
        loop {
            if state.cancelled(&id) {
                return Err("已取消；保留已下载内容，再次下载将恢复".into());
            }
            let chunk = cancellable(state, &id, response.chunk()).await?;
            let Some(chunk) = chunk else {
                break;
            };
            if offset + chunk.len() as u64 > size {
                return Err("下载内容超过声明大小".into());
            }
            output.write_all(&chunk).map_err(|e| e.to_string())?;
            offset += chunk.len() as u64;
            emit(
                channel,
                activity,
                json!({"status": "downloading", "completed": offset, "total": size}),
            );
        }
        output.sync_all().map_err(|e| e.to_string())?;
    } else if size == 0 && !part.exists() {
        fs::File::create(&part).map_err(|e| e.to_string())?;
    }
    if offset != size {
        return Err("文件大小校验失败，可再次下载恢复".into());
    }
    regular_cache_path(&part)?;
    let mut input = fs::File::open(&part).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    emit(
        channel,
        activity,
        json!({"status": "verifying", "completed": offset, "total": size}),
    );
    loop {
        if state.cancelled(&id) {
            return Err("已取消校验，可再次下载恢复".into());
        }
        let n = input.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
        tokio::task::yield_now().await;
    }
    drop(input);
    let actual = format!("{:x}", crate::hash::hexd(hash.finalize()));
    if expected_hash.is_some_and(|expected| !expected.eq_ignore_ascii_case(&actual)) {
        return Err("可信 SHA-256 校验失败；临时文件未标记为可用".into());
    }
    for path in [&part, &target, &record] {
        regular_cache_path(path)?;
    }
    fs::rename(&part, &target).map_err(|e| e.to_string())?;
    metadata["status"] = json!(if expected_hash.is_some() {
        "sha256-verified"
    } else {
        "size-verified-only"
    });
    metadata["actualSha256"] = json!(actual);
    fs::write(
        record,
        serde_json::to_vec_pretty(&metadata).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(metadata)
}

#[tauri::command]
pub async fn model_resources(
    state: tauri::State<'_, ModelResourcesState>,
    request: Value,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, crate::error::AppError> {
    model_resources_cmd_inner(state.inner().clone(), request, on_progress)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn model_resources_cmd_inner(
    state: ModelResourcesState,
    request: Value,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, String> {
    let on_progress = Some(on_progress);
    let transfer = matches!(
        request["action"].as_str(),
        Some("hf-download" | "library-download")
    );
    // Side channel: a download behaves exactly as before when this is None.
    let activity = transfer.then(|| begin_transfer("模型下载", transfer_cancel(&state, &request)));
    if let Some(activity) = activity.as_ref() {
        if let Some(detail) = transfer_detail(&request) {
            activity.detail(detail);
        }
    }
    if transfer {
        emit(
            &on_progress,
            activity.as_ref(),
            json!({"status": "starting", "completed": 0}),
        );
    }
    let result = execute(&state, request, &on_progress, activity.as_ref()).await;
    if transfer {
        match &result {
            Ok(_) => emit(
                &on_progress,
                activity.as_ref(),
                json!({"status": "completed"}),
            ),
            Err(error) => emit(
                &on_progress,
                activity.as_ref(),
                json!({"status": if transfer_cancelled(error) { "cancelled" } else { "failed" }, "message": error}),
            ),
        }
    }
    if let Some(activity) = activity {
        activity.finish(match &result {
            Ok(_) => Ok(()),
            Err(error) if transfer_cancelled(error) => Err(TaskError::cancelled()),
            Err(error) => Err(TaskError::failed(error.as_str())),
        });
    }
    result
}
async fn execute(
    state: &ModelResourcesState,
    request: Value,
    on_progress: &Option<tauri::ipc::Channel<Value>>,
    activity: Option<&TransferHandle>,
) -> Result<Value, String> {
    let action = field(&request, "action")?;
    match action {
        "asset-tags" | "asset-tag-save" => {
            let _lock = TAG_LOCK.lock().map_err(|e| e.to_string())?;
            let directory = root()?.join("metadata");
            regular_cache_path(&directory)?;
            fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
            let path = directory.join("model-tags.json");
            regular_cache_path(&path)?;
            let mut tags: serde_json::Map<String, Value> = if path.exists() {
                serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
                    .map_err(|e| format!("模型标签文件损坏: {e}"))?
            } else {
                serde_json::Map::new()
            };
            if action == "asset-tag-save" {
                let key = field(&request, "key")?;
                let values = request["tags"].as_array().ok_or("标签必须为数组")?;
                let allowed = [
                    "LLM",
                    "Embedding",
                    "Tokenizer",
                    "Reranker",
                    "视觉",
                    "语音",
                    "多模态",
                ];
                if key.len() > 4096
                    || values.len() > allowed.len()
                    || values
                        .iter()
                        .any(|v| !v.as_str().is_some_and(|s| allowed.contains(&s)))
                {
                    return Err("模型类型标签无效".into());
                }
                tags.insert(key.into(), json!(values));
                let bytes = serde_json::to_vec_pretty(&tags).map_err(|e| e.to_string())?;
                crate::atomic_file::write(&path, &bytes)?;
            }
            return Ok(json!(tags));
        }
        "hf-list" => return listing(state, &request).await,
        "hf-download" => return download(state, &request, on_progress, activity).await,
        "memory-estimate" => return memory::estimate(state, &request).await,
        "memory-estimate-local" => return memory::estimate_local(state, &request).await,
        "memory-sweep" => return memory::sweep(state, &request).await,
        "memory-sweep-local" => return memory::local_sweep(state, &request).await,
        "memory-files" => return memory::list_files(state, &request).await,
        "library-preview" => return library::preview(&request).await,
        "library-download" => {
            return library::download(state, &request, on_progress, activity).await
        }
        "cancel" => {
            let id = field(&request, "id")?;
            state.cancel_if_active(id);
            return Ok(json!(true));
        }
        "records" => {
            let mut records = Vec::new();
            for entry in fs::read_dir(root()?).map_err(|e| e.to_string())? {
                let path = entry.map_err(|e| e.to_string())?.path();
                if path.extension().is_some_and(|e| e == "json") {
                    regular_cache_path(&path)?;
                    if fs::metadata(&path).map_err(|e| e.to_string())?.len() < 65536 {
                        if let Ok(value) = serde_json::from_slice::<Value>(
                            &fs::read(path).map_err(|e| e.to_string())?,
                        ) {
                            records.push(value);
                        }
                    }
                }
            }
            return Ok(json!(records));
        }
        _ => {}
    }
    let base = endpoint(field(&request, "endpoint")?)?;
    let client = client(true)?;
    if action == "ollama-list" {
        return bounded_json(
            client
                .get(format!("{base}/api/tags"))
                .send()
                .await
                .map_err(|e| format!("无法连接 Ollama：{e}"))?,
        )
        .await;
    }
    let model = field(&request, "model")?;
    if model.len() > 512 || model.chars().any(char::is_control) {
        return Err("模型名称无效".into());
    }
    if action == "ollama-show" {
        return bounded_json(
            client
                .post(format!("{base}/api/show"))
                .json(&json!({"model":model}))
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await;
    }
    if matches!(action, "ollama-delete-plan" | "ollama-delete") {
        let tags = bounded_json(
            client
                .get(format!("{base}/api/tags"))
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?;
        let entry = tags["models"]
            .as_array()
            .and_then(|models| {
                models
                    .iter()
                    .find(|v| v["name"] == model || v["model"] == model)
            })
            .ok_or("模型不在当前清单中")?;
        let digest = field(entry, "digest")?;
        if action == "ollama-delete-plan" {
            let token = delete_token(&base, model, digest)?;
            return Ok(
                json!({"endpoint": base, "model": model, "digest": digest, "token": token, "size": entry["size"], "effect": "移除该 Ollama 模型引用；共享层的实际释放空间由 Ollama 决定"}),
            );
        }
        consume_delete_token(field(&request, "confirmedToken")?, &base, model, digest)?;
        let response = client
            .delete(format!("{base}/api/delete"))
            .json(&json!({"model": model}))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !response.status().is_success() {
            return Err(format!("删除返回 HTTP {}", response.status()));
        }
        return Ok(json!(true));
    }
    Err("未知模型资源操作".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xet_selection_preserves_resume_and_proxy_settings() {
        use super::super::network_proxy::ProxyMode;
        let large = 16 * 1024 * 1024;
        assert!(xet_fallback_reason("huggingface", 0, large, true, &ProxyMode::System).is_none());
        for (source, offset, size, trusted, proxy) in [
            ("hf-mirror", 0, large, true, ProxyMode::System),
            ("modelscope", 0, large, true, ProxyMode::System),
            ("huggingface", 1, large, true, ProxyMode::System),
            ("huggingface", 0, 1024, true, ProxyMode::System),
            ("huggingface", 0, large, false, ProxyMode::System),
            ("huggingface", 0, large, true, ProxyMode::Custom),
            ("huggingface", 0, large, true, ProxyMode::Direct),
        ] {
            assert!(xet_fallback_reason(source, offset, size, trusted, &proxy).is_some());
        }
        assert_eq!(download_engine(&json!({})).unwrap(), "auto");
        assert_eq!(
            download_engine(&json!({"downloadEngine":"http"})).unwrap(),
            "http"
        );
        assert!(download_engine(&json!({"downloadEngine":"xet"})).is_err());
        assert!(download_engine(&json!({"downloadEngine":null})).is_err());
    }

    #[test]
    fn ipc_futures_do_not_embed_large_download_buffers() {
        // Inspect the return type without constructing a potentially huge future
        // on the test thread. Tauri initially constructs these on its IPC thread.
        fn future_size<F: std::future::Future>(_: impl FnOnce() -> F) -> usize {
            std::mem::size_of::<F>()
        }
        let request = json!({"action": "hf-download"});
        let progress = None;
        let state = ModelResourcesState::default();
        let download_size = future_size(|| download(&state, &request, &progress, None));
        assert!(
            download_size < 64 * 1024,
            "download future occupies {download_size} bytes"
        );
        // Box::pin still constructs its argument before moving it to the heap.
        // Bound the native adapter itself as well as the enclosing IPC future.
        let url = reqwest::Url::parse("https://huggingface.co/org/model/resolve/main/weights.bin")
            .unwrap();
        let part = std::path::Path::new("unused-xet-stack-test.part");
        let xet_size =
            future_size(|| xet::try_download(&state, "stack-test", &url, 1, part, &progress, None));
        assert!(xet_size < 64 * 1024, "Xet future occupies {xet_size} bytes");
        let channel = tauri::ipc::Channel::<Value>::new(|_| Ok(()));
        let command_size =
            future_size(|| model_resources_cmd_inner(state.clone(), request, channel));
        assert!(
            command_size < 64 * 1024,
            "IPC future occupies {command_size} bytes"
        );
        eprintln!("download future: {download_size} bytes; IPC future: {command_size} bytes; Xet future: {xet_size} bytes");
    }
    #[test]
    fn snapshot_preserves_repository_revision_and_file_structure() {
        let root = std::env::temp_dir().join("lml-model-resource-path-fixture");
        let revision = "a".repeat(40);
        let (snapshot, target) =
            snapshot_paths(&root, "team/model", &revision, "onnx/model.onnx").unwrap();
        assert_eq!(
            snapshot,
            root.join("snapshots")
                .join("team")
                .join("model")
                .join(&revision)
        );
        assert_eq!(target, snapshot.join("onnx").join("model.onnx"));
        assert!(target.starts_with(&root));
    }
    #[test]
    fn snapshot_rejects_windows_devices_aliases_and_traversal() {
        for value in [
            "CON",
            "con.json",
            "onnx/AUX.bin",
            "COM1",
            "lpt9.data",
            "NUL",
            "file.",
            "a/../b",
            "a\\b",
            "a:b",
            "a ",
        ] {
            assert!(!windows_relative_path(value), "{value}");
        }
        for value in [
            "config.json",
            "onnx/model_q8.onnx",
            "model-00001-of-00004.safetensors",
            "COM10",
            "context.json",
        ] {
            assert!(windows_relative_path(value), "{value}");
        }
    }
    #[tokio::test]
    async fn cancellation_interrupts_a_pending_network_future() {
        let state = ModelResourcesState::default();
        let id = "model-resource-pending-request-test";
        let _guard = state.job(id).unwrap();
        state.mark_cancelled(id);
        let pending = std::future::pending::<Result<(), String>>();
        let result = tokio::time::timeout(Duration::from_secs(1), cancellable(&state, id, pending))
            .await
            .unwrap();
        assert!(result.unwrap_err().starts_with("任务已取消"));
    }
    #[test]
    fn resume_requires_exact_range_and_total() {
        assert!(valid_content_range("bytes 10-19/20", 10, 20));
        for value in [
            "bytes 0-19/20",
            "bytes 10-20/20",
            "bytes 10-9/20",
            "bytes 10-19/21",
            "bytes */20",
            "bytes 10-bad/20",
        ] {
            assert!(!valid_content_range(value, 10, 20));
        }
    }
    #[test]
    fn deletion_tokens_are_bound_and_single_use() {
        let token = delete_token("http://localhost:1", "model-a", "digest-a").unwrap();
        assert!(consume_delete_token(&token, "http://localhost:2", "model-a", "digest-a").is_err());
        let token = delete_token("http://localhost:1", "model-a", "digest-a").unwrap();
        assert!(consume_delete_token(&token, "http://localhost:1", "model-a", "digest-b").is_err());
        let token = delete_token("http://localhost:1", "model-a", "digest-a").unwrap();
        assert!(consume_delete_token(&token, "http://localhost:1", "model-a", "digest-a").is_ok());
        assert!(consume_delete_token(&token, "http://localhost:1", "model-a", "digest-a").is_err());
    }
    #[tokio::test]
    async fn fixture_http_json_checks_status_and_payload() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for (status, body, valid) in [
            ("200 OK", "{\"models\":[]}", true),
            ("500 Internal Server Error", "{}", false),
            ("200 OK", "not-json", false),
        ] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let task = tokio::spawn(async move {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request).await.unwrap();
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            });
            let response = client(true)
                .unwrap()
                .get(format!("http://{address}"))
                .send()
                .await
                .unwrap();
            assert_eq!(bounded_json(response).await.is_ok(), valid);
            task.await.unwrap();
        }
    }
    #[test]
    fn paths_and_revisions_are_bounded() {
        for p in ["../a", "/a", "a//b", "a\\b", "a?x", "a/%2e"] {
            assert!(!safe_path(p));
        }
        assert!(safe_path("org/model-name/config.json"));
        assert!(pinned(&"a".repeat(40)));
        assert!(!pinned("main"));
    }
    #[test]
    fn ollama_is_local_and_has_no_credentials() {
        assert!(endpoint("http://127.0.0.1:11434").is_ok());
        for url in [
            "http://example.com",
            "http://user@localhost:11434",
            "http://localhost/api",
            "http://localhost?x=1",
            "https://localhost",
        ] {
            assert!(endpoint(url).is_err());
        }
    }
    #[test]
    fn duplicate_job_and_cancellation_cleanup() {
        let state = ModelResourcesState::default();
        let first = state.job("unit-model-resource").unwrap();
        assert!(state.job("unit-model-resource").is_err());
        state.mark_cancelled("unit-model-resource");
        assert!(state.cancelled("unit-model-resource"));
        drop(first);
        assert!(!state.cancelled("unit-model-resource"));
        assert!(state.job("unit-model-resource").is_ok());
    }
}

//! Durable, bounded-concurrency image queue. No request is automatically retried after restart.
#[path = "image_gen_queue_delete.rs"]
mod deletion;
#[path = "image_gen_gallery.rs"]
mod gallery;
use crate::image_gen::{self, GeneratedImage, ImageEditRequest, ImageGenRequest};
use base64::Engine;
pub use deletion::*;
pub use gallery::*;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(tag = "mode", content = "request", rename_all = "lowercase")]
pub enum Request {
    Generate(ImageGenRequest),
    Edit(ImageEditRequest),
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ImageGenTaskState {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
    Interrupted,
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct Task {
    pub id: String,
    pub request: Request,
    pub state: ImageGenTaskState,
    pub created_at: u64,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub error: Option<String>,
    pub results: Vec<ResultFile>,
    pub retry_of: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct ResultFile {
    pub path: String,
    pub output_format: String,
    pub revised_prompt: Option<String>,
}
#[derive(Default)]
struct Queue {
    tasks: Vec<Task>,
    workers: usize,
    halted: bool,
    directory: PathBuf,
}
const MAX_CONCURRENT_TASKS: usize = 3;
const MAX_HISTORY: usize = 1000;
const MAX_HISTORY_PAYLOAD: usize = 8 * 1024 * 1024;
const MAX_DISK_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_RESULT_BYTES: u64 = 128 * 1024 * 1024;
fn disk_usage(directory: &Path) -> Result<u64, String> {
    let mut size = 0u64;
    for entry in std::fs::read_dir(directory).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() {
            return Err("历史目录不能包含符号链接".into());
        }
        if kind.is_dir() {
            for file in std::fs::read_dir(entry.path()).map_err(|e| e.to_string())? {
                let file = file.map_err(|e| e.to_string())?;
                if !file.file_type().map_err(|e| e.to_string())?.is_file() {
                    return Err("历史任务目录包含异常文件类型".into());
                }
                size = size.saturating_add(file.metadata().map_err(|e| e.to_string())?.len());
            }
        } else {
            size = size.saturating_add(entry.metadata().map_err(|e| e.to_string())?.len());
        }
    }
    Ok(size)
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn store() -> &'static Mutex<Option<Queue>> {
    static STORE: OnceLock<Mutex<Option<Queue>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}
fn valid_id(id: &str) -> Result<(), String> {
    if id.len() < 8 || id.len() > 80 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("任务 ID 无效".into());
    }
    Ok(())
}
fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    crate::atomic_file::write(path, &bytes)
}
impl Queue {
    fn load(directory: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        deletion::recover(&directory)?;
        let mut tasks = Vec::new();
        let mut payload_bytes = 0usize;
        for entry in std::fs::read_dir(&directory).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if tasks.len() >= MAX_HISTORY
                || std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 2 * 1024 * 1024
            {
                return Err("生图历史超过读取上限（1000 条，每条 2 MB）".into());
            }
            payload_bytes =
                payload_bytes.saturating_add(
                    std::fs::metadata(&path).map_err(|e| e.to_string())?.len() as usize,
                );
            if payload_bytes > MAX_HISTORY_PAYLOAD {
                return Err("历史参数总量超过 8 MB，请备份清理后重启。".into());
            }
            let mut task: Task =
                serde_json::from_slice(&std::fs::read(&path).map_err(|e| e.to_string())?)
                    .map_err(|_| "生图历史损坏，请检查历史目录".to_string())?;
            validate_manifest(&task)?;
            if matches!(
                task.state,
                ImageGenTaskState::Queued | ImageGenTaskState::Running
            ) {
                task.state = ImageGenTaskState::Interrupted;
                task.finished_at = Some(now());
                task.error = Some(
                    "上次应用会话已结束；未自动重发。请先核实服务端结果，再决定是否重新提交。"
                        .into(),
                );
                write_json(&path, &task)?;
            }
            tasks.push(task);
        }
        tasks.sort_by_key(|t| t.created_at);
        Ok(Self {
            tasks,
            workers: 0,
            halted: false,
            directory,
        })
    }
    fn save(&self, task: &Task) -> Result<(), String> {
        validate_manifest(task)?;
        let mut total = serde_json::to_vec(task).map_err(|e| e.to_string())?.len();
        for stored in self.tasks.iter().filter(|stored| stored.id != task.id) {
            total =
                total.saturating_add(serde_json::to_vec(stored).map_err(|e| e.to_string())?.len());
        }
        if total > MAX_HISTORY_PAYLOAD {
            return Err("历史参数总量超过 8 MB，请备份清理后重启。".into());
        }
        write_json(&self.directory.join(format!("{}.json", task.id)), task)
    }
    fn update(&mut self, task: Task) -> Result<(), String> {
        self.save(&task)?;
        if let Some(old) = self.tasks.iter_mut().find(|t| t.id == task.id) {
            *old = task;
        } else {
            self.tasks.push(task);
        }
        Ok(())
    }
    fn claim(&mut self) -> Result<Option<Task>, String> {
        if self.halted
            || self
                .tasks
                .iter()
                .filter(|t| t.state == ImageGenTaskState::Running)
                .count()
                >= MAX_CONCURRENT_TASKS
        {
            return Ok(None);
        }
        let Some(mut task) = self
            .tasks
            .iter()
            .find(|t| t.state == ImageGenTaskState::Queued)
            .cloned()
        else {
            return Ok(None);
        };
        task.state = ImageGenTaskState::Running;
        task.started_at = Some(now());
        if let Err(error) = self.update(task.clone()) {
            task.state = ImageGenTaskState::Failed;
            task.finished_at = Some(now());
            task.error = Some(format!("任务未提交：保存执行状态失败：{error}"));
            if let Some(existing) = self.tasks.iter_mut().find(|t| t.id == task.id) {
                *existing = task;
            }
            return Err(error);
        }
        Ok(Some(task))
    }
    fn claim_for_worker(&mut self) -> Result<Option<Task>, String> {
        let next = self.claim();
        if !matches!(&next, Ok(Some(_))) {
            self.workers = self.workers.saturating_sub(1);
            if next.is_err() {
                self.halted = true;
            }
        }
        next
    }
    fn enqueue(
        &mut self,
        id: String,
        request: Request,
        retry_of: Option<String>,
    ) -> Result<(Task, usize), String> {
        if let Some(existing) = self.tasks.iter().find(|t| t.id == id) {
            return Ok((existing.clone(), 0));
        }
        if self.halted {
            return Err("队列因历史保存失败已停止，请核实已提交任务的结果后重启应用。".into());
        }
        if self.tasks.len() >= MAX_HISTORY {
            return Err("历史已达 1000 条上限，请备份清理历史目录后重启应用。".into());
        }
        if disk_usage(&self.directory)? >= MAX_DISK_BYTES - 256 * 1024 * 1024 {
            return Err("生图历史接近 2 GB 上限，请先备份清理。".into());
        }
        if self
            .tasks
            .iter()
            .filter(|t| {
                matches!(
                    t.state,
                    ImageGenTaskState::Queued | ImageGenTaskState::Running
                )
            })
            .count()
            >= 20
        {
            return Err("队列最多 20 个未完成任务".into());
        }
        if let Some(source) = &retry_of {
            if !self.tasks.iter().any(|t| {
                t.id == *source
                    && matches!(
                        t.state,
                        ImageGenTaskState::Failed | ImageGenTaskState::Interrupted
                    )
            }) {
                return Err("只有失败或中断任务可重试".into());
            }
            if self.tasks.iter().any(|t| {
                t.retry_of.as_ref() == Some(source)
                    && matches!(
                        t.state,
                        ImageGenTaskState::Queued | ImageGenTaskState::Running
                    )
            }) {
                return Err("该任务已有重试正在排队或执行".into());
            }
        }
        let request = snapshot_request(&self.directory.join(&id), request)?;
        let task = Task {
            id,
            request,
            retry_of,
            state: ImageGenTaskState::Queued,
            created_at: now(),
            started_at: None,
            finished_at: None,
            error: None,
            results: vec![],
        };
        self.update(task.clone())?;
        // Reserve every worker under the queue mutex, before any async task starts.
        let demand = self
            .tasks
            .iter()
            .filter(|task| {
                matches!(
                    task.state,
                    ImageGenTaskState::Queued | ImageGenTaskState::Running
                )
            })
            .count()
            .min(MAX_CONCURRENT_TASKS);
        let spawn = demand.saturating_sub(self.workers);
        self.workers += spawn;
        Ok((task, spawn))
    }
    fn cancel(&mut self, id: &str) -> Result<(), String> {
        let mut task = self
            .tasks
            .iter()
            .find(|t| t.id == id)
            .cloned()
            .ok_or("任务不存在")?;
        if task.state != ImageGenTaskState::Queued {
            return Err("仅能取消尚未提交的排队任务；已提交请求无法保证服务端停止。".into());
        }
        task.state = ImageGenTaskState::Cancelled;
        task.finished_at = Some(now());
        self.update(task)
    }
}
fn with_queue<T>(f: impl FnOnce(&mut Queue) -> Result<T, String>) -> Result<T, String> {
    let mut guard = store().lock().map_err(|_| "队列锁异常")?;
    if guard.is_none() {
        *guard = Some(Queue::load(
            crate::paths::config_dir().join("image-gen-history"),
        )?);
    }
    f(guard.as_mut().ok_or("队列初始化失败")?)
}
fn validate_manifest(task: &Task) -> Result<(), String> {
    valid_id(&task.id)?;
    if task
        .retry_of
        .as_ref()
        .is_some_and(|id| valid_id(id).is_err())
        || task.error.as_ref().is_some_and(|e| e.len() > 4000)
        || task.results.len() > 10
    {
        return Err("历史任务元数据无效".into());
    }
    let (service, prompt, quality, ratio, count, paths, background, format) = match &task.request {
        Request::Generate(r) => (
            &r.service_id,
            &r.prompt,
            &r.quality,
            &r.aspect_ratio,
            r.count,
            r.reference_image_paths.clone().unwrap_or_default(),
            &r.background,
            &r.output_format,
        ),
        Request::Edit(r) => {
            if r.mask_base64.is_some() || r.mask_path.as_ref().is_some_and(|path| path.len() > 4096)
            {
                return Err("历史蒙版必须使用本地图片路径".into());
            }
            (
                &r.service_id,
                &r.prompt,
                &r.quality,
                &r.aspect_ratio,
                r.count,
                r.image_paths.clone(),
                &r.background,
                &r.output_format,
            )
        }
    };
    if service.is_empty()
        || service.len() > 256
        || prompt.trim().is_empty()
        || prompt.len() > 100_000
        || quality.len() > 32
        || ratio.len() > 32
        || !(1..=10).contains(&count)
        || paths.len() > 16
        || paths.iter().any(|path| path.len() > 4096)
        || background.as_ref().is_some_and(|value| value.len() > 32)
        || format.as_ref().is_some_and(|value| value.len() > 32)
    {
        return Err("历史提交参数超过限制".into());
    }
    if task.results.iter().any(|result| {
        result.path.len() > 4096
            || result.output_format.len() > 16
            || result
                .revised_prompt
                .as_ref()
                .is_some_and(|prompt| prompt.len() > 100_000)
    }) {
        return Err("历史结果参数超过限制".into());
    }
    Ok(())
}
fn validate_request(request: &Request) -> Result<(), String> {
    let (service, prompt, count, paths, mask) = match request {
        Request::Generate(r) => (
            &r.service_id,
            &r.prompt,
            r.count,
            r.reference_image_paths.clone().unwrap_or_default(),
            None,
        ),
        Request::Edit(r) => {
            if r.image_paths.is_empty() {
                return Err("修改任务必须有原图".into());
            }
            if r.mask_base64
                .as_ref()
                .is_some_and(|s| s.len() > 90 * 1024 * 1024)
            {
                return Err("蒙版过大".into());
            }
            (
                &r.service_id,
                &r.prompt,
                r.count,
                r.image_paths.clone(),
                r.mask_path.clone(),
            )
        }
    };
    if service.trim().is_empty()
        || prompt.trim().is_empty()
        || prompt.len() > 100_000
        || !(1..=10).contains(&count)
        || paths.len() > 16
    {
        return Err("生图参数无效：检查服务、提示词、数量和图片数".into());
    }
    for path in paths.iter().chain(mask.iter()) {
        let p = Path::new(path);
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
            return Err("图片仅支持 PNG、JPEG、WebP".into());
        }
        let metadata = std::fs::metadata(p).map_err(|_| "输入图片不存在或不可读取")?;
        if !metadata.is_file() || metadata.len() > 64 * 1024 * 1024 {
            return Err("输入图片最大 64 MB".into());
        }
    }
    Ok(())
}
fn snapshot_request(directory: &Path, mut request: Request) -> Result<Request, String> {
    std::fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let snapshot = |source: &str, name: &str| -> Result<String, String> {
        let extension = Path::new(source)
            .extension()
            .and_then(|s| s.to_str())
            .ok_or("图片扩展名无效")?
            .to_ascii_lowercase();
        let target = directory.join(format!("{name}.{extension}"));
        let bytes = std::fs::read(source).map_err(|e| e.to_string())?;
        if bytes.len() > 64 * 1024 * 1024 {
            return Err("输入图片最大 64 MB".into());
        }
        let root = directory.parent().ok_or("历史目录无效")?;
        if disk_usage(root)?.saturating_add(bytes.len() as u64) > MAX_DISK_BYTES {
            return Err("生图历史超过 2 GB 限制".into());
        }
        std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
        Ok(target.to_string_lossy().into())
    };
    match &mut request {
        Request::Generate(r) => {
            if let Some(paths) = &mut r.reference_image_paths {
                for (i, path) in paths.iter_mut().enumerate() {
                    *path = snapshot(path, &format!("input-{i}"))?;
                }
            }
        }
        Request::Edit(r) => {
            for (i, path) in r.image_paths.iter_mut().enumerate() {
                *path = snapshot(path, &format!("input-{i}"))?;
            }
            if let Some(path) = &mut r.mask_path {
                *path = snapshot(path, "mask")?;
                r.mask_base64 = None;
            } else if let Some(encoded) = r.mask_base64.take() {
                let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
                    .decode(encoded)
                    .map_err(|_| "蒙版编码无效")?;
                super::validate_shared_png(&bytes)?;
                let path = directory.join("mask.png");
                if disk_usage(directory.parent().ok_or("历史目录无效")?)?
                    .saturating_add(bytes.len() as u64)
                    > MAX_DISK_BYTES
                {
                    return Err("生图历史超过 2 GB 限制".into());
                }
                std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
                r.mask_path = Some(path.to_string_lossy().into());
            }
        }
    }
    Ok(request)
}
fn save_results(
    directory: &Path,
    task: &Task,
    images: Vec<GeneratedImage>,
) -> Result<Vec<ResultFile>, String> {
    let output_dir = directory.join(&task.id);
    std::fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    images
        .into_iter()
        .enumerate()
        .map(|(index, image)| {
            let format = match image.output_format.as_deref() {
                Some("jpeg") => "jpeg",
                Some("webp") => "webp",
                _ => "png",
            };
            let path = output_dir.join(format!("{index}.{format}"));
            if image.b64.len() > 90 * 1024 * 1024 {
                return Err("单张结果超过 64 MB 限制".into());
            }
            let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
                .decode(image.b64)
                .map_err(|_| "服务返回图片编码无效")?;
            if bytes.len() > 64 * 1024 * 1024
                || disk_usage(directory)?.saturating_add(bytes.len() as u64) > MAX_DISK_BYTES
            {
                return Err("结果图片超过单张 64 MB 或历史 2 GB 限制".into());
            }
            std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
            Ok(ResultFile {
                path: path.to_string_lossy().into(),
                output_format: format.into(),
                revised_prompt: image.revised_prompt,
            })
        })
        .collect()
}
fn start_worker() {
    crate::blocking::spawn(async {
        loop {
            let claimed = crate::blocking::run(|| with_queue(Queue::claim_for_worker)).await;
            let task = match claimed {
                Ok(Ok(Some(task))) => task,
                _ => return,
            };
            crate::activity::notify();
            let service_id = match &task.request {
                Request::Generate(r) => &r.service_id,
                Request::Edit(r) => &r.service_id,
            };
            let preflight_error = match image_gen::load_settings() {
                Ok(settings) if !settings.services.contains_key(service_id) => Some(
                    "原服务已移除，任务未提交；请恢复该服务或复用参数后重新选择服务。".to_string(),
                ),
                Err(_) => Some("服务配置无法读取，任务未提交；请检查服务设置。".to_string()),
                _ => None,
            };
            let result = if let Some(error) = &preflight_error {
                Err(error.clone())
            } else {
                match &task.request {
                    Request::Generate(r) => image_gen::generate_images(r).await,
                    Request::Edit(r) => image_gen::edit_images(r).await,
                }
            };
            let completed = crate::blocking::run(move || {
                with_queue(|q| {
                    let mut finished = task.clone();
                    finished.finished_at = Some(now());
                    match result {
                        Ok(images) => match save_results(&q.directory, &task, images) {
                            Ok(files) => {
                                finished.state = ImageGenTaskState::Succeeded;
                                finished.results = files;
                            }
                            Err(error) => {
                                finished.state = ImageGenTaskState::Failed;
                                finished.error = Some(format!(
                                    "服务已返回，保存结果失败：{error}；重试会再次提交请求。"
                                ));
                            }
                        },
                        // Keep safe status/category hints without persisting provider response bodies.
                        Err(error) => {
                            finished.state = ImageGenTaskState::Failed;
                            finished.error = Some(
                                preflight_error
                                    .unwrap_or_else(|| image_gen::safe_task_error(&error)),
                            );
                        }
                    }
                    if let Err(error) = q.update(finished.clone()) {
                        // In-flight requests still finish, but no worker may claim more work.
                        q.halted = true;
                        finished.state = ImageGenTaskState::Interrupted;
                        finished.error = Some(format!(
                        "请求已执行，但历史保存失败：{error}。队列已停止，请核实服务结果后再重试。"
                    ));
                        if let Some(task) = q.tasks.iter_mut().find(|t| t.id == finished.id) {
                            *task = finished;
                        }
                        return Err(error);
                    }
                    Ok(())
                })
            })
            .await;
            crate::activity::notify();
            if !matches!(completed, Ok(Ok(()))) {
                let _ = with_queue(|q| {
                    q.workers = q.workers.saturating_sub(1);
                    q.halted = true;
                    Ok(())
                });
                return;
            }
        }
    });
}
fn list_tasks() -> Result<Vec<Task>, String> {
    with_queue(|q| {
        if serde_json::to_vec(&q.tasks)
            .map_err(|e| e.to_string())?
            .len()
            > MAX_HISTORY_PAYLOAD + MAX_HISTORY * 2
        {
            return Err("历史响应超过 8 MB 限制".into());
        }
        Ok(q.tasks.iter().rev().cloned().collect())
    })
}
#[tauri::command]
pub async fn list_image_gen_tasks() -> Result<Vec<Task>, crate::error::AppError> {
    list_image_gen_tasks_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn list_image_gen_tasks_cmd_inner() -> Result<Vec<Task>, String> {
    crate::blocking::run(list_tasks).await?
}

/// Read-only projection for the unified activity feed. Listing must never load
/// the queue or start a worker, so a queue that was never opened reports nothing.
pub(crate) struct ActivityItem {
    pub id: String,
    pub mode: &'static str,
    pub state: &'static str,
    pub created_at_ms: u64,
    pub started_at_ms: Option<u64>,
    pub finished_at_ms: Option<u64>,
    pub error: Option<String>,
    pub prompt: Option<String>,
}
fn activity_state(state: ImageGenTaskState) -> &'static str {
    match state {
        ImageGenTaskState::Queued => "queued",
        ImageGenTaskState::Running => "running",
        ImageGenTaskState::Succeeded => "succeeded",
        ImageGenTaskState::Failed => "failed",
        ImageGenTaskState::Cancelled => "cancelled",
        ImageGenTaskState::Interrupted => "interrupted",
    }
}
fn activity_prompt(request: &Request) -> String {
    let prompt = match request {
        Request::Generate(request) => &request.prompt,
        Request::Edit(request) => &request.prompt,
    };
    let limit = 60;
    let mut text: String = prompt.chars().take(limit).collect();
    if prompt.chars().count() > limit {
        text.push('…');
    }
    text
}
pub(crate) fn activity_items() -> Vec<ActivityItem> {
    let Ok(guard) = store().lock() else {
        return Vec::new();
    };
    let Some(queue) = guard.as_ref() else {
        return Vec::new();
    };
    queue
        .tasks
        .iter()
        .rev()
        .map(|task| ActivityItem {
            id: task.id.clone(),
            mode: match &task.request {
                Request::Generate(_) => "generate",
                Request::Edit(_) => "edit",
            },
            state: activity_state(task.state),
            created_at_ms: task.created_at,
            started_at_ms: task.started_at,
            finished_at_ms: task.finished_at,
            error: task.error.clone(),
            prompt: Some(activity_prompt(&task.request)),
        })
        .collect()
}
pub(crate) fn cancel_activity(id: &str) -> Result<(), String> {
    let result = with_queue(|queue| queue.cancel(id));
    if result.is_ok() {
        crate::activity::notify();
    }
    result
}

fn enqueue_task(id: String, request: Request, retry_of: Option<String>) -> Result<Task, String> {
    valid_id(&id)?;
    // Reusing an invocation ID is idempotent, including after an ambiguous IPC response.
    if let Some(existing) = with_queue(|q| Ok(q.tasks.iter().find(|t| t.id == id).cloned()))? {
        return Ok(existing);
    }
    validate_request(&request)?;
    let (task, spawn) = with_queue(|q| q.enqueue(id, request, retry_of))?;
    for _ in 0..spawn {
        start_worker();
    }
    crate::activity::notify();
    Ok(task)
}
#[tauri::command]
pub async fn enqueue_image_gen_task(
    id: String,
    request: Request,
    retry_of: Option<String>,
) -> Result<Task, crate::error::AppError> {
    enqueue_image_gen_task_cmd_inner(id, request, retry_of)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn enqueue_image_gen_task_cmd_inner(
    id: String,
    request: Request,
    retry_of: Option<String>,
) -> Result<Task, String> {
    crate::blocking::run(move || enqueue_task(id, request, retry_of)).await?
}
#[tauri::command]
pub async fn cancel_image_gen_task(id: String) -> Result<(), crate::error::AppError> {
    cancel_image_gen_task_cmd_inner(id)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn cancel_image_gen_task_cmd_inner(id: String) -> Result<(), String> {
    crate::blocking::run(move || cancel_activity(&id)).await?
}
#[tauri::command]
pub async fn read_image_gen_task_results(
    id: String,
) -> Result<Vec<GeneratedImage>, crate::error::AppError> {
    read_image_gen_task_results_cmd_inner(id)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn read_image_gen_task_results_cmd_inner(id: String) -> Result<Vec<GeneratedImage>, String> {
    crate::blocking::run(move || {
        let snapshot = with_queue(|q| {
            let task = q
                .tasks
                .iter()
                .find(|task| task.id == id)
                .cloned()
                .ok_or("任务不存在")?;
            Ok(Queue {
                directory: q.directory.clone(),
                tasks: vec![task],
                workers: 0,
                halted: false,
            })
        })?;
        read_results(&snapshot, &id)
    })
    .await?
}
fn read_results(q: &Queue, id: &str) -> Result<Vec<GeneratedImage>, String> {
    let task = q.tasks.iter().find(|t| t.id == id).ok_or("任务不存在")?;
    let directory = q
        .directory
        .join(&task.id)
        .canonicalize()
        .map_err(|_| "结果目录不存在")?;
    let root = q.directory.canonicalize().map_err(|e| e.to_string())?;
    if !directory.starts_with(&root) {
        return Err("任务目录不属于历史目录".into());
    }
    let mut total = 0u64;
    task.results
        .iter()
        .map(|result| {
            let path = Path::new(&result.path)
                .canonicalize()
                .map_err(|_| "结果图片不存在")?;
            if !path.starts_with(&directory) {
                return Err("结果路径不属于任务".into());
            }
            total =
                total.saturating_add(std::fs::metadata(&path).map_err(|e| e.to_string())?.len());
            if total > MAX_RESULT_BYTES {
                return Err("一次读取结果超过 128 MB，请从本地任务目录查看".into());
            }
            Ok(GeneratedImage {
                b64: base64::engine::general_purpose::STANDARD
                    .encode(std::fs::read(path).map_err(|e| e.to_string())?),
                revised_prompt: result.revised_prompt.clone(),
                output_format: Some(result.output_format.clone()),
            })
        })
        .collect()
}

#[cfg(test)]
mod queue_tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static N: AtomicU64 = AtomicU64::new(0);
            let p = std::env::temp_dir().join(format!(
                "lml-image-queue-test-{}-{}-{}",
                std::process::id(),
                now(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn request() -> Request {
        Request::Generate(ImageGenRequest {
            service_id: "mock-service".into(),
            model: None,
            prompt: "mock prompt".into(),
            quality: "auto".into(),
            aspect_ratio: "auto".into(),
            count: 1,
            reference_image_paths: None,
            background: None,
            output_format: None,
        })
    }
    #[test]
    fn concurrent_claim_and_pending_cancellation_are_persisted() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        q.enqueue("task-0001".into(), request(), None).unwrap();
        q.enqueue("task-0002".into(), request(), None).unwrap();
        assert_eq!(q.claim().unwrap().unwrap().id, "task-0001");
        assert!(q.cancel("task-0001").is_err());
        q.cancel("task-0002").unwrap();
        let restarted = Queue::load(dir.0.clone()).unwrap();
        assert_eq!(
            restarted
                .tasks
                .iter()
                .find(|t| t.id == "task-0001")
                .unwrap()
                .state,
            ImageGenTaskState::Interrupted
        );
        assert_eq!(
            restarted
                .tasks
                .iter()
                .find(|t| t.id == "task-0002")
                .unwrap()
                .state,
            ImageGenTaskState::Cancelled
        );
    }
    #[test]
    fn worker_slots_are_bounded_fifo_and_refilled_after_completion() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        for i in 0..6 {
            let (_, spawned) = q.enqueue(format!("task-{i:04}"), request(), None).unwrap();
            assert_eq!(spawned, usize::from(i < MAX_CONCURRENT_TASKS));
        }
        assert_eq!(q.workers, MAX_CONCURRENT_TASKS);
        assert_eq!(q.enqueue("task-0000".into(), request(), None).unwrap().1, 0);
        let first = q.claim_for_worker().unwrap().unwrap();
        let mut second = q.claim_for_worker().unwrap().unwrap();
        let third = q.claim_for_worker().unwrap().unwrap();
        assert_eq!(
            [first.id.as_str(), second.id.as_str(), third.id.as_str()],
            ["task-0000", "task-0001", "task-0002"]
        );
        assert!(q.claim().unwrap().is_none());
        q.cancel("task-0003").unwrap();
        second.state = ImageGenTaskState::Succeeded;
        q.update(second).unwrap();
        assert_eq!(q.claim_for_worker().unwrap().unwrap().id, "task-0004");
        assert!(q.claim().unwrap().is_none());
        assert_eq!(
            q.tasks
                .iter()
                .filter(|t| t.state == ImageGenTaskState::Running)
                .count(),
            MAX_CONCURRENT_TASKS
        );
    }

    #[test]
    fn parallel_workers_overlap_and_drain_each_task_once() {
        use std::sync::{mpsc, Arc};
        use std::time::Duration;
        let dir = Fixture::new();
        let mut queue = Queue::load(dir.0.clone()).unwrap();
        let mut spawned = 0;
        for i in 0..12 {
            spawned += queue
                .enqueue(format!("task-{i:04}"), request(), None)
                .unwrap()
                .1;
        }
        assert_eq!(spawned, MAX_CONCURRENT_TASKS);
        let queue = Arc::new(Mutex::new(queue));
        let (started_tx, started_rx) = mpsc::channel();
        let mut releases = Vec::new();
        let mut workers = Vec::new();
        for _ in 0..spawned {
            let queue = Arc::clone(&queue);
            let started = started_tx.clone();
            let (release, wait) = mpsc::channel();
            releases.push(release);
            workers.push(std::thread::spawn(move || {
                let mut completed = Vec::new();
                loop {
                    let Some(mut task) = queue.lock().unwrap().claim_for_worker().unwrap() else {
                        break;
                    };
                    if completed.is_empty() {
                        started.send(task.id.clone()).unwrap();
                        wait.recv_timeout(Duration::from_secs(5)).unwrap();
                    }
                    completed.push(task.id.clone());
                    task.state = ImageGenTaskState::Succeeded;
                    queue.lock().unwrap().update(task).unwrap();
                }
                completed
            }));
        }
        let overlapping: Vec<_> = (0..spawned)
            .map(|_| started_rx.recv_timeout(Duration::from_secs(3)))
            .collect();
        for release in releases.into_iter().rev() {
            let _ = release.send(());
        }
        let mut completed: Vec<_> = workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap())
            .collect();
        assert!(
            overlapping.iter().all(Result::is_ok),
            "all workers must start before any request completes"
        );
        completed.sort();
        assert_eq!(
            completed,
            (0..12).map(|i| format!("task-{i:04}")).collect::<Vec<_>>()
        );
        let mut queue = queue.lock().unwrap();
        assert_eq!(queue.workers, 0);
        assert!(queue
            .tasks
            .iter()
            .all(|task| task.state == ImageGenTaskState::Succeeded));
        assert_eq!(
            queue
                .enqueue("next-0001".into(), request(), None)
                .unwrap()
                .1,
            1
        );
    }

    #[test]
    fn failed_claim_halts_other_workers_without_submitting_pending_tasks() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        q.enqueue("task-0001".into(), request(), None).unwrap();
        q.enqueue("task-0002".into(), request(), None).unwrap();
        // Force a manifest write failure without touching any real history.
        q.directory = dir.0.join("not-a-directory");
        std::fs::write(&q.directory, b"occupied").unwrap();
        assert!(q.claim_for_worker().is_err());
        assert!(q.halted);
        assert!(q.claim_for_worker().unwrap().is_none());
        assert_eq!(q.workers, 0);
        assert_eq!(q.tasks[1].state, ImageGenTaskState::Queued);
        assert!(q.enqueue("task-0003".into(), request(), None).is_err());
    }

    #[test]
    fn enqueue_idempotence_capacity_and_retry_deduplication() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        q.enqueue("task-0001".into(), request(), None).unwrap();
        q.enqueue("task-0001".into(), request(), None).unwrap();
        assert_eq!(q.tasks.len(), 1);
        assert!(q
            .enqueue("retry-001".into(), request(), Some("task-0001".into()))
            .is_err());
        let mut failed = q.tasks[0].clone();
        failed.state = ImageGenTaskState::Failed;
        q.update(failed).unwrap();
        q.enqueue("retry-001".into(), request(), Some("task-0001".into()))
            .unwrap();
        assert!(q
            .enqueue("retry-002".into(), request(), Some("task-0001".into()))
            .is_err());
        for i in 0..19 {
            q.enqueue(format!("pending-{i:04}"), request(), None)
                .unwrap();
        }
        assert!(q.enqueue("overflow-01".into(), request(), None).is_err());
    }
    #[test]
    fn restart_never_replays_queued_requests() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        q.enqueue("task-0001".into(), request(), None).unwrap();
        let mut restored = Queue::load(dir.0.clone()).unwrap();
        assert_eq!(restored.tasks[0].state, ImageGenTaskState::Interrupted);
        assert!(restored.claim().unwrap().is_none());
    }
    #[test]
    fn inputs_are_snapshotted_and_inline_masks_are_materialized() {
        let dir = Fixture::new();
        let original = dir.0.join("original.png");
        let png = include_bytes!("../../../tests/data/visual-pipeline.png");
        std::fs::write(&original, png).unwrap();
        let request = Request::Edit(ImageEditRequest {
            service_id: "mock".into(),
            model: None,
            prompt: "edit".into(),
            quality: "auto".into(),
            aspect_ratio: "auto".into(),
            count: 1,
            image_paths: vec![original.to_string_lossy().into()],
            mask_path: None,
            mask_base64: Some(base64::engine::general_purpose::STANDARD.encode(png)),
            background: None,
            output_format: None,
        });
        validate_request(&request).unwrap();
        let snap = snapshot_request(&dir.0.join("snapshot"), request).unwrap();
        std::fs::write(original, b"changed").unwrap();
        let Request::Edit(edit) = snap else {
            panic!("edit expected")
        };
        assert_eq!(std::fs::read(&edit.image_paths[0]).unwrap(), png);
        assert!(edit.mask_base64.is_none());
        assert!(edit.mask_path.unwrap().ends_with("mask.png"));
    }
    #[test]
    fn invalid_requests_and_corrupt_history_fail_closed() {
        assert!(valid_id("../escape").is_err());
        let mut invalid = request();
        if let Request::Generate(ref mut r) = invalid {
            r.count = 0;
        }
        assert!(validate_request(&invalid).is_err());
        let dir = Fixture::new();
        std::fs::write(dir.0.join("broken.json"), b"broken").unwrap();
        assert!(Queue::load(dir.0.clone()).is_err());
    }
    #[test]
    fn mock_outputs_persist_as_files_without_secrets_or_base64_in_manifest() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        let (mut task, _) = q.enqueue("task-0001".into(), request(), None).unwrap();
        task.results = save_results(
            &dir.0,
            &task,
            vec![GeneratedImage {
                b64: base64::engine::general_purpose::STANDARD.encode(b"mock output"),
                output_format: Some("png".into()),
                revised_prompt: None,
            }],
        )
        .unwrap();
        task.state = ImageGenTaskState::Succeeded;
        q.update(task.clone()).unwrap();
        assert_eq!(
            std::fs::read(&task.results[0].path).unwrap(),
            b"mock output"
        );
        let manifest = std::fs::read_to_string(dir.0.join("task-0001.json")).unwrap();
        assert!(!manifest.contains("api_key"));
        assert!(!manifest.contains("b64"));
        assert_eq!(
            Queue::load(dir.0.clone()).unwrap().tasks[0].state,
            ImageGenTaskState::Succeeded
        );
    }
    #[test]
    fn persistence_failure_does_not_publish_an_uncommitted_task() {
        let dir = Fixture::new();
        let file = dir.0.join("not-directory");
        std::fs::write(&file, b"occupied").unwrap();
        let mut q = Queue {
            directory: file,
            ..Queue::default()
        };
        assert!(q.enqueue("task-0001".into(), request(), None).is_err());
        assert!(q.tasks.is_empty());
    }

    #[test]
    fn history_count_and_manifest_size_are_bounded() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        let (mut completed, _) = q.enqueue("task-0001".into(), request(), None).unwrap();
        completed.state = ImageGenTaskState::Succeeded;
        q.tasks = vec![completed; MAX_HISTORY];
        assert!(q
            .enqueue("overflow-0001".into(), request(), None)
            .unwrap_err()
            .contains("1000"));
        let large = dir.0.join("oversized.json");
        let file = std::fs::File::create(large).unwrap();
        file.set_len(2 * 1024 * 1024 + 1).unwrap();
        assert!(Queue::load(dir.0.clone()).is_err());
    }
    #[test]
    fn forged_result_paths_cannot_read_outside_task_directory() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        let (mut task, _) = q.enqueue("task-0001".into(), request(), None).unwrap();
        let outside = dir.0.join("outside.png");
        std::fs::write(&outside, b"private").unwrap();
        task.results = vec![ResultFile {
            path: outside.to_string_lossy().into(),
            output_format: "png".into(),
            revised_prompt: None,
        }];
        q.update(task).unwrap();
        assert!(read_results(&q, "task-0001")
            .unwrap_err()
            .contains("不属于任务"));
    }
    #[test]
    fn oversized_results_are_rejected_before_allocation() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        let (mut task, _) = q.enqueue("task-0001".into(), request(), None).unwrap();
        let path = dir.0.join("task-0001/large.png");
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(MAX_RESULT_BYTES + 1).unwrap();
        task.results = vec![ResultFile {
            path: path.to_string_lossy().into(),
            output_format: "png".into(),
            revised_prompt: None,
        }];
        q.update(task).unwrap();
        assert!(read_results(&q, "task-0001")
            .unwrap_err()
            .contains("128 MB"));
    }

    #[test]
    fn edited_manifest_rejects_oversized_prompt_and_payload_total() {
        let dir = Fixture::new();
        let mut q = Queue::load(dir.0.clone()).unwrap();
        let (mut task, _) = q.enqueue("task-0001".into(), request(), None).unwrap();
        if let Request::Generate(ref mut r) = task.request {
            r.prompt = "x".repeat(100_001);
        }
        write_json(&dir.0.join("task-0001.json"), &task).unwrap();
        assert!(Queue::load(dir.0.clone()).is_err());
        if let Request::Generate(ref mut r) = task.request {
            r.prompt = "x".repeat(100_000);
        }
        q.tasks = (0..85)
            .map(|i| {
                let mut stored = task.clone();
                stored.id = format!("large-{i:04}");
                stored.state = ImageGenTaskState::Succeeded;
                stored
            })
            .collect();
        assert!(q.save(&task).unwrap_err().contains("8 MB"));
    }
}

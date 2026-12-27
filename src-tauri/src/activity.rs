//! One observable feed for every long-running operation the app owns.
//! Compute tasks keep their scheduler (`task_manager`), image generation and the
//! development workbench keep their own queues; this module only projects them
//! into a single list so the panel can show progress and offer cancellation.
use crate::progress_channel::HostChannel;
use crate::task_manager::{TaskError, TaskKind, TaskSnapshot, TaskState};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Where the work is owned. The panel labels and filters by this value.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ActivitySource {
    /// CPU pool jobs scheduled by `task_manager`.
    Compute,
    /// Durable image generation queue.
    ImageGen,
    /// Development workbench installs and version switches.
    Development,
    /// Downloads and exports that mirror their progress here.
    Transfer,
    /// DSH plugin installs and rollbacks that own a pnpm process tree.
    Plugin,
    /// Long-running services such as ssh tunnels: they are stopped, not finished.
    Service,
    /// First-run environment setup that installs packages (Python wheels, runtimes).
    Environment,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ActivityState {
    Queued,
    Running,
    CancelRequested,
    Succeeded,
    Failed,
    Cancelled,
    /// The owner stopped without reporting a result; the record survives a restart.
    Interrupted,
}
impl ActivityState {
    pub fn terminal(self) -> bool {
        matches!(
            self,
            Self::Succeeded | Self::Failed | Self::Cancelled | Self::Interrupted
        )
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySnapshot {
    pub id: String,
    pub source: ActivitySource,
    pub title: String,
    pub detail: Option<String>,
    pub state: ActivityState,
    pub progress: Option<f64>,
    /// 面板上那个按钮的名字。None 表示此刻没有可执行的动作，也就是不给按钮。
    /// 用文本而不是布尔：同一个位置对任务是「取消」，对长驻服务是「停止」。
    pub action: Option<String>,
    pub created_at_ms: u64,
    pub started_at_ms: Option<u64>,
    pub finished_at_ms: Option<u64>,
    pub error: Option<TaskError>,
}

/// A subsystem that owns long-running work. Implementations must not start work
/// while listing: the panel calls `list` on every open and every update.
pub(crate) trait Provider: Send + Sync {
    fn list(&self) -> Vec<ActivitySnapshot>;
    fn cancel(&self, id: &str) -> Result<(), TaskError>;
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

fn kind_title(kind: TaskKind) -> &'static str {
    match kind {
        TaskKind::CodeStats => "代码量统计",
        TaskKind::VectorAnalysis => "向量分析",
        TaskKind::RetrievalAnalysis => "检索探索",
        TaskKind::TokenizerBenchmark => "分词器评估",
    }
}
fn task_state(state: TaskState) -> ActivityState {
    match state {
        TaskState::Queued => ActivityState::Queued,
        TaskState::Running => ActivityState::Running,
        TaskState::CancelRequested => ActivityState::CancelRequested,
        TaskState::Succeeded => ActivityState::Succeeded,
        TaskState::Failed => ActivityState::Failed,
        TaskState::Cancelled => ActivityState::Cancelled,
    }
}
fn compute_activity(task: TaskSnapshot) -> ActivitySnapshot {
    let state = task_state(task.state);
    ActivitySnapshot {
        id: format!("compute:{}", task.id),
        source: ActivitySource::Compute,
        title: kind_title(task.kind).to_string(),
        detail: Some(format!("#{}", task.id)),
        state,
        progress: task.progress,
        action: (!state.terminal() && state != ActivityState::CancelRequested)
            .then(|| "取消任务".to_string()),
        created_at_ms: task.created_at_ms,
        started_at_ms: task.started_at_ms,
        finished_at_ms: task.finished_at_ms,
        error: task.error,
    }
}

struct ComputeProvider;
impl Provider for ComputeProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        crate::task_manager::manager()
            .map(|manager| manager.list())
            .unwrap_or_default()
            .into_iter()
            .map(compute_activity)
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), TaskError> {
        let raw = parse_id(id, "compute:")?;
        let task = raw
            .parse::<u64>()
            .map_err(|_| TaskError::invalid_input("活动 ID 无效"))?;
        crate::task_manager::task_cancel(task).map(|_| ())
    }
}

fn parse_id<'a>(id: &'a str, prefix: &str) -> Result<&'a str, TaskError> {
    id.strip_prefix(prefix)
        .ok_or_else(|| TaskError::invalid_input("活动 ID 无效"))
}

fn image_state(state: &str) -> ActivityState {
    match state {
        "queued" => ActivityState::Queued,
        "running" => ActivityState::Running,
        "succeeded" => ActivityState::Succeeded,
        "failed" => ActivityState::Failed,
        "cancelled" => ActivityState::Cancelled,
        _ => ActivityState::Interrupted,
    }
}

struct ImageGenProvider;
impl Provider for ImageGenProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        crate::commands::activity_items()
            .into_iter()
            .map(|item| {
                let state = image_state(item.state);
                ActivitySnapshot {
                    id: format!("image:{}", item.id),
                    source: ActivitySource::ImageGen,
                    title: if item.mode == "edit" {
                        "生图编辑".to_string()
                    } else {
                        "生图生成".to_string()
                    },
                    detail: item.prompt,
                    // Only queued requests can still be withdrawn; a submitted
                    // request cannot be recalled from the provider.
                    action: (state == ActivityState::Queued).then(|| "取消排队".to_string()),
                    state,
                    progress: None,
                    created_at_ms: item.created_at_ms,
                    started_at_ms: item.started_at_ms,
                    finished_at_ms: item.finished_at_ms,
                    error: item.error.map(TaskError::failed),
                }
            })
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), TaskError> {
        let task = parse_id(id, "image:")?;
        crate::commands::cancel_activity(task).map_err(TaskError::failed)
    }
}

fn development_state(state: &str) -> ActivityState {
    match state {
        "running" | "verifying" => ActivityState::Running,
        "cancel_requested" => ActivityState::CancelRequested,
        "cancelled" => ActivityState::Cancelled,
        "failed" => ActivityState::Failed,
        "succeeded" => ActivityState::Succeeded,
        _ => ActivityState::Interrupted,
    }
}

struct DevelopmentProvider;
impl Provider for DevelopmentProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        crate::toolchain::workbench::actions::list()
            .unwrap_or_default()
            .into_iter()
            .map(|operation| {
                let state = development_state(&operation.state);
                ActivitySnapshot {
                    id: format!("development:{}", operation.id),
                    source: ActivitySource::Development,
                    title: format!("开发环境 · {}", operation.tool),
                    detail: Some(operation.operation),
                    state,
                    progress: None,
                    action: matches!(state, ActivityState::Running | ActivityState::Queued)
                        .then(|| "取消".to_string()),
                    created_at_ms: operation.started_at_ms,
                    started_at_ms: Some(operation.started_at_ms),
                    finished_at_ms: operation.finished_at_ms,
                    error: (state == ActivityState::Failed)
                        .then(|| TaskError::failed(first_line(&operation.verification))),
                }
            })
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), TaskError> {
        let operation = parse_id(id, "development:")?;
        crate::toolchain::workbench::actions::cancel(operation.to_string())
            .map_err(TaskError::failed)
    }
}

fn first_line(text: &str) -> String {
    text.lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or(text)
        .chars()
        .take(240)
        .collect()
}

/// Fraction sentinel for "the owner reports no measurable progress".
const UNKNOWN_PROGRESS: u64 = u64::MAX;
fn encode_progress(fraction: Option<f64>) -> u64 {
    match fraction {
        Some(value) if value.is_finite() => (value.clamp(0.0, 1.0) * 10_000.0).round() as u64,
        _ => UNKNOWN_PROGRESS,
    }
}
fn decode_progress(value: u64) -> Option<f64> {
    (value != UNKNOWN_PROGRESS).then(|| value as f64 / 10_000.0)
}

struct TransferRecord {
    source: ActivitySource,
    title: String,
    detail: Mutex<Option<String>>,
    state: Mutex<TransferState>,
    progress: AtomicU64,
    /// 有的入口要先把活登记出来、再等用户选路径，取消钩子只能后挂；
    /// 所以这里是可替换的，None 表示此刻没有可执行的动作。
    cancel: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
    created_at_ms: u64,
    started_at_ms: Option<u64>,
    last_push: Mutex<Instant>,
}
struct TransferState {
    state: ActivityState,
    finished_at_ms: Option<u64>,
    error: Option<TaskError>,
}
type Transfers = BTreeMap<String, TransferRecord>;
fn transfers() -> &'static Mutex<Transfers> {
    static TRANSFERS: OnceLock<Mutex<Transfers>> = OnceLock::new();
    TRANSFERS.get_or_init(|| Mutex::new(BTreeMap::new()))
}

/// Hand a subsystem's own transfer (download or export) to the panel.
/// The owner keeps its progress channel and cancel primitive; this only mirrors
/// them. Dropping an unfinished handle withdraws it from the list.
pub struct TransferHandle {
    id: String,
    finished: bool,
}
impl TransferHandle {
    pub fn progress(&self, fraction: Option<f64>) {
        let push = {
            let mut table = transfers().lock().unwrap_or_else(|p| p.into_inner());
            let Some(record) = table.get_mut(&self.id) else {
                return;
            };
            record
                .progress
                .store(encode_progress(fraction), Ordering::Relaxed);
            let mut last = record.last_push.lock().unwrap_or_else(|p| p.into_inner());
            let due = last.elapsed() >= Duration::from_millis(200);
            if due {
                *last = Instant::now();
            }
            due
        };
        if push {
            notify();
        }
    }
    pub fn detail(&self, text: impl Into<String>) {
        {
            let table = transfers().lock().unwrap_or_else(|p| p.into_inner());
            let Some(record) = table.get(&self.id) else {
                return;
            };
            *record.detail.lock().unwrap_or_else(|p| p.into_inner()) = Some(text.into());
        }
        notify();
    }
    /// 登记时还不知道取消入口的场合（例如先弹保存对话框、选完路径才开始干活）
    /// 用它补挂：挂上之前面板不给按钮，挂上之后按钮立刻出现。
    pub fn arm(&self, cancel: Option<Arc<dyn Fn() + Send + Sync>>) {
        {
            let table = transfers().lock().unwrap_or_else(|p| p.into_inner());
            let Some(record) = table.get(&self.id) else {
                return;
            };
            *record.cancel.lock().unwrap_or_else(|p| p.into_inner()) = cancel;
        }
        notify();
    }
    pub fn finish(mut self, result: Result<(), TaskError>) {
        {
            let mut table = transfers().lock().unwrap_or_else(|p| p.into_inner());
            if let Some(record) = table.get_mut(&self.id) {
                let mut state = record.state.lock().unwrap_or_else(|p| p.into_inner());
                state.state = match &result {
                    Ok(()) => {
                        record.progress.store(10_000, Ordering::Relaxed);
                        ActivityState::Succeeded
                    }
                    Err(error) if error.code == "cancelled" => ActivityState::Cancelled,
                    Err(_) => ActivityState::Failed,
                };
                state.error = result.err();
                state.finished_at_ms = Some(now_ms());
                drop(state);
                prune_transfers(&mut table);
            }
        }
        self.finished = true;
        notify();
    }
}
impl Drop for TransferHandle {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        transfers()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&self.id);
        notify();
    }
}

/// Mirrors finished transfers only; the owning page keeps the durable history.
const TRANSFER_HISTORY: usize = 32;
fn prune_transfers(table: &mut Transfers) {
    let mut finished: Vec<(u64, String)> = table
        .iter()
        .filter_map(|(id, record)| {
            let state = record.state.lock().unwrap_or_else(|p| p.into_inner());
            state.finished_at_ms.map(|finished| (finished, id.clone()))
        })
        .collect();
    if finished.len() <= TRANSFER_HISTORY {
        return;
    }
    let excess = finished.len() - TRANSFER_HISTORY;
    finished.sort_by_key(|(finished, _)| *finished);
    for (_, id) in finished.into_iter().take(excess) {
        table.remove(&id);
    }
}

/// Register a transfer. `cancel` should set the owner's own cancel flag; it is
/// only called while the transfer is still running. Pass `None` when the entry
/// point has to wait for the user first (save dialogs) and call
/// [`TransferHandle::arm`] once the cancel flag exists.
pub fn begin_transfer(
    title: impl Into<String>,
    cancel: Option<Arc<dyn Fn() + Send + Sync>>,
) -> TransferHandle {
    begin_activity(title, ActivitySource::Transfer, cancel)
}

/// Same registry with an explicit source, for work that is neither a download
/// nor a compute task (plugin installs own a pnpm process tree).
pub fn begin_activity(
    title: impl Into<String>,
    source: ActivitySource,
    cancel: Option<Arc<dyn Fn() + Send + Sync>>,
) -> TransferHandle {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);
    let id = format!("transfer:{}", SEQUENCE.fetch_add(1, Ordering::Relaxed));
    let created = now_ms();
    let record = TransferRecord {
        source,
        title: title.into(),
        detail: Mutex::new(None),
        state: Mutex::new(TransferState {
            state: ActivityState::Running,
            finished_at_ms: None,
            error: None,
        }),
        progress: AtomicU64::new(UNKNOWN_PROGRESS),
        cancel: Mutex::new(cancel),
        created_at_ms: created,
        started_at_ms: Some(created),
        last_push: Mutex::new(Instant::now()),
    };
    transfers()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id.clone(), record);
    notify();
    TransferHandle {
        id,
        finished: false,
    }
}

/// 同一个位置，插件安装叫「取消安装」，其余下载叫「取消」。
fn action_label(source: ActivitySource) -> &'static str {
    match source {
        ActivitySource::Plugin => "取消安装",
        _ => "取消",
    }
}

struct TransferProvider;
impl Provider for TransferProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        let table = transfers().lock().unwrap_or_else(|p| p.into_inner());
        table
            .iter()
            .map(|(id, record)| {
                // 状态锁与钩子锁分开取、不嵌套：任意一把单独持有，就不会和
                // cancel() 形成互相等待。
                let (state, finished_at_ms, error) = {
                    let state = record.state.lock().unwrap_or_else(|p| p.into_inner());
                    (state.state, state.finished_at_ms, state.error.clone())
                };
                let armed = record
                    .cancel
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .is_some();
                ActivitySnapshot {
                    id: id.clone(),
                    source: record.source,
                    title: record.title.clone(),
                    detail: record
                        .detail
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .clone(),
                    state,
                    progress: decode_progress(record.progress.load(Ordering::Relaxed)),
                    action: (armed && !state.terminal() && state != ActivityState::CancelRequested)
                        .then(|| action_label(record.source).to_string()),
                    created_at_ms: record.created_at_ms,
                    started_at_ms: record.started_at_ms,
                    finished_at_ms,
                    error,
                }
            })
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), TaskError> {
        let cancel = {
            let table = transfers().lock().unwrap_or_else(|p| p.into_inner());
            let record = table
                .get(id)
                .ok_or_else(|| TaskError::new("not_found", "活动已结束或记录已清理", false))?;
            let cancel = {
                let hook = record.cancel.lock().unwrap_or_else(|p| p.into_inner());
                hook.clone()
            }
            .ok_or_else(|| TaskError::new("not_cancellable", "该活动不支持取消", false))?;
            let mut state = record.state.lock().unwrap_or_else(|p| p.into_inner());
            if state.state.terminal() {
                return Ok(());
            }
            state.state = ActivityState::CancelRequested;
            cancel
        };
        // 钩子只置各子系统自己的标志，但调用那一刻不能持表锁：钩子若回头触发推送，
        // notify() 重新列举会再要这把锁。
        cancel();
        Ok(())
    }
}

fn tunnel_state(status: crate::port_forward::model::Status) -> ActivityState {
    use crate::port_forward::model::Status;
    match status {
        // 列表里已经过滤掉 Stopped，这里给个不动声色的默认值。
        Status::Stopped => ActivityState::Cancelled,
        Status::Connecting | Status::Running | Status::Reconnecting => ActivityState::Running,
        Status::Error => ActivityState::Failed,
    }
}

/// 长驻服务：隧道没有「完成」，只有「在跑」和「已停止」，所以动作叫停止。
struct ServiceProvider;
impl Provider for ServiceProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        use crate::port_forward::model::Status;
        let Some(state) = crate::port_forward::PortForwardState::global() else {
            return Vec::new();
        };
        state
            .list()
            .into_iter()
            .filter(|tunnel| !matches!(tunnel.status, Status::Stopped))
            .map(|tunnel| {
                let state = tunnel_state(tunnel.status);
                let mut detail = format!(
                    "{}:{} → {}:{} · {}",
                    tunnel.listen_address,
                    tunnel.listen_port,
                    tunnel.target_host,
                    tunnel.target_port,
                    tunnel.host_alias
                );
                if let Some(message) = &tunnel.message {
                    detail = format!("{detail} · {message}");
                }
                let error = (state == ActivityState::Failed).then(|| {
                    TaskError::failed(
                        tunnel
                            .message
                            .clone()
                            .unwrap_or_else(|| "隧道未运行".to_string()),
                    )
                });
                ActivitySnapshot {
                    id: format!("service:{}", tunnel.id),
                    source: ActivitySource::Service,
                    title: tunnel.name,
                    detail: Some(detail),
                    state,
                    progress: None,
                    action: Some("停止".to_string()),
                    created_at_ms: tunnel.started_at.unwrap_or(0),
                    started_at_ms: tunnel.started_at,
                    finished_at_ms: None,
                    error,
                }
            })
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), TaskError> {
        let tunnel = parse_id(id, "service:")?;
        let state = crate::port_forward::PortForwardState::global()
            .ok_or_else(|| TaskError::new("not_found", "端口转发尚未初始化", false))?;
        state.stop(tunnel).map_err(TaskError::failed)
    }
}
/// 本机推理运行时是一个真的常驻子进程：它不产生「完成」，只会在空闲回收时消失，
/// 所以和隧道一样按服务处理，动作是停止。
struct RuntimeProvider;
impl Provider for RuntimeProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        let Some(runtime) = crate::commands::native_runtime_status() else {
            return Vec::new();
        };
        let detail = if runtime.busy {
            "推理进行中，停止会中断当前请求".to_string()
        } else {
            let mut text = format!("空闲 {} 秒后释放", runtime.release_in_seconds);
            if let Some(pid) = runtime.pid {
                text = format!("pid {pid} · {text}");
            }
            if !runtime.key.is_empty() {
                text = format!("{} · {text}", runtime.key);
            }
            text
        };
        vec![ActivitySnapshot {
            id: "service:native-runtime".to_string(),
            source: ActivitySource::Service,
            title: "本机推理运行时".to_string(),
            detail: Some(detail),
            state: ActivityState::Running,
            progress: None,
            action: Some("停止".to_string()),
            created_at_ms: 0,
            started_at_ms: None,
            finished_at_ms: None,
            error: None,
        }]
    }
    fn cancel(&self, _id: &str) -> Result<(), TaskError> {
        crate::commands::stop_native_runtime().map_err(TaskError::failed)
    }
}
/// 语音输入：监听是一直开着的特性，不是会结束的活；能列成活动的只有录音、识别、
/// 整理这三段，动作是取消。监听本身若也列出来，就成了一条永远删不掉的行。
/// 只有真正在做事的这三段算活动；idle / ready / failed 都不是「正在进行的活」。
#[cfg(windows)]
fn voice_labels(phase: &str) -> Option<(&'static str, &'static str)> {
    match phase {
        "recording" => Some(("语音录音", "取消录音")),
        "recognizing" => Some(("语音转写", "取消转写")),
        "polishing" => Some(("语音整理", "取消整理")),
        _ => None,
    }
}

#[cfg(windows)]
struct VoiceProvider;
#[cfg(windows)]
impl Provider for VoiceProvider {
    fn list(&self) -> Vec<ActivitySnapshot> {
        let Some(voice) = crate::voice_input::service::snapshot() else {
            return Vec::new();
        };
        let Some((title, action)) = voice_labels(&voice.phase) else {
            return Vec::new();
        };
        let detail = match voice.phase.as_str() {
            "recording" => format!("录音电平 {:.2}", voice.audio_level),
            "recognizing" => "录音已结束，等待转写返回".to_string(),
            _ => "按当前场景整理文本".to_string(),
        };
        vec![ActivitySnapshot {
            id: "service:voice-input".to_string(),
            source: ActivitySource::Service,
            title: title.to_string(),
            detail: Some(match &voice.error {
                Some(error) => format!("{detail} · {error}"),
                None => detail,
            }),
            state: ActivityState::Running,
            progress: None,
            action: Some(action.to_string()),
            created_at_ms: voice.since_ms,
            started_at_ms: Some(voice.since_ms),
            finished_at_ms: None,
            error: None,
        }]
    }
    fn cancel(&self, _id: &str) -> Result<(), TaskError> {
        crate::voice_input::service::cancel_active().map_err(TaskError::failed)
    }
}
static COMPUTE: ComputeProvider = ComputeProvider;
static IMAGE_GEN: ImageGenProvider = ImageGenProvider;
static DEVELOPMENT: DevelopmentProvider = DevelopmentProvider;
static TRANSFER: TransferProvider = TransferProvider;
static SERVICE: ServiceProvider = ServiceProvider;
static RUNTIME: RuntimeProvider = RuntimeProvider;
#[cfg(windows)]
static VOICE: VoiceProvider = VoiceProvider;
fn providers() -> &'static [&'static dyn Provider] {
    static PROVIDERS: OnceLock<Vec<&'static dyn Provider>> = OnceLock::new();
    PROVIDERS.get_or_init(|| {
        #[allow(unused_mut)]
        let mut providers: Vec<&'static dyn Provider> = vec![
            &COMPUTE,
            &IMAGE_GEN,
            &DEVELOPMENT,
            &TRANSFER,
            &SERVICE,
            &RUNTIME,
        ];
        #[cfg(windows)]
        providers.push(&VOICE);
        providers
    })
}

/// Finished work is capped page-wise; the owning page keeps the full history.
const TERMINAL_LIMIT: usize = 100;

/// Active work first, newest first inside each group.
pub fn list() -> Vec<ActivitySnapshot> {
    let mut items: Vec<ActivitySnapshot> = providers()
        .iter()
        .flat_map(|provider| provider.list())
        .collect();
    let rank = |state: ActivityState| usize::from(state.terminal());
    items.sort_by(|a, b| {
        rank(a.state)
            .cmp(&rank(b.state))
            .then(b.created_at_ms.cmp(&a.created_at_ms))
    });
    let mut terminal = 0;
    items.retain(|item| {
        if !item.state.terminal() {
            return true;
        }
        terminal += 1;
        terminal <= TERMINAL_LIMIT
    });
    items
}

pub fn cancel(id: &str) -> Result<(), TaskError> {
    let provider = providers()
        .iter()
        .find(|provider| provider.list().iter().any(|item| item.id == id))
        .ok_or_else(|| TaskError::new("not_found", "活动已结束或记录已清理", false))?;
    provider.cancel(id)?;
    notify();
    Ok(())
}

type Subscribers = BTreeMap<u64, HostChannel<Vec<ActivitySnapshot>>>;
fn subscribers() -> &'static Mutex<Subscribers> {
    static SUBSCRIBERS: OnceLock<Mutex<Subscribers>> = OnceLock::new();
    SUBSCRIBERS.get_or_init(|| Mutex::new(BTreeMap::new()))
}

/// Push the current list. Owners call this after a state change and must not hold
/// their own locks: rebuilding the list takes every provider's lock.
pub fn notify() {
    let mut subscribers = subscribers().lock().unwrap_or_else(|p| p.into_inner());
    if subscribers.is_empty() {
        return;
    }
    let snapshot = list();
    subscribers.retain(|_, channel| channel.send(snapshot.clone()).is_ok());
}

#[tauri::command]
pub fn activity_list() -> Vec<ActivitySnapshot> {
    list()
}
#[tauri::command]
pub fn activity_cancel(id: String) -> Result<(), TaskError> {
    cancel(&id)
}
#[tauri::command]
pub fn activity_subscribe(on_update: HostChannel<Vec<ActivitySnapshot>>) -> Result<u64, TaskError> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);
    let mut subscribers = subscribers().lock().unwrap_or_else(|p| p.into_inner());
    if subscribers.len() >= 8 {
        return Err(TaskError::new(
            "subscription_limit",
            "任务状态订阅数已达上限",
            true,
        ));
    }
    on_update
        .send(list())
        .map_err(|_| TaskError::new("internal", "任务状态订阅失败", true))?;
    let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    subscribers.insert(id, on_update);
    Ok(id)
}
#[tauri::command]
pub fn activity_unsubscribe(subscription: u64) {
    subscribers()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&subscription);
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    fn find<'a>(items: &'a [ActivitySnapshot], id: &str) -> Option<&'a ActivitySnapshot> {
        items.iter().find(|item| item.id == id)
    }

    #[test]
    fn transfer_mirrors_progress_and_cancellation() {
        let flag = Arc::new(AtomicBool::new(false));
        let cancel_flag = Arc::clone(&flag);
        let handle = begin_transfer(
            "模型下载",
            Some(Arc::new(move || cancel_flag.store(true, Ordering::SeqCst))),
        );
        let id = {
            let table = transfers().lock().unwrap();
            table
                .iter()
                .find(|(_, record)| record.title == "模型下载")
                .map(|(id, _)| id.clone())
                .expect("registered")
        };
        let items = list();
        let item = find(&items, &id).expect("listed");
        assert_eq!(item.source, ActivitySource::Transfer);
        assert_eq!(item.state, ActivityState::Running);
        assert_eq!(item.progress, None);
        assert!(item.action.is_some());

        handle.detail("Qwen2.5-7B");
        handle.progress(Some(0.5));
        let item = find(&list(), &id).cloned().expect("listed");
        assert_eq!(item.detail.as_deref(), Some("Qwen2.5-7B"));
        assert_eq!(item.progress, Some(0.5));

        cancel(&id).expect("cancel");
        assert!(flag.load(Ordering::SeqCst));
        assert_eq!(
            find(&list(), &id).map(|item| item.state),
            Some(ActivityState::CancelRequested)
        );

        handle.finish(Err(TaskError::cancelled()));
        let item = find(&list(), &id).cloned().expect("listed");
        assert_eq!(item.state, ActivityState::Cancelled);
        assert!(item.finished_at_ms.is_some());
        assert!(item.action.is_none());
    }

    #[test]
    fn dropping_an_unfinished_transfer_removes_it() {
        let handle = begin_transfer("素材导出", None);
        let id = {
            let table = transfers().lock().unwrap();
            table
                .iter()
                .find(|(_, record)| record.title == "素材导出")
                .map(|(id, _)| id.clone())
                .expect("registered")
        };
        assert!(find(&list(), &id).is_some());
        drop(handle);
        assert!(find(&list(), &id).is_none());
    }

    #[test]
    fn a_transfer_can_be_armed_after_it_is_registered() {
        let handle = begin_transfer("等待选择保存位置", None);
        let id = {
            let table = transfers().lock().unwrap();
            table
                .iter()
                .find(|(_, record)| record.title == "等待选择保存位置")
                .map(|(id, _)| id.clone())
                .expect("registered")
        };
        // 还没挂取消钩子：面板此刻不给按钮。
        assert!(find(&list(), &id).expect("listed").action.is_none());
        let flag = Arc::new(AtomicBool::new(false));
        let signal = Arc::clone(&flag);
        handle.arm(Some(Arc::new(move || signal.store(true, Ordering::SeqCst))));
        let armed = find(&list(), &id).and_then(|item| item.action.clone());
        assert_eq!(armed.as_deref(), Some("取消"));
        cancel(&id).expect("cancel");
        assert!(flag.load(Ordering::SeqCst));
        handle.finish(Ok(()));
        assert!(find(&list(), &id)
            .and_then(|item| item.action.clone())
            .is_none());
    }

    #[test]
    fn unknown_progress_stays_indeterminate() {
        assert_eq!(encode_progress(None), UNKNOWN_PROGRESS);
        assert_eq!(decode_progress(UNKNOWN_PROGRESS), None);
        assert_eq!(decode_progress(encode_progress(Some(0.25))), Some(0.25));
        assert_eq!(decode_progress(encode_progress(Some(2.0))), Some(1.0));
    }
    #[test]
    fn tunnels_are_services_that_run_until_stopped() {
        use crate::port_forward::model::Status;
        // 连接中与重连中都是「在跑」，只有错误才落到已结束。
        assert_eq!(tunnel_state(Status::Connecting), ActivityState::Running);
        assert_eq!(tunnel_state(Status::Running), ActivityState::Running);
        assert_eq!(tunnel_state(Status::Reconnecting), ActivityState::Running);
        assert_eq!(tunnel_state(Status::Error), ActivityState::Failed);
    }
    #[cfg(windows)]
    #[test]
    fn only_active_voice_phases_become_activities() {
        assert_eq!(voice_labels("recording"), Some(("语音录音", "取消录音")));
        assert_eq!(voice_labels("recognizing"), Some(("语音转写", "取消转写")));
        assert_eq!(voice_labels("polishing"), Some(("语音整理", "取消整理")));
        // 空闲、就绪、失败都不该留下一条「进行中」。
        assert!(voice_labels("idle").is_none());
        assert!(voice_labels("ready").is_none());
        assert!(voice_labels("failed").is_none());
    }
}

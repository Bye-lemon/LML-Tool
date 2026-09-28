//! Process-wide bounded CPU work. Cancellation is cooperative: an opaque parser,
//! tokenizer call or eigensolver keeps its worker until the next checkpoint.
use crate::native_runtime::ProcessResources;
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock, Weak,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::oneshot;

#[path = "task_diagnostics.rs"]
mod diagnostics;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct TaskError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}
impl TaskError {
    fn new(code: &str, message: &str, retryable: bool) -> Self {
        Self {
            code: code.into(),
            message: message.chars().take(512).collect(),
            retryable,
        }
    }
    pub fn failed(message: impl AsRef<str>) -> Self {
        Self::new("operation_failed", message.as_ref(), false)
    }
    pub fn invalid_input(message: impl AsRef<str>) -> Self {
        Self::new("invalid_input", message.as_ref(), false)
    }
    pub fn busy(message: impl AsRef<str>) -> Self {
        Self::new("busy", message.as_ref(), true)
    }
    pub fn cancelled() -> Self {
        Self::new("cancelled", "任务已取消", false)
    }
    fn internal() -> Self {
        Self::new("internal", "后台任务异常结束", true)
    }
}
impl std::fmt::Display for TaskError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}
impl std::error::Error for TaskError {}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    AgentTrace,
    CodeStats,
    VectorAnalysis,
    RetrievalAnalysis,
    TokenizerBenchmark,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskState {
    Queued,
    Running,
    CancelRequested,
    Succeeded,
    Failed,
    Cancelled,
}
impl TaskState {
    pub fn terminal(self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSnapshot {
    pub id: u64,
    pub kind: TaskKind,
    pub state: TaskState,
    pub progress: Option<f64>,
    pub created_at_ms: u64,
    pub started_at_ms: Option<u64>,
    pub finished_at_ms: Option<u64>,
    pub error: Option<TaskError>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDiagnosticsStatus {
    pub available: bool,
    pub dropped_events: u64,
    pub write_failures: u64,
    pub error: Option<TaskError>,
}

struct Record {
    resources: Option<crate::native_runtime::WorkerResources>,
    snapshot: TaskSnapshot,
    cancel: Arc<AtomicBool>,
}
#[derive(Default)]
struct Registry {
    records: BTreeMap<u64, Record>,
    terminal: VecDeque<u64>,
    outstanding: usize,
    shutting_down: bool,
    last_progress_push: Option<Instant>,
}
pub struct TaskManager {
    pool: rayon::ThreadPool,
    registry: Mutex<Registry>,
    sequence: AtomicU64,
    capacity: usize,
    history: usize,
}
pub struct TaskHandle<T> {
    pub id: u64,
    receiver: oneshot::Receiver<Result<T, TaskError>>,
}
impl<T> TaskHandle<T> {
    pub async fn result(self) -> Result<T, TaskError> {
        self.receiver.await.map_err(|_| TaskError::internal())?
    }
}
#[derive(Clone)]
pub struct TaskContext {
    id: u64,
    cancel: Arc<AtomicBool>,
    manager: Weak<TaskManager>,
}
impl TaskContext {
    pub fn id(&self) -> u64 {
        self.id
    }
    pub fn cancellation_flag(&self) -> &AtomicBool {
        &self.cancel
    }
    pub fn checkpoint(&self) -> Result<(), TaskError> {
        crate::native_runtime::refresh_qos();
        if self.cancel.load(Ordering::Acquire) {
            Err(TaskError::cancelled())
        } else {
            Ok(())
        }
    }
    pub fn progress(&self, fraction: f64) {
        if !fraction.is_finite() {
            return;
        }
        if let Some(manager) = self.manager.upgrade() {
            let mut registry = manager.registry.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(record) = registry.records.get_mut(&self.id) {
                if !record.snapshot.state.terminal() {
                    record.snapshot.progress = Some(fraction.clamp(0.0, 1.0));
                }
            }
            let publish = registry
                .last_progress_push
                .is_none_or(|time| time.elapsed() >= Duration::from_millis(100));
            if publish {
                registry.last_progress_push = Some(Instant::now());
            }
            drop(registry);
            if publish {
                manager.publish();
            }
        }
    }
}
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

impl TaskManager {
    fn new(workers: usize, queued: usize, history: usize) -> Result<Arc<Self>, TaskError> {
        let workers = workers.max(1);
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(workers)
            .thread_name(|index| format!("lml-cpu-{index}"))
            .build()
            .map_err(|_| TaskError::internal())?;
        Ok(Arc::new(Self {
            pool,
            registry: Mutex::new(Registry::default()),
            sequence: AtomicU64::new(1),
            capacity: workers.saturating_add(queued),
            history,
        }))
    }
    pub fn submit<T: Send + 'static>(
        self: &Arc<Self>,
        kind: TaskKind,
        operation: impl FnOnce(TaskContext) -> Result<T, TaskError> + Send + 'static,
    ) -> Result<TaskHandle<T>, TaskError> {
        self.submit_with_cancellation(kind, Arc::new(AtomicBool::new(false)), operation)
    }
    pub fn submit_with_cancellation<T: Send + 'static>(
        self: &Arc<Self>,
        kind: TaskKind,
        cancel: Arc<AtomicBool>,
        operation: impl FnOnce(TaskContext) -> Result<T, TaskError> + Send + 'static,
    ) -> Result<TaskHandle<T>, TaskError> {
        let snapshot = {
            let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
            if registry.shutting_down {
                return Err(TaskError::new(
                    "shutting_down",
                    "应用正在退出，不能启动新任务",
                    false,
                ));
            }
            // Count cancelled-but-not-dequeued closures too: repeated enqueue/cancel
            // must not retain an unbounded amount of captured input behind a worker.
            if registry.outstanding >= self.capacity {
                return Err(TaskError::new(
                    "queue_full",
                    "后台任务队列已满，请稍后重试",
                    true,
                ));
            }
            let snapshot = TaskSnapshot {
                id: self.sequence.fetch_add(1, Ordering::Relaxed),
                kind,
                state: TaskState::Queued,
                progress: None,
                created_at_ms: now_ms(),
                started_at_ms: None,
                finished_at_ms: None,
                error: None,
            };
            registry.records.insert(
                snapshot.id,
                Record {
                    resources: None,
                    snapshot: snapshot.clone(),
                    cancel: cancel.clone(),
                },
            );
            registry.outstanding += 1;
            diagnostics::record(&snapshot);
            snapshot
        };
        self.publish();
        let (sender, receiver) = oneshot::channel();
        let id = snapshot.id;
        let context = TaskContext {
            id,
            cancel,
            manager: Arc::downgrade(self),
        };
        let manager = self.clone();
        self.pool.spawn(move || {
            let result = if manager.start(&context) {
                let execution =
                    crate::native_runtime::Execution::begin(kind != TaskKind::TokenizerBenchmark);
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    operation(context.clone())
                }))
                .unwrap_or_else(|_| Err(TaskError::internal()));
                if let Some(record) = manager
                    .registry
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .records
                    .get_mut(&id)
                {
                    record.resources = Some(execution.resources());
                }
                result
            } else {
                Err(TaskError::cancelled())
            };
            let result = manager.finish(&context, result);
            // A dropped UI receiver does not cancel background work.
            let _ = sender.send(result);
        });
        Ok(TaskHandle { id, receiver })
    }
    fn start(&self, context: &TaskContext) -> bool {
        {
            let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
            if context.cancel.load(Ordering::Acquire) {
                return false;
            }
            let Some(record) = registry.records.get_mut(&context.id) else {
                return false;
            };
            record.snapshot.state = TaskState::Running;
            record.snapshot.started_at_ms = Some(now_ms());
            diagnostics::record(&record.snapshot);
        }
        self.publish();
        true
    }
    fn finish<T>(
        &self,
        context: &TaskContext,
        mut result: Result<T, TaskError>,
    ) -> Result<T, TaskError> {
        let snapshot = {
            let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
            if context.cancel.load(Ordering::Acquire) {
                result = Err(TaskError::cancelled());
            }
            registry.outstanding = registry.outstanding.saturating_sub(1);
            let mut snapshot = None;
            if let Some(record) = registry.records.get_mut(&context.id) {
                if !record.snapshot.state.terminal() {
                    record.snapshot.state = match &result {
                        Ok(_) => TaskState::Succeeded,
                        Err(error) if error.code == "cancelled" => TaskState::Cancelled,
                        Err(_) => TaskState::Failed,
                    };
                    record.snapshot.error = result.as_ref().err().cloned();
                    record.snapshot.finished_at_ms = Some(now_ms());
                    if result.is_ok() {
                        record.snapshot.progress = Some(1.0);
                    }
                    snapshot = Some(record.snapshot.clone());
                    registry.terminal.push_back(context.id);
                }
            }
            self.prune(&mut registry);
            if let Some(snapshot) = &snapshot {
                diagnostics::record(snapshot);
            }
            snapshot
        };
        if snapshot.is_some() {
            self.publish();
        }
        result
    }
    fn prune(&self, registry: &mut Registry) {
        while registry.terminal.len() > self.history {
            if let Some(id) = registry.terminal.pop_front() {
                registry.records.remove(&id);
            }
        }
    }
    fn get(&self, id: u64) -> Result<TaskSnapshot, TaskError> {
        self.registry
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .records
            .get(&id)
            .map(|record| record.snapshot.clone())
            .ok_or_else(|| TaskError::new("not_found", "任务不存在或历史记录已清理", false))
    }
    fn list(&self) -> Vec<TaskSnapshot> {
        self.registry
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .records
            .values()
            .rev()
            .map(|record| record.snapshot.clone())
            .collect()
    }
    fn cancel(&self, id: u64) -> Result<TaskSnapshot, TaskError> {
        let snapshot = {
            let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
            let record = registry
                .records
                .get_mut(&id)
                .ok_or_else(|| TaskError::new("not_found", "任务不存在或历史记录已清理", false))?;
            if record.snapshot.state.terminal() {
                return Ok(record.snapshot.clone());
            }
            record.cancel.store(true, Ordering::Release);
            if record.snapshot.state == TaskState::Queued {
                record.snapshot.state = TaskState::Cancelled;
                record.snapshot.error = Some(TaskError::cancelled());
                record.snapshot.finished_at_ms = Some(now_ms());
            } else {
                record.snapshot.state = TaskState::CancelRequested;
            }
            let snapshot = record.snapshot.clone();
            diagnostics::record(&snapshot);
            if snapshot.state.terminal() {
                registry.terminal.push_back(id);
                self.prune(&mut registry);
            }
            snapshot
        };
        self.publish();
        Ok(snapshot)
    }
    fn shutdown(&self) {
        {
            let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
            registry.shutting_down = true;
            let mut snapshots = Vec::new();
            for record in registry
                .records
                .values_mut()
                .filter(|record| !record.snapshot.state.terminal())
            {
                record.cancel.store(true, Ordering::Release);
                if record.snapshot.state == TaskState::Queued {
                    record.snapshot.state = TaskState::Cancelled;
                    record.snapshot.error = Some(TaskError::cancelled());
                    record.snapshot.finished_at_ms = Some(now_ms());
                } else {
                    record.snapshot.state = TaskState::CancelRequested;
                }
                snapshots.push(record.snapshot.clone());
            }
            for snapshot in &snapshots {
                diagnostics::record(snapshot);
                if snapshot.state.terminal() {
                    registry.terminal.push_back(snapshot.id);
                }
            }
            self.prune(&mut registry);
        }
        self.publish();
    }
    fn publish(&self) {
        let mut subscribers = subscribers().lock().unwrap_or_else(|p| p.into_inner());
        if subscribers.is_empty() {
            return;
        }
        // Serialize pushes under the subscription lock. The registry lock taken
        // by list() is released before IPC; concurrent writers cannot send an
        // older snapshot after a newer one.
        let snapshots = self.list();
        subscribers.retain(|_, channel| channel.send(snapshots.clone()).is_ok());
    }
}

static MANAGER: OnceLock<Result<Arc<TaskManager>, TaskError>> = OnceLock::new();
pub fn manager() -> Result<&'static Arc<TaskManager>, TaskError> {
    MANAGER
        .get_or_init(|| {
            TaskManager::new(
                std::thread::available_parallelism()
                    .map(|n| n.get())
                    .unwrap_or(1)
                    .min(2),
                32,
                128,
            )
        })
        .as_ref()
        .map_err(Clone::clone)
}
pub fn init_diagnostics(config_dir: &Path) -> Result<(), String> {
    diagnostics::initialize(config_dir.join("diagnostics"))
}
pub fn shutdown() {
    if let Some(Ok(manager)) = MANAGER.get() {
        manager.shutdown();
    }
}

#[tauri::command]
pub fn task_list() -> Result<Vec<TaskSnapshot>, TaskError> {
    Ok(manager()?.list())
}
#[tauri::command]
pub fn task_get(id: u64) -> Result<TaskSnapshot, TaskError> {
    manager()?.get(id)
}
#[tauri::command]
pub fn task_cancel(id: u64) -> Result<TaskSnapshot, TaskError> {
    manager()?.cancel(id)
}

#[tauri::command]
pub fn task_diagnostics_status() -> TaskDiagnosticsStatus {
    diagnostics::status()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskResourceUsage {
    pub id: u64,
    pub cpu_ms: Option<u64>,
    pub eco_qos_used: bool,
}
#[derive(Serialize)]
pub struct TaskResourceReport {
    pub process: ProcessResources,
    pub tasks: Vec<TaskResourceUsage>,
}
#[tauri::command]
pub fn task_resource_report() -> Result<TaskResourceReport, TaskError> {
    let process = crate::native_runtime::process_resources();
    let tasks = manager()?
        .registry
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .records
        .iter()
        .filter_map(|(id, record)| {
            record.resources.as_ref().map(|v| TaskResourceUsage {
                id: *id,
                cpu_ms: v.cpu_ms,
                eco_qos_used: v.eco_qos_used,
            })
        })
        .collect();
    Ok(TaskResourceReport { process, tasks })
}

type Subscribers = BTreeMap<u64, crate::progress_channel::HostChannel<Vec<TaskSnapshot>>>;
fn subscribers() -> &'static Mutex<Subscribers> {
    static SUBSCRIBERS: OnceLock<Mutex<Subscribers>> = OnceLock::new();
    SUBSCRIBERS.get_or_init(|| Mutex::new(BTreeMap::new()))
}
#[tauri::command]
pub fn task_subscribe(
    on_update: crate::progress_channel::HostChannel<Vec<TaskSnapshot>>,
) -> Result<u64, TaskError> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);
    let manager = manager()?;
    let mut subscribers = subscribers().lock().unwrap_or_else(|p| p.into_inner());
    if subscribers.len() >= 8 {
        return Err(TaskError::new(
            "subscription_limit",
            "任务状态订阅数已达上限",
            true,
        ));
    }
    let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    on_update
        .send(manager.list())
        .map_err(|_| TaskError::internal())?;
    subscribers.insert(id, on_update);
    Ok(id)
}
#[tauri::command]
pub fn task_unsubscribe(subscription: u64) {
    subscribers()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&subscription);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rayon::prelude::*;
    use std::sync::atomic::AtomicUsize;
    use std::{sync::mpsc, time::Duration};

    #[test]
    fn nested_parallel_work_shares_the_cpu_worker_limit() {
        let manager = TaskManager::new(2, 4, 8).unwrap();
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let mut tasks = Vec::new();
        for kind in [
            TaskKind::CodeStats,
            TaskKind::VectorAnalysis,
            TaskKind::TokenizerBenchmark,
        ] {
            let active = active.clone();
            let peak = peak.clone();
            tasks.push(
                manager
                    .submit(kind, move |_| {
                        (0..24).into_par_iter().for_each(|_| {
                            let count = active.fetch_add(1, Ordering::SeqCst) + 1;
                            peak.fetch_max(count, Ordering::SeqCst);
                            std::thread::sleep(Duration::from_millis(1));
                            active.fetch_sub(1, Ordering::SeqCst);
                        });
                        Ok(())
                    })
                    .unwrap(),
            );
        }
        for task in tasks {
            task.receiver.blocking_recv().unwrap().unwrap();
        }
        assert!((1..=2).contains(&peak.load(Ordering::SeqCst)));
        assert_eq!(active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn ipc_dto_uses_camel_case_nullable_fields_and_explicit_state_strings() {
        let snapshot = TaskSnapshot {
            id: 1,
            kind: TaskKind::CodeStats,
            state: TaskState::CancelRequested,
            progress: None,
            created_at_ms: 1,
            started_at_ms: None,
            finished_at_ms: None,
            error: None,
        };
        let value = serde_json::to_value(snapshot).unwrap();
        assert_eq!(value["kind"], "code_stats");
        assert_eq!(value["state"], "cancel_requested");
        assert_eq!(value["createdAtMs"], 1);
        assert!(value.get("created_at_ms").is_none());
        assert_eq!(value["finishedAtMs"], serde_json::Value::Null);
        assert_eq!(value["error"], serde_json::Value::Null);
    }

    #[test]
    fn queued_cancellation_does_not_execute_or_free_unbounded_input_capacity() {
        let manager = TaskManager::new(1, 1, 8).unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let running = manager
            .submit(TaskKind::CodeStats, move |_| {
                started_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                Ok(())
            })
            .unwrap();
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let executed = Arc::new(AtomicBool::new(false));
        let flag = executed.clone();
        let queued = manager
            .submit(TaskKind::VectorAnalysis, move |_| {
                flag.store(true, Ordering::SeqCst);
                Ok(())
            })
            .unwrap();
        assert_eq!(manager.get(queued.id).unwrap().state, TaskState::Queued);
        assert_eq!(
            manager.cancel(queued.id).unwrap().state,
            TaskState::Cancelled
        );
        assert!(
            matches!(manager.submit(TaskKind::CodeStats, |_| Ok(())), Err(error) if error.code == "queue_full")
        );
        release_tx.send(()).unwrap();
        running.receiver.blocking_recv().unwrap().unwrap();
        assert_eq!(
            queued.receiver.blocking_recv().unwrap().unwrap_err().code,
            "cancelled"
        );
        assert!(!executed.load(Ordering::SeqCst));
    }
    #[test]
    fn shutdown_requests_running_cancellation_and_rejects_future_work() {
        let manager = TaskManager::new(1, 2, 8).unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let task = manager
            .submit(TaskKind::TokenizerBenchmark, move |context| {
                started_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                context.checkpoint()
            })
            .unwrap();
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        manager.shutdown();
        assert_eq!(
            manager.get(task.id).unwrap().state,
            TaskState::CancelRequested
        );
        assert!(
            matches!(manager.submit(TaskKind::CodeStats, |_| Ok(())), Err(error) if error.code == "shutting_down")
        );
        release_tx.send(()).unwrap();
        let id = task.id;
        assert_eq!(
            task.receiver.blocking_recv().unwrap().unwrap_err().code,
            "cancelled"
        );
        assert_eq!(manager.get(id).unwrap().state, TaskState::Cancelled);
    }
    #[test]
    fn terminal_history_is_bounded_and_panics_release_the_worker() {
        let manager = TaskManager::new(1, 1, 2).unwrap();
        let first = manager
            .submit(TaskKind::CodeStats, |_| -> Result<(), TaskError> {
                panic!("opaque engine panic")
            })
            .unwrap();
        let first_id = first.id;
        assert_eq!(
            first.receiver.blocking_recv().unwrap().unwrap_err().code,
            "internal"
        );
        for _ in 0..3 {
            manager
                .submit(TaskKind::CodeStats, |_| Ok(()))
                .unwrap()
                .receiver
                .blocking_recv()
                .unwrap()
                .unwrap();
        }
        assert!(manager.get(first_id).is_err());
        assert_eq!(manager.list().len(), 2);
        assert!(manager
            .list()
            .iter()
            .all(|task| task.state == TaskState::Succeeded));
    }
}

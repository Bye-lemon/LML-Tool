//! A single owned inference process; bounded messages, cancellation and idle release.
use crate::process::ManagedProcess;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    sync::{mpsc, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
struct Resident {
    key: String,
    process: ManagedProcess,
    events: mpsc::Receiver<Value>,
    stderr: Arc<Mutex<Vec<u8>>>,
    last_used: Instant,
    request_id: String,
}
fn slot() -> &'static Mutex<Option<Resident>> {
    static SLOT: OnceLock<Mutex<Option<Resident>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}
fn changed() -> &'static tokio::sync::Notify {
    static NOTICE: OnceLock<tokio::sync::Notify> = OnceLock::new();
    NOTICE.get_or_init(tokio::sync::Notify::new)
}
const IDLE: Duration = Duration::from_secs(300);
/// 面板「停止」用的标志：推理等待循环每 50 毫秒看一次，看到就退出，
/// 退出路径会把进程从槽里丢掉（ManagedProcess 的 Drop 杀掉整棵树）。
static STOP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn idle_delay() -> Option<Duration> {
    let mut guard = slot().try_lock().ok()?;
    if guard
        .as_ref()
        .is_some_and(|worker| worker.last_used.elapsed() >= IDLE)
    {
        *guard = None;
    }
    guard
        .as_ref()
        .map(|worker| IDLE.saturating_sub(worker.last_used.elapsed()))
}

fn start_reaper() {
    static STARTED: OnceLock<()> = OnceLock::new();
    STARTED.get_or_init(|| { tauri::async_runtime::spawn(async {
        loop {
            let delay = idle_delay();
            if let Some(delay) = delay { tokio::select! { _ = tokio::time::sleep(delay) => {}, _ = changed().notified() => {} } }
            else { changed().notified().await; }
        }
    }); });
}
pub(crate) fn release(expected: &str) -> Result<(), String> {
    let mut guard = slot().lock().map_err(|_| "本机运行时锁错误")?;
    if guard
        .as_ref()
        .is_some_and(|worker| worker.request_id == expected)
    {
        *guard = None;
    }
    changed().notify_one();
    Ok(())
}
/// Call only while the download/cache lock excludes active inference.
pub(crate) fn release_all() -> Result<(), String> {
    *slot().lock().map_err(|_| "本机运行时锁错误")? = None;
    changed().notify_one();
    Ok(())
}

/// 面板里那一行的只读快照。用 try_lock：推理进行中槽是被占着的，
/// 面板不能为了画一行就把自己卡到推理结束。
pub(crate) struct ResidentStatus {
    pub key: String,
    pub pid: Option<u32>,
    /// 距离空闲回收还有多少秒。
    pub release_in_seconds: u64,
    pub busy: bool,
}
pub(crate) fn status() -> Option<ResidentStatus> {
    match slot().try_lock() {
        Ok(guard) => guard.as_ref().map(|worker| ResidentStatus {
            key: worker.key.clone(),
            pid: Some(worker.process.child.id()),
            release_in_seconds: IDLE.saturating_sub(worker.last_used.elapsed()).as_secs(),
            busy: false,
        }),
        // 锁被推理握着：确实有人在用这个运行时，只是拿不到 pid。
        Err(_) => Some(ResidentStatus {
            key: String::new(),
            pid: None,
            release_in_seconds: 0,
            busy: true,
        }),
    }
}

/// 停止常驻运行时：空闲就直接丢掉进程，推理中就置标志等它自己退出。
pub(crate) fn request_stop() -> Result<(), String> {
    STOP.store(true, std::sync::atomic::Ordering::Release);
    if let Ok(mut guard) = slot().try_lock() {
        *guard = None;
    }
    changed().notify_one();
    Ok(())
}
fn spawn(command: &mut std::process::Command, key: String) -> Result<Resident, String> {
    let mut process = crate::process::spawn_managed(command)?;
    let stdout = process.child.stdout.take().ok_or("缺少运行时输出")?;
    let stderr_pipe = process.child.stderr.take().ok_or("缺少运行时错误输出")?;
    let (send, events) = mpsc::sync_channel(64);
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = Vec::new();
            let result = reader.by_ref().take(65537).read_until(b'\n', &mut line);
            if !matches!(result, Ok(n) if n > 0) || line.len() > 65536 {
                break;
            }
            if let Ok(value) = serde_json::from_slice(&line) {
                if send.send(value).is_err() {
                    break;
                }
            }
        }
    });
    let stderr = Arc::new(Mutex::new(Vec::<u8>::new()));
    let buffer = stderr.clone();
    std::thread::spawn(move || {
        let mut stream = stderr_pipe;
        let mut bytes = [0; 4096];
        while let Ok(count) = stream.read(&mut bytes) {
            if count == 0 {
                break;
            }
            if let Ok(mut buffer) = buffer.lock() {
                buffer.extend_from_slice(&bytes[..count]);
                if buffer.len() > 8192 {
                    let excess = buffer.len() - 8192;
                    buffer.drain(..excess);
                }
            }
        }
    });
    Ok(Resident {
        key,
        process,
        events,
        stderr,
        last_used: Instant::now(),
        request_id: String::new(),
    })
}

pub(crate) fn execute(
    command: &mut std::process::Command,
    key: String,
    control: Value,
    cancelled: &std::sync::atomic::AtomicBool,
    channel: Option<crate::progress_channel::HostChannel<Value>>,
) -> Result<(), String> {
    start_reaper();
    // 新的推理请求清掉上一次的停止标记。
    STOP.store(false, std::sync::atomic::Ordering::Release);
    let mut guard = slot().lock().map_err(|_| "本机运行时锁错误")?;
    if cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err("本机推理已取消".into());
    }
    if guard.as_mut().is_some_and(|worker| {
        worker.key != key || !matches!(worker.process.child.try_wait(), Ok(None))
    }) {
        *guard = None;
    }
    if guard.is_none() {
        *guard = Some(spawn(command, key)?);
    }
    let result = (|| {
        let worker = guard.as_mut().unwrap();
        worker.request_id = control["id"].as_str().ok_or("推理请求编号无效")?.to_owned();
        let mut bytes = serde_json::to_vec(&control).map_err(|e| e.to_string())?;
        bytes.push(b'\n');
        worker
            .process
            .child
            .stdin
            .as_mut()
            .ok_or("缺少运行时输入")?
            .write_all(&bytes)
            .map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(7200);
        loop {
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return Err("本机推理已取消".into());
            }
            if STOP.load(std::sync::atomic::Ordering::Acquire) {
                return Err("本机推理运行时已停止，请重新发起".into());
            }
            if Instant::now() >= deadline {
                return Err("本机推理超时，已终止进程树".into());
            }
            match worker.events.recv_timeout(Duration::from_millis(50)) {
                Ok(message) if message["type"] == "complete" => {
                    if message["id"] != control["id"] {
                        return Err("本机推理结果编号不一致".into());
                    }
                    if message["ok"] != true {
                        return Err("本机推理失败".into());
                    }
                    worker.last_used = Instant::now();
                    return Ok(());
                }
                Ok(message) => {
                    if let Some(ref channel) = channel {
                        let _ = channel.send(message);
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(_) => {
                    let error = worker
                        .stderr
                        .lock()
                        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                        .unwrap_or_default();
                    return Err(format!("本机运行时已退出：{error}"));
                }
            }
        }
    })();
    if result.is_err() {
        *guard = None;
    }
    drop(guard);
    changed().notify_one();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reuses_one_owned_process_ignores_stale_release_and_clears_on_failure_or_cancel() {
        let mut command = crate::process::hidden_command("python");
        command.args(["-u", "-c", "import sys,json,time\nfor line in sys.stdin:\n c=json.loads(line)\n if c.get('hang'): time.sleep(60)\n print(json.dumps(dict(type='complete',id=c['id'],ok=not c.get('fail',False))),flush=True)"]);
        let flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let key = format!("test-{:032x}", rand::random::<u128>());
        execute(
            &mut command,
            key.clone(),
            serde_json::json!({"id":"one"}),
            &flag,
            None,
        )
        .unwrap();
        let pid = slot().lock().unwrap().as_ref().unwrap().process.child.id();
        execute(
            &mut command,
            key.clone(),
            serde_json::json!({"id":"two"}),
            &flag,
            None,
        )
        .unwrap();
        assert_eq!(
            slot().lock().unwrap().as_ref().unwrap().process.child.id(),
            pid
        );
        release("one").unwrap();
        assert!(slot().lock().unwrap().is_some());
        release("two").unwrap();
        assert!(slot().lock().unwrap().is_none());
        execute(
            &mut command,
            key.clone(),
            serde_json::json!({"id":"three"}),
            &flag,
            None,
        )
        .unwrap();
        assert_ne!(
            slot().lock().unwrap().as_ref().unwrap().process.child.id(),
            pid
        );
        slot().lock().unwrap().as_mut().unwrap().last_used = Instant::now() - IDLE;
        assert!(idle_delay().is_none());
        assert!(slot().lock().unwrap().is_none());
        assert!(execute(
            &mut command,
            key.clone(),
            serde_json::json!({"id":"failure","fail":true}),
            &flag,
            None
        )
        .is_err());
        assert!(slot().lock().unwrap().is_none());
        let cancel = flag.clone();
        let thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            cancel.store(true, std::sync::atomic::Ordering::Release);
        });
        let started = Instant::now();
        assert!(execute(
            &mut command,
            key,
            serde_json::json!({"id":"cancel","hang":true}),
            &flag,
            None
        )
        .is_err());
        thread.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(slot().lock().unwrap().is_none());
    }
}

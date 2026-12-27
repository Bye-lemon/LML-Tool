//! Independent fixed-concurrency Chat Completions benchmark. No automatic retries.
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::State;

const MAX_EVENT_BYTES: usize = 2_000_000;
const MAX_RESPONSE_BYTES: usize = 32_000_000;
const MAX_INTERVALS: usize = 4096;
const MAX_RUN_INTERVALS: usize = 262_144;
const MAX_HISTORY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_HISTORY_RUNS: usize = 20;

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkConfig {
    pub endpoint: String,
    pub model: String,
    pub prompt: String,
    pub concurrency: Vec<usize>,
    pub requests: usize,
    pub warmup: usize,
    pub timeout_seconds: u64,
    pub max_tokens: u32,
    pub temperature: Option<f64>,
    pub include_usage: bool,
}
#[derive(Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkSample {
    pub index: usize,
    pub concurrency: usize,
    pub warmup: bool,
    pub status: String,
    pub queue_ms: f64,
    pub duration_ms: f64,
    pub first_content_ms: Option<f64>,
    pub first_reasoning_ms: Option<f64>,
    pub last_content_ms: Option<f64>,
    pub chunk_intervals_ms: Vec<f64>,
    pub characters: usize,
    pub output_tokens: Option<u64>,
    pub error: Option<String>,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkStage {
    pub concurrency: usize,
    pub wall_ms: f64,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkRun {
    pub id: String,
    pub created_at: u64,
    pub config: BenchmarkConfig,
    pub state: String,
    pub in_flight: usize,
    pub samples: Vec<BenchmarkSample>,
    pub stages: Vec<BenchmarkStage>,
    pub error: Option<String>,
}
struct Active {
    run: BenchmarkRun,
    cancel: Arc<AtomicBool>,
    unsaved: bool,
}
type RunsMap = Arc<Mutex<HashMap<String, Active>>>;

#[derive(Default)]
pub struct LlmBenchmarkState(RunsMap);
fn validate(config: &mut BenchmarkConfig) -> Result<(), String> {
    if config.endpoint.len() > 4096 {
        return Err("接口地址过长".into());
    }
    config.endpoint = crate::llm::normalize_openai_url(&config.endpoint)?;
    let url = reqwest::Url::parse(&config.endpoint).map_err(|_| "接口地址无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("接口必须是无凭据、无查询参数的 HTTP(S) 地址".into());
    }
    if config.model.trim().is_empty()
        || config.model.len() > 512
        || config.prompt.trim().is_empty()
        || config.prompt.len() > 1_000_000
    {
        return Err("请填写模型（最多 512 字节）和测试文本（最多 1 MB）".into());
    }
    if config.concurrency.is_empty()
        || config.concurrency.len() > 8
        || config.concurrency.iter().any(|c| *c == 0 || *c > 64)
        || config.requests == 0
        || config.requests > 1000
        || config.warmup > 20
        || !(1..=600).contains(&config.timeout_seconds)
        || !(1..=131072).contains(&config.max_tokens)
        || config
            .temperature
            .is_some_and(|v| !v.is_finite() || !(0.0..=2.0).contains(&v))
    {
        return Err(
            "负载参数超出范围：最多 8 档、并发 1–64、每档 1–1000 次、预热 0–20、超时 1–600 秒"
                .into(),
        );
    }
    let mut unique = std::collections::HashSet::new();
    if config
        .concurrency
        .iter()
        .any(|value| !unique.insert(*value))
    {
        return Err("并发档位不能重复".into());
    }
    Ok(())
}
fn persist(run: &BenchmarkRun) -> Result<(), String> {
    let dir = crate::paths::config_dir().join("llm-benchmarks");
    persist_in(&dir, run)
}
fn persist_in(dir: &std::path::Path, run: &BenchmarkRun) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let data = serde_json::to_vec_pretty(run).map_err(|e| e.to_string())?;
    let pending = dir.join(format!("{}.pending", run.id));
    std::fs::write(&pending, data).map_err(|e| e.to_string())?;
    std::fs::rename(pending, dir.join(format!("{}.json", run.id))).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn start_llm_benchmark(
    state: State<'_, LlmBenchmarkState>,
    mut config: BenchmarkConfig,
    api_key: String,
) -> Result<String, AppError> {
    validate(&mut config).map_err(AppError::InvalidInput)?;
    if api_key.len() > 8192 || api_key.contains(['\r', '\n']) {
        return Err(AppError::InvalidInput("API Key 无效".into()));
    }
    crate::llm::validate_api_key_transport(&config.endpoint, &api_key)
        .map_err(AppError::InvalidInput)?;
    let mut guard = state
        .0
        .lock()
        .map_err(|_| AppError::Internal("任务锁异常".into()))?;
    if guard.values().any(|a| a.run.state == "running") {
        return Err(AppError::Conflict("已有压测正在运行".into()));
    }
    // Finished reports are already on disk; retain only the newest live record.
    guard.retain(|_, active| active.unsaved);
    if guard.len() >= MAX_HISTORY_RUNS {
        return Err(AppError::Conflict(
            "未保存的压测报告过多；请先解决报告目录写入问题".into(),
        ));
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| AppError::Internal(e.to_string()))?;
    let id = now.as_nanos().to_string();
    let run = BenchmarkRun {
        id: id.clone(),
        created_at: now.as_secs(),
        config: config.clone(),
        state: "running".into(),
        in_flight: 0,
        samples: vec![],
        stages: vec![],
        error: None,
    };
    persist(&run).map_err(AppError::Io)?;
    let cancel = Arc::new(AtomicBool::new(false));
    guard.insert(
        id.clone(),
        Active {
            run,
            cancel: cancel.clone(),
            unsaved: false,
        },
    );
    let task_id = id.clone();
    let runs = state.0.clone();
    tauri::async_runtime::spawn(async move {
        execute(runs, task_id, config, api_key, cancel).await;
    });
    Ok(id)
}
#[tauri::command]
pub fn cancel_llm_benchmark(
    state: State<'_, LlmBenchmarkState>,
    id: String,
) -> Result<(), AppError> {
    let guard = state
        .0
        .lock()
        .map_err(|_| AppError::Internal("任务锁异常".into()))?;
    let a = guard
        .get(&id)
        .ok_or_else(|| AppError::NotFound("任务不存在".into()))?;
    a.cancel.store(true, Ordering::Release);
    Ok(())
}
#[tauri::command]
pub async fn list_llm_benchmarks(
    state: State<'_, LlmBenchmarkState>,
) -> Result<Vec<BenchmarkRun>, AppError> {
    let runs = state.0.clone();
    crate::blocking::run(move || read_benchmarks(&runs))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::Io)
}
fn read_benchmarks(runs: &RunsMap) -> Result<Vec<BenchmarkRun>, String> {
    let mut result = HashMap::new();
    let dir = crate::paths::config_dir().join("llm-benchmarks");
    if dir.exists() {
        let mut entries = std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        entries.retain(|entry| entry.path().extension().and_then(|e| e.to_str()) == Some("json"));
        entries.sort_by_key(|entry| std::cmp::Reverse(entry.file_name()));
        let mut total = 0;
        for entry in entries.into_iter().take(MAX_HISTORY_RUNS) {
            let size = entry.metadata().map_err(|e| e.to_string())?.len();
            total += size;
            if total > MAX_HISTORY_BYTES {
                return Err("最近 20 份历史报告超过 64 MiB 读取上限".into());
            }
            // A bounded reader also handles a file growing after metadata was checked.
            use std::io::Read;
            let mut bytes = Vec::new();
            std::fs::File::open(entry.path())
                .map_err(|e| e.to_string())?
                .take(MAX_HISTORY_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            if bytes.len() as u64 != size {
                return Err("历史报告在读取期间发生变化，请重试".into());
            }
            let mut run = serde_json::from_slice::<BenchmarkRun>(&bytes).map_err(|e| {
                format!("历史报告损坏 {}: {e}", entry.file_name().to_string_lossy())
            })?;
            if run.state == "running" {
                run.state = "interrupted".into();
                run.in_flight = 0;
            }
            result.insert(run.id.clone(), run);
        }
    }
    for (id, a) in runs.lock().map_err(|_| "任务锁异常")?.iter() {
        result.insert(id.clone(), a.run.clone());
    }
    let mut result: Vec<_> = result.into_values().collect();
    result.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| b.id.cmp(&a.id))
    });
    result.truncate(MAX_HISTORY_RUNS);
    Ok(result)
}

#[derive(Default)]
struct StreamParser {
    pending: Vec<u8>,
    data: String,
    done: bool,
    finished: bool,
    last_chunk: Option<f64>,
    skip_lf: bool,
    first_line_seen: bool,
}
impl StreamParser {
    fn feed(
        &mut self,
        bytes: &[u8],
        elapsed: f64,
        sample: &mut BenchmarkSample,
    ) -> Result<(), String> {
        for byte in bytes {
            if self.done {
                break;
            }
            if self.skip_lf {
                self.skip_lf = false;
                if *byte == b'\n' {
                    continue;
                }
            }
            if *byte != b'\n' && *byte != b'\r' {
                self.pending.push(*byte);
                if self.pending.len() + self.data.len() > MAX_EVENT_BYTES {
                    return Err("流式事件超过 2 MB".into());
                }
                continue;
            }
            self.skip_lf = *byte == b'\r';
            let line = std::mem::take(&mut self.pending);
            let mut line = std::str::from_utf8(&line).map_err(|_| "流式响应不是 UTF-8")?;
            if !self.first_line_seen {
                line = line.trim_start_matches('\u{feff}');
                self.first_line_seen = true;
            }
            if line.is_empty() {
                let event = std::mem::take(&mut self.data);
                let event = event.strip_suffix('\n').unwrap_or(&event);
                if event.is_empty() {
                    continue;
                }
                if event == "[DONE]" {
                    self.done = true;
                    continue;
                }
                let value: Value = serde_json::from_str(event).map_err(|_| "流式事件 JSON 无效")?;
                if value.get("error").is_some() {
                    return Err("服务返回流式错误事件".into());
                }
                if let Some(tokens) = value
                    .pointer("/usage/completion_tokens")
                    .and_then(Value::as_u64)
                {
                    sample.output_tokens = Some(tokens);
                }
                if let Some(choice) = value.pointer("/choices/0") {
                    if let Some(reason) = choice.get("finish_reason").filter(|v| !v.is_null()) {
                        match reason.as_str() {
                            Some("stop" | "length" | "tool_calls" | "function_call") => {
                                self.finished = true
                            }
                            Some("content_filter") => return Err("服务因内容过滤终止响应".into()),
                            _ => return Err("服务返回无效 finish_reason".into()),
                        }
                    }
                    let content = choice
                        .pointer("/delta/content")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let reasoning = choice
                        .pointer("/delta/reasoning_content")
                        .or_else(|| choice.pointer("/delta/reasoning"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if !reasoning.is_empty() {
                        sample.first_reasoning_ms.get_or_insert(elapsed);
                    }
                    if !content.is_empty() {
                        sample.first_content_ms.get_or_insert(elapsed);
                        sample.last_content_ms = Some(elapsed);
                        sample.characters += content.chars().count();
                    }
                    if !content.is_empty() || !reasoning.is_empty() {
                        if let Some(last) = self.last_chunk {
                            if sample.chunk_intervals_ms.len() >= MAX_INTERVALS {
                                return Err("单请求超过 4096 个内容块间隔上限".into());
                            }
                            sample.chunk_intervals_ms.push((elapsed - last).max(0.0));
                        }
                        self.last_chunk = Some(elapsed);
                    }
                }
            } else if let Some(data) = line.strip_prefix("data:") {
                self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
                self.data.push('\n');
                if self.data.len() > MAX_EVENT_BYTES {
                    return Err("流式事件超过 2 MB".into());
                }
            }
        }
        Ok(())
    }
}
async fn request(
    client: &reqwest::Client,
    cfg: &BenchmarkConfig,
    key: &str,
    sample: &mut BenchmarkSample,
) -> Result<(), String> {
    let start = Instant::now();
    let mut body = json!({"model":cfg.model,"messages":[{"role":"user","content":cfg.prompt}],"stream":true,"max_tokens":cfg.max_tokens});
    if cfg.include_usage {
        body["stream_options"] = json!({"include_usage":true});
    }
    if let Some(t) = cfg.temperature {
        body["temperature"] = json!(t);
    }
    let mut req = client.post(&cfg.endpoint).json(&body);
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let mut response = req
        .send()
        .await
        .map_err(|_| "连接或发送请求失败".to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }
    if !response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("text/event-stream"))
        })
    {
        return Err("响应不是 text/event-stream 流".into());
    }
    let mut parser = StreamParser::default();
    let mut total = 0usize;
    while let Some(bytes) = response.chunk().await.map_err(|_| "读取流式响应失败")? {
        total += bytes.len();
        if total > MAX_RESPONSE_BYTES {
            return Err("响应超过 32 MB 限制".into());
        }
        parser.feed(&bytes, start.elapsed().as_secs_f64() * 1000.0, sample)?;
        if parser.done {
            break;
        }
    }
    if !parser.done {
        return Err("流式响应提前结束，未收到 [DONE]".into());
    }
    if !parser.finished {
        return Err("响应缺少 finish_reason".into());
    }
    Ok(())
}
async fn execute(
    runs: RunsMap,
    id: String,
    config: BenchmarkConfig,
    key: String,
    cancel: Arc<AtomicBool>,
) {
    let result = match crate::http_client::no_redirect() {
        Ok(client) => run_stages(&runs, &id, &config, &key, client, cancel.clone()).await,
        Err(_) => Err("无法创建 HTTP 客户端".to_string()),
    };
    let snapshot = if let Ok(mut guard) = runs.lock() {
        if let Some(a) = guard.get_mut(&id) {
            a.run.in_flight = 0;
            a.run.state = if result.is_err() {
                "failed"
            } else if cancel.load(Ordering::Acquire) {
                "cancelled"
            } else {
                "completed"
            }
            .into();
            a.run.error = result.err();
            let snapshot = a.run.clone();
            // Keep the active slot occupied until final persistence finishes.
            a.run.state = "running".into();
            Some(snapshot)
        } else {
            None
        }
    } else {
        None
    };
    if let Some(snapshot) = snapshot {
        let terminal_state = snapshot.state.clone();
        let saved = crate::blocking::run(move || persist(&snapshot))
            .await
            .and_then(|result| result);
        if let Ok(mut guard) = runs.lock() {
            if let Some(active) = guard.get_mut(&id) {
                match saved {
                    Ok(()) => {
                        active.run.state = terminal_state;
                        active.unsaved = false;
                    }
                    Err(error) => {
                        let previous = active
                            .run
                            .error
                            .take()
                            .map(|value| format!("{value}；"))
                            .unwrap_or_default();
                        active.run.error = Some(format!("{previous}报告保存失败：{error}"));
                        active.run.state = "failed".into();
                        active.unsaved = true;
                    }
                }
            }
        }
    }
}
async fn run_stages(
    runs: &RunsMap,
    id: &str,
    config: &BenchmarkConfig,
    key: &str,
    client: &reqwest::Client,
    cancel: Arc<AtomicBool>,
) -> Result<(), String> {
    run_stages_with_persistence(runs, id, config, key, client, cancel, persist).await
}
async fn run_stages_with_persistence(
    runs: &RunsMap,
    id: &str,
    config: &BenchmarkConfig,
    key: &str,
    client: &reqwest::Client,
    cancel: Arc<AtomicBool>,
    save: fn(&BenchmarkRun) -> Result<(), String>,
) -> Result<(), String> {
    let config = Arc::new(config.clone());
    let key: Arc<str> = Arc::from(key);
    let mut interval_count = 0;
    for (concurrency, count, warmup) in std::iter::once((1, config.warmup, true)).chain(
        config
            .concurrency
            .iter()
            .map(|c| (*c, config.requests, false)),
    ) {
        if cancel.load(Ordering::Acquire) {
            break;
        }
        let start = Instant::now();
        let mut next = 0;
        let mut jobs = tokio::task::JoinSet::new();
        loop {
            while next < count && jobs.len() < concurrency && !cancel.load(Ordering::Acquire) {
                let cfg = config.clone();
                let key = key.clone();
                let client = client.clone();
                let cancellation = cancel.clone();
                let index = next;
                next += 1;
                jobs.spawn(async move {
                    let request_start = Instant::now();
                    // The entire stage is considered enqueued at stage start. This includes
                    // time spent waiting for earlier batches, not just scheduler latency.
                    let mut sample = BenchmarkSample { index, concurrency, warmup, queue_ms: request_start.duration_since(start).as_secs_f64()*1000.0, ..Default::default() };
                    let outcome = tokio::select! {
                        biased;
                        _ = async { while !cancellation.load(Ordering::Acquire) { tokio::time::sleep(Duration::from_millis(25)).await; } } => ("cancelled", None),
                        result = tokio::time::timeout(Duration::from_secs(cfg.timeout_seconds), request(&client, &cfg, &key, &mut sample)) => match result { Ok(Ok(())) => ("success", None), Ok(Err(e)) => ("failed", Some(e)), Err(_) => ("timeout", Some("请求超时".into())) },
                    };
                    sample.status = outcome.0.into(); sample.error = outcome.1; sample.duration_ms = request_start.elapsed().as_secs_f64()*1000.0; sample
                });
            }
            if let Ok(mut guard) = runs.lock() {
                if let Some(a) = guard.get_mut(id) {
                    a.run.in_flight = jobs.len();
                }
            }
            match jobs.join_next().await {
                Some(Ok(mut sample)) => {
                    interval_count += sample.chunk_intervals_ms.len();
                    let exceeded = interval_count > MAX_RUN_INTERVALS;
                    if exceeded {
                        sample.chunk_intervals_ms.clear();
                        sample.status = "failed".into();
                        sample.error = Some("整轮超过 262144 个内容块间隔记录上限".into());
                    }
                    let mut guard = runs.lock().map_err(|_| "任务锁异常")?;
                    if let Some(a) = guard.get_mut(id) {
                        a.run.samples.push(sample);
                        a.run.in_flight = jobs.len();
                    }
                    if exceeded {
                        return Err("整轮超过 262144 个内容块间隔记录上限，已停止后续请求".into());
                    }
                }
                Some(Err(_)) => return Err("请求执行任务异常".into()),
                None => break,
            }
        }
        let snapshot = {
            let mut guard = runs.lock().map_err(|_| "任务锁异常")?;
            guard.get_mut(id).map(|active| {
                if !warmup {
                    active.run.stages.push(BenchmarkStage {
                        concurrency,
                        wall_ms: start.elapsed().as_secs_f64() * 1000.0,
                    });
                }
                active.run.clone()
            })
        };
        if let Some(snapshot) = snapshot {
            crate::blocking::run(move || save(&snapshot))
                .await?
                .map_err(|error| format!("报告保存失败：{error}"))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const SUCCESS_SSE: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"中文\"}}]}\r\n\r\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\r\n\r\ndata: {\"choices\":[],\"usage\":{\"completion_tokens\":3}}\r\n\r\ndata: [DONE]\r\n\r\n";

    fn config(endpoint: String) -> BenchmarkConfig {
        BenchmarkConfig {
            endpoint,
            model: "fixture-model".into(),
            prompt: "test".into(),
            concurrency: vec![2],
            requests: 6,
            warmup: 0,
            timeout_seconds: 3,
            max_tokens: 16,
            temperature: None,
            include_usage: true,
        }
    }
    async fn read_fixture_request(socket: &mut tokio::net::TcpStream) {
        let mut request = Vec::new();
        let header_end = loop {
            let mut buffer = [0u8; 1024];
            let n = socket.read(&mut buffer).await.unwrap();
            assert!(n > 0 && request.len() < 1_100_000);
            request.extend_from_slice(&buffer[..n]);
            if let Some(index) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                break index + 4;
            }
        };
        let headers = std::str::from_utf8(&request[..header_end]).unwrap();
        assert!(headers.starts_with("POST /v1/chat/completions HTTP/1.1"));
        let size: usize = headers
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length:")
                    .map(|value| value.trim().parse().unwrap())
            })
            .unwrap();
        while request.len() < header_end + size {
            let mut buffer = [0u8; 1024];
            let n = socket.read(&mut buffer).await.unwrap();
            assert!(n > 0);
            request.extend_from_slice(&buffer[..n]);
        }
        let body: Value = serde_json::from_slice(&request[header_end..header_end + size]).unwrap();
        assert_eq!(body["stream"], true);
        assert_eq!(body["model"], "fixture-model");
    }
    async fn http_fixture(
        status: u16,
        body: &'static str,
        count: usize,
        delay: Duration,
    ) -> (String, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!(
            "http://{}/v1/chat/completions",
            listener.local_addr().unwrap()
        );
        let current = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let observed = peak.clone();
        let task = tokio::spawn(async move {
            let mut clients = tokio::task::JoinSet::new();
            for _ in 0..count {
                let (mut socket, _) = listener.accept().await.unwrap();
                let current = current.clone();
                let peak = observed.clone();
                clients.spawn(async move {
                    read_fixture_request(&mut socket).await;
                    let n = current.fetch_add(1, Ordering::SeqCst) + 1; peak.fetch_max(n, Ordering::SeqCst);
                    let headers = format!("HTTP/1.1 {status} fixture\r\nContent-Type: text/event-stream; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    if socket.write_all(headers.as_bytes()).await.is_err() { current.fetch_sub(1, Ordering::SeqCst); return; }
                    tokio::time::sleep(delay).await;
                    for fragment in body.as_bytes().chunks(7) { if socket.write_all(fragment).await.is_err() { break; } tokio::task::yield_now().await; }
                    current.fetch_sub(1, Ordering::SeqCst);
                });
            }
            while let Some(result) = clients.join_next().await {
                result.unwrap();
            }
        });
        (endpoint, peak, task)
    }
    fn insert_test_run(cfg: &BenchmarkConfig, cancel: Arc<AtomicBool>) -> (RunsMap, String) {
        let runs: RunsMap = Arc::new(Mutex::new(HashMap::new()));
        let id = format!("fixture-{:032x}", rand::random::<u128>());
        runs.lock().unwrap().insert(
            id.clone(),
            Active {
                run: BenchmarkRun {
                    id: id.clone(),
                    created_at: 0,
                    config: cfg.clone(),
                    state: "running".into(),
                    in_flight: 0,
                    samples: vec![],
                    stages: vec![],
                    error: None,
                },
                cancel,
                unsaved: false,
            },
        );
        (runs, id)
    }
    #[test]
    fn rejects_duplicate_stages_and_limits_event_and_intervals() {
        let mut cfg = config("http://127.0.0.1:1234/v1/chat/completions".into());
        cfg.concurrency = vec![2, 2];
        assert!(validate(&mut cfg).unwrap_err().contains("不能重复"));
        let mut sample = BenchmarkSample::default();
        assert!(StreamParser::default()
            .feed(&vec![b'x'; MAX_EVENT_BYTES + 1], 0.0, &mut sample)
            .is_err());
        let mut parser = StreamParser::default();
        sample.chunk_intervals_ms = vec![0.0; MAX_INTERVALS];
        parser.last_chunk = Some(0.0);
        assert!(parser
            .feed(
                b"data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n\n",
                1.0,
                &mut sample
            )
            .unwrap_err()
            .contains("4096"));
    }
    #[test]
    fn persistence_reports_unwritable_target_without_losing_in_memory_report() {
        let path = std::env::temp_dir().join(format!(
            "lml-benchmark-file-{:032x}",
            rand::random::<u128>()
        ));
        std::fs::write(&path, b"not a directory").unwrap();
        let cfg = config("http://127.0.0.1:1234/v1/chat/completions".into());
        let (runs, id) = insert_test_run(&cfg, Arc::new(AtomicBool::new(false)));
        let active = runs.lock().unwrap().remove(&id).unwrap();
        assert!(persist_in(&path, &active.run).is_err());
        assert_eq!(active.run.config.model, "fixture-model");
        assert_eq!(std::fs::read(&path).unwrap(), b"not a directory");
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn supports_cr_multiline_bom_and_stops_at_done() {
        let source = "\u{feff}: keepalive\rdata: {\"choices\":\rdata: [{\"delta\":{\"content\":\"中\"},\"finish_reason\":\"stop\"}]}\r\rdata: [DONE]\r\rdata: invalid\r\r";
        let mut parser = StreamParser::default();
        let mut sample = BenchmarkSample::default();
        for byte in source.as_bytes() {
            parser.feed(&[*byte], 2.0, &mut sample).unwrap();
        }
        assert!(parser.done && parser.finished);
        assert_eq!(sample.characters, 1);
        assert!(StreamParser::default()
            .feed(
                b"data: {\"choices\":[{\"delta\":{},\"finish_reason\":123}]}\n\n",
                0.0,
                &mut BenchmarkSample::default()
            )
            .is_err());
    }
    #[tokio::test]
    async fn real_http_success_truncation_and_status_errors() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        for (status, body, error) in [
            (200, SUCCESS_SSE, None),
            (
                200,
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
                Some("未收到 [DONE]"),
            ),
            (200, "data: [DONE]\n\n", Some("缺少 finish_reason")),
            (503, "unavailable", Some("HTTP 503")),
        ] {
            let (endpoint, _, server) = http_fixture(status, body, 1, Duration::ZERO).await;
            let mut sample = BenchmarkSample::default();
            let outcome = tokio::time::timeout(
                Duration::from_secs(5),
                request(&client, &config(endpoint), "fixture-key", &mut sample),
            )
            .await
            .unwrap();
            if let Some(error) = error {
                assert!(outcome.unwrap_err().contains(error));
            } else {
                outcome.unwrap();
                assert_eq!(sample.characters, 2);
                assert_eq!(sample.output_tokens, Some(3));
                assert!(sample.first_content_ms.is_some());
            }
            server.await.unwrap();
        }
    }
    #[tokio::test]
    async fn fixed_concurrency_never_exceeds_stage_and_reports_batch_queue_time() {
        let (endpoint, peak, server) =
            http_fixture(200, SUCCESS_SSE, 6, Duration::from_millis(50)).await;
        let cfg = config(endpoint);
        let cancel = Arc::new(AtomicBool::new(false));
        let (runs, id) = insert_test_run(&cfg, cancel.clone());
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let outcome = tokio::time::timeout(
            Duration::from_secs(10),
            run_stages_with_persistence(&runs, &id, &cfg, "", &client, cancel, |_| Ok(())),
        )
        .await
        .unwrap();
        let active = runs.lock().unwrap().remove(&id).unwrap();
        outcome.unwrap();
        server.await.unwrap();
        assert_eq!(peak.load(Ordering::SeqCst), 2);
        assert_eq!(active.run.samples.len(), 6);
        assert!(active
            .run
            .samples
            .iter()
            .all(|sample| sample.status == "success"));
        assert!(
            active
                .run
                .samples
                .iter()
                .find(|sample| sample.index == 4)
                .unwrap()
                .queue_ms
                >= 80.0
        );
        assert_eq!(active.run.stages.len(), 1);
    }
    #[tokio::test]
    async fn cancellation_stops_inflight_http_and_does_not_schedule_remaining_requests() {
        let (endpoint, peak, server) =
            http_fixture(200, SUCCESS_SSE, 2, Duration::from_secs(30)).await;
        let mut cfg = config(endpoint);
        cfg.timeout_seconds = 30;
        let cancel = Arc::new(AtomicBool::new(false));
        let (runs, id) = insert_test_run(&cfg, cancel.clone());
        let signal = cancel.clone();
        let started = peak.clone();
        tokio::spawn(async move {
            while started.load(Ordering::SeqCst) < 2 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            signal.store(true, Ordering::Release);
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let outcome = tokio::time::timeout(
            Duration::from_secs(10),
            run_stages_with_persistence(&runs, &id, &cfg, "", &client, cancel, |_| Ok(())),
        )
        .await;
        let active = runs.lock().unwrap().remove(&id).unwrap();
        server.abort();
        outcome.unwrap().unwrap();
        assert_eq!(peak.load(Ordering::SeqCst), 2);
        assert_eq!(active.run.samples.len(), 2);
        assert!(active
            .run
            .samples
            .iter()
            .all(|sample| sample.status == "cancelled"));
        assert_eq!(active.run.in_flight, 0);
    }
    #[tokio::test]
    async fn real_http_stalled_body_is_timed_out() {
        let (endpoint, _, server) = http_fixture(200, SUCCESS_SSE, 1, Duration::from_secs(2)).await;
        let mut cfg = config(endpoint);
        cfg.requests = 1;
        cfg.concurrency = vec![1];
        cfg.timeout_seconds = 1;
        let cancel = Arc::new(AtomicBool::new(false));
        let (runs, id) = insert_test_run(&cfg, cancel.clone());
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let outcome = tokio::time::timeout(
            Duration::from_secs(3),
            run_stages_with_persistence(&runs, &id, &cfg, "", &client, cancel, |_| Ok(())),
        )
        .await;
        let active = runs.lock().unwrap().remove(&id).unwrap();
        server.abort();
        outcome.unwrap().unwrap();
        assert_eq!(active.run.samples.len(), 1);
        assert_eq!(active.run.samples[0].status, "timeout");
        assert!(active.run.samples[0].duration_ms >= 900.0);
    }
    #[tokio::test]
    async fn stage_save_failure_stops_subsequent_load() {
        let (endpoint, _, server) = http_fixture(200, SUCCESS_SSE, 1, Duration::ZERO).await;
        let mut cfg = config(endpoint);
        cfg.requests = 1;
        cfg.concurrency = vec![1, 2];
        cfg.warmup = 0;
        let cancel = Arc::new(AtomicBool::new(false));
        let (runs, id) = insert_test_run(&cfg, cancel.clone());
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let error = run_stages_with_persistence(&runs, &id, &cfg, "", &client, cancel, |run| {
            if run.stages.is_empty() {
                Ok(())
            } else {
                Err("fixture disk full".into())
            }
        })
        .await
        .unwrap_err();
        let active = runs.lock().unwrap().remove(&id).unwrap();
        server.await.unwrap();
        assert!(error.contains("报告保存失败"));
        assert_eq!(active.run.samples.len(), 1);
        assert_eq!(active.run.stages.len(), 1);
    }
    #[test]
    fn fragmented_utf8_role_reasoning_usage_and_done() {
        let mut parser = StreamParser::default();
        let mut sample = BenchmarkSample::default();
        parser
            .feed(
                b"data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\r\n\r\n",
                1.0,
                &mut sample,
            )
            .unwrap();
        assert_eq!(sample.first_content_ms, None);
        parser
            .feed(
                b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"thinking\"}}]}\n\n",
                2.0,
                &mut sample,
            )
            .unwrap();
        let bytes = "data: {\"choices\":[{\"delta\":{\"content\":\"中文\"}}]}\n\n".as_bytes();
        for byte in bytes {
            parser.feed(&[*byte], 4.0, &mut sample).unwrap();
        }
        parser.feed(b"data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"completion_tokens\":9}}\n\ndata: [DONE]\n\n", 6.0, &mut sample).unwrap();
        assert_eq!(sample.first_reasoning_ms, Some(2.0));
        assert_eq!(sample.first_content_ms, Some(4.0));
        assert_eq!(sample.characters, 2);
        assert_eq!(sample.output_tokens, Some(9));
        assert!(parser.done && parser.finished);
        assert_eq!(sample.chunk_intervals_ms, vec![2.0]);
    }
    #[test]
    fn malformed_and_error_events_fail() {
        for bytes in [
            b"data: nope\n\n".as_slice(),
            b"data: {\"error\":{}}\n\n".as_slice(),
        ] {
            assert!(StreamParser::default()
                .feed(bytes, 0.0, &mut BenchmarkSample::default())
                .is_err());
        }
    }
}

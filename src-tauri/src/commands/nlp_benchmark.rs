use crate::task_manager::{manager, task_cancel, task_get, TaskError, TaskKind, TaskState};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tokenizers::Tokenizer;

const MAX_ROWS: usize = 5000;
const MAX_BYTES: usize = 16 * 1024 * 1024;
const BATCH: usize = 32;
const MAX_GROUPS: usize = 100;
const FREQUENCY_LIMIT: usize = 200;
const DECODE_PREVIEW_LIMIT: usize = 100;
const PREVIEW_BYTES: usize = 2048;
static JOB: Mutex<Option<Job>> = Mutex::new(None);

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct Sample {
    #[serde(default)]
    pub source_field: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
    pub file: String,
    pub line: usize,
    pub text: Option<String>,
    pub error: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct Source {
    pub file: String,
    pub field: String,
    pub total: usize,
    pub parsed: usize,
    pub limited: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct BenchmarkRequest {
    pub models: Vec<String>,
    pub samples: Vec<Sample>,
    pub special: bool,
    pub sources: Vec<Source>,
    #[serde(default = "default_budget")]
    pub context_budget: usize,
    #[serde(default = "default_skip_special")]
    pub decode_skip_special: bool,
    #[serde(default)]
    pub dataset_manifest: serde_json::Value,
}
fn default_budget() -> usize {
    2048
}
fn default_skip_special() -> bool {
    true
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BenchmarkPhase {
    Queued,
    Running,
    Cancelling,
    Complete,
    Failed,
    Cancelled,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct BenchmarkProgress {
    pub id: u64,
    pub phase: BenchmarkPhase,
    pub completed: usize,
    pub total: usize,
    pub current_model: String,
    pub error: Option<String>,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct Row {
    pub sample: usize,
    pub tokens: Option<usize>,
    pub content_tokens: Option<usize>,
    pub unknown: Option<usize>,
    pub characters: usize,
    pub bytes: usize,
    pub empty: bool,
    pub error: Option<String>,
    pub over_budget: Option<bool>,
    pub excess_tokens: Option<usize>,
    pub roundtrip_equal: Option<bool>,
    pub decoded_preview: Option<String>,
    pub decoded_bytes: Option<usize>,
    pub decoded_truncated: bool,
    pub decode_error: Option<String>,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct Summary {
    pub success: usize,
    pub empty: usize,
    pub failed: usize,
    pub total_tokens: usize,
    pub content_tokens: usize,
    pub characters_per_token: Option<f64>,
    pub bytes_per_token: Option<f64>,
    pub mean: Option<f64>,
    pub p50: Option<usize>,
    pub p95: Option<usize>,
    pub p99: Option<usize>,
    pub max: Option<usize>,
    pub unknown_tokens: Option<usize>,
    pub unknown_ratio: Option<f64>,
    pub over_budget: usize,
    pub over_budget_ratio: Option<f64>,
    pub excess_tokens: usize,
    pub roundtrip_tested: usize,
    pub roundtrip_losses: usize,
    pub roundtrip_loss_ratio: Option<f64>,
    pub decode_failed: usize,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct GroupReport {
    pub group: Option<String>,
    pub summary: Summary,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct TokenFrequency {
    pub id: u32,
    pub token: String,
    pub token_truncated: bool,
    pub count: usize,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct ModelReport {
    pub model: String,
    pub revision: Option<String>,
    pub tokenizer_sha256: Option<String>,
    pub algorithm: String,
    pub unknown_id: Option<u32>,
    pub observability_note: String,
    pub summary: Summary,
    pub rows: Vec<Row>,
    pub error: Option<String>,
    pub groups: Vec<GroupReport>,
    pub vocab_size: Option<usize>,
    pub observed_vocab_ids: usize,
    pub observed_vocab_ratio: Option<f64>,
    pub token_frequencies: Vec<TokenFrequency>,
    pub frequencies_truncated: bool,
    pub byte_fallback_ratio: Option<f64>,
    pub subword_ratio: Option<f64>,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct BenchmarkReport {
    pub version: u32,
    pub id: u64,
    pub cancelled: bool,
    pub request: BenchmarkRequest,
    pub models: Vec<ModelReport>,
}
struct Job {
    cancel: Arc<AtomicBool>,
    request: BenchmarkRequest,
    progress: BenchmarkProgress,
    result: Option<BenchmarkReport>,
}
struct Loaded {
    tokenizer: Tokenizer,
    algorithm: String,
    revision: Option<String>,
    digest: String,
    unknown_id: Option<u32>,
}

fn validate(request: &BenchmarkRequest) -> Result<(), String> {
    if !(1..=4).contains(&request.models.len()) {
        return Err("请选择 1–4 个不同的缓存 Tokenizer".into());
    }
    let mut ids = std::collections::HashSet::new();
    for model in &request.models {
        if !ids.insert(super::nlp::model_id(model)?) {
            return Err("不能重复选择同一个 Tokenizer".into());
        }
    }
    if request.samples.is_empty() || request.samples.len() > MAX_ROWS {
        return Err("每次评估需要 1–5000 条固定样本".into());
    }
    if !(1..=1_048_576).contains(&request.context_budget) {
        return Err("上下文预算须为 1–1048576 Tokens".into());
    }
    let mut groups = std::collections::HashSet::new();
    for sample in &request.samples {
        if let Some(group) = &sample.group {
            if group.len() > 1024 {
                return Err("分组值最多 1024 UTF-8 字节".into());
            }
            groups.insert(group);
        }
    }
    if groups.len() > MAX_GROUPS {
        return Err("每次评估最多 100 个显式分组，请缩小范围".into());
    }
    if serde_json::to_vec(request)
        .map_err(|e| e.to_string())?
        .len()
        > MAX_BYTES
    {
        return Err("评估请求上限 16 MiB，请缩小样本范围".into());
    }
    Ok(())
}

fn from_bytes(model: &str, bytes: &[u8], revision: Option<String>) -> Result<Loaded, String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let (_, tokenizer) = super::nlp::parse(model, bytes)?;
    if tokenizer.get_vocab_size(true) > 1_000_000 {
        return Err("语料评估词表上限为 1000000 个 ID".into());
    }
    let unknown_id = value["model"]["unk_token"]
        .as_str()
        .and_then(|token| tokenizer.token_to_id(token))
        .or_else(|| {
            value["model"]["unk_id"]
                .as_u64()
                .and_then(|id| u32::try_from(id).ok())
        });
    Ok(Loaded {
        tokenizer,
        algorithm: value["model"]["type"].as_str().unwrap_or("Unknown").into(),
        revision,
        digest: format!("{:x}", crate::hash::hexd(Sha256::digest(bytes))),
        unknown_id,
    })
}
fn load(model: &str) -> Result<Loaded, String> {
    let path = super::nlp::cache_file(model)?;
    if std::fs::metadata(&path)
        .map_err(|_| "缓存文件不存在，请先加载 Tokenizer")?
        .len()
        > 64 * 1024 * 1024
    {
        return Err("Tokenizer 文件超过 64 MiB".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let metadata = std::fs::read(path.with_file_name("info.json"))
        .ok()
        .and_then(|v| serde_json::from_slice::<serde_json::Value>(&v).ok());
    let revision = metadata
        .as_ref()
        .and_then(|v| v["repository"]["revision"].as_str())
        .map(str::to_owned);
    from_bytes(model, &bytes, revision)
}
fn empty_row(index: usize, sample: &Sample) -> Row {
    let text = sample.text.as_deref().unwrap_or("");
    Row {
        sample: index,
        tokens: None,
        content_tokens: None,
        unknown: None,
        characters: text.chars().count(),
        bytes: text.len(),
        empty: sample.error.is_none()
            && sample.text.is_some()
            && text.len() <= 65536
            && text.trim().is_empty(),
        error: sample
            .error
            .clone()
            .or_else(|| sample.text.is_none().then(|| "所选字段不是文本".into()))
            .or_else(|| (text.len() > 65536).then(|| "单样本超过 64 KiB".into())),
        over_budget: None,
        excess_tokens: None,
        roundtrip_equal: None,
        decoded_preview: None,
        decoded_bytes: None,
        decoded_truncated: false,
        decode_error: None,
    }
}
#[derive(Default)]
struct Observations {
    frequencies: HashMap<u32, usize>,
    previews: usize,
}
fn preview(text: &str, limit: usize) -> (String, bool) {
    let mut end = text.len().min(limit);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].to_owned(), end < text.len())
}
fn fill_row(
    row: &mut Row,
    encoding: tokenizers::Encoding,
    engine: &Loaded,
    request: &BenchmarkRequest,
    text: &str,
    observed: &mut Observations,
) {
    if encoding.len() > 262144 {
        row.error = Some("单样本编码超过 262144 Tokens，已隔离".into());
        return;
    }
    row.tokens = Some(encoding.len());
    row.content_tokens = Some(
        encoding
            .get_special_tokens_mask()
            .iter()
            .filter(|&&mask| mask == 0)
            .count(),
    );
    row.unknown = engine.unknown_id.map(|unknown| {
        encoding
            .get_ids()
            .iter()
            .zip(encoding.get_special_tokens_mask())
            .filter(|(id, mask)| **id == unknown && **mask == 0)
            .count()
    });
    row.over_budget = Some(encoding.len() > request.context_budget);
    row.excess_tokens = Some(encoding.len().saturating_sub(request.context_budget));
    for (&id, &mask) in encoding
        .get_ids()
        .iter()
        .zip(encoding.get_special_tokens_mask())
    {
        if mask == 0 {
            *observed.frequencies.entry(id).or_default() += 1;
        }
    }
    match engine
        .tokenizer
        .decode(encoding.get_ids(), request.decode_skip_special)
    {
        Ok(decoded) => {
            row.roundtrip_equal = Some(decoded == text);
            row.decoded_bytes = Some(decoded.len());
            if decoded != text && observed.previews < DECODE_PREVIEW_LIMIT {
                let (value, truncated) = preview(&decoded, PREVIEW_BYTES);
                row.decoded_preview = Some(value);
                row.decoded_truncated = truncated;
                observed.previews += 1;
            } else if decoded != text {
                row.decoded_truncated = true;
            }
        }
        Err(error) => row.decode_error = Some(preview(&error.to_string(), PREVIEW_BYTES).0),
    }
}
fn summarize(rows: &[Row], unknown_id: Option<u32>) -> Summary {
    let mut counts: Vec<_> = rows.iter().filter_map(|r| r.tokens).collect();
    counts.sort_unstable();
    let total_tokens: usize = counts.iter().sum();
    let content_tokens: usize = rows.iter().filter_map(|r| r.content_tokens).sum();
    let characters: usize = rows
        .iter()
        .filter(|r| r.tokens.is_some())
        .map(|r| r.characters)
        .sum();
    let bytes: usize = rows
        .iter()
        .filter(|r| r.tokens.is_some())
        .map(|r| r.bytes)
        .sum();
    let unknown_tokens = unknown_id.map(|_| rows.iter().filter_map(|r| r.unknown).sum::<usize>());
    let percentile = |p: f64| {
        if counts.is_empty() {
            None
        } else {
            Some(counts[((counts.len() as f64 * p).ceil() as usize).saturating_sub(1)])
        }
    };
    let over_budget = rows.iter().filter(|r| r.over_budget == Some(true)).count();
    let roundtrip_tested = rows.iter().filter(|r| r.roundtrip_equal.is_some()).count();
    let roundtrip_losses = rows
        .iter()
        .filter(|r| r.roundtrip_equal == Some(false))
        .count();
    Summary {
        success: counts.len(),
        empty: rows.iter().filter(|r| r.empty).count(),
        failed: rows.iter().filter(|r| r.error.is_some()).count(),
        total_tokens,
        content_tokens,
        characters_per_token: (total_tokens > 0).then(|| characters as f64 / total_tokens as f64),
        bytes_per_token: (total_tokens > 0).then(|| bytes as f64 / total_tokens as f64),
        mean: (!counts.is_empty()).then(|| total_tokens as f64 / counts.len() as f64),
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: counts.last().copied(),
        unknown_tokens,
        unknown_ratio: unknown_tokens
            .filter(|_| content_tokens > 0)
            .map(|n| n as f64 / content_tokens as f64),
        over_budget,
        over_budget_ratio: (!counts.is_empty()).then(|| over_budget as f64 / counts.len() as f64),
        excess_tokens: rows.iter().filter_map(|r| r.excess_tokens).sum(),
        roundtrip_tested,
        roundtrip_losses,
        roundtrip_loss_ratio: (roundtrip_tested > 0)
            .then(|| roundtrip_losses as f64 / roundtrip_tested as f64),
        decode_failed: rows.iter().filter(|r| r.decode_error.is_some()).count(),
    }
}
fn evaluate(
    request: BenchmarkRequest,
    id: u64,
    cancel: &AtomicBool,
    loader: impl Fn(&str) -> Result<Loaded, String>,
    mut progress: impl FnMut(usize, &str),
) -> BenchmarkReport {
    let mut reports = Vec::new();
    let mut completed = 0;
    for model in &request.models {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        progress(completed, model);
        let loaded = loader(model);
        let mut rows = Vec::new();
        let mut observed = Observations::default();
        for (batch_index, batch) in request.samples.chunks(BATCH).enumerate() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let mut batch_rows: Vec<_> = batch
                .iter()
                .enumerate()
                .map(|(i, s)| empty_row(batch_index * BATCH + i, s))
                .collect();
            match &loaded {
                Ok(engine) => {
                    let valid: Vec<_> = batch_rows
                        .iter()
                        .enumerate()
                        .filter(|(_, r)| !r.empty && r.error.is_none())
                        .map(|(i, _)| i)
                        .collect();
                    let texts: Vec<_> = valid
                        .iter()
                        .map(|&i| batch[i].text.as_deref().unwrap_or(""))
                        .collect();
                    if !texts.is_empty() {
                        match engine
                            .tokenizer
                            .encode_batch(texts.clone(), request.special)
                        {
                            Ok(encodings) => {
                                for (index, encoding) in valid.into_iter().zip(encodings) {
                                    fill_row(
                                        &mut batch_rows[index],
                                        encoding,
                                        engine,
                                        &request,
                                        batch[index].text.as_deref().unwrap_or(""),
                                        &mut observed,
                                    );
                                }
                            }
                            Err(_) => {
                                for (index, text) in valid.into_iter().zip(texts) {
                                    match engine.tokenizer.encode(text, request.special) {
                                        Ok(encoding) => fill_row(
                                            &mut batch_rows[index],
                                            encoding,
                                            engine,
                                            &request,
                                            text,
                                            &mut observed,
                                        ),
                                        Err(e) => batch_rows[index].error = Some(e.to_string()),
                                    }
                                }
                            }
                        }
                    }
                }
                Err(error) => {
                    for row in &mut batch_rows {
                        if !row.empty {
                            row.error = Some(error.clone());
                        }
                    }
                }
            }
            completed += batch_rows.len();
            rows.extend(batch_rows);
            progress(completed, model);
        }
        let engine = loaded.as_ref().ok();
        let unknown_id = engine.and_then(|e| e.unknown_id);
        let mut grouped: BTreeMap<Option<String>, Vec<Row>> = BTreeMap::new();
        for row in &rows {
            grouped
                .entry(request.samples[row.sample].group.clone())
                .or_default()
                .push(row.clone());
        }
        let groups = grouped
            .into_iter()
            .map(|(group, rows)| GroupReport {
                group,
                summary: summarize(&rows, unknown_id),
            })
            .collect();
        let vocab_size = engine.map(|e| e.tokenizer.get_vocab_size(true));
        let observed_vocab_ids = observed.frequencies.len();
        let mut frequencies: Vec<_> = observed.frequencies.into_iter().collect();
        frequencies.sort_unstable_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let token_frequencies = frequencies
            .into_iter()
            .take(FREQUENCY_LIMIT)
            .map(|(id, count)| {
                let token = engine
                    .and_then(|e| e.tokenizer.id_to_token(id))
                    .unwrap_or_default();
                let (token, token_truncated) = preview(&token, 256);
                TokenFrequency {
                    id,
                    token,
                    token_truncated,
                    count,
                }
            })
            .collect();
        reports.push(ModelReport {
            model: model.clone(), revision: engine.and_then(|e| e.revision.clone()), tokenizer_sha256: engine.map(|e| e.digest.clone()), algorithm: engine.map(|e| e.algorithm.clone()).unwrap_or_else(|| "不可用".into()), unknown_id,
            observability_note: "UNK 使用模型配置的实际 ID，分母为非特殊 Token。观察词表比例=非特殊编码观察到的不同 ID / 含 added tokens 的完整词表大小，仅描述样本使用率，不是词汇覆盖质量。subword 与 byte fallback 无可靠通用标记，均不可测。decode 往返比较原始 UTF-8 字符串；规范化、空白处理与跳过特殊 Token 都可能造成变化，不等于引擎错误。".into(),
            summary: summarize(&rows,unknown_id), rows, groups, error: loaded.err(), vocab_size, observed_vocab_ids,
            observed_vocab_ratio: vocab_size.filter(|&size| size > 0).map(|size| observed_vocab_ids as f64 / size as f64),
            token_frequencies, frequencies_truncated: observed_vocab_ids > FREQUENCY_LIMIT,
            byte_fallback_ratio: None, subword_ratio: None,
        });
    }
    BenchmarkReport {
        version: 2,
        id,
        cancelled: cancel.load(Ordering::Relaxed),
        request,
        models: reports,
    }
}

#[tauri::command]
pub fn nlp_benchmark_start(mut request: BenchmarkRequest) -> Result<u64, TaskError> {
    validate(&request).map_err(TaskError::invalid_input)?;
    request.models = request
        .models
        .iter()
        .map(|m| super::nlp::model_id(m))
        .collect::<Result<_, _>>()
        .map_err(TaskError::invalid_input)?;
    let cancel = Arc::new(AtomicBool::new(false));
    let mut job = JOB.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(job) = job.as_mut() {
        refresh_progress(job);
    }
    if job.as_ref().is_some_and(|j| {
        matches!(
            j.progress.phase,
            BenchmarkPhase::Queued | BenchmarkPhase::Running | BenchmarkPhase::Cancelling
        )
    }) {
        return Err(TaskError::busy("已有语料评估在后台运行"));
    }
    let request_snapshot = request.clone();
    let total = request.models.len() * request.samples.len();
    let task = manager()?.submit_with_cancellation(
        TaskKind::TokenizerBenchmark,
        cancel.clone(),
        move |context| {
            let id = context.id();
            context.checkpoint()?;
            // Each tokenizer load/encode call is opaque; evaluate checks this same
            // token between models/batches and retains partial completed rows.
            let mut report = evaluate(
                request,
                id,
                context.cancellation_flag(),
                load,
                |completed, model| {
                    {
                        let mut job = JOB.lock().unwrap_or_else(|error| error.into_inner());
                        if let Some(job) = job.as_mut().filter(|j| j.progress.id == id) {
                            job.progress.completed = completed;
                            job.progress.current_model = model.into();
                        }
                    }
                    context.progress(completed as f64 / total as f64);
                },
            );
            report.cancelled |= context.cancellation_flag().load(Ordering::Acquire);
            {
                let mut job = JOB.lock().unwrap_or_else(|error| error.into_inner());
                if let Some(job) = job.as_mut().filter(|j| j.progress.id == id) {
                    job.result = Some(report);
                }
            }
            context.checkpoint()
        },
    )?;
    let id = task.id;
    *job = Some(Job {
        cancel,
        request: request_snapshot,
        result: None,
        progress: BenchmarkProgress {
            id,
            phase: BenchmarkPhase::Queued,
            completed: 0,
            total,
            current_model: String::new(),
            error: None,
        },
    });
    Ok(id)
}

fn refresh_progress(job: &mut Job) {
    apply_task_status(job, task_get(job.progress.id));
}

fn apply_task_status(job: &mut Job, status: Result<crate::task_manager::TaskSnapshot, TaskError>) {
    if let Ok(snapshot) = status {
        job.progress.phase = match snapshot.state {
            TaskState::Queued => BenchmarkPhase::Queued,
            TaskState::Running => BenchmarkPhase::Running,
            TaskState::CancelRequested => BenchmarkPhase::Cancelling,
            TaskState::Succeeded => BenchmarkPhase::Complete,
            TaskState::Failed => BenchmarkPhase::Failed,
            TaskState::Cancelled => BenchmarkPhase::Cancelled,
        };
        job.progress.error = snapshot
            .error
            .filter(|error| error.code != "cancelled")
            .map(|error| error.message);
    } else {
        // The shared manager evicts terminal history only. Keep the legacy
        // report usable and allow the next benchmark after that eviction.
        job.progress.phase = if job.cancel.load(Ordering::Acquire) {
            BenchmarkPhase::Cancelled
        } else if job.result.is_some() {
            BenchmarkPhase::Complete
        } else {
            job.progress.error = Some("任务已结束，状态历史已清理".into());
            BenchmarkPhase::Failed
        };
    }
    if job.progress.phase == BenchmarkPhase::Cancelled {
        if let Some(report) = job.result.as_mut() {
            report.cancelled = true;
        } else {
            job.result = Some(BenchmarkReport {
                version: 2,
                id: job.progress.id,
                cancelled: true,
                request: job.request.clone(),
                models: Vec::new(),
            });
        }
    }
}
#[tauri::command]
pub fn nlp_benchmark_status() -> Result<Option<BenchmarkProgress>, crate::error::AppError> {
    let mut job = JOB.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(job) = job.as_mut() {
        refresh_progress(job);
    }
    Ok(job.as_ref().map(|job| job.progress.clone()))
}
#[tauri::command]
pub fn nlp_benchmark_result(id: u64) -> Result<BenchmarkReport, crate::error::AppError> {
    nlp_benchmark_result_cmd_inner(id).map_err(crate::error::AppError::NotFound)
}
fn nlp_benchmark_result_cmd_inner(id: u64) -> Result<BenchmarkReport, String> {
    let mut job = JOB.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(job) = job.as_mut() {
        refresh_progress(job);
    }
    job.as_ref()
        .filter(|j| j.progress.id == id)
        .and_then(|j| j.result.clone())
        .ok_or_else(|| "结果尚未完成或已被新任务替换".into())
}
#[tauri::command]
pub fn nlp_benchmark_cancel(id: u64) -> Result<(), crate::error::AppError> {
    use crate::error::AppError;
    let mut registry = JOB.lock().unwrap_or_else(|error| error.into_inner());
    let job = registry
        .as_mut()
        .filter(|j| j.progress.id == id)
        .ok_or_else(|| AppError::NotFound("任务不存在".into()))?;
    refresh_progress(job);
    if matches!(
        job.progress.phase,
        BenchmarkPhase::Queued | BenchmarkPhase::Running | BenchmarkPhase::Cancelling
    ) {
        job.cancel.store(true, Ordering::Release);
        job.progress.phase = BenchmarkPhase::Cancelling;
        drop(registry);
        task_cancel(id).map_err(|error| AppError::Conflict(error.message))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const WORD: &[u8] = br#"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":{"type":"WhitespaceSplit"},"post_processor":null,"decoder":null,"model":{"type":"WordLevel","vocab":{"[UNK]":0,"hello":1},"unk_token":"[UNK]"}}"#;
    fn request() -> BenchmarkRequest {
        BenchmarkRequest {
            models: vec!["test/a".into(), "test/b".into()],
            special: false,
            sources: vec![],
            context_budget: 2048,
            decode_skip_special: true,
            dataset_manifest: serde_json::Value::Null,
            samples: vec![
                Sample {
                    source_field: None,
                    key: None,
                    id: None,
                    group: None,
                    file: "a.txt".into(),
                    line: 1,
                    text: Some("hello mystery".into()),
                    error: None,
                },
                Sample {
                    source_field: None,
                    key: None,
                    id: None,
                    group: None,
                    file: "a.txt".into(),
                    line: 2,
                    text: Some("你好".into()),
                    error: None,
                },
                Sample {
                    source_field: None,
                    key: None,
                    id: None,
                    group: None,
                    file: "a.txt".into(),
                    line: 3,
                    text: Some(" ".into()),
                    error: None,
                },
                Sample {
                    source_field: None,
                    key: None,
                    id: None,
                    group: None,
                    file: "a.txt".into(),
                    line: 4,
                    text: None,
                    error: None,
                },
            ],
        }
    }
    #[test]
    fn evicted_task_history_does_not_leave_legacy_benchmark_busy() {
        let request = request();
        let mut job = Job {
            cancel: Arc::new(AtomicBool::new(true)),
            request,
            result: None,
            progress: BenchmarkProgress {
                id: 17,
                phase: BenchmarkPhase::Queued,
                completed: 0,
                total: 8,
                current_model: String::new(),
                error: None,
            },
        };
        apply_task_status(&mut job, Err(TaskError::failed("history evicted")));
        assert_eq!(job.progress.phase, BenchmarkPhase::Cancelled);
        let report = job.result.as_ref().unwrap();
        assert!(report.cancelled);
        assert!(report.models.is_empty());
        assert_eq!(report.id, 17);
        job.cancel.store(false, Ordering::Release);
        job.result.as_mut().unwrap().cancelled = false;
        apply_task_status(&mut job, Err(TaskError::failed("history evicted")));
        assert_eq!(job.progress.phase, BenchmarkPhase::Complete);
        job.result = None;
        apply_task_status(&mut job, Err(TaskError::failed("history evicted")));
        assert_eq!(job.progress.phase, BenchmarkPhase::Failed);
        assert!(job.progress.error.is_some());
    }
    #[test]
    fn real_tokenizer_metrics_and_model_error_isolation() {
        let report = evaluate(
            request(),
            1,
            &AtomicBool::new(false),
            |id| {
                if id.ends_with('a') {
                    from_bytes(id, WORD, Some("commit".into()))
                } else {
                    Err("missing".into())
                }
            },
            |_, _| {},
        );
        let a = &report.models[0];
        assert_eq!(a.summary.total_tokens, 3);
        assert_eq!(a.summary.unknown_tokens, Some(2));
        assert_eq!(a.summary.unknown_ratio, Some(2.0 / 3.0));
        assert_eq!(
            (a.summary.success, a.summary.empty, a.summary.failed),
            (2, 1, 1)
        );
        assert_eq!(a.summary.p50, Some(1));
        assert_eq!(a.summary.p95, Some(2));
        assert_eq!(a.rows[1].characters, 2);
        assert_eq!(a.rows[1].bytes, 6);
        assert_eq!(report.models[1].summary.failed, 3);
        assert_eq!(a.revision.as_deref(), Some("commit"));
    }
    #[test]
    fn cancellation_stops_between_batches_and_loads_once() {
        let mut request = request();
        request.samples = (0..100)
            .map(|i| Sample {
                source_field: None,
                key: None,
                id: None,
                group: None,
                file: "x".into(),
                line: i,
                text: Some("hello".into()),
                error: None,
            })
            .collect();
        let cancel = AtomicBool::new(false);
        let loads = std::cell::Cell::new(0);
        let report = evaluate(
            request,
            2,
            &cancel,
            |id| {
                loads.set(loads.get() + 1);
                from_bytes(id, WORD, None)
            },
            |done, _| {
                if done >= 32 {
                    cancel.store(true, Ordering::Relaxed)
                }
            },
        );
        assert!(report.cancelled);
        assert_eq!(loads.get(), 1);
        assert_eq!(report.models.len(), 1);
        assert_eq!(report.models[0].rows.len(), 32);
    }
    #[test]
    fn special_tokens_are_counted_in_budget_but_excluded_from_unknown_denominator() {
        let mut value: serde_json::Value = serde_json::from_slice(WORD).unwrap();
        value["model"]["vocab"]["[CLS]"] = serde_json::json!(2);
        value["model"]["vocab"]["[SEP]"] = serde_json::json!(3);
        value["post_processor"] =
            serde_json::json!({"type":"BertProcessing","sep":["[SEP]",3],"cls":["[CLS]",2]});
        let bytes = serde_json::to_vec(&value).unwrap();
        let mut req = request();
        req.special = true;
        req.samples.truncate(1);
        let report = evaluate(
            req,
            3,
            &AtomicBool::new(false),
            |id| from_bytes(id, &bytes, None),
            |_, _| {},
        );
        let stats = &report.models[0].summary;
        assert_eq!(stats.total_tokens, 4);
        assert_eq!(stats.content_tokens, 2);
        assert_eq!(stats.unknown_tokens, Some(1));
        assert_eq!(stats.unknown_ratio, Some(0.5));
    }
    #[test]
    fn enforces_request_bounds_and_does_not_guess_bpe_unknown() {
        let mut request = request();
        request.models[1] = "test/a".into();
        assert!(validate(&request).is_err());
        request.models[1] = "test/b".into();
        request.samples.clear();
        assert!(validate(&request).is_err());
        let mut value: serde_json::Value = serde_json::from_slice(WORD).unwrap();
        value["model"] = serde_json::json!({"type":"BPE","vocab":{"h":0,"i":1},"merges":[]});
        let engine = from_bytes("test/bpe", &serde_json::to_vec(&value).unwrap(), None).unwrap();
        assert_eq!(engine.unknown_id, None);
        let row = empty_row(
            0,
            &Sample {
                source_field: None,
                key: None,
                id: None,
                group: None,
                file: "x".into(),
                line: 1,
                text: Some("x".repeat(65537)),
                error: None,
            },
        );
        assert!(row.error.unwrap().contains("64 KiB"));
        let spaces = empty_row(
            0,
            &Sample {
                source_field: None,
                key: None,
                id: None,
                group: None,
                file: "x".into(),
                line: 1,
                text: Some(" ".repeat(65537)),
                error: None,
            },
        );
        assert!(spaces.error.is_some());
        assert!(!spaces.empty);
    }
    #[test]
    fn budget_groups_frequencies_and_roundtrip_use_real_encoding_and_denominators() {
        let mut req = request();
        req.context_budget = 1;
        req.samples[0].group = Some("English".into());
        req.samples[1].group = Some("Chinese".into());
        req.samples[2].group = Some("Chinese".into());
        req.samples[3].group = Some("English".into());
        let report = evaluate(
            req,
            4,
            &AtomicBool::new(false),
            |id| from_bytes(id, WORD, None),
            |_, _| {},
        );
        let model = &report.models[0];
        assert_eq!(report.version, 2);
        assert_eq!(model.summary.over_budget, 1);
        assert_eq!(model.summary.over_budget_ratio, Some(0.5));
        assert_eq!(model.summary.excess_tokens, 1);
        assert_eq!(model.summary.p99, Some(2));
        assert_eq!(model.summary.roundtrip_tested, 2);
        assert_eq!(model.summary.roundtrip_losses, 2);
        assert_eq!(
            model.rows[0].decoded_preview.as_deref(),
            Some("hello [UNK]")
        );
        assert_eq!(model.rows[2].over_budget, None);
        assert_eq!(model.rows[3].roundtrip_equal, None);
        let english = model
            .groups
            .iter()
            .find(|g| g.group.as_deref() == Some("English"))
            .unwrap();
        assert_eq!((english.summary.success, english.summary.failed), (1, 1));
        assert_eq!(english.summary.over_budget_ratio, Some(1.0));
        assert_eq!(
            (
                model.vocab_size,
                model.observed_vocab_ids,
                model.observed_vocab_ratio
            ),
            (Some(2), 2, Some(1.0))
        );
        // Full observed ID coverage can coexist with UNK; this is not input vocabulary quality.
        assert_eq!(model.summary.unknown_tokens, Some(2));
        assert_eq!(
            model
                .token_frequencies
                .iter()
                .map(|f| (f.id, f.count))
                .collect::<Vec<_>>(),
            vec![(0, 2), (1, 1)]
        );
        assert_eq!(model.byte_fallback_ratio, None);
        assert_eq!(model.subword_ratio, None);
    }
    #[test]
    fn normalization_is_reported_as_roundtrip_change_and_preview_count_is_bounded() {
        let mut value: serde_json::Value = serde_json::from_slice(WORD).unwrap();
        value["normalizer"] = serde_json::json!({"type":"Lowercase"});
        let bytes = serde_json::to_vec(&value).unwrap();
        let mut req = request();
        req.samples = (0..102)
            .map(|i| Sample {
                source_field: None,
                key: Some(i.to_string()),
                id: None,
                group: None,
                file: "x.txt".into(),
                line: i + 1,
                text: Some(if i == 101 { "hello" } else { "HELLO" }.into()),
                error: None,
            })
            .collect();
        let report = evaluate(
            req,
            5,
            &AtomicBool::new(false),
            |id| from_bytes(id, &bytes, None),
            |_, _| {},
        );
        let model = &report.models[0];
        assert_eq!(model.summary.unknown_tokens, Some(0));
        assert_eq!(model.summary.roundtrip_losses, 101);
        assert_eq!(model.rows[0].decoded_preview.as_deref(), Some("hello"));
        assert!(model.rows[100].decoded_preview.is_none());
        assert!(model.rows[100].decoded_truncated);
        assert_eq!(model.rows[101].roundtrip_equal, Some(true));
        assert_eq!(preview("你🙂好", 5), ("你".into(), true));
    }
    #[test]
    fn frequency_top_list_does_not_truncate_observed_vocabulary_count() {
        let mut value: serde_json::Value = serde_json::from_slice(WORD).unwrap();
        for i in 2..207 {
            value["model"]["vocab"][format!("t{i}")] = serde_json::json!(i);
        }
        let bytes = serde_json::to_vec(&value).unwrap();
        let mut req = request();
        req.samples.truncate(1);
        req.samples[0].text = Some(
            (2..207)
                .map(|i| format!("t{i}"))
                .collect::<Vec<_>>()
                .join(" "),
        );
        let report = evaluate(
            req,
            6,
            &AtomicBool::new(false),
            |id| from_bytes(id, &bytes, None),
            |_, _| {},
        );
        let model = &report.models[0];
        assert_eq!(model.observed_vocab_ids, 205);
        assert_eq!(model.vocab_size, Some(207));
        assert_eq!(model.token_frequencies.len(), 200);
        assert!(model.frequencies_truncated);
        assert_eq!(model.token_frequencies[0].id, 2);
        assert_eq!(model.token_frequencies[199].id, 201);
        assert_eq!(model.summary.roundtrip_loss_ratio, Some(0.0));
    }
    #[test]
    fn explicit_group_and_budget_limits_are_validated_before_start() {
        let mut req = request();
        req.context_budget = 0;
        assert!(validate(&req).unwrap_err().contains("预算"));
        req.context_budget = 1;
        req.models.truncate(1);
        assert!(validate(&req).is_ok());
        req.samples = (0..101)
            .map(|i| {
                let mut row = req.samples[0].clone();
                row.group = Some(i.to_string());
                row
            })
            .collect();
        assert!(validate(&req).unwrap_err().contains("100 个"));
    }
}

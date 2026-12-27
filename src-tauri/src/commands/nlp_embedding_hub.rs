use super::nlp_embedding::{active, cancellable, EmbeddingDownload, FILES};
use super::nlp_embedding_cache::{EmbeddingVerifiedCache, ModelCache};
use super::nlp_embedding_registry::{self as registry, HubOrigin, ImportManifest, LOCAL_MAX_BYTES};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::Duration;

const JSON_LIMIT: usize = 24 * 1024 * 1024;
const WEIGHTS: [&str; 2] = ["onnx/model_quantized.onnx", "onnx/model_q8.onnx"];
#[path = "nlp_embedding_hub/native.rs"]
pub(super) mod native;
pub(super) fn release_native_runtime() -> Result<(), String> {
    native::resident::release_all()
}

#[tauri::command]
pub async fn nlp_embedding_native_infer(
    cache: tauri::State<'_, EmbeddingVerifiedCache>,
    job: u64,
    model: String,
    message: Value,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, crate::error::AppError> {
    nlp_embedding_native_infer_cmd_inner(cache.inner().clone(), job, model, message, on_progress)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn nlp_embedding_native_infer_cmd_inner(
    cache: EmbeddingVerifiedCache,
    job: u64,
    model: String,
    message: Value,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, String> {
    native::runtime::infer(cache, job, model, message, Some(on_progress)).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn nlp_embedding_native_create_collection(
    cache: tauri::State<'_, EmbeddingVerifiedCache>,
    job: u64,
    model: String,
    message: Value,
    name: String,
    source: String,
    rows: Vec<Value>,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, crate::error::AppError> {
    nlp_embedding_native_create_collection_cmd_inner(
        cache.inner().clone(),
        job,
        model,
        message,
        name,
        source,
        rows,
        on_progress,
    )
    .await
    .map_err(crate::error::AppError::Internal)
}
#[allow(clippy::too_many_arguments)]
async fn nlp_embedding_native_create_collection_cmd_inner(
    cache: EmbeddingVerifiedCache,
    job: u64,
    model: String,
    mut message: Value,
    name: String,
    source: String,
    rows: Vec<Value>,
    on_progress: tauri::ipc::Channel<Value>,
) -> Result<Value, String> {
    if rows.is_empty()
        || rows.len() > super::nlp_vectors::MAX_ROWS
        || name.len() > 240
        || source.len() > 512
    {
        return Err("向量库输入超过容量限制".into());
    }
    message["type"] = Value::String("encode".into());
    message["role"] = Value::String("passage".into());
    let mut items = Vec::with_capacity(rows.len());
    for row in &rows {
        let line = row["line"].as_u64().filter(|n| *n > 0).ok_or("源行无效")?;
        let text = row["text"].as_str().ok_or("语料须为文本")?;
        items.push(serde_json::json!({"text":text,"index":line-1}));
    }
    message["items"] = Value::Array(items);
    let result = native::runtime::infer(
        cache,
        job,
        model.clone(),
        message,
        Some(on_progress.clone()),
    )
    .await?;
    if let Err(error) = active(job) {
        if let Some(session) = result["runtimeSession"].as_str() {
            native::resident::release(session)?;
        }
        return Err(error);
    }
    let input = collection_input(model, name, source, rows, &result)?;
    let _ = on_progress
        .send(serde_json::json!({"type":"progress","phase":"commit","detail":"写入本地向量库…"}));
    // Cancellation is checked before the atomic database commit. A successful commit is returned even if cancellation races with it.
    let collection = super::nlp_vectors::nlp_vector_create(input).await?;
    Ok(
        serde_json::json!({"collection":collection,"inferenceMs":result["inferenceMs"],"timings":result["timings"],"runtimeSession":result["runtimeSession"]}),
    )
}

fn collection_input(
    model: String,
    name: String,
    source: String,
    rows: Vec<Value>,
    result: &Value,
) -> Result<super::nlp_vectors::CreateCollection, String> {
    let units = result["units"].as_array().ok_or("推理结果缺少向量")?;
    if rows.len() != units.len() {
        return Err("向量化返回数量与源行不一致".into());
    }
    let mut vectors = Vec::with_capacity(rows.len());
    for (mut row, unit) in rows.into_iter().zip(units) {
        if row["line"].as_u64().and_then(|n| n.checked_sub(1)) != unit["index"].as_u64()
            || row["text"] != unit["text"]
        {
            return Err("向量化源行对应关系发生变化".into());
        }
        row["tokens"] = unit["tokens"].clone();
        row["usedTokens"] = unit["usedTokens"].clone();
        row["vector"] = unit["vector"].clone();
        vectors.push(serde_json::from_value(row).map_err(|e| format!("向量化结果无效：{e}"))?);
    }
    Ok(super::nlp_vectors::CreateCollection {
        model,
        name,
        source,
        rows: vectors,
        revision: result["revision"]
            .as_str()
            .ok_or("推理结果缺少版本")?
            .into(),
        fingerprint: result["fingerprint"]
            .as_str()
            .ok_or("推理结果缺少指纹")?
            .into(),
        embedding_config: Some(result["modelSpec"].clone()),
    })
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingHubPreview {
    pub backend: String,
    pub repository: String,
    pub revision: String,
    pub architecture: String,
    pub dimensions: usize,
    pub max_tokens: usize,
    pub pooling: Option<String>,
    pub query_prefix: String,
    pub passage_prefix: String,
    pub weight_file: String,
    pub weight_bytes: Option<u64>,
    pub warnings: Vec<String>,
}

#[derive(Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingHubRequest {
    pub weight_file: Option<String>,
    pub repository: String,
    pub revision: String,
    pub source: String,
    pub max_tokens: usize,
    pub pooling: String,
    pub query_prefix: String,
    pub passage_prefix: String,
}

#[derive(Deserialize)]
struct Listing {
    sha: String,
    siblings: Vec<RemoteFile>,
}
#[derive(Deserialize)]
struct RemoteFile {
    rfilename: String,
    size: Option<u64>,
    lfs: Option<LfsFile>,
}
#[derive(Deserialize)]
struct LfsFile {
    size: Option<u64>,
    sha256: Option<String>,
}
impl RemoteFile {
    fn bytes(&self) -> Option<u64> {
        self.lfs.as_ref().and_then(|lfs| lfs.size).or(self.size)
    }
}
fn origin(source: &str) -> Result<&'static str, String> {
    match source {
        "huggingface" => Ok("https://huggingface.co"),
        "hf-mirror" => Ok("https://hf-mirror.com"),
        _ => Err("未知模型下载源".into()),
    }
}
fn revision(input: &str, pinned: bool) -> Result<String, String> {
    let value = input.trim();
    if pinned {
        if value.len() != 40 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("请先检查仓库并固定到具体提交版本，再下载模型".into());
        }
    } else if value.is_empty()
        || value.len() > 120
        || value
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._/".contains(&b))
    {
        return Err("版本需为分支、标签或 commit SHA，不得包含空格或路径跳转".into());
    }
    Ok(value.to_owned())
}
fn listing(bytes: &[u8]) -> Result<Listing, String> {
    let result: Listing =
        serde_json::from_slice(bytes).map_err(|e| format!("HF 仓库清单无效：{e}"))?;
    revision(&result.sha, true)?;
    if native::has_weights(&result) {
        return Ok(result);
    }
    for file in &FILES[..3] {
        if !result.siblings.iter().any(|entry| entry.rfilename == *file) {
            return Err(format!(
                "仓库缺少 {file}；需要可在本机运行的 ONNX Embedding 模型"
            ));
        }
    }
    if !result
        .siblings
        .iter()
        .any(|entry| WEIGHTS.contains(&entry.rfilename.as_str()))
    {
        return Err("仓库缺少 onnx/model_quantized.onnx 或 onnx/model_q8.onnx；仅有 PyTorch、Safetensors、GGUF 或其他精度权重的仓库不能直接用于当前实验".into());
    }
    Ok(result)
}
fn client() -> Result<reqwest::Client, String> {
    super::network_proxy::builder_for(&super::network_proxy::get_network_proxy()?)?
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| e.to_string())
}
/// 统一活动面板要的常驻运行时快照与停止入口。
pub(crate) fn native_runtime_status() -> Option<native::resident::ResidentStatus> {
    native::resident::status()
}
pub(crate) fn stop_native_runtime() -> Result<(), String> {
    native::resident::request_stop()
}

/// Hub 的进度同时喂给页面（IPC 通道）和统一任务面板：两处看到的是同一份字节数。
struct Progress {
    channel: crate::progress_channel::ProgressChannel<EmbeddingDownload>,
    activity: Option<std::sync::Arc<crate::activity::TransferHandle>>,
}
impl Progress {
    fn new(channel: Option<crate::progress_channel::HostChannel<EmbeddingDownload>>) -> Self {
        Self {
            channel: crate::progress_channel::ProgressChannel::new(channel),
            activity: None,
        }
    }
    fn with_activity(
        channel: Option<crate::progress_channel::HostChannel<EmbeddingDownload>>,
        activity: Option<std::sync::Arc<crate::activity::TransferHandle>>,
    ) -> Self {
        Self {
            activity,
            ..Self::new(channel)
        }
    }
    fn send(&mut self, value: &EmbeddingDownload, force: bool) {
        if let Some(activity) = &self.activity {
            activity.progress(
                value
                    .total
                    .filter(|total| *total > 0)
                    .map(|total| value.downloaded as f64 / total as f64),
            );
            // 每个文件开始时推一次文件名，避免把每个分块都塞进副标题。
            if force {
                activity.detail(value.file.clone());
            }
        }
        self.channel.send(value, force);
    }
}
async fn fetch(
    job: u64,
    client: &reqwest::Client,
    url: reqwest::Url,
    file: &str,
    limit: usize,
    progress: &mut Progress,
) -> Result<Vec<u8>, String> {
    active(job)?;
    progress.send(
        &EmbeddingDownload {
            job,
            file: file.into(),
            downloaded: 0,
            total: None,
        },
        true,
    );
    let mut response = cancellable(
        job,
        client.get(url).timeout(Duration::from_secs(600)).send(),
    )
    .await
    .map_err(|error| format!("{file} 下载失败，请检查下载源和应用网络代理：{error}"))?;
    if matches!(response.status().as_u16(), 401 | 403) {
        return Err(format!(
            "{file} 无法匿名访问；当前支持无需登录的公开模型仓库"
        ));
    }
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(format!("未找到 {file}，请检查仓库、版本和下载源是否可用"));
    }
    response = response
        .error_for_status()
        .map_err(|e| format!("{file}：{e}"))?;
    let total = response.content_length();
    if total.is_some_and(|size| size == 0 || size > limit as u64) {
        return Err(format!("{file} 为空或超过 {} MiB 限制", limit / 1048576));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = cancellable(job, response.chunk()).await? {
        active(job)?;
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(format!("{file} 超过 {} MiB 限制", limit / 1048576));
        }
        bytes.extend_from_slice(&chunk);
        progress.send(
            &EmbeddingDownload {
                job,
                file: file.into(),
                downloaded: bytes.len(),
                total,
            },
            false,
        );
    }
    active(job)?;
    if bytes.is_empty() || total.is_some_and(|size| size != bytes.len() as u64) {
        return Err(format!("{file} 下载为空或不完整"));
    }
    progress.send(
        &EmbeddingDownload {
            job,
            file: file.into(),
            downloaded: bytes.len(),
            total,
        },
        true,
    );
    Ok(bytes)
}
fn resolve_url(host: &str, repo: &str, commit: &str, file: &str) -> Result<reqwest::Url, String> {
    reqwest::Url::parse(&format!("{host}/{repo}/resolve/{commit}/{file}"))
        .map_err(|e| e.to_string())
}
async fn get_file(
    job: u64,
    client: &reqwest::Client,
    (host, repo, commit): (&str, &str, &str),
    entry: &RemoteFile,
    limit: usize,
    progress: &mut Progress,
) -> Result<Vec<u8>, String> {
    if entry
        .bytes()
        .is_some_and(|size| size == 0 || size > limit as u64)
    {
        return Err(format!(
            "{} 为空或超过 {} MiB 限制",
            entry.rfilename,
            limit / 1048576
        ));
    }
    let bytes = fetch(
        job,
        client,
        resolve_url(host, repo, commit, &entry.rfilename)?,
        &entry.rfilename,
        limit,
        progress,
    )
    .await?;
    if entry.bytes().is_some_and(|size| size != bytes.len() as u64) {
        return Err(format!("{} 的大小与仓库清单不一致", entry.rfilename));
    }
    if let Some(expected) = entry.lfs.as_ref().and_then(|lfs| lfs.sha256.as_deref()) {
        if expected.len() != 64
            || !expected
                .eq_ignore_ascii_case(&format!("{:x}", crate::hash::hexd(Sha256::digest(&bytes))))
        {
            return Err(format!("{} 的 SHA-256 与仓库清单不一致", entry.rfilename));
        }
    }
    Ok(bytes)
}
fn json(bytes: &[u8], name: &str) -> Result<Value, String> {
    serde_json::from_slice(bytes).map_err(|e| format!("{name} 无效：{e}"))
}
fn configuration(
    config: &Value,
    tokenizer: &Value,
    sentence: Option<&Value>,
    pooling: Option<&Value>,
    prompts: Option<&Value>,
) -> Result<(usize, usize, Option<String>, String, String), String> {
    let architecture = config["model_type"].as_str().unwrap_or("");
    if !matches!(architecture, "bert" | "xlm-roberta")
        || config.get("auto_map").is_some()
        || tokenizer.get("auto_map").is_some()
    {
        return Err(
            "当前本地运行时支持 BERT / XLM-R ONNX q8 模型，不支持该架构或仓库自定义代码".into(),
        );
    }
    let dimensions = config["hidden_size"]
        .as_u64()
        .filter(|v| (2..=4096).contains(v))
        .ok_or("模型 hidden_size 应为 2–4096")? as usize;
    let position_limit = config["max_position_embeddings"]
        .as_u64()
        .ok_or("模型缺少 max_position_embeddings")?;
    let mut max_tokens = position_limit
        .saturating_sub(if architecture == "xlm-roberta" { 2 } else { 0 })
        .min(8192);
    for value in [
        tokenizer.get("model_max_length"),
        sentence.and_then(|s| s.get("max_seq_length")),
    ]
    .into_iter()
    .flatten()
    {
        let limit = value
            .as_f64()
            .filter(|n| n.is_finite() && *n >= 8.0)
            .ok_or("模型序列长度配置无效")?;
        if limit < max_tokens as f64 {
            max_tokens = limit as u64;
        }
    }
    if max_tokens < 8 {
        return Err("模型可用 Token 长度不足 8".into());
    }
    let pooling = pooling
        .map(|value| {
            let modes: Vec<&str> = value
                .as_object()
                .ok_or("Pooling 配置需要 JSON 对象")?
                .iter()
                .filter(|(key, enabled)| {
                    key.starts_with("pooling_mode_") && enabled.as_bool() == Some(true)
                })
                .map(|(key, _)| key.as_str())
                .collect();
            match modes.as_slice() {
                ["pooling_mode_mean_tokens"] => Ok("mean".to_string()),
                ["pooling_mode_cls_token"] => Ok("cls".to_string()),
                _ => Err("仓库的 Pooling 配置不是单一 mean 或 cls，当前实验不支持".to_string()),
            }
        })
        .transpose()?;
    let prompt = |names: &[&str]| -> Result<String, String> {
        for name in names {
            if let Some(value) = prompts
                .and_then(|p| p.get("prompts"))
                .and_then(|p| p.get(*name))
            {
                let value = value.as_str().ok_or("模型任务前缀必须为字符串")?;
                if value.len() > 512 {
                    return Err("模型任务前缀超过 512 字节".into());
                }
                return Ok(value.into());
            }
        }
        Ok(String::new())
    };
    Ok((
        dimensions,
        max_tokens as usize,
        pooling,
        prompt(&["query"])?,
        prompt(&["passage", "document"])?,
    ))
}
fn check_modules(value: &Value) -> Result<(), String> {
    for module in value.as_array().ok_or("modules.json 需要数组")? {
        match module["type"].as_str() {
            Some("sentence_transformers.models.Transformer")
                if module["path"].as_str() == Some("") => {}
            Some("sentence_transformers.models.Pooling")
                if module["path"].as_str() == Some("1_Pooling") => {}
            Some("sentence_transformers.models.Normalize") => {}
            _ => {
                return Err(
                    "模型包含额外变换层、自定义模块或非标准子目录，当前运行时无法保持其向量语义"
                        .into(),
                )
            }
        }
    }
    Ok(())
}
struct Inspected {
    preview: EmbeddingHubPreview,
    listing: Listing,
    configs: registry::PackageFiles,
}
async fn inspect(
    job: u64,
    repository: &str,
    requested_revision: &str,
    source: &str,
    client: &reqwest::Client,
    progress: &mut Progress,
    selected: Option<&str>,
) -> Result<Inspected, String> {
    let repo = super::nlp::model_id(repository)?;
    let branch = revision(requested_revision, false)?;
    let host = origin(source)?;
    let mut url = reqwest::Url::parse(&format!("{host}/api/models/{repo}/revision/"))
        .map_err(|e| e.to_string())?;
    url.path_segments_mut()
        .map_err(|_| "模型 API 地址无效")?
        .pop_if_empty()
        .push(&branch);
    url.query_pairs_mut().append_pair("blobs", "true");
    let listing = listing(&fetch(job, client, url, "仓库清单", 4 * 1024 * 1024, progress).await?)?;
    if native::should_use(&listing, selected)? {
        return native::inspect(job, repo, listing, host, client, progress, selected).await;
    }
    let mut configs = Vec::new();
    for name in &FILES[..3] {
        let entry = listing
            .siblings
            .iter()
            .find(|entry| entry.rfilename == *name)
            .ok_or("模型文件清单已变化")?;
        configs.push((
            name.to_string(),
            get_file(
                job,
                client,
                (host, &repo, &listing.sha),
                entry,
                JSON_LIMIT,
                progress,
            )
            .await?,
        ));
    }
    let mut optional = std::collections::HashMap::new();
    for name in [
        "sentence_bert_config.json",
        "1_Pooling/config.json",
        "config_sentence_transformers.json",
        "modules.json",
    ] {
        if let Some(entry) = listing
            .siblings
            .iter()
            .find(|entry| entry.rfilename == name)
        {
            let bytes = get_file(
                job,
                client,
                (host, &repo, &listing.sha),
                entry,
                1024 * 1024,
                progress,
            )
            .await?;
            optional.insert(name, json(&bytes, name)?);
        }
    }
    if let Some(modules) = optional.get("modules.json") {
        check_modules(modules)?;
    }
    let config = json(&configs[0].1, "config.json")?;
    if !matches!(config["model_type"].as_str(), Some("bert" | "xlm-roberta")) {
        return native::inspect(job, repo, listing, host, client, progress, selected).await;
    }
    let (dimensions, max_tokens, pooling, query_prefix, passage_prefix) = configuration(
        &config,
        &json(&configs[2].1, "tokenizer_config.json")?,
        optional.get("sentence_bert_config.json"),
        optional.get("1_Pooling/config.json"),
        optional.get("config_sentence_transformers.json"),
    )?;
    let weight = WEIGHTS
        .iter()
        .find_map(|name| {
            listing
                .siblings
                .iter()
                .find(|entry| entry.rfilename == *name)
        })
        .ok_or("缺少 ONNX q8 权重")?;
    if weight
        .bytes()
        .is_some_and(|size| size == 0 || size > LOCAL_MAX_BYTES)
    {
        return Err("ONNX 权重为空或超过 512 MiB 限制".into());
    }
    let mut warnings = Vec::new();
    if pooling.is_none() {
        warnings.push("仓库未提供可识别的 Pooling 配置，请按模型卡选择 mean 或 cls。".into());
    }
    if query_prefix.is_empty() && passage_prefix.is_empty() {
        warnings
            .push("未识别到任务前缀；需要指令前缀的模型请按模型卡填写，留空表示不添加。".into());
    }
    let preview = EmbeddingHubPreview {
        backend: "wasm".into(),
        repository: repo,
        revision: listing.sha.clone(),
        architecture: config["model_type"].as_str().unwrap_or_default().into(),
        dimensions,
        max_tokens,
        pooling,
        query_prefix,
        passage_prefix,
        weight_file: weight.rfilename.clone(),
        weight_bytes: weight.bytes(),
        warnings,
    };
    Ok(Inspected {
        preview,
        listing,
        configs,
    })
}

#[tauri::command]
pub async fn nlp_embedding_hub_inspect(
    job: u64,
    repository: String,
    revision: String,
    source: String,
    weight_file: Option<String>,
    on_progress: tauri::ipc::Channel<EmbeddingDownload>,
) -> Result<EmbeddingHubPreview, crate::error::AppError> {
    nlp_embedding_hub_inspect_cmd_inner(job, repository, revision, source, weight_file, on_progress)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn nlp_embedding_hub_inspect_cmd_inner(
    job: u64,
    repository: String,
    revision: String,
    source: String,
    weight_file: Option<String>,
    on_progress: tauri::ipc::Channel<EmbeddingDownload>,
) -> Result<EmbeddingHubPreview, String> {
    let activity = begin_hub_activity(job, "Embedding 仓库检查", &repository);
    let mut progress = Progress::with_activity(Some(on_progress), Some(activity.clone()));
    let result = async {
        Ok(inspect(
            job,
            &repository,
            &revision,
            &source,
            &client()?,
            &mut progress,
            weight_file.as_deref(),
        )
        .await?
        .preview)
    }
    .await;
    finish_hub_activity(activity, job, &result);
    result
}

#[tauri::command]
pub async fn nlp_embedding_hub_download(
    cache: tauri::State<'_, EmbeddingVerifiedCache>,
    job: u64,
    request: EmbeddingHubRequest,
    on_progress: tauri::ipc::Channel<EmbeddingDownload>,
) -> Result<ModelCache, crate::error::AppError> {
    nlp_embedding_hub_download_cmd_inner(cache.inner().clone(), job, request, on_progress)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn nlp_embedding_hub_download_cmd_inner(
    cache: EmbeddingVerifiedCache,
    job: u64,
    request: EmbeddingHubRequest,
    on_progress: tauri::ipc::Channel<EmbeddingDownload>,
) -> Result<ModelCache, String> {
    let activity = begin_hub_activity(job, "Embedding 模型下载", &request.repository);
    let result = download(
        cache,
        job,
        request,
        Some(on_progress),
        Some(activity.clone()),
    )
    .await;
    finish_hub_activity(activity, job, &result);
    result
}
/// 取消与页面同一个 epoch：面板点取消等于调用 nlp_embedding_cancel(job)。
fn begin_hub_activity(
    job: u64,
    title: &str,
    detail: &str,
) -> std::sync::Arc<crate::activity::TransferHandle> {
    let activity = std::sync::Arc::new(crate::activity::begin_transfer(
        title,
        Some(std::sync::Arc::new(move || {
            // 与页面按钮走同一条路径，避免两套取消语义。
            crate::commands::nlp_embedding_cancel(job);
        })),
    ));
    activity.detail(detail.to_string());
    activity
}
fn finish_hub_activity<T>(
    activity: std::sync::Arc<crate::activity::TransferHandle>,
    job: u64,
    result: &Result<T, String>,
) {
    let cancelled = super::nlp_embedding::active(job).is_err();
    if let Ok(activity) = std::sync::Arc::try_unwrap(activity) {
        match (result, cancelled) {
            (Ok(_), _) => activity.finish(Ok(())),
            (Err(_), true) => activity.finish(Err(crate::task_manager::TaskError::cancelled())),
            (Err(error), false) => {
                activity.finish(Err(crate::task_manager::TaskError::failed(error)))
            }
        }
    }
}
pub(super) async fn download(
    cache: EmbeddingVerifiedCache,
    job: u64,
    request: EmbeddingHubRequest,
    channel: Option<crate::progress_channel::HostChannel<EmbeddingDownload>>,
    activity: Option<std::sync::Arc<crate::activity::TransferHandle>>,
) -> Result<ModelCache, String> {
    active(job)?;
    revision(&request.revision, true)?;
    if !["mean", "cls", "last"].contains(&request.pooling.as_str())
        || !(8..=8192).contains(&request.max_tokens)
        || request.query_prefix.len() > 512
        || request.passage_prefix.len() > 512
    {
        return Err("Pooling、Token 长度或任务前缀无效".into());
    }
    let lock = super::nlp::DOWNLOAD.lock();
    tokio::pin!(lock);
    let _guard = loop {
        active(job)?;
        tokio::select! { guard = &mut lock => break guard, _ = tokio::time::sleep(Duration::from_millis(100)) => {} }
    };
    let client = client()?;
    let mut progress = Progress::with_activity(channel, activity);
    let inspected = inspect(
        job,
        &request.repository,
        &request.revision,
        &request.source,
        &client,
        &mut progress,
        request.weight_file.as_deref(),
    )
    .await?;
    if inspected.preview.backend != "wasm" {
        return native::download(cache, job, request, inspected, &client, &mut progress).await;
    }
    let preview = inspected.preview;
    if preview.revision != request.revision || request.max_tokens > preview.max_tokens {
        return Err("仓库提交或 Token 长度与检查结果不一致，请重新检查仓库".into());
    }
    let manifest = ImportManifest {
        schema_version: 1,
        label: preview.repository.clone(),
        dimensions: preview.dimensions,
        max_tokens: request.max_tokens,
        pooling: request.pooling,
        query_prefix: request.query_prefix,
        passage_prefix: request.passage_prefix,
        hub: Some(HubOrigin {
            repository: preview.repository.clone(),
            revision: preview.revision.clone(),
            weight_file: preview.weight_file.clone(),
        }),
    };
    let weight = inspected
        .listing
        .siblings
        .iter()
        .find(|entry| entry.rfilename == preview.weight_file)
        .ok_or("缺少 ONNX 权重")?;
    let mut files = inspected.configs;
    // Validate tokenizer/configuration before transferring the large weight file.
    files.push((FILES[3].into(), vec![0]));
    let (_, mut files) = registry::validate_package_files(manifest.clone(), files)?;
    files[3].1 = get_file(
        job,
        &client,
        (
            origin(&request.source)?,
            &preview.repository,
            &preview.revision,
        ),
        weight,
        LOCAL_MAX_BYTES as usize,
        &mut progress,
    )
    .await?;
    active(job)?;
    crate::blocking::run(move || {
        active(job)?;
        let (spec, files) = registry::validate_package_files(manifest, files)?;
        registry::register_package(&cache, spec, files, || active(job))
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::super::nlp_embedding::{nlp_embedding_begin, nlp_embedding_cancel, TEST_EPOCH};
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn native_collection_preserves_metadata_and_rejects_misaligned_output() {
        let rows = vec![
            json!({"line":3,"text":"原文","label":"分类","id":"row-1","documentId":"doc-1","metadata":{"category":"x"}}),
        ];
        let result = json!({"revision":"rev","fingerprint":"fp","modelSpec":{"id":"model"},"units":[{"index":2,"text":"原文","tokens":4,"usedTokens":3,"vector":[0.6,0.8]}]});
        let input = collection_input(
            "model".into(),
            "name".into(),
            "source".into(),
            rows.clone(),
            &result,
        )
        .unwrap();
        assert_eq!(input.rows[0].line, 3);
        assert_eq!(input.rows[0].document_id.as_deref(), Some("doc-1"));
        assert_eq!(input.rows[0].metadata["category"], "x");
        assert_eq!(input.rows[0].used_tokens, 3);
        assert_eq!(input.fingerprint, "fp");
        let mut wrong = result.clone();
        wrong["units"][0]["index"] = json!(1);
        assert!(
            collection_input("model".into(), "n".into(), "s".into(), rows.clone(), &wrong).is_err()
        );
        wrong["units"] = json!([]);
        assert!(collection_input("model".into(), "n".into(), "s".into(), rows, &wrong).is_err());
    }

    #[test]
    fn identifies_repositories_and_pins_downloads_to_commits() {
        assert_eq!(
            super::super::nlp::model_id(" https://huggingface.co/team/embedding ").unwrap(),
            "team/embedding"
        );
        assert!(super::super::nlp::model_id("https://example.com/team/embedding").is_err());
        assert!(super::super::nlp::model_id("team/model/../../private").is_err());
        assert_eq!(revision("refs/pr/12", false).unwrap(), "refs/pr/12");
        for invalid in ["", "../main", "a/../b", "a//b", "main?x=y", "main#x"] {
            assert!(revision(invalid, false).is_err());
        }
        assert!(revision("main", true).is_err());
        assert!(revision(&"a".repeat(40), true).is_ok());
        assert!(origin("https://example.com").is_err());
    }

    #[test]
    fn accepts_native_weights_and_rejects_unpinned_repositories() {
        let mut value =
            json!({"sha":"a".repeat(40), "siblings": FILES.map(|file| json!({"rfilename":file}))});
        assert!(listing(&serde_json::to_vec(&value).unwrap()).is_ok());
        value["siblings"][3]["rfilename"] = json!("onnx/model_q8.onnx");
        assert!(listing(&serde_json::to_vec(&value).unwrap()).is_ok());
        value["siblings"][3]["rfilename"] = json!("model.safetensors");
        assert!(listing(&serde_json::to_vec(&value).unwrap()).is_ok());
        value["sha"] = json!("main");
        assert!(listing(&serde_json::to_vec(&value).unwrap()).is_err());
    }

    #[test]
    fn derives_dimensions_limits_pooling_and_preserves_prefix_whitespace() {
        let config = json!({"model_type":"bert","hidden_size":384,"max_position_embeddings":512});
        let tokenizer = json!({"model_max_length":256});
        let sentence = json!({"max_seq_length":128});
        let pool = json!({"pooling_mode_mean_tokens":true,"pooling_mode_cls_token":false});
        let prompts = json!({"prompts":{"query":"query: ","document":"passage: "}});
        let result = configuration(
            &config,
            &tokenizer,
            Some(&sentence),
            Some(&pool),
            Some(&prompts),
        )
        .unwrap();
        assert_eq!(
            result,
            (
                384,
                128,
                Some("mean".into()),
                "query: ".into(),
                "passage: ".into()
            )
        );
        let roberta =
            json!({"model_type":"xlm-roberta","hidden_size":768,"max_position_embeddings":514});
        let result = configuration(
            &roberta,
            &json!({"model_max_length":1e30}),
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(result.1, 512);
        assert_eq!(result.2, None);
    }

    #[test]
    fn rejects_incompatible_architectures_pooling_and_extra_sentence_transformer_layers() {
        let config = json!({"model_type":"bert","hidden_size":384,"max_position_embeddings":512});
        let pool = json!({"pooling_mode_mean_tokens":true,"pooling_mode_cls_token":true});
        assert!(configuration(&config, &json!({}), None, Some(&pool), None).is_err());
        assert!(configuration(&config, &json!({"auto_map":{}}), None, None, None).is_err());
        assert!(
            configuration(&json!({"model_type":"qwen3"}), &json!({}), None, None, None).is_err()
        );
        assert!(configuration(&config, &json!({"model_max_length":0}), None, None, None).is_err());
        assert!(check_modules(
            &json!([{"type":"sentence_transformers.models.Dense","path":"2_Dense"}])
        )
        .is_err());
        assert!(check_modules(&json!([{"type":"sentence_transformers.models.Transformer","path":""},{"type":"sentence_transformers.models.Pooling","path":"1_Pooling"},{"type":"sentence_transformers.models.Normalize","path":"2_Normalize"}])).is_ok());
    }

    async fn server(response: Vec<u8>) -> (String, tokio::task::JoinHandle<String>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let size = stream.read(&mut request).await.unwrap();
            let _ = stream.write_all(&response).await;
            String::from_utf8_lossy(&request[..size]).into_owned()
        });
        (format!("http://{addr}"), task)
    }

    #[tokio::test]
    async fn downloads_exact_pinned_paths_and_verifies_size_and_sha256() {
        let _guard = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let body = b"model bytes";
        let mut response = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        response.extend(body);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let entry = RemoteFile {
            rfilename: FILES[3].into(),
            size: None,
            lfs: Some(LfsFile {
                size: Some(body.len() as u64),
                sha256: Some(format!("{:x}", crate::hash::hexd(Sha256::digest(body)))),
            }),
        };
        let (host, server_task) = server(response.clone()).await;
        assert_eq!(
            get_file(
                job,
                &client,
                (&host, "team/model", &"a".repeat(40)),
                &entry,
                1024,
                &mut Progress::new(None)
            )
            .await
            .unwrap(),
            body
        );
        assert!(server_task.await.unwrap().starts_with(&format!(
            "GET /team/model/resolve/{}/onnx/model_quantized.onnx ",
            "a".repeat(40)
        )));
        let (host, server) = server(response).await;
        let corrupt = RemoteFile {
            lfs: Some(LfsFile {
                size: Some(body.len() as u64),
                sha256: Some("0".repeat(64)),
            }),
            ..entry
        };
        assert!(get_file(
            job,
            &client,
            (&host, "team/model", &"a".repeat(40)),
            &corrupt,
            1024,
            &mut Progress::new(None)
        )
        .await
        .unwrap_err()
        .contains("SHA-256"));
        server.await.unwrap();
        nlp_embedding_cancel(job);
    }

    #[tokio::test]
    async fn rejects_http_errors_and_bounds_chunked_transfers() {
        let _guard = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        for (response,message) in [
            ("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n","匿名"),
            ("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n8\r\n12345678\r\n0\r\n\r\n","超过"),
        ] {
            let (host, server) = server(response.as_bytes().to_vec()).await;
            let error = fetch(job,&client,reqwest::Url::parse(&host).unwrap(),"weights",4,&mut Progress::new(None)).await.unwrap_err();
            assert!(error.contains(message),"{error}");
            server.await.unwrap();
        }
        nlp_embedding_cancel(job);
        assert!(fetch(
            job,
            &client,
            reqwest::Url::parse("http://127.0.0.1:1").unwrap(),
            "weights",
            4,
            &mut Progress::new(None)
        )
        .await
        .unwrap_err()
        .contains("取消"));
    }

    #[tokio::test]
    #[ignore = "Live HF metadata inspection; requires network access, never downloads weights or registers a model"]
    async fn live_public_hub_metadata() {
        let _guard = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let source = std::env::var("LML_TEST_HF_SOURCE").unwrap_or_else(|_| "huggingface".into());
        let result = inspect(
            job,
            "Xenova/bge-small-zh-v1.5",
            "main",
            &source,
            &client().unwrap(),
            &mut Progress::new(None),
            None,
        )
        .await;
        nlp_embedding_cancel(job);
        let inspected = result.unwrap();
        assert_eq!(inspected.preview.architecture, "bert");
        assert_eq!(inspected.preview.dimensions, 512);
        assert_eq!(inspected.preview.revision.len(), 40);
        println!(
            "{} @ {}: {} dimensions, {:?} pooling, {:?} weight bytes",
            inspected.preview.repository,
            inspected.preview.revision,
            inspected.preview.dimensions,
            inspected.preview.pooling,
            inspected.preview.weight_bytes
        );
    }

    #[tokio::test]
    #[ignore = "Live native HF metadata; requires network, never downloads weights or registers a model"]
    async fn live_native_hub_metadata() {
        let _guard = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let source = std::env::var("LML_TEST_HF_SOURCE").unwrap_or_else(|_| "huggingface".into());
        let result = inspect(
            job,
            "sentence-transformers/all-MiniLM-L6-v2",
            "main",
            &source,
            &client().unwrap(),
            &mut Progress::new(None),
            Some("model.safetensors"),
        )
        .await;
        nlp_embedding_cancel(job);
        let preview = result.unwrap().preview;
        assert_eq!(preview.backend, "safetensors");
        assert_eq!(preview.dimensions, 384);
        assert_eq!(preview.max_tokens, 256);
        println!(
            "{} @ {}: {} dimensions, {} tokens, {}",
            preview.repository,
            preview.revision,
            preview.dimensions,
            preview.max_tokens,
            preview.backend
        );
    }
}

#[tauri::command]
pub async fn nlp_embedding_native_release(session: String) -> Result<(), crate::error::AppError> {
    nlp_embedding_native_release_cmd_inner(session)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn nlp_embedding_native_release_cmd_inner(session: String) -> Result<(), String> {
    crate::blocking::run(move || native::resident::release(&session)).await?
}

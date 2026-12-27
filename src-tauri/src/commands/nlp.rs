use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokenizers::Tokenizer;

const MAX_FILE: usize = 64 * 1024 * 1024;
type Loaded = HashMap<String, Arc<Tokenizer>>;
#[derive(Clone, Default)]
pub struct LoadedTokenizers(Arc<Mutex<Loaded>>);
pub(super) static DOWNLOAD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static PROGRESS: Mutex<Option<DownloadProgress>> = Mutex::new(None);
static TOKENIZER_OPERATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static PROGRESS_CHANNEL: Mutex<Option<crate::progress_channel::ProgressChannel<DownloadProgress>>> =
    Mutex::new(None);
/// 分词器加载没有自己的取消机制，取消就在这里停下：分块下载、uv 转换与等待缓存锁都会看它。
pub(super) static TOKENIZER_CANCEL: AtomicBool = AtomicBool::new(false);
pub(super) fn tokenizer_cancelled() -> bool {
    TOKENIZER_CANCEL.load(Ordering::Acquire)
}
/// 活动层那一份把手，进度与取消都从这条链路分发给面板。
static TOKENIZER_ACTIVITY: Mutex<Option<Arc<crate::activity::TransferHandle>>> = Mutex::new(None);
/// 最近一次推给面板的阶段文字，用来避免同一阶段反复通知。
static ACTIVITY_DETAIL: Mutex<String> = Mutex::new(String::new());

fn publish_progress(force: bool) {
    let snapshot = PROGRESS.lock().ok().and_then(|state| state.clone());
    let Some(snapshot) = snapshot else {
        return;
    };
    {
        if let Ok(mut channel) = PROGRESS_CHANNEL.lock() {
            if let Some(channel) = channel.as_mut() {
                channel.send(&snapshot, force);
            }
        }
    }
    // 面板里的那一行跟页面用同一份进度：拿得到总字节就按比例，拿不到就只更新阶段文字。
    let activity = TOKENIZER_ACTIVITY
        .lock()
        .ok()
        .and_then(|handle| handle.clone());
    if let Some(activity) = activity {
        activity.progress(
            snapshot
                .total
                .filter(|total| *total > 0)
                .map(|total| snapshot.downloaded as f64 / total as f64),
        );
        let text = if snapshot.detail.is_empty() {
            snapshot.phase.clone()
        } else {
            format!("{} · {}", snapshot.phase, snapshot.detail)
        };
        // 阶段文字只在变化时推：每个分块都发一次会让面板每秒重建上百次列表。
        let changed = ACTIVITY_DETAIL
            .lock()
            .map(|mut last| {
                if *last == text {
                    false
                } else {
                    *last = text.clone();
                    true
                }
            })
            .unwrap_or(true);
        if changed {
            activity.detail(text);
        }
    }
}

#[derive(Clone, Serialize, specta::Type)]
pub struct DownloadProgress {
    model: String,
    source: String,
    phase: String,
    downloaded: usize,
    total: Option<u64>,
    detail: String,
}

pub(super) fn detail(phase: &str, message: &str) {
    if let Ok(mut state) = PROGRESS.lock() {
        if let Some(state) = state.as_mut() {
            state.phase = phase.into();
            state.detail = message.into();
            state.downloaded = 0;
            state.total = None;
        }
    }
    publish_progress(true);
}

fn progress(phase: &str, downloaded: usize, total: Option<u64>) {
    if let Ok(mut state) = PROGRESS.lock() {
        if let Some(state) = state.as_mut() {
            if !(state.phase == "inspecting" && phase == "downloading") {
                state.phase = phase.into();
            }
            state.downloaded = downloaded;
            state.total = total;
        }
    }
    publish_progress(false);
}

#[tauri::command]
pub fn nlp_download_progress() -> Result<Option<DownloadProgress>, crate::error::AppError> {
    nlp_download_progress_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn nlp_download_progress_cmd_inner() -> Result<Option<DownloadProgress>, String> {
    Ok(PROGRESS.lock().map_err(|e| e.to_string())?.clone())
}

fn source_origin(source: &str) -> Result<String, String> {
    let host = match source {
        "huggingface" => "huggingface.co",
        "hf-mirror" => "hf-mirror.com",
        _ => return Err("未知下载源".into()),
    };
    Ok(format!("https://{host}"))
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct TokenizerInfo {
    model: String,
    algorithm: String,
    vocab_size: usize,
    bytes: usize,
    #[serde(default)]
    repository: Option<super::nlp_repository::RepositoryInfo>,
}

// Strict identifiers keep URL construction and Windows cache paths unambiguous.
pub(super) fn model_id(input: &str) -> Result<String, String> {
    let input = input.trim();
    let id = if input.starts_with("https://") {
        let url = reqwest::Url::parse(input).map_err(|_| "无效的模型链接")?;
        if !matches!(url.host_str(), Some("huggingface.co" | "hf-mirror.com"))
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("仅支持 Hugging Face 或 hf-mirror 的模型主页链接".into());
        }
        url.path().trim_matches('/').to_owned()
    } else {
        input.to_owned()
    };
    let parts: Vec<_> = id.split('/').collect();
    if parts.len() != 2
        || parts.iter().any(|part| {
            part.is_empty()
                || part.len() > 96
                || part.starts_with('.')
                || part.ends_with('.')
                || !part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        })
    {
        return Err("请输入 user/model 或模型主页链接（不含 tree/blob 路径）".into());
    }
    Ok(id)
}

pub(super) fn cache_file(id: &str) -> Result<std::path::PathBuf, String> {
    // Hashing avoids case collisions, Windows reserved names and long paths.
    let key = format!("{:x}", crate::hash::hexd(Sha256::digest(id.as_bytes())));
    Ok(super::nlp_cache::cache_root()?
        .join(key)
        .join("tokenizer.json"))
}

pub(super) fn parse(id: &str, bytes: &[u8]) -> Result<(TokenizerInfo, Tokenizer), String> {
    let value: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|e| format!("无效的 tokenizer.json：{e}"))?;
    let mut tokenizer =
        Tokenizer::from_bytes(bytes).map_err(|e| format!("不支持的 tokenizer.json：{e}"))?;
    tokenizer.with_truncation(None).map_err(|e| e.to_string())?;
    tokenizer.with_padding(None);
    let info = TokenizerInfo {
        model: id.to_owned(),
        algorithm: value["model"]["type"]
            .as_str()
            .unwrap_or("Unknown")
            .to_owned(),
        vocab_size: tokenizer.get_vocab_size(true),
        bytes: bytes.len(),
        repository: None,
    };
    Ok((info, tokenizer))
}

fn remember(loaded: &LoadedTokenizers, id: String, tokenizer: Tokenizer) -> Result<(), String> {
    let mut loaded = loaded.0.lock().map_err(|e| e.to_string())?;
    if loaded.len() >= 4 {
        loaded.clear();
    }
    loaded.insert(id, Arc::new(tokenizer));
    Ok(())
}

#[tauri::command]
pub async fn nlp_load_tokenizer(
    loaded: tauri::State<'_, LoadedTokenizers>,
    model: String,
    source: String,
    on_progress: tauri::ipc::Channel<DownloadProgress>,
) -> Result<TokenizerInfo, crate::error::AppError> {
    nlp_load_tokenizer_cmd_inner(loaded.inner().clone(), model, source, on_progress)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn nlp_load_tokenizer_cmd_inner(
    loaded: LoadedTokenizers,
    model: String,
    source: String,
    on_progress: tauri::ipc::Channel<DownloadProgress>,
) -> Result<TokenizerInfo, String> {
    let _operation = TOKENIZER_OPERATION
        .try_lock()
        .map_err(|_| "已有 Tokenizer 正在后台加载，请等待完成")?;
    let id = model_id(&model)?;
    let origin = source_origin(&source)?;
    {
        let mut state = PROGRESS.lock().map_err(|e| e.to_string())?;
        if state
            .as_ref()
            .is_some_and(|p| !matches!(p.phase.as_str(), "complete" | "failed"))
        {
            return Err("已有 Tokenizer 正在后台加载，请等待完成".into());
        }
        *state = Some(DownloadProgress {
            model: id.clone(),
            source,
            phase: "waiting".into(),
            downloaded: 0,
            total: None,
            detail: String::new(),
        });
    }
    *PROGRESS_CHANNEL.lock().map_err(|e| e.to_string())? = Some(
        crate::progress_channel::ProgressChannel::new(Some(on_progress)),
    );
    TOKENIZER_CANCEL.store(false, Ordering::Release);
    if let Ok(mut last) = ACTIVITY_DETAIL.lock() {
        last.clear();
    }
    let activity = Arc::new(crate::activity::begin_transfer(
        "分词器加载",
        Some(Arc::new(|| TOKENIZER_CANCEL.store(true, Ordering::Release))),
    ));
    *TOKENIZER_ACTIVITY.lock().map_err(|e| e.to_string())? = Some(activity.clone());
    publish_progress(true);
    let result = load_tokenizer_file(&loaded, id, origin).await;
    let cancelled = tokenizer_cancelled();
    if let Ok(mut state) = PROGRESS.lock() {
        if let Some(state) = state.as_mut() {
            state.phase = if result.is_ok() { "complete" } else { "failed" }.into();
        }
    }
    publish_progress(true);
    if let Ok(mut channel) = PROGRESS_CHANNEL.lock() {
        *channel = None;
    }
    if let Ok(mut handle) = TOKENIZER_ACTIVITY.lock() {
        *handle = None;
    }
    if let Ok(activity) = Arc::try_unwrap(activity) {
        match (&result, cancelled) {
            (Ok(_), _) => activity.finish(Ok(())),
            (Err(_), true) => activity.finish(Err(crate::task_manager::TaskError::cancelled())),
            (Err(error), false) => {
                activity.finish(Err(crate::task_manager::TaskError::failed(error)))
            }
        }
    }
    result
}

/// 页面与任务面板共用的取消入口：只有真有一次加载在跑时才置位。
#[tauri::command]
pub fn nlp_cancel_tokenizer() -> bool {
    let running = PROGRESS
        .lock()
        .ok()
        .and_then(|state| state.clone())
        .is_some_and(|progress| !matches!(progress.phase.as_str(), "complete" | "failed"));
    if running {
        TOKENIZER_CANCEL.store(true, Ordering::Release);
    }
    running
}

fn download_error(error: reqwest::Error) -> String {
    let hint = if error.is_timeout() {
        "连接或读取超时，请检查网络、DNS 和代理连接。"
    } else if error.is_connect() {
        "无法建立 HTTPS 连接，请检查 DNS、代理或网络拦截。"
    } else {
        "请求或传输失败，请检查网络后重试。"
    };
    let mut details = vec![error.to_string()];
    let mut cause = std::error::Error::source(&error);
    while let Some(current) = cause {
        let message = current.to_string();
        if details.last() != Some(&message) {
            details.push(message);
        }
        cause = current.source();
    }
    format!("Tokenizer 下载失败：{hint} 详情：{}", details.join(" → "))
}

#[cfg(test)]
async fn download_bytes(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(600))
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| e.to_string())?;
    fetch_bytes(&client, url).await
}

pub(super) async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let mut response = client.get(url).send().await.map_err(download_error)?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        let code = response
            .headers()
            .get("x-error-code")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let reason = match code {
            "EntryNotFound" => "仓库清单中的文件在此下载源不存在，请检查镜像同步状态。",
            "RevisionNotFound" => "仓库中不存在 main 分支。当前下载固定使用 main 分支。",
            "RepoNotFound" => "仓库不存在或当前无权访问，请检查模型 ID 和公开访问权限。",
            _ => "未找到请求的仓库、版本或文件；若官方存在而镜像不存在，请切换官方源。",
        };
        return Err(format!(
            "下载资源不存在（HTTP 404）：{reason} 请求地址：{url}"
        ));
    }
    if !response.status().is_success() {
        return Err(format!(
            "请求失败（HTTP {}）。请检查仓库权限和下载源。请求地址：{url}",
            response.status()
        ));
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_FILE as u64)
    {
        return Err("Tokenizer 文件超过 64 MiB 限制".into());
    }
    let mut bytes = Vec::new();
    let total = response.content_length();
    progress("downloading", 0, total);
    loop {
        if tokenizer_cancelled() {
            return Err("已取消分词器加载".into());
        }
        let chunk = response.chunk().await.map_err(download_error)?;
        let Some(chunk) = chunk else {
            break;
        };
        if bytes.len() + chunk.len() > MAX_FILE {
            return Err("Tokenizer 文件超过 64 MiB 限制".into());
        }
        bytes.extend_from_slice(&chunk);
        progress("downloading", bytes.len(), total);
    }
    if total.is_some_and(|expected| expected != bytes.len() as u64) {
        return Err("下载文件不完整，请重试".into());
    }
    Ok(bytes)
}

async fn load_tokenizer_file(
    loaded: &LoadedTokenizers,
    id: String,
    origin: String,
) -> Result<TokenizerInfo, String> {
    // 等缓存锁时也要能被取消：embedding 下载可能已经占着这把锁很久。
    let lock = DOWNLOAD.lock();
    tokio::pin!(lock);
    let _guard = loop {
        if tokenizer_cancelled() {
            return Err("已取消分词器加载".into());
        }
        tokio::select! {
            guard = &mut lock => break guard,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    };
    let path = cache_file(&id)?;
    progress("connecting", 0, None);
    let mut repository = None;
    let bytes = if path.exists() {
        if let Ok(bytes) = std::fs::read(path.with_file_name("info.json")) {
            if let Ok(info) = serde_json::from_slice::<TokenizerInfo>(&bytes) {
                repository = info.repository;
            }
        }
        std::fs::read(&path).map_err(|e| e.to_string())?
    } else {
        let proxy = super::network_proxy::get_network_proxy()?;
        let client = super::network_proxy::builder_for(&proxy)?
            .timeout(Duration::from_secs(600))
            .connect_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::limited(10))
            .build()
            .map_err(|e| e.to_string())?;
        let stage = super::nlp_cache::cache_root()?
            .join(format!(".staging-{:032x}", rand::random::<u128>()));
        std::fs::create_dir_all(&stage).map_err(|e| e.to_string())?;
        let result = super::nlp_repository::load(&id, &origin, &client, &stage, &proxy).await;
        // Only this freshly created staging directory is removed, never an existing cache.
        let _ = std::fs::remove_dir_all(&stage);
        let (bytes, info) = result?;
        repository = Some(info);
        bytes
    };
    progress("validating", bytes.len(), Some(bytes.len() as u64));
    let parse_id = id.clone();
    let (mut info, tokenizer, bytes) = crate::blocking::run(move || {
        parse(&parse_id, &bytes).map(|(info, tokenizer)| (info, tokenizer, bytes))
    })
    .await??;
    info.repository = repository;

    let write_path = path.clone();
    let write_bytes = if !path.exists() {
        progress("saving", bytes.len(), Some(bytes.len() as u64));
        Some(bytes)
    } else {
        None
    };
    let info_bytes = serde_json::to_vec(&info).map_err(|e| e.to_string())?;
    crate::blocking::run(move || -> Result<(), String> {
        let dir = write_path.parent().ok_or("无效缓存目录")?;
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        if let Some(bytes) = write_bytes {
            crate::atomic_file::write(&write_path, &bytes)?;
        }
        crate::atomic_file::write(&write_path.with_file_name("info.json"), &info_bytes)?;
        Ok(())
    })
    .await??;
    remember(loaded, id, tokenizer)?;
    Ok(info)
}

#[tauri::command]
pub fn nlp_list_tokenizers() -> Result<Vec<TokenizerInfo>, crate::error::AppError> {
    nlp_list_tokenizers_cmd_inner().map_err(crate::error::AppError::Io)
}
fn nlp_list_tokenizers_cmd_inner() -> Result<Vec<TokenizerInfo>, String> {
    let dir = super::nlp_cache::cache_root()?;
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut result = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if !path.join("tokenizer.json").is_file() {
            continue;
        }
        if let Ok(bytes) = std::fs::read(path.join("info.json")) {
            if let Ok(info) = serde_json::from_slice::<TokenizerInfo>(&bytes) {
                result.push(info);
            }
        }
    }
    result.sort_by(|a, b| a.model.cmp(&b.model));
    Ok(result)
}

#[derive(Serialize, specta::Type)]
pub struct TokenPiece {
    id: u32,
    token: String,
    start: usize,
    end: usize,
    special: bool,
}
#[derive(Serialize, specta::Type)]
pub struct TokenResult {
    tokens: Vec<TokenPiece>,
    decoded: String,
}

fn encode(tokenizer: &Tokenizer, text: &str, special: bool) -> Result<TokenResult, String> {
    let encoding = tokenizer.encode(text, special).map_err(|e| e.to_string())?;
    // Rust offsets are UTF-8 bytes; the UI slices UTF-16 strings. Byte fragments
    // may share a character span, so expand to character boundaries explicitly.
    let mut starts = vec![0; text.len() + 1];
    let mut ends = vec![0; text.len() + 1];
    let mut utf16 = 0;
    for (byte, ch) in text.char_indices() {
        for i in byte..byte + ch.len_utf8() {
            starts[i] = utf16;
            ends[i] = utf16 + ch.len_utf16();
        }
        ends[byte] = utf16;
        utf16 += ch.len_utf16();
    }
    starts[text.len()] = utf16;
    ends[text.len()] = utf16;
    let tokens = encoding
        .get_ids()
        .iter()
        .enumerate()
        .map(|(i, &id)| {
            let (start, end) = encoding.get_offsets()[i];
            TokenPiece {
                id,
                token: encoding.get_tokens()[i].clone(),
                start: starts[start.min(text.len())],
                end: ends[end.min(text.len())],
                special: encoding.get_special_tokens_mask()[i] == 1,
            }
        })
        .collect();
    let decoded = tokenizer
        .decode(encoding.get_ids(), false)
        .map_err(|e| e.to_string())?;
    Ok(TokenResult { tokens, decoded })
}

#[tauri::command]
pub async fn nlp_encode(
    loaded: tauri::State<'_, LoadedTokenizers>,
    model: String,
    text: String,
    special: bool,
) -> Result<TokenResult, crate::error::AppError> {
    nlp_encode_cmd_inner(loaded.inner().clone(), model, text, special)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn nlp_encode_cmd_inner(
    loaded: LoadedTokenizers,
    model: String,
    text: String,
    special: bool,
) -> Result<TokenResult, String> {
    if text.len() > 64 * 1024 {
        return Err("输入超过 64 KiB，请缩短文本".into());
    }
    let id = model_id(&model)?;
    crate::blocking::run(move || {
        let tokenizer = loaded
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .get(&id)
            .cloned();
        let tokenizer = match tokenizer {
            Some(tokenizer) => tokenizer,
            None => {
                let bytes =
                    std::fs::read(cache_file(&id)?).map_err(|_| "请先下载并加载 Tokenizer")?;
                let (_, tokenizer) = parse(&id, &bytes)?;
                remember(&loaded, id.clone(), tokenizer)?;
                loaded
                    .0
                    .lock()
                    .map_err(|e| e.to_string())?
                    .get(&id)
                    .cloned()
                    .ok_or("请重新加载 Tokenizer")?
            }
        };
        encode(&tokenizer, &text, special)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mirror_endpoint_is_exact() {
        assert_eq!(source_origin("hf-mirror").unwrap(), "https://hf-mirror.com");
        assert!(source_origin("other").is_err());
    }

    fn http_fixture(responses: Vec<&'static str>) -> String {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}/tokenizer.json", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for response in responses {
                let deadline = std::time::Instant::now() + Duration::from_secs(5);
                loop {
                    if let Ok((mut stream, _)) = listener.accept() {
                        super::super::network_proxy::read_test_request(&mut stream);
                        let _ = stream.write_all(response.as_bytes());
                        break;
                    }
                    if std::time::Instant::now() > deadline {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        });
        url
    }

    #[tokio::test]
    async fn download_follows_redirects_and_handles_unknown_lengths() {
        let url = http_fixture(vec!["HTTP/1.1 302 Found\r\nLocation: /file\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n2\r\nhi\r\n0\r\n\r\n"]);
        assert_eq!(download_bytes(&url).await.unwrap(), b"hi");
    }

    #[tokio::test]
    async fn download_rejects_http_errors_oversize_and_truncation() {
        for response in [
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 67108865\r\nConnection: close\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\nhi",
        ] {
            assert!(download_bytes(&http_fixture(vec![response])).await.is_err());
        }
    }
    #[test]
    fn loads_four_model_families() {
        let models = [
            serde_json::json!({"type":"BPE","vocab":{"h":0,"i":1},"merges":[]}),
            serde_json::json!({"type":"WordPiece","vocab":{"[UNK]":0,"hi":1},"unk_token":"[UNK]","continuing_subword_prefix":"##","max_input_chars_per_word":100}),
            serde_json::json!({"type":"Unigram","vocab":[["<unk>",0.0],["hi",-1.0]],"unk_id":0,"byte_fallback":false}),
            serde_json::json!({"type":"WordLevel","vocab":{"[UNK]":0,"hi":1},"unk_token":"[UNK]"}),
        ];
        for model in models {
            let mut value = serde_json::json!({"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":null,"post_processor":null,"decoder":null});
            value["model"] = model;
            let (_, tokenizer) = parse("test/model", &serde_json::to_vec(&value).unwrap()).unwrap();
            let result = encode(&tokenizer, "hi", false).unwrap();
            assert!(!result.tokens.is_empty());
            assert_eq!(result.tokens.first().unwrap().start, 0);
            assert_eq!(result.tokens.last().unwrap().end, 2);
        }
    }

    #[tokio::test]
    #[ignore = "Requires live Hugging Face / hf-mirror connectivity"]
    async fn live_sources_parse_and_encode() {
        live_source("huggingface.co").await;
    }

    #[tokio::test]
    #[ignore = "Requires live hf-mirror connectivity"]
    async fn live_sources_mirror_parse_and_encode() {
        live_source("hf-mirror.com").await;
    }

    async fn live_source(host: &str) {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .unwrap();
        {
            let bytes = client
                .get(format!(
                    "https://{host}/openai-community/gpt2/resolve/main/tokenizer.json"
                ))
                .send()
                .await
                .unwrap()
                .error_for_status()
                .unwrap()
                .bytes()
                .await
                .unwrap();
            let (info, tokenizer) = parse("openai-community/gpt2", &bytes).unwrap();
            let text = "Hello 世界 👋";
            let result = encode(&tokenizer, text, false).unwrap();
            assert_eq!(info.algorithm, "BPE");
            assert_eq!(result.decoded, text);
            println!(
                "{host}: {} tokens, exact Unicode round trip",
                result.tokens.len()
            );
        }
    }
    #[test]
    fn accepts_mirror_and_rejects_unsafe_paths() {
        assert_eq!(
            model_id("https://hf-mirror.com/Qwen/Qwen3-0.6B/").unwrap(),
            "Qwen/Qwen3-0.6B"
        );
        assert_eq!(model_id(" org/model ").unwrap(), "org/model");
        for input in [
            "../model",
            "org/..",
            "org/model/tree/main",
            "https://evil.com/a/b",
            "https://huggingface.co/a/b?x=1",
            "C:\\foo",
        ] {
            assert!(model_id(input).is_err(), "{input}");
        }
    }
    #[test]
    fn wordlevel_unicode_offsets_and_no_truncation() {
        let data = br#"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":{"type":"WhitespaceSplit"},"post_processor":null,"decoder":null,"model":{"type":"WordLevel","vocab":{"[UNK]":0,"hello":1},"unk_token":"[UNK]"}}"#;
        let mut value: serde_json::Value = serde_json::from_slice(data).unwrap();
        value["truncation"] = serde_json::json!({"direction":"Right","max_length":1,"strategy":"LongestFirst","stride":0});
        value["padding"] = serde_json::json!({"strategy":{"Fixed":8},"direction":"Right","pad_to_multiple_of":null,"pad_id":0,"pad_type_id":0,"pad_token":"[UNK]"});
        let (_, tokenizer) = parse("test/model", &serde_json::to_vec(&value).unwrap()).unwrap();
        let result = encode(&tokenizer, "hello 中文 😀", false).unwrap();
        assert_eq!(result.tokens.len(), 3);
        assert_eq!((result.tokens[1].start, result.tokens[1].end), (6, 8));
        assert_eq!((result.tokens[2].start, result.tokens[2].end), (9, 11));
    }

    #[test]
    fn special_tokens_follow_post_processor() {
        let data = br#"{"version":"1.0","truncation":null,"padding":null,"added_tokens":[],"normalizer":null,"pre_tokenizer":null,"post_processor":{"type":"BertProcessing","sep":["[SEP]",3],"cls":["[CLS]",2]},"decoder":null,"model":{"type":"WordLevel","vocab":{"[UNK]":0,"hello":1,"[CLS]":2,"[SEP]":3},"unk_token":"[UNK]"}}"#;
        let (_, tokenizer) = parse("test/model", data).unwrap();
        assert_eq!(encode(&tokenizer, "hello", false).unwrap().tokens.len(), 1);
        let result = encode(&tokenizer, "hello", true).unwrap();
        assert_eq!(
            result.tokens.iter().map(|t| t.id).collect::<Vec<_>>(),
            vec![2, 1, 3]
        );
        assert!(result.tokens[0].special && result.tokens[2].special);
        assert!(!result.tokens[1].special);
    }
}

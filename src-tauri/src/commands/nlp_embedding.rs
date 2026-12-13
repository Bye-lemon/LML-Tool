use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

static EPOCH: AtomicU64 = AtomicU64::new(0);
static PROGRESS: Mutex<Option<EmbeddingDownload>> = Mutex::new(None);
#[cfg(test)]
pub(super) static TEST_EPOCH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
pub(super) use super::nlp_cache::EMBEDDING_FILES as FILES;
const MAX_BYTES: usize = 160 * 1024 * 1024;

#[derive(Clone, Serialize)]
pub struct EmbeddingDownload {
    pub job: u64,
    pub file: String,
    pub downloaded: usize,
    pub total: Option<u64>,
}
pub(super) fn active(job: u64) -> Result<(), String> {
    if job == 0 || EPOCH.load(Ordering::SeqCst) != job {
        Err("embedding 任务已取消".into())
    } else {
        Ok(())
    }
}
pub(super) async fn cancellable<T>(
    job: u64,
    future: impl std::future::Future<Output = Result<T, reqwest::Error>>,
) -> Result<T, String> {
    tokio::pin!(future);
    loop {
        active(job)?;
        tokio::select! {
            result = &mut future => return result.map_err(|e| e.to_string()),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    }
}
pub(super) fn regular(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("embedding 缓存不支持目录联接".into());
                }
            }
            if meta.file_type().is_symlink() {
                return Err("embedding 缓存不支持符号链接".into());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    Ok(())
}
const HASH_CHUNK: usize = 4 * 1024 * 1024;
fn read_cached_file(
    path: &Path,
    checksum: &Path,
    limit: usize,
    check: impl Fn() -> Result<(), String>,
) -> Result<Option<Vec<u8>>, String> {
    regular(path)?;
    regular(checksum)?;
    if !path.exists() || !checksum.exists() {
        return Ok(None);
    }
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size == 0 || size > limit as u64 {
        return Err("embedding 缓存超过文件容量限制或为空".into());
    }
    if fs::metadata(checksum).map_err(|e| e.to_string())?.len() != 64 {
        return Ok(None);
    }
    // 分块读、分块哈希：单个 500 MB 文件的 SHA-256 曾经是整段不可打断的一步，
    // 现在每块之前查一次取消，取消后不必等它算完。
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut data = Vec::with_capacity(size as usize);
    let mut buffer = vec![0u8; HASH_CHUNK];
    loop {
        check()?;
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        data.extend_from_slice(&buffer[..read]);
    }
    let digest = format!("{:x}", crate::hash::hexd(hasher.finalize()));
    if fs::read(checksum).map_err(|e| e.to_string())? == digest.as_bytes() {
        Ok(Some(data))
    } else {
        Ok(None)
    }
}
#[tauri::command]
pub fn nlp_embedding_begin() -> u64 {
    EPOCH.fetch_add(1, Ordering::SeqCst) + 1
}
#[tauri::command]
pub fn nlp_embedding_cancel(job: u64) {
    let _ = EPOCH.compare_exchange(job, job + 1, Ordering::SeqCst, Ordering::SeqCst);
}
#[tauri::command]
pub fn nlp_embedding_progress() -> Option<EmbeddingDownload> {
    PROGRESS.lock().ok().and_then(|x| x.clone())
}

#[tauri::command]
pub async fn nlp_embedding_file(
    job: u64,
    model: String,
    source: String,
    file: String,
    offline: bool,
    webview: tauri::Webview,
    on_progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<tauri::ipc::Response, String> {
    embedding_file_impl(
        job,
        model,
        source,
        file,
        offline,
        on_progress.map(|id| id.channel_on(webview)),
    )
    .await
}

pub(super) async fn embedding_file_impl(
    job: u64,
    model: String,
    source: String,
    file: String,
    offline: bool,
    on_progress: Option<crate::progress_channel::HostChannel<EmbeddingDownload>>,
) -> Result<crate::progress_channel::BinaryResponse, String> {
    let activity = Arc::new(crate::activity::begin_transfer(
        "Embedding 下载",
        Some(Arc::new(move || {
            // 与 nlp_embedding_cancel 写同一个 epoch：页面和面板取消的是同一件事。
            let _ = EPOCH.compare_exchange(
                job,
                job.saturating_add(1),
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
        })),
    ));
    activity.detail(file.clone());
    let result = embedding_file_body(
        job,
        model,
        source,
        file,
        offline,
        on_progress,
        Some(&activity),
    )
    .await;
    let cancelled = active(job).is_err();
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

async fn embedding_file_body(
    job: u64,
    model: String,
    source: String,
    file: String,
    offline: bool,
    on_progress: Option<crate::progress_channel::HostChannel<EmbeddingDownload>>,
    activity: Option<&Arc<crate::activity::TransferHandle>>,
) -> Result<crate::progress_channel::BinaryResponse, String> {
    let mut channel = crate::progress_channel::ProgressChannel::new(on_progress);
    active(job)?;
    let spec = super::nlp_embedding_registry::model_spec(&model)?;
    let rev = &spec.revision;
    if !FILES.contains(&file.as_str()) {
        return Err("未支持的 embedding 文件".into());
    }
    let origin = match source.as_str() {
        "hf-mirror" => "https://hf-mirror.com",
        "huggingface" => "https://huggingface.co",
        _ => return Err("未知模型下载源".into()),
    };
    // Serialize writes with tokenizer downloads and cache migration.
    let lock = super::nlp::DOWNLOAD.lock();
    tokio::pin!(lock);
    let _guard = loop {
        active(job)?;
        tokio::select! {
            guard = &mut lock => break guard,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    };
    active(job)?;
    let root = super::nlp_cache::cache_root()?;
    let base = root.join("embeddings");
    let directory = base.join(format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(format!("{model}@{rev}")))
    ));
    let path = directory.join(&file);
    for candidate in [&root, &base, &directory, &directory.join("onnx"), &path] {
        regular(candidate)?;
    }
    let checksum = path.with_extension("sha256");
    let limit = if file.ends_with(".onnx") {
        if spec.local {
            super::nlp_embedding_registry::LOCAL_MAX_BYTES as usize
        } else {
            MAX_BYTES
        }
    } else {
        24 * 1024 * 1024
    };
    if let Some(data) = read_cached_file(&path, &checksum, limit, || active(job))? {
        return Ok(crate::progress_channel::BinaryResponse::new(data));
    }
    if offline || spec.local {
        return Err("embedding 缓存缺失或校验失败，请先在 Embedding 实验室下载或修复模型".into());
    }
    let settings = super::network_proxy::get_network_proxy()?;
    let client = super::network_proxy::builder_for(&settings)?
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{origin}/{model}/resolve/{rev}/{file}");
    let mut response = cancellable(job, client.get(&url).send())
        .await
        .map_err(|e| format!("{url}：{e}"))?
        .error_for_status()
        .map_err(|e| format!("{url}：{e}"))?;
    let total = response.content_length();
    if total.is_some_and(|x| x > limit as u64) {
        return Err("embedding 文件超过容量限制".into());
    }
    let mut data = Vec::new();
    while let Some(chunk) = cancellable(job, response.chunk()).await? {
        active(job)?;
        if data.len() + chunk.len() > limit {
            return Err("embedding 文件超过容量限制".into());
        }
        data.extend_from_slice(&chunk);
        let snapshot = EmbeddingDownload {
            job,
            file: file.clone(),
            downloaded: data.len(),
            total,
        };
        if let Ok(mut progress) = PROGRESS.lock() {
            *progress = Some(snapshot.clone());
        }
        if let Some(activity) = activity {
            activity.progress(
                snapshot
                    .total
                    .filter(|total| *total > 0)
                    .map(|total| snapshot.downloaded as f64 / total as f64),
            );
        }
        channel.send(&snapshot, false);
    }
    channel.send(
        &EmbeddingDownload {
            job,
            file: file.clone(),
            downloaded: data.len(),
            total,
        },
        true,
    );
    active(job)?;
    if data.is_empty() || total.is_some_and(|x| x != data.len() as u64) {
        return Err("embedding 文件为空或下载不完整".into());
    }
    if file.ends_with(".json") {
        serde_json::from_slice::<serde_json::Value>(&data).map_err(|_| "模型配置不是有效 JSON")?;
    }
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let temp = path.with_extension(format!("part-{job}"));
    regular(&temp)?;
    fs::write(&temp, &data).map_err(|e| e.to_string())?;
    fs::rename(&temp, &path).map_err(|e| e.to_string())?;
    fs::write(
        checksum,
        format!("{:x}", crate::hash::hexd(Sha256::digest(&data))),
    )
    .map_err(|e| e.to_string())?;
    Ok(crate::progress_channel::BinaryResponse::new(data))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_registered_model_files_are_selected() {
        assert!(!FILES.contains(&"../../secret"));
        assert_eq!(
            FILES,
            [
                "config.json",
                "tokenizer.json",
                "tokenizer_config.json",
                "onnx/model_quantized.onnx"
            ]
        );
    }
    #[tokio::test]
    async fn canceled_job_cannot_write_or_cancel_new_job() {
        let _lock = TEST_EPOCH.lock().await;
        let old = nlp_embedding_begin();
        let new = nlp_embedding_begin();
        assert!(active(old).is_err());
        nlp_embedding_cancel(old);
        assert!(active(new).is_ok());
        nlp_embedding_cancel(new);
        assert!(active(new).is_err());
    }
    #[tokio::test]
    async fn pending_network_read_is_interrupted_after_epoch_cancellation() {
        let _lock = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let pending = std::future::pending::<Result<Vec<u8>, reqwest::Error>>();
        let started = std::time::Instant::now();
        let cancel = async {
            tokio::time::sleep(Duration::from_millis(30)).await;
            nlp_embedding_cancel(job);
        };
        let result = tokio::time::timeout(Duration::from_secs(2), async {
            let (result, ()) = tokio::join!(cancellable(job, pending), cancel);
            result
        })
        .await
        .expect("取消不应等待网络超时");
        assert!(result.unwrap_err().contains("已取消"));
        assert!(started.elapsed() < Duration::from_secs(2));
    }
    #[tokio::test]
    async fn rejects_invalid_model_source_and_paths_before_touching_cache_or_network() {
        let _lock = TEST_EPOCH.lock().await;
        let job = nlp_embedding_begin();
        let model = "Xenova/all-MiniLM-L6-v2".to_owned();
        let bad_model = embedding_file_impl(
            job,
            "org/untrusted".into(),
            "hf-mirror".into(),
            "config.json".into(),
            true,
            None,
        )
        .await
        .err()
        .unwrap();
        assert!(bad_model.contains("未支持的 embedding 模型"));
        let bad_path = embedding_file_impl(
            job,
            model.clone(),
            "hf-mirror".into(),
            "onnx/../../outside".into(),
            true,
            None,
        )
        .await
        .err()
        .unwrap();
        assert!(bad_path.contains("未支持的 embedding 文件"));
        let bad_source = embedding_file_impl(
            job,
            model.clone(),
            "https://arbitrary.example".into(),
            "config.json".into(),
            true,
            None,
        )
        .await
        .err()
        .unwrap();
        assert!(bad_source.contains("未知模型下载源"));
        nlp_embedding_cancel(job);
        assert!(embedding_file_impl(
            job,
            model,
            "hf-mirror".into(),
            "config.json".into(),
            true,
            None
        )
        .await
        .err()
        .unwrap()
        .contains("已取消"));
    }
    fn cached_fixture() -> (std::path::PathBuf, std::path::PathBuf) {
        let directory = std::env::temp_dir().join(format!(
            "lml-embedding-cache-test-{:x}",
            rand::random::<u64>()
        ));
        fs::create_dir(&directory).unwrap();
        let path = directory.join("tokenizer.json");
        let checksum = path.with_extension("sha256");
        (path, checksum)
    }
    #[test]
    fn cached_bytes_require_matching_checksum_and_limits_without_modifying_existing_files() {
        let (path, checksum) = cached_fixture();
        let bytes = br#"{"model_type":"bert"}"#;
        assert_eq!(
            read_cached_file(&path, &checksum, 1024, || Ok(())).unwrap(),
            None
        );
        fs::write(&path, bytes).unwrap();
        assert_eq!(
            read_cached_file(&path, &checksum, 1024, || Ok(())).unwrap(),
            None
        );
        fs::write(
            &checksum,
            format!("{:x}", crate::hash::hexd(Sha256::digest(bytes))),
        )
        .unwrap();
        assert_eq!(
            read_cached_file(&path, &checksum, bytes.len(), || Ok(())).unwrap(),
            Some(bytes.to_vec())
        );
        assert!(
            read_cached_file(&path, &checksum, bytes.len() - 1, || Ok(()))
                .unwrap_err()
                .contains("容量限制")
        );
        fs::write(&path, b"different bytes").unwrap();
        assert_eq!(
            read_cached_file(&path, &checksum, 1024, || Ok(())).unwrap(),
            None
        );
        assert_eq!(fs::read(&path).unwrap(), b"different bytes");
        fs::write(&checksum, b"truncated checksum").unwrap();
        assert_eq!(
            read_cached_file(&path, &checksum, 1024, || Ok(())).unwrap(),
            None
        );
        fs::write(&checksum, [0xff; 64]).unwrap();
        assert_eq!(
            read_cached_file(&path, &checksum, 1024, || Ok(())).unwrap(),
            None
        );
        assert_eq!(fs::read(&path).unwrap(), b"different bytes");
        assert_eq!(fs::read(&checksum).unwrap(), [0xff; 64]);
        fs::write(&path, b"").unwrap();
        assert!(read_cached_file(&path, &checksum, 1024, || Ok(())).is_err());
    }
    #[test]
    fn cached_bytes_verification_stops_between_chunks() {
        let (path, checksum) = cached_fixture();
        let bytes = vec![7u8; HASH_CHUNK + 1];
        fs::write(&path, &bytes).unwrap();
        fs::write(
            &checksum,
            format!("{:x}", crate::hash::hexd(Sha256::digest(&bytes))),
        )
        .unwrap();
        let limit = bytes.len();
        assert_eq!(
            read_cached_file(&path, &checksum, limit, || Ok(())).unwrap(),
            Some(bytes)
        );
        // 第二个分块开始前取消：直接返回错误，不把整个文件算完。
        let checks = std::cell::Cell::new(0);
        let error = read_cached_file(&path, &checksum, limit + 1, || {
            checks.set(checks.get() + 1);
            if checks.get() > 1 {
                Err("embedding 任务已取消".into())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert!(error.contains("已取消"));
        assert_eq!(checks.get(), 2);
    }
    #[cfg(windows)]
    fn junction(target: &Path, link: &Path) {
        use std::os::windows::process::CommandExt;
        let output = std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$ErrorActionPreference = 'Stop'; New-Item -ItemType Junction -Path $env:LML_TEST_JUNCTION_LINK -Target $env:LML_TEST_JUNCTION_TARGET | Out-Null",
            ])
            .env("LML_TEST_JUNCTION_LINK", link)
            .env("LML_TEST_JUNCTION_TARGET", target)
            .creation_flags(0x08000000)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    #[cfg(windows)]
    #[test]
    fn cached_files_and_checksums_reject_dangling_reparse_points() {
        let (path, checksum) = cached_fixture();
        let target = path.with_file_name("junction-target");
        fs::create_dir(&target).unwrap();
        junction(&target, &path);
        fs::rename(&target, target.with_file_name("moved-target")).unwrap();
        assert!(!target.exists());
        assert!(!path.exists());
        assert!(regular(&path).is_err());
        assert!(read_cached_file(&path, &checksum, 1024, || Ok(())).is_err());
        let (path, checksum) = cached_fixture();
        fs::write(&path, b"valid bytes").unwrap();
        let target = path.with_file_name("checksum-junction-target");
        fs::create_dir(&target).unwrap();
        junction(&target, &checksum);
        fs::rename(&target, target.with_file_name("moved-checksum-target")).unwrap();
        assert!(!checksum.exists());
        assert!(read_cached_file(&path, &checksum, 1024, || Ok(())).is_err());
        assert!(!target.exists());
        assert_eq!(fs::read(&path).unwrap(), b"valid bytes");
    }
}

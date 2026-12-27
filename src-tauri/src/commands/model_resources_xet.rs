//! Official native HF Xet transport. The library never receives an application file path.
//! This adapter only publishes a complete staging file; the caller still verifies its SHA-256.
use reqwest::Url;
use serde_json::{json, Value};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::ipc::Channel;
use xet::xet_session::{HeaderMap, XetConfig, XetFileInfo, XetSession, XetSessionBuilder};

pub(super) enum XetOutcome {
    Downloaded,
    Fallback(String),
}

struct SessionGuard(XetSession);
impl Drop for SessionGuard {
    fn drop(&mut self) {
        let _ = self.0.abort();
    }
}

/// The caller gates this on the application System proxy policy. Xet currently has
/// no per-session proxy override; changing process environment here would race.
pub(super) async fn try_download(
    state: &super::ModelResourcesState,
    id: &str,
    resolve_url: &Url,
    size: u64,
    part: &Path,
    channel: &Option<Channel<Value>>,
    activity: Option<&crate::activity::TransferHandle>,
) -> Result<XetOutcome, String> {
    checkpoint(state, id)?;
    let result = transfer(state, id, resolve_url, size, part, channel, activity).await;
    checkpoint(state, id)?;
    Ok(match result {
        Ok(()) => XetOutcome::Downloaded,
        Err(reason) => XetOutcome::Fallback(reason),
    })
}

async fn transfer(
    state: &super::ModelResourcesState,
    id: &str,
    resolve_url: &Url,
    size: u64,
    part: &Path,
    channel: &Option<Channel<Value>>,
    activity: Option<&crate::activity::TransferHandle>,
) -> Result<(), String> {
    let refresh = refresh_url(resolve_url)?;
    let mut staging = Staging::new(part)?;
    super::emit(
        channel,
        activity,
        json!({"status":"xet-preparing", "completed":0, "total":size}),
    );
    let client = crate::http_client::no_redirect().map_err(|_| "无法初始化 Xet 元数据连接")?;
    let response = wait(
        state,
        id,
        client
            .head(resolve_url.clone())
            .timeout(Duration::from_secs(30))
            .send(),
    )
    .await?;
    if !response.status().is_success() && !response.status().is_redirection() {
        return Err(format!(
            "Xet 元数据请求 HTTP {}",
            response.status().as_u16()
        ));
    }
    let hash = response
        .headers()
        .get("x-xet-hash")
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("该文件没有可用的官方 Xet 元数据")?
        .to_owned();
    let config = bounded_config()?;
    let session = SessionGuard(
        XetSessionBuilder::new_with_config(config)
            .with_tokio_handle(tokio::runtime::Handle::current())
            .with_cache_dir(cache_root())
            .build()
            .map_err(|_| "无法初始化官方 Xet 会话")?,
    );
    transfer_stream(
        state,
        id,
        size,
        channel,
        activity,
        &session.0,
        refresh,
        hash,
        &mut staging,
    )
    .await?;
    checkpoint(state, id)?;
    staging.publish(part)
}

fn bounded_config() -> Result<XetConfig, String> {
    let mut config = XetConfig::default();
    for (key, value) in [
        ("reconstruction.download_buffer_size", "64mb"),
        ("reconstruction.download_buffer_perfile_size", "64mb"),
        ("reconstruction.download_buffer_limit", "256mb"),
        ("client.ac_initial_download_concurrency", "4"),
        ("client.ac_max_download_concurrency", "8"),
        ("chunk_cache.size_bytes", "0"),
    ] {
        config = config
            .with_config(key, value)
            .map_err(|_| "Xet 资源限制配置无效")?;
    }
    Ok(config)
}

// 传输参数本来就多，再加一条活动镜像不该迫使调用处包结构体。
#[allow(clippy::too_many_arguments)]
async fn transfer_stream(
    state: &super::ModelResourcesState,
    id: &str,
    size: u64,
    channel: &Option<Channel<Value>>,
    activity: Option<&crate::activity::TransferHandle>,
    session: &XetSession,
    refresh: Url,
    hash: String,
    staging: &mut Staging,
) -> Result<(), String> {
    let builder = session
        .new_download_stream_group()
        .map_err(|_| "无法初始化 Xet 下载组")?;
    let group = wait(
        state,
        id,
        builder
            .with_token_refresh_url(refresh.to_string(), HeaderMap::new())
            .build(),
    )
    .await?;
    let mut stream = wait(
        state,
        id,
        group.download_stream(XetFileInfo::new(hash, size), None),
    )
    .await?;
    let mut completed = 0u64;
    let mut reported_at = std::time::Instant::now();
    let result = async {
        while let Some(chunk) = wait(state, id, stream.next()).await? {
            checkpoint(state, id)?;
            completed = completed
                .checked_add(chunk.len() as u64)
                .filter(|n| *n <= size)
                .ok_or("Xet 返回内容超过预期大小")?;
            staging.write(&chunk)?;
            if reported_at.elapsed() >= Duration::from_millis(100) || completed == size {
                super::emit(
                    channel,
                    activity,
                    json!({"status":"xet-downloading", "completed":completed, "total":size}),
                );
                reported_at = std::time::Instant::now();
            }
        }
        checkpoint(state, id)?;
        if completed != size {
            return Err("Xet 返回内容大小与仓库不符".to_owned());
        }
        Ok(())
    }
    .await;
    stream.cancel();
    if result.is_ok() {
        // 成功后显式收尾：终端遥测在有界等待内投递，而不是走 Drop 的分离路径。
        group.finish().await;
    } else {
        // 取消或失败：只取消本组的任务子树，由 SessionGuard 的 Drop 兜底整个会话。
        let _ = group.abort();
    }
    result?;
    checkpoint(state, id)?;
    Ok(())
}

/// Shard 缓存与暂存根。落在本应用自己的配置目录下（与 tokenizers、image-gen-history 一致），
/// 不再回落到 %USERPROFILE%/.cache/huggingface/xet；库会在其后追加 endpoint 派生子目录并按需创建。
fn cache_root() -> PathBuf {
    crate::paths::config_dir().join("xet")
}

fn refresh_url(resolve: &Url) -> Result<Url, String> {
    if resolve.scheme() != "https"
        || resolve.host_str() != Some("huggingface.co")
        || resolve.port_or_known_default() != Some(443)
        || !resolve.username().is_empty()
        || resolve.password().is_some()
        || resolve.query().is_some()
        || resolve.fragment().is_some()
    {
        return Err("Xet 仅支持 Hugging Face 官方固定版本 URL".into());
    }
    let parts: Vec<_> = resolve.path().trim_start_matches('/').split('/').collect();
    if parts.len() < 5
        || parts[2] != "resolve"
        || !super::pinned(parts[3])
        || !super::safe_path(&format!("{}/{}", parts[0], parts[1]))
    {
        return Err("Xet 下载需要固定仓库与提交 SHA".into());
    }
    Url::parse(&format!(
        "https://huggingface.co/api/models/{}/{}/xet-read-token/{}",
        parts[0], parts[1], parts[3]
    ))
    .map_err(|_| "Xet metadata URL 无效".into())
}

struct Staging {
    file: Option<File>,
    path: PathBuf,
    directory: PathBuf,
}
impl Staging {
    fn new(part: &Path) -> Result<Self, String> {
        super::regular_cache_path(part)?;
        if part.exists() {
            return Err("已有 HTTP 暂存文件，保留原文件并继续 HTTP".into());
        }
        let parent = part.parent().ok_or("下载缓存缺少父目录")?;
        let directory = parent.join(format!(".xet-{:032x}", rand::random::<u128>()));
        fs::create_dir(&directory).map_err(|_| "无法创建 Xet 独占暂存目录")?;
        let path = directory.join("transfer.part");
        match OpenOptions::new().create_new(true).write(true).open(&path) {
            Ok(file) => Ok(Self {
                file: Some(file),
                path,
                directory,
            }),
            Err(_) => {
                let _ = fs::remove_dir(&directory);
                Err("无法创建 Xet 独占暂存文件".into())
            }
        }
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.file
            .as_mut()
            .ok_or("Xet 暂存文件已关闭")?
            .write_all(bytes)
            .map_err(|_| "Xet 暂存写入失败".to_owned())
    }
    fn publish(mut self, part: &Path) -> Result<(), String> {
        self.file
            .as_mut()
            .ok_or("Xet 暂存文件已关闭")?
            .sync_all()
            .map_err(|_| "Xet 暂存落盘失败")?;
        drop(self.file.take());
        super::regular_cache_path(part)?;
        fs::hard_link(&self.path, part).map_err(|_| "无法发布 Xet 暂存文件；已有文件未覆盖")?;
        Ok(())
    }
}
impl Drop for Staging {
    fn drop(&mut self) {
        drop(self.file.take());
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.directory);
    }
}

fn checkpoint(state: &super::ModelResourcesState, id: &str) -> Result<(), String> {
    if state.cancelled(id) {
        Err("任务已取消；Xet 独占暂存已清理".into())
    } else {
        Ok(())
    }
}
async fn wait<T, E>(
    state: &super::ModelResourcesState,
    id: &str,
    future: impl std::future::Future<Output = Result<T, E>>,
) -> Result<T, String> {
    tokio::pin!(future);
    loop {
        checkpoint(state, id)?;
        tokio::select! {
            result = &mut future => return result.map_err(|_| "官方 Xet 请求失败或连接中断".into()),
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Explicit opt-in network test. Downloads only a public tiny weight file,
    /// never uses the application's production cache, and requires actual Xet.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "downloads a public HF tiny weight through the real Xet service"]
    async fn official_xet_tiny_weight_smoke() {
        use sha2::{Digest, Sha256};

        struct SmokeFiles {
            directory: PathBuf,
            part: PathBuf,
        }
        impl Drop for SmokeFiles {
            fn drop(&mut self) {
                let _ = fs::remove_file(&self.part);
                let _ = fs::remove_dir(&self.directory);
            }
        }
        let directory =
            std::env::temp_dir().join(format!("lml-xet-smoke-{:032x}", rand::random::<u128>()));
        fs::create_dir(&directory).unwrap();
        let files = SmokeFiles {
            part: directory.join("verified.part"),
            directory,
        };
        let verified_size = tokio::time::timeout(Duration::from_secs(60), async {
            const REPO: &str = "hf-internal-testing/tiny-random-bert";
            const FILE: &str = "pytorch_model.bin";
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .build()
                .unwrap();
            let metadata: Value = client
                .get(format!(
                    "https://huggingface.co/api/models/{REPO}/revision/main?blobs=true"
                ))
                .send()
                .await
                .expect("HF metadata connection failed")
                .error_for_status()
                .expect("HF metadata HTTP error")
                .json()
                .await
                .expect("HF metadata JSON invalid");
            let revision = metadata["sha"]
                .as_str()
                .expect("HF metadata has no commit SHA");
            assert!(
                super::super::pinned(revision),
                "HF commit SHA is not pinned"
            );
            let pinned_metadata: Value = client
                .get(format!(
                    "https://huggingface.co/api/models/{REPO}/revision/{revision}?blobs=true"
                ))
                .send()
                .await
                .expect("HF pinned metadata connection failed")
                .error_for_status()
                .expect("HF pinned metadata HTTP error")
                .json()
                .await
                .expect("HF pinned metadata JSON invalid");
            assert_eq!(pinned_metadata["sha"].as_str(), Some(revision));
            let entry = pinned_metadata["siblings"]
                .as_array()
                .expect("HF metadata has no files")
                .iter()
                .find(|entry| entry["rfilename"].as_str() == Some(FILE))
                .expect("tiny weight is missing");
            let size = entry["lfs"]["size"]
                .as_u64()
                .expect("HF LFS size is missing");
            assert!(
                size > 0 && size < 2 * 1024 * 1024,
                "refusing a non-tiny weight download"
            );
            let expected = entry["lfs"]["sha256"]
                .as_str()
                .expect("HF LFS SHA-256 is missing");
            assert!(
                expected.len() == 64 && expected.bytes().all(|b| b.is_ascii_hexdigit()),
                "HF LFS SHA-256 is invalid"
            );
            let resolve = Url::parse(&format!(
                "https://huggingface.co/{REPO}/resolve/{revision}/{FILE}"
            ))
            .unwrap();
            let id = format!("xet-smoke-{:032x}", rand::random::<u128>());
            let state = super::super::ModelResourcesState::default();
            match try_download(&state, &id, &resolve, size, &files.part, &None, None)
                .await
                .expect("Xet smoke cancelled")
            {
                XetOutcome::Downloaded => {}
                XetOutcome::Fallback(reason) => panic!("real Xet transfer required: {reason}"),
            }
            let bytes = fs::read(&files.part).expect("Xet output is missing");
            assert_eq!(bytes.len() as u64, size);
            assert_eq!(
                format!("{:x}", crate::hash::hexd(Sha256::digest(&bytes))),
                expected.to_ascii_lowercase()
            );
            size
        })
        .await
        .expect("official Xet smoke exceeded 60 seconds");
        eprintln!("Official Xet smoke verified {verified_size} bytes");
        drop(files);
    }
    #[test]
    fn sdk_configuration_accepts_explicit_resource_limits() {
        let config = bounded_config().unwrap();
        assert_eq!(
            config.get("client.ac_max_download_concurrency").unwrap(),
            "8"
        );
        assert_eq!(config.get("chunk_cache.size_bytes").unwrap(), "0");
    }
    #[test]
    fn cache_root_stays_in_the_application_config_dir() {
        let root = cache_root();
        assert!(root.starts_with(crate::paths::config_dir()));
        assert_eq!(root.file_name().and_then(|name| name.to_str()), Some("xet"));
    }
    #[tokio::test]
    async fn cancellation_interrupts_a_pending_transport() {
        let state = super::super::ModelResourcesState::default();
        let id = format!("xet-cancel-test-{:032x}", rand::random::<u128>());
        state.mark_cancelled(&id);
        let result = tokio::time::timeout(
            Duration::from_millis(500),
            wait(&state, &id, std::future::pending::<Result<(), ()>>()),
        )
        .await;
        state.clear_cancelled(&id);
        assert!(result.unwrap().unwrap_err().contains("取消"));
    }
    #[test]
    fn metadata_is_pinned_and_official_only() {
        let sha = "a".repeat(40);
        let valid = Url::parse(&format!(
            "https://huggingface.co/org/model/resolve/{sha}/weights.bin"
        ))
        .unwrap();
        assert_eq!(
            refresh_url(&valid).unwrap().path(),
            format!("/api/models/org/model/xet-read-token/{sha}")
        );
        for address in [
            format!("https://hf-mirror.com/org/model/resolve/{sha}/x"),
            "https://huggingface.co/org/model/resolve/main/x".into(),
            format!("https://user@huggingface.co/org/model/resolve/{sha}/x"),
        ] {
            assert!(refresh_url(&Url::parse(&address).unwrap()).is_err());
        }
    }
    #[test]
    fn staging_never_overwrites_and_cleans_its_owned_files() {
        let directory =
            std::env::temp_dir().join(format!("lml-xet-test-{:032x}", rand::random::<u128>()));
        fs::create_dir(&directory).unwrap();
        let part = directory.join("http.part");
        fs::write(&part, b"keep").unwrap();
        assert!(Staging::new(&part).is_err());
        assert_eq!(fs::read(&part).unwrap(), b"keep");
        fs::remove_file(&part).unwrap();
        let owned = {
            let mut staging = Staging::new(&part).unwrap();
            staging.write(b"partial").unwrap();
            staging.directory.clone()
        };
        assert!(!owned.exists());
        assert!(!part.exists());
        let mut staging = Staging::new(&part).unwrap();
        staging.write(b"complete").unwrap();
        let owned = staging.directory.clone();
        fs::write(&part, b"concurrent HTTP").unwrap();
        assert!(staging.publish(&part).is_err());
        assert_eq!(fs::read(&part).unwrap(), b"concurrent HTTP");
        assert!(!owned.exists());
        fs::remove_file(&part).unwrap();
        fs::remove_dir(directory).unwrap();
    }
}

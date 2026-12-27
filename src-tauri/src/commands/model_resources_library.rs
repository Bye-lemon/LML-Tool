//! Public Ollama Library: the official registry v2 manifest/blob protocol, no daemon required.
use super::*;
use std::collections::HashMap;
use std::path::Path;
const REGISTRY: &str = "https://registry.ollama.ai";
const MANIFEST_TYPE: &str = "application/vnd.docker.distribution.manifest.v2+json";
type LibraryManifest = (Value, String, Vec<(String, u64)>);

pub(super) fn model_name(input: &str) -> Result<(String, String), String> {
    let (name, tag) = input
        .trim()
        .rsplit_once(':')
        .unwrap_or((input.trim(), "latest"));
    let repo = if name.contains('/') {
        name.to_owned()
    } else {
        format!("library/{name}")
    };
    if repo.split('/').count() != 2
        || !windows_relative_path(&repo)
        || !windows_relative_path(tag)
        || tag.contains('/')
        || repo.bytes().any(|b| b.is_ascii_uppercase())
    {
        return Err("Library 模型格式为模型名:标签或命名空间/模型名:标签；名称仅支持小写字母、数字、点、短横线和下划线".into());
    }
    Ok((repo, tag.to_owned()))
}
fn digest(value: &str) -> Result<&str, String> {
    value
        .strip_prefix("sha256:")
        .filter(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
        .ok_or_else(|| "Library 摘要必须为 sha256: 加 64 位十六进制".into())
}
fn manifest(bytes: &[u8], expected: Option<&str>) -> Result<LibraryManifest, String> {
    let actual = format!("sha256:{:x}", crate::hash::hexd(Sha256::digest(bytes)));
    if expected.is_some_and(|value| value != actual) {
        return Err("Library manifest 摘要与预览不一致".into());
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    if value["schemaVersion"] != 2 {
        return Err("Library manifest 版本不受支持".into());
    }
    let layers = value["layers"]
        .as_array()
        .ok_or("Library manifest 缺少 layers")?;
    if layers.is_empty() || layers.len() > 1024 {
        return Err("Library 层数量无效或超限".into());
    }
    let mut blobs = Vec::new();
    let mut sizes = HashMap::new();
    let mut total = 0u64;
    for item in std::iter::once(&value["config"]).chain(layers) {
        let hash = field(item, "digest")?;
        digest(hash)?;
        let size = item["size"]
            .as_u64()
            .filter(|size| *size <= 100 * 1024 * 1024 * 1024)
            .ok_or("Library blob 大小无效或超过 100 GiB")?;
        if let Some(old) = sizes.insert(hash.to_owned(), size) {
            if old != size {
                return Err("Library 相同摘要声明了不同大小".into());
            }
            continue;
        }
        total = total
            .checked_add(size)
            .filter(|n| *n <= 1024 * 1024 * 1024 * 1024)
            .ok_or("Library 总大小超过 1 TiB")?;
        blobs.push((hash.to_owned(), size));
    }
    Ok((value, actual, blobs))
}
async fn get_manifest(
    base: &str,
    repo: &str,
    reference: &str,
    client: &reqwest::Client,
) -> Result<Vec<u8>, String> {
    bounded_bytes(
        client
            .get(format!("{base}/v2/{repo}/manifests/{reference}"))
            .header(reqwest::header::ACCEPT, MANIFEST_TYPE)
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await
}
pub(super) async fn preview(request: &Value) -> Result<Value, String> {
    let (repo, tag) = model_name(field(request, "model")?)?;
    let bytes = get_manifest(REGISTRY, &repo, &tag, &client(false)?).await?;
    let (value, hash, blobs) = manifest(&bytes, None)?;
    Ok(
        json!({"model":format!("{repo}:{tag}"),"digest":hash,"size":blobs.iter().map(|(_,n)|n).sum::<u64>(),"blobs":blobs.len(),"layers":std::iter::once(value["config"].clone()).chain(value["layers"].as_array().into_iter().flatten().cloned()).collect::<Vec<_>>()}),
    )
}
async fn hash_file(
    state: &ModelResourcesState,
    path: &Path,
    id: &str,
    size: u64,
    expected: &str,
) -> Result<(), String> {
    regular_cache_path(path)?;
    if fs::metadata(path).map_err(|e| e.to_string())?.len() != size {
        return Err("Library 文件大小校验失败，临时文件保留".into());
    }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        if state.cancelled(id) {
            return Err("任务已取消；已下载 Library 文件保留，可恢复".into());
        }
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        tokio::task::yield_now().await;
    }
    if format!("sha256:{:x}", crate::hash::hexd(hash.finalize())) != expected {
        return Err("Library SHA-256 校验失败，未发布模型".into());
    }
    Ok(())
}
// 下载与活动镜像共用一份参数；拆结构体只会让调用处多一层转手。
#[allow(clippy::too_many_arguments)]
async fn blob(
    state: &ModelResourcesState,
    (base, repo): (&str, &str),
    hash: &str,
    size: u64,
    directory: &Path,
    id: &str,
    client: &reqwest::Client,
    channel: &Option<tauri::ipc::Channel<Value>>,
    activity: Option<&TransferHandle>,
) -> Result<(), String> {
    let file = format!("sha256-{}", digest(hash)?);
    let target = directory.join(&file);
    let part = directory.join(format!("{file}.part"));
    for path in [directory, &target, &part] {
        regular_cache_path(path)?;
    }
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    regular_cache_path(directory)?;
    if target.exists() {
        return hash_file(state, &target, id, size, hash).await;
    }
    let mut offset = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if offset > size {
        return Err("Library 临时文件超过声明大小；未覆盖文件".into());
    }
    if offset < size {
        let mut response = cancellable(
            state,
            id,
            client
                .get(format!("{base}/v2/{repo}/blobs/{hash}"))
                .header(reqwest::header::RANGE, format!("bytes={offset}-"))
                .send(),
        )
        .await?;
        if !response.status().is_success() {
            return Err(format!("Library blob 返回 HTTP {}", response.status()));
        }
        if response.status() == reqwest::StatusCode::PARTIAL_CONTENT
            || response
                .headers()
                .contains_key(reqwest::header::CONTENT_RANGE)
        {
            let range = response
                .headers()
                .get(reqwest::header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if !valid_content_range(range, offset, size) {
                return Err("Library 续传范围不一致".into());
            }
        } else {
            offset = 0;
        }
        regular_cache_path(&part)?;
        let mut output = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(offset == 0)
            .append(offset > 0)
            .open(&part)
            .map_err(|e| e.to_string())?;
        while let Some(chunk) = cancellable(state, id, response.chunk()).await? {
            if offset + chunk.len() as u64 > size {
                return Err("Library 下载内容超过声明大小".into());
            }
            output.write_all(&chunk).map_err(|e| e.to_string())?;
            offset += chunk.len() as u64;
            emit(
                channel,
                activity,
                json!({"status":"downloading","digest":hash,"completed":offset,"total":size}),
            );
        }
        output.sync_all().map_err(|e| e.to_string())?;
    } else if size == 0 && !part.exists() {
        fs::File::create(&part).map_err(|e| e.to_string())?;
    }
    emit(
        channel,
        activity,
        json!({"status":"verifying","digest":hash,"completed":offset,"total":size}),
    );
    hash_file(state, &part, id, size, hash).await?;
    for path in [&target, &part] {
        regular_cache_path(path)?;
    }
    fs::rename(part, target).map_err(|e| e.to_string())?;
    Ok(())
}
pub(super) async fn download(
    state: &ModelResourcesState,
    request: &Value,
    channel: &Option<tauri::ipc::Channel<Value>>,
    activity: Option<&TransferHandle>,
) -> Result<Value, String> {
    let (repo, tag) = model_name(field(request, "model")?)?;
    let hash = field(request, "digest")?;
    let hex = digest(hash)?;
    let model = format!("{repo}:{tag}");
    let id = format!("ollama-library:{model}@{hash}");
    let _guard = state.job(&id)?;
    let client = client(false)?;
    // Ollama's public Library rejects raw manifest content hashes as manifest references.
    // Re-read the tag and require byte-identical content to the preview before any blob IO.
    let bytes = cancellable(state, &id, get_manifest(REGISTRY, &repo, &tag, &client)).await?;
    let (_, _, blobs) = manifest(&bytes, Some(hash))?;
    let directory = root()?;
    let models = directory
        .join("ollama-library")
        .join(&repo)
        .join(hex)
        .join("models");
    let manifest_path = models
        .join("manifests/registry.ollama.ai")
        .join(&repo)
        .join(&tag);
    let record = directory.join(format!(
        "{:x}.json",
        crate::hash::hexd(Sha256::digest(id.as_bytes()))
    ));
    for path in [&models, &manifest_path, &record] {
        regular_cache_path(path)?;
    }
    let mut metadata = json!({"id":id,"source":"ollama-library","model":model,"repository":repo,"revision":hash,"file":tag,"size":blobs.iter().map(|(_,n)|n).sum::<u64>(),"path":manifest_path,"snapshotDirectory":models,"status":"partial"});
    fs::write(
        &record,
        serde_json::to_vec_pretty(&metadata).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    for (index, (blob_hash, size)) in blobs.iter().enumerate() {
        emit(
            channel,
            activity,
            json!({"status":"starting-blob","digest":blob_hash,"fileIndex":index+1,"fileCount":blobs.len(),"completed":0,"total":size}),
        );
        blob(
            state,
            (REGISTRY, &repo),
            blob_hash,
            *size,
            &models.join("blobs"),
            &id,
            &client,
            channel,
            activity,
        )
        .await?;
        emit(
            channel,
            activity,
            json!({"status":"completed","digest":blob_hash,"completed":size,"total":size}),
        );
        // One activity row spans every blob: report the model-wide fraction last,
        // so the per-blob 100% does not end the row at each layer.
        if let Some(activity) = activity {
            let done = blobs[..=index].iter().map(|(_, n)| *n).sum::<u64>();
            let total = blobs.iter().map(|(_, n)| *n).sum::<u64>();
            activity.progress(Some(done as f64 / total.max(1) as f64));
        }
    }
    if state.cancelled(&id) {
        return Err("任务已取消；Library 文件已保留，可恢复发布".into());
    }
    let parent = manifest_path.parent().ok_or("Library manifest 路径无效")?;
    regular_cache_path(parent)?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    regular_cache_path(&manifest_path)?;
    if manifest_path.exists() {
        if fs::read(&manifest_path).map_err(|e| e.to_string())? != bytes {
            return Err("已有 Library manifest 内容不同，未覆盖".into());
        }
    } else {
        let temporary = parent.join(format!(
            ".manifest-{}.tmp",
            crate::toolchain::workbench::token()
        ));
        regular_cache_path(&temporary)?;
        let publish = (|| -> Result<(), String> {
            let mut file = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temporary)
                .map_err(|e| e.to_string())?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
            drop(file);
            regular_cache_path(&manifest_path)?;
            regular_cache_path(&temporary)?;
            // Hard-link publication is atomic and cannot replace an existing destination.
            fs::hard_link(&temporary, &manifest_path).map_err(|e| e.to_string())
        })();
        if temporary.exists() {
            regular_cache_path(&temporary)?;
            fs::remove_file(&temporary).map_err(|e| e.to_string())?;
        }
        publish?;
    }
    metadata["status"] = json!("sha256-verified");
    regular_cache_path(&record)?;
    fs::write(
        record,
        serde_json::to_vec_pretty(&metadata).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    #[test]
    fn models_and_manifest_are_strict() {
        assert_eq!(
            model_name("gemma3:270m").unwrap(),
            ("library/gemma3".into(), "270m".into())
        );
        for name in [
            "https://host/a",
            "../a",
            "name:../tag",
            "CON",
            "a/b/c",
            "A:B",
        ] {
            assert!(model_name(name).is_err(), "{name}");
        }
        let body = serde_json::to_vec(&json!({"schemaVersion":2,"config":{"digest":format!("sha256:{}","a".repeat(64)),"size":1},"layers":[{"digest":format!("sha256:{}","b".repeat(64)),"size":2}]})).unwrap();
        let (_, hash, blobs) = manifest(&body, None).unwrap();
        assert_eq!(blobs.len(), 2);
        assert!(manifest(&body, Some(&hash)).is_ok());
        assert!(manifest(&body, Some(&format!("sha256:{}", "c".repeat(64)))).is_err());
    }
    #[tokio::test]
    async fn fixture_blob_resumes_and_verifies_digest() {
        let body = b"abcdef";
        let hash = format!("sha256:{:x}", crate::hash::hexd(Sha256::digest(body)));
        let directory = std::env::temp_dir().join(format!(
            "lml-library-fixture-{}",
            crate::toolchain::workbench::token()
        ));
        fs::create_dir_all(&directory).unwrap();
        fs::write(
            directory.join(format!("sha256-{}.part", digest(&hash).unwrap())),
            b"abc",
        )
        .unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut data = vec![0u8; 4096];
            let n = stream.read(&mut data).await.unwrap();
            assert!(String::from_utf8_lossy(&data[..n])
                .to_ascii_lowercase()
                .contains("range: bytes=3-"));
            stream.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nConnection: close\r\n\r\ndef").await.unwrap();
        });
        let state = ModelResourcesState::default();
        blob(
            &state,
            (&format!("http://{address}"), "library/test"),
            &hash,
            6,
            &directory,
            "fixture-library-resume",
            &client(true).unwrap(),
            &None,
            None,
        )
        .await
        .unwrap();
        server.await.unwrap();
        let target = directory.join(format!("sha256-{}", digest(&hash).unwrap()));
        assert_eq!(fs::read(&target).unwrap(), body);
        assert!(hash_file(
            &state,
            &target,
            "fixture-library-resume",
            6,
            &format!("sha256:{}", "0".repeat(64))
        )
        .await
        .is_err());
        fs::remove_dir_all(directory).unwrap();
    }
    #[tokio::test]
    async fn fixture_cancellation_stops_waiting_for_headers() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let id = "fixture-library-cancel";
        let state = ModelResourcesState::default();
        let _guard = state.job(id).unwrap();
        let cancel_state = state.clone();
        let server = tokio::spawn(async move {
            let (_stream, _) = listener.accept().await.unwrap();
            cancel_state.mark_cancelled(id);
            tokio::time::sleep(Duration::from_millis(250)).await;
        });
        let result = cancellable(
            &state,
            id,
            get_manifest(
                &format!("http://{address}"),
                "library/test",
                "latest",
                &client(true).unwrap(),
            ),
        )
        .await;
        assert!(result.unwrap_err().starts_with("任务已取消"));
        server.await.unwrap();
    }
    #[test]
    fn library_futures_fit_normal_worker_stack() {
        let state = ModelResourcesState::default();
        let request = json!({"model":"test","digest":format!("sha256:{}","a".repeat(64))});
        assert!(std::mem::size_of_val(&download(&state, &request, &None, None)) < 65536);
    }
}

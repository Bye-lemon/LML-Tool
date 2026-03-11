//! 从 Ollama 注册表拉取模型（不依赖本地 Ollama 进程）
//! 使用 Docker Distribution V2 API：Accept: application/vnd.docker.distribution.manifest.v2+json

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::OnceLock;

use futures_util::StreamExt;

static HTTP_CLIENT: OnceLock<Client> = OnceLock::new();

fn client() -> &'static Client {
    HTTP_CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent("lml-tool/1.0 (Ollama registry client)")
            .build()
            .expect("reqwest client")
    })
}

const REGISTRY: &str = "https://registry.ollama.ai";
const MANIFEST_ACCEPT: &str = "application/vnd.docker.distribution.manifest.v2+json";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ManifestV2 {
    #[serde(rename = "schemaVersion")]
    schema_version: u32,
    #[serde(default)]
    config: Option<ManifestLayer>,
    #[serde(default)]
    layers: Vec<ManifestLayer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ManifestLayer {
    #[serde(default)]
    digest: String,
    #[serde(default)]
    #[serde(rename = "mediaType")]
    media_type: String,
    size: u64,
}

/// 解析模型名与 tag（对外供调用方拼目录名等）
pub fn parse_model_ref_public(name: &str) -> (String, String) {
    parse_model_ref(name)
}

/// 解析模型名与 tag，如 "llama2" -> ("library/llama2", "latest"), "org/name:tag" -> ("org/name", "tag")
fn parse_model_ref(name: &str) -> (String, String) {
    let name = name.trim();
    let (repo, tag) = if let Some(i) = name.rfind(':') {
        let (r, t) = name.split_at(i);
        (r.trim(), t[1..].trim())
    } else {
        (name, "latest")
    };
    let repo = if repo.contains('/') {
        repo.to_string()
    } else {
        format!("library/{}", repo)
    };
    let tag = if tag.is_empty() { "latest" } else { tag };
    (repo, tag.to_string())
}

/// 拉取 Ollama 模型到指定目录：写入 manifest 与 blobs 子目录，与 Ollama 本地布局兼容
pub async fn pull(model_ref: &str, dest_dir: &Path) -> Result<String, String> {
    let (repo, tag) = parse_model_ref(model_ref);
    let url = format!("{}/v2/{}/manifests/{}", REGISTRY, repo, tag);

    let resp = client()
        .get(&url)
        .header("Accept", MANIFEST_ACCEPT)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("获取 manifest 失败 {}: {}", status, body));
    }

    let manifest: ManifestV2 = resp.json().await.map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let blobs_dir = dest_dir.join("blobs");
    std::fs::create_dir_all(&blobs_dir).map_err(|e| e.to_string())?;

    let mut layers = manifest.layers.clone();
    if let Some(c) = &manifest.config {
        if !c.digest.is_empty() {
            layers.insert(0, c.clone());
        }
    }

    for layer in &layers {
        if layer.digest.is_empty() {
            continue;
        }
        let blob_url = format!("{}/v2/{}/blobs/{}", REGISTRY, repo, layer.digest);
        let filename = layer.digest.replace(':', "-");
        let blob_path = blobs_dir.join(&filename);

        // 断点续传：若已有部分文件，优先使用 Range 续传；若服务端不支持，则回退为覆盖下载。
        let mut existing_len: u64 = 0;
        if blob_path.exists() {
            let meta = std::fs::metadata(&blob_path).map_err(|e| e.to_string())?;
            existing_len = meta.len();
            if existing_len == layer.size {
                continue;
            }
            if existing_len > layer.size {
                // 异常情况：本地文件比期望大，直接覆盖重新下载
                existing_len = 0;
                let _ = std::fs::remove_file(&blob_path);
            }
        }

        let mut req = client().get(&blob_url);
        if existing_len > 0 {
            req = req.header("Range", format!("bytes={}-", existing_len));
        }
        let resp = req.send().await.map_err(|e| e.to_string())?;
        let status = resp.status();
        if !(status.is_success() || status.as_u16() == 206) {
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("下载 blob {} 失败 {}: {}", layer.digest, status, body));
        }

        // 若请求了 Range 但服务端返回 200，说明不支持续传：覆盖重下
        let overwrite = existing_len > 0 && status.as_u16() == 200;
        if overwrite {
            existing_len = 0;
            let _ = std::fs::remove_file(&blob_path);
        }

        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(existing_len > 0 && !overwrite)
            .truncate(existing_len == 0 || overwrite)
            .open(&blob_path)
            .map_err(|e| e.to_string())?;

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            use std::io::Write;
            file.write_all(&chunk).map_err(|e| e.to_string())?;
        }

        // 基本校验：若已知 size，确保长度一致
        let meta = std::fs::metadata(&blob_path).map_err(|e| e.to_string())?;
        if meta.len() != layer.size {
            return Err(format!(
                "blob {} 下载大小不匹配：期望 {}，实际 {}",
                layer.digest, layer.size, meta.len()
            ));
        }
    }

    let manifest_path = dest_dir.join("manifest.json");
    let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    std::fs::write(&manifest_path, manifest_json).map_err(|e| e.to_string())?;

    Ok(dest_dir.to_string_lossy().to_string())
}

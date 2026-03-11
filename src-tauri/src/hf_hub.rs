//! 纯 Rust 实现 Hugging Face Hub 仓库下载，支持断点续传、进度、暂停/继续。
//! API: GET /api/{repo_type}s/{repo_id}/tree/{revision}?recursive=true
//! 文件下载: GET https://huggingface.co/{repo_type_prefix}{repo_id}/resolve/{revision}/{path}
//! 断点续传: Range: bytes=current_len-

use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::OnceLock;

/// 进度事件，前端用于进度条与日志
#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub file_index: u32,
    pub total_files: u32,
    pub file_path: String,
    pub file_done: u64,
    pub file_total: u64,
    pub total_done: u64,
    pub total_size: u64,
    pub log: String,
}

const HF_ENDPOINT: &str = "https://huggingface.co";
const HF_MIRROR: &str = "https://hf-mirror.com";

fn base_url(use_mirror: bool) -> &'static str {
    if use_mirror {
        HF_MIRROR
    } else {
        HF_ENDPOINT
    }
}

fn format_bytes(n: u64) -> String {
    if n >= 1_073_741_824 {
        format!("{:.2} GB", n as f64 / 1_073_741_824.0)
    } else if n >= 1_048_576 {
        format!("{:.2} MB", n as f64 / 1_048_576.0)
    } else if n >= 1024 {
        format!("{:.2} KB", n as f64 / 1024.0)
    } else {
        format!("{} B", n)
    }
}

static HTTP_CLIENT: OnceLock<Client> = OnceLock::new();

fn client() -> &'static Client {
    HTTP_CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent("lml-tool/1.0 (HF snapshot download)")
            .build()
            .expect("reqwest client")
    })
}

/// repo_type: "model" | "dataset" | "space"
fn repo_type_prefix(repo_type: &str) -> &'static str {
    match repo_type {
        "dataset" => "datasets/",
        "space" => "spaces/",
        _ => "",
    }
}

#[derive(Debug, Deserialize)]
struct TreeItem {
    #[serde(rename = "type")]
    item_type: String,
    path: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    #[allow(dead_code)]
    oid: String,
    #[serde(default)]
    lfs: Option<LfsInfo>,
}

#[derive(Debug, Deserialize)]
struct LfsInfo {
    #[serde(default)]
    size: u64,
    #[serde(default)]
    #[allow(dead_code)]
    oid: String,
}

/// 树 API 可能返回单页数组，或带分页的结构
#[derive(Debug, Deserialize)]
struct TreePage {
    #[serde(default)]
    items: Option<Vec<TreeItem>>,
    #[serde(rename = "nextCursor", default)]
    next_cursor: Option<String>,
}

/// 递归列出仓库内所有文件（跟随 nextCursor 分页）
pub async fn list_repo_tree(
    repo_id: &str,
    revision: &str,
    repo_type: &str,
    token: Option<&str>,
    use_mirror: bool,
) -> Result<Vec<RepoFile>, String> {
    let base = base_url(use_mirror);
    let rt = if repo_type.is_empty() { "model" } else { repo_type };
    let revision = urlencoding::encode(revision);
    let url = format!(
        "{}/api/{}s/{}/tree/{}",
        base, rt, repo_id, revision.as_ref()
    );

    let mut all = Vec::new();
    let mut cursor: Option<String> = None;

    loop {
        let mut req = client().get(&url).query(&[("recursive", "true")]);
        if let Some(c) = &cursor {
            req = req.query(&[("cursor", c.as_str())]);
        }
        if let Some(t) = token {
            if !t.is_empty() {
                req = req.header("Authorization", format!("Bearer {}", t));
            }
        }

        let resp = req.send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("列表 tree 失败 {}: {}", status, body));
        }

        let body = resp.text().await.map_err(|e| e.to_string())?;
        // 尝试解析为数组（直接返回 [ {...}, ... ]）
        if let Ok(items) = serde_json::from_str::<Vec<TreeItem>>(&body) {
            for it in items {
                if it.item_type == "file" {
                    let size = it.lfs.as_ref().map(|l| l.size).unwrap_or(it.size);
                    all.push(RepoFile {
                        path: it.path,
                        size,
                    });
                }
            }
            break;
        }
        // 尝试解析为分页结构 { items, nextCursor }
        if let Ok(page) = serde_json::from_str::<TreePage>(&body) {
            if let Some(items) = page.items {
                for it in items {
                    if it.item_type == "file" {
                        let size = it.lfs.as_ref().map(|l| l.size).unwrap_or(it.size);
                        all.push(RepoFile { path: it.path, size });
                    }
                }
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        } else {
            return Err("无法解析 tree 响应".to_string());
        }
    }

    Ok(all)
}

#[derive(Debug)]
pub struct RepoFile {
    pub path: String,
    pub size: u64,
}

/// 解析 repo_id 中的 repo_type（若为 datasets/xxx 或 spaces/xxx）
pub fn parse_repo_id_and_type(input: &str) -> (String, String) {
    let s = input.trim();
    if s.starts_with("datasets/") {
        (s.trim_start_matches("datasets/").to_string(), "dataset".to_string())
    } else if s.starts_with("spaces/") {
        (s.trim_start_matches("spaces/").to_string(), "space".to_string())
    } else {
        (s.to_string(), "model".to_string())
    }
}

/// 构建单文件 resolve URL
fn resolve_url(
    base: &str,
    repo_id: &str,
    revision: &str,
    repo_type: &str,
    path: &str,
) -> String {
    let prefix = repo_type_prefix(repo_type);
    let path_enc = urlencoding::encode(path);
    format!(
        "{}/{}{}/resolve/{}/{}",
        base, prefix, repo_id, revision, path_enc.as_ref()
    )
}

/// 暂停标记：返回给前端表示用户点击了暂停
pub const PAUSED_MESSAGE: &str = "__PAUSED__";

/// 下载单个文件，支持断点续传与按块进度回调
async fn download_file_resumable<F, C>(
    use_mirror: bool,
    repo_id: &str,
    revision: &str,
    repo_type: &str,
    file: &RepoFile,
    local_dir: &Path,
    token: Option<&str>,
    file_index: u32,
    total_files: u32,
    total_done_before_file: u64,
    total_size: u64,
    on_progress: &mut F,
    should_cancel: &mut C,
) -> Result<u64, String>
where
    F: FnMut(ProgressEvent),
    C: FnMut() -> bool,
{
    let base = base_url(use_mirror);
    let url = resolve_url(base, repo_id, revision, repo_type, &file.path);
    let local_path = local_dir.join(&file.path);

    if let Some(parent) = local_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let mut start_byte: u64 = 0;
    if local_path.exists() {
        let meta = std::fs::metadata(&local_path).map_err(|e| e.to_string())?;
        start_byte = meta.len();
        if start_byte >= file.size {
            return Ok(file.size);
        }
    }

    let mut req = client()
        .get(&url)
        .header("Accept", "application/octet-stream");
    if let Some(t) = token {
        if !t.is_empty() {
            req = req.header("Authorization", format!("Bearer {}", t));
        }
    }
    if start_byte > 0 {
        req = req.header("Range", format!("bytes={}-", start_byte));
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    if !status.is_success() && status.as_u16() != 206 {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("下载 {} 失败 {}: {}", file.path, status, body));
    }

    let mut file_done = start_byte;
    let mut total_done = total_done_before_file + start_byte;
    let file_total = file.size;

    on_progress(ProgressEvent {
        file_index,
        total_files,
        file_path: file.path.clone(),
        file_done,
        file_total,
        total_done,
        total_size,
        log: format!(
            "正在下载 ({}/{}) {} … {}/{}",
            file_index + 1,
            total_files,
            file.path,
            file_done,
            file_total
        ),
    });

    let mut stream = resp.bytes_stream();
    let mut mode = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .append(start_byte > 0)
        .open(&local_path)
        .map_err(|e| e.to_string())?;
    use std::io::Write;

    while let Some(item) = stream.next().await {
        if should_cancel() {
            mode.flush().map_err(|e| e.to_string())?;
            return Err(PAUSED_MESSAGE.to_string());
        }
        let chunk = item.map_err(|e| e.to_string())?;
        let len = chunk.len() as u64;
        mode.write_all(&chunk).map_err(|e| e.to_string())?;
        file_done += len;
        total_done += len;
        on_progress(ProgressEvent {
            file_index,
            total_files,
            file_path: file.path.clone(),
            file_done,
            file_total,
            total_done,
            total_size,
            log: format!(
                "正在下载 ({}/{}) {} … {}/{} ({:.1}%)",
                file_index + 1,
                total_files,
                file.path,
                file_done,
                file_total,
                if file_total > 0 {
                    100.0 * file_done as f64 / file_total as f64
                } else {
                    0.0
                }
            ),
        });
    }

    mode.flush().map_err(|e| e.to_string())?;
    Ok(file_done)
}

/// 下载整个仓库到 local_dir，支持断点续传、进度回调与暂停
pub async fn snapshot_download<F, C>(
    repo_id: &str,
    revision: &str,
    repo_type: &str,
    local_dir: &Path,
    token: Option<&str>,
    use_mirror: bool,
    mut on_progress: F,
    mut should_cancel: C,
) -> Result<String, String>
where
    F: FnMut(ProgressEvent) + Send,
    C: FnMut() -> bool + Send,
{
    let revision = if revision.is_empty() { "main" } else { revision };
    let repo_type = if repo_type.is_empty() { "model" } else { repo_type };

    std::fs::create_dir_all(local_dir).map_err(|e| e.to_string())?;

    let files = list_repo_tree(repo_id, revision, repo_type, token, use_mirror).await?;
    if files.is_empty() {
        return Err("仓库中暂无文件".to_string());
    }
    let total_files = files.len() as u32;
    let total_size: u64 = files.iter().map(|f| f.size).sum();
    let mut total_done: u64 = 0;

    on_progress(ProgressEvent {
        file_index: 0,
        total_files,
        file_path: String::new(),
        file_done: 0,
        file_total: 0,
        total_done: 0,
        total_size,
        log: format!("共 {} 个文件，总大小 {}，开始下载…", total_files, format_bytes(total_size)),
    });

    for (index, file) in files.iter().enumerate() {
        if should_cancel() {
            return Err(PAUSED_MESSAGE.to_string());
        }
        let file_index = index as u32;
        match download_file_resumable(
            use_mirror,
            repo_id,
            revision,
            repo_type,
            file,
            local_dir,
            token,
            file_index,
            total_files,
            total_done,
            total_size,
            &mut on_progress,
            &mut should_cancel,
        )
        .await
        {
            Ok(n) => total_done += n,
            Err(e) => {
                if e == PAUSED_MESSAGE {
                    return Err(PAUSED_MESSAGE.to_string());
                }
                return Err(format!("{}: {}", file.path, e));
            }
        }
    }

    Ok(local_dir.to_string_lossy().to_string())
}

use std::collections::HashSet;
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const GITHUB_API_PROXY_PREFIX: &str = "https://gh-proxy.org/https://api.github.com";
const ALLOWED_PROXY_DOMAINS: [&str; 4] = [
    "gh-proxy.org",
    "v4.gh-proxy.org",
    "v6.gh-proxy.org",
    "cdn.gh-proxy.org",
];
const MAX_RETRIES: usize = 3;
const REPO_META_LIMIT: usize = 512 * 1024;
const BRANCHES_LIMIT: usize = 1024 * 1024;
const RELEASES_LIMIT: usize = 4 * 1024 * 1024;
const CONTENTS_LIMIT: usize = 1024 * 1024;
const README_RAW_LIMIT: usize = 2 * 1024 * 1024;
const README_PREVIEW_MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhProxyReleaseAsset {
    pub name: String,
    pub size: u64,
    pub download_count: u64,
    pub browser_download_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhProxyRelease {
    pub id: u64,
    pub tag_name: String,
    pub name: String,
    pub prerelease: bool,
    pub published_at: String,
    pub body: String,
    pub assets: Vec<GhProxyReleaseAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhProxyRepoInspection {
    pub owner: String,
    pub repo: String,
    pub repo_exists: bool,
    pub default_branch: Option<String>,
    pub branches: Vec<String>,
    pub releases: Vec<GhProxyRelease>,
    pub releases_loaded: bool,
    pub error_kind: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GhProxyReadmeInspection {
    pub files: Vec<String>,
    pub selected_path: Option<String>,
    pub content: String,
    pub truncated: bool,
}

#[derive(Deserialize)]
struct ApiReleaseAsset {
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    download_count: u64,
    #[serde(default)]
    browser_download_url: String,
}

#[derive(Deserialize)]
struct ApiRelease {
    #[serde(default)]
    id: u64,
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<ApiReleaseAsset>,
}

fn validate_repo_segment(segment: &str, field: &str) -> Result<String, String> {
    let trimmed = segment.trim();
    if trimmed.is_empty() || trimmed.len() > 100 {
        return Err(format!("{field}长度无效"));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(format!("{field}格式无效"));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(format!("{field}包含不支持的字符"));
    }
    Ok(trimmed.to_string())
}

fn validate_ref_or_path(value: &str, field: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err(format!("{field}长度无效"));
    }
    if trimmed.chars().any(char::is_control) || trimmed.contains('\\') {
        return Err(format!("{field}包含非法字符"));
    }
    if trimmed.split('/').any(|seg| seg == "..") {
        return Err(format!("{field}不得包含 .. 路径段"));
    }
    Ok(trimmed.to_string())
}

fn validate_proxy_domain(domain: Option<String>) -> Result<&'static str, String> {
    let Some(raw) = domain else {
        return Ok(ALLOWED_PROXY_DOMAINS[0]);
    };
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return Ok(ALLOWED_PROXY_DOMAINS[0]);
    }
    ALLOWED_PROXY_DOMAINS
        .iter()
        .copied()
        .find(|allowed| *allowed == trimmed)
        .ok_or_else(|| "不支持的加速节点域名".to_string())
}

fn percent_encode_segment(segment: &str) -> String {
    let Ok(mut url) = reqwest::Url::parse("https://example.invalid") else {
        return String::new();
    };
    if let Ok(mut segments) = url.path_segments_mut() {
        segments.push(segment);
    }
    url.path().trim_start_matches('/').to_string()
}

fn encode_path_segments(path: &str) -> String {
    let Ok(mut url) = reqwest::Url::parse("https://example.invalid") else {
        return String::new();
    };
    if let Ok(mut segments) = url.path_segments_mut() {
        for seg in path.split('/').filter(|seg| !seg.is_empty()) {
            segments.push(seg);
        }
    }
    url.path().trim_start_matches('/').to_string()
}

fn is_rate_limited(status: Option<u16>, data: Option<&Value>) -> bool {
    if status == Some(403) {
        return true;
    }
    data.and_then(|v| v.get("message"))
        .and_then(Value::as_str)
        .is_some_and(|msg| msg.to_ascii_lowercase().contains("rate limit"))
}

fn is_not_found(status: Option<u16>, data: Option<&Value>) -> bool {
    status == Some(404)
        || data
            .and_then(|v| v.get("message"))
            .and_then(Value::as_str)
            .is_some_and(|msg| msg == "Not Found")
}

fn build_client() -> Result<reqwest::Client, String> {
    super::network_proxy::builder_for(&super::network_proxy::get_network_proxy()?)?
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("lml-tool-desktop")
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))
}

async fn fetch_github_api_json(
    client: &reqwest::Client,
    api_path: &str,
    max_bytes: usize,
) -> Result<(u16, Option<Value>), String> {
    let url = format!("{GITHUB_API_PROXY_PREFIX}{api_path}");
    let mut last_status = 0u16;
    let mut last_data: Option<Value> = None;

    for attempt in 0..=MAX_RETRIES {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(300 * attempt as u64)).await;
        }
        let response = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("请求加速节点失败：{e}"))?;
        let status = response.status().as_u16();
        let bytes = crate::bounded_http::read_limited(response, max_bytes).await?;
        let data = serde_json::from_slice::<Value>(&bytes).ok();
        last_status = status;
        if !is_rate_limited(Some(status), data.as_ref()) {
            return Ok((status, data));
        }
        last_data = data;
    }

    Ok((last_status, last_data))
}

async fn fetch_text_with_retry(
    client: &reqwest::Client,
    url: &str,
    max_bytes: usize,
) -> Option<String> {
    for attempt in 0..=MAX_RETRIES {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(300 * attempt as u64)).await;
        }
        let Ok(response) = client.get(url).send().await else {
            return None;
        };
        let status = response.status().as_u16();
        if response.status().is_success() {
            let bytes = crate::bounded_http::read_limited(response, max_bytes)
                .await
                .ok()?;
            return Some(String::from_utf8_lossy(&bytes).into_owned());
        }
        if status != 403 {
            return None;
        }
    }
    None
}

fn map_api_release(release: ApiRelease) -> GhProxyRelease {
    let tag_name = release.tag_name;
    let name = release
        .name
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| tag_name.clone());
    GhProxyRelease {
        id: release.id,
        tag_name,
        name,
        prerelease: release.prerelease,
        published_at: release.published_at.unwrap_or_default(),
        body: release.body.unwrap_or_default(),
        assets: release
            .assets
            .into_iter()
            .map(|asset| GhProxyReleaseAsset {
                name: asset.name,
                size: asset.size,
                download_count: asset.download_count,
                browser_download_url: asset.browser_download_url,
            })
            .collect(),
    }
}

fn parse_releases_json(data: &Value) -> Option<Vec<GhProxyRelease>> {
    if let Ok(items) = serde_json::from_value::<Vec<ApiRelease>>(data.clone()) {
        return Some(
            items
                .into_iter()
                .filter(|item| !item.draft)
                .map(map_api_release)
                .collect(),
        );
    }
    if data.get("tag_name").and_then(Value::as_str).is_some() {
        let single = serde_json::from_value::<ApiRelease>(data.clone()).ok()?;
        return Some(if single.draft {
            Vec::new()
        } else {
            vec![map_api_release(single)]
        });
    }
    None
}

fn sort_branches(branches: Vec<String>, default_branch: Option<&str>) -> Vec<String> {
    const COMMON: [&str; 9] = [
        "main", "master", "dev", "develop", "next", "nightly", "canary", "beta", "release",
    ];
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let default_trimmed = default_branch.map(str::trim).filter(|s| !s.is_empty());
    if let Some(def) = default_trimmed {
        seen.insert(def.to_string());
        out.push(def.to_string());
    }
    let mut rest = Vec::new();
    for raw in branches {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            rest.push(trimmed.to_string());
        }
    }
    rest.sort_by(|a, b| {
        let a_lower = a.to_ascii_lowercase();
        let b_lower = b.to_ascii_lowercase();
        let ai = COMMON.iter().position(|name| *name == a_lower);
        let bi = COMMON.iter().position(|name| *name == b_lower);
        match (ai, bi) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => a_lower.cmp(&b_lower).then_with(|| a.cmp(b)),
        }
    });
    out.extend(rest);
    out
}

fn is_valid_locale_ext(ext: &str) -> bool {
    let mut parts = ext.split('-');
    let Some(first) = parts.next() else {
        return false;
    };
    if !(2..=4).contains(&first.len()) || !first.bytes().all(|b| b.is_ascii_lowercase()) {
        return false;
    }
    match (parts.next(), parts.next()) {
        (None, None) => true,
        (Some(second), None) => {
            (2..=4).contains(&second.len())
                && second
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        }
        _ => false,
    }
}

fn is_readme_file_name(name: &str) -> bool {
    const DOC_EXTS: [&str; 9] = [
        "md", "markdown", "mdown", "mkd", "mkdn", "mdx", "txt", "rst", "adoc",
    ];
    const EXCLUDED_EXTS: [&str; 45] = [
        "png", "jpg", "jpeg", "gif", "svg", "webp", "avif", "ico", "bmp", "pdf", "zip", "tar",
        "gz", "bz2", "xz", "7z", "rar", "exe", "dmg", "apk", "deb", "rpm", "json", "yml", "yaml",
        "toml", "xml", "ini", "cfg", "conf", "lock", "js", "mjs", "cjs", "ts", "tsx", "jsx", "css",
        "scss", "less", "html", "htm", "sh", "bash", "ps1",
    ];
    const EXCLUDED_CODE_EXTS: [&str; 9] = ["bat", "py", "rb", "go", "rs", "java", "c", "cpp", "h"];
    const EXCLUDED_MORE_EXTS: [&str; 2] = ["cs", "php"];

    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.contains('/') {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("readme") {
        return false;
    }
    if lower.len() > 6 {
        let next = lower.as_bytes()[6];
        if !matches!(next, b'.' | b'_' | b'-') {
            return false;
        }
    }
    let Some(dot) = lower.rfind('.') else {
        return true;
    };
    let ext = &lower[dot + 1..];
    if ext.is_empty() {
        return false;
    }
    if DOC_EXTS.contains(&ext) {
        return true;
    }
    if EXCLUDED_EXTS.contains(&ext)
        || EXCLUDED_CODE_EXTS.contains(&ext)
        || EXCLUDED_MORE_EXTS.contains(&ext)
    {
        return false;
    }
    is_valid_locale_ext(ext)
}

fn is_chinese_readme(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let file_name = lower.rsplit('/').next().unwrap_or(&lower);
    let stem = file_name
        .strip_suffix(".markdown")
        .or_else(|| file_name.strip_suffix(".mdown"))
        .or_else(|| file_name.strip_suffix(".mkdn"))
        .or_else(|| file_name.strip_suffix(".mdx"))
        .or_else(|| file_name.strip_suffix(".mkd"))
        .or_else(|| file_name.strip_suffix(".txt"))
        .or_else(|| file_name.strip_suffix(".rst"))
        .or_else(|| file_name.strip_suffix(".adoc"))
        .or_else(|| file_name.strip_suffix(".md"))
        .unwrap_or(file_name);
    let tokens: Vec<&str> = stem.split(['.', '_', '-']).collect();
    if tokens.iter().any(|tok| {
        matches!(
            *tok,
            "zh" | "cn"
                | "chs"
                | "cht"
                | "tw"
                | "hk"
                | "zhcn"
                | "zhtw"
                | "zhhk"
                | "zhhans"
                | "zhhant"
        )
    }) {
        return true;
    }
    path.contains("中文")
        || path.contains("简体")
        || path.contains("繁體")
        || path.contains("繁体")
        || lower.starts_with("zh/")
        || lower.starts_with("zh-cn/")
        || lower.starts_with("zh_cn/")
        || lower.starts_with("cn/")
        || lower.contains("/zh/readme")
        || lower.contains("/zh-cn/readme")
        || lower.contains("/zh_cn/readme")
        || lower.contains("/cn/readme")
}

fn sort_readme_paths(paths: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut unique = Vec::new();
    for raw in paths {
        let cleaned = raw.trim().trim_start_matches('/');
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_ascii_lowercase();
        if seen.insert(key) {
            unique.push(cleaned.to_string());
        }
    }
    let rank = |path: &str| -> u8 {
        let is_root = !path.contains('/');
        let lower = path.to_ascii_lowercase();
        let zh = is_chinese_readme(path);
        if lower == "readme.md" {
            0
        } else if is_root
            && matches!(
                lower.as_str(),
                "readme.markdown" | "readme.mdx" | "readme.rst" | "readme.txt"
            )
        {
            1
        } else if lower == "readme" {
            2
        } else if is_root && zh {
            3
        } else if is_root {
            4
        } else if zh {
            5
        } else {
            6
        }
    };
    unique.sort_by(|a, b| {
        rank(a)
            .cmp(&rank(b))
            .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
            .then_with(|| a.cmp(b))
    });
    unique
}

fn decode_github_base64(content: &str) -> Result<String, String> {
    let cleaned: String = content.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .map_err(|_| "README Base64 内容解码失败".to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn truncate_utf8(input: String, max_bytes: usize) -> (String, bool) {
    if input.len() <= max_bytes {
        return (input, false);
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    (input[..end].to_string(), true)
}

pub(super) fn validate_github_repo_pair(
    owner: &str,
    repo: &str,
) -> Result<(String, String), String> {
    let owner = validate_repo_segment(owner, "仓库所有者")?;
    let repo = validate_repo_segment(repo, "仓库名称")?;
    Ok((owner, repo))
}

pub(super) async fn fetch_latest_release(
    owner: &str,
    repo: &str,
    include_prerelease: bool,
) -> Result<(Option<GhProxyRelease>, String), String> {
    let (owner, repo) = validate_github_repo_pair(owner, repo)?;
    let client = build_client()?;
    let enc_owner = percent_encode_segment(&owner);
    let enc_repo = percent_encode_segment(&repo);
    let releases_path = format!("/repos/{enc_owner}/{enc_repo}/releases?per_page=10");
    let (status, data) = fetch_github_api_json(&client, &releases_path, RELEASES_LIMIT).await?;
    let checked_at = chrono::Utc::now().to_rfc3339();
    if (200..300).contains(&status) {
        let releases = data
            .as_ref()
            .and_then(parse_releases_json)
            .ok_or_else(|| "加速节点返回的 Release 数据格式无效".to_string())?;
        let latest = releases
            .into_iter()
            .find(|r| include_prerelease || !r.prerelease);
        return Ok((latest, checked_at));
    }
    if is_not_found(Some(status), data.as_ref()) {
        return Err("该 GitHub 仓库不存在或为私有仓库（404）".into());
    }
    if is_rate_limited(Some(status), data.as_ref()) {
        return Err("加速节点 API 请求受限（403，已自动重试 3 次）".into());
    }
    Err(format!("加速节点返回 HTTP {status}"))
}

#[tauri::command]
pub async fn inspect_github_repo(
    owner: String,
    repo: String,
    tag: Option<String>,
    is_latest: Option<bool>,
) -> Result<GhProxyRepoInspection, crate::error::AppError> {
    use crate::error::AppError;
    let owner = validate_repo_segment(&owner, "仓库所有者").map_err(AppError::InvalidInput)?;
    let repo = validate_repo_segment(&repo, "仓库名称").map_err(AppError::InvalidInput)?;
    let tag = match tag {
        Some(raw) if !raw.trim().is_empty() => {
            Some(validate_ref_or_path(&raw, "Tag").map_err(AppError::InvalidInput)?)
        }
        _ => None,
    };
    let latest = is_latest.unwrap_or(false);

    let client = build_client().map_err(AppError::Internal)?;
    inspect_github_repo_fetch(&client, owner, repo, tag, latest)
        .await
        .map_err(AppError::Network)
}
async fn inspect_github_repo_fetch(
    client: &reqwest::Client,
    owner: String,
    repo: String,
    tag: Option<String>,
    latest: bool,
) -> Result<GhProxyRepoInspection, String> {
    let enc_owner = percent_encode_segment(&owner);
    let enc_repo = percent_encode_segment(&repo);
    let releases_path = if let Some(ref tag_value) = tag {
        format!(
            "/repos/{enc_owner}/{enc_repo}/releases/tags/{}",
            encode_path_segments(tag_value)
        )
    } else if latest {
        format!("/repos/{enc_owner}/{enc_repo}/releases/latest")
    } else {
        format!("/repos/{enc_owner}/{enc_repo}/releases")
    };
    let repo_path = format!("/repos/{enc_owner}/{enc_repo}");
    let branches_path = format!("/repos/{enc_owner}/{enc_repo}/branches?per_page=100");

    let (releases_res, repo_res, branches_res) = tokio::join!(
        fetch_github_api_json(client, &releases_path, RELEASES_LIMIT),
        fetch_github_api_json(client, &repo_path, REPO_META_LIMIT),
        fetch_github_api_json(client, &branches_path, BRANCHES_LIMIT),
    );

    let mut releases_state = releases_res.ok();
    if latest
        && releases_state
            .as_ref()
            .is_some_and(|(status, data)| is_not_found(Some(*status), data.as_ref()))
    {
        let fallback_path = format!("/repos/{enc_owner}/{enc_repo}/releases");
        if let Ok(fallback) = fetch_github_api_json(client, &fallback_path, RELEASES_LIMIT).await {
            if (200..300).contains(&fallback.0) && fallback.1.as_ref().is_some_and(Value::is_array)
            {
                releases_state = Some(fallback);
            }
        }
    }

    let (repo_ok, default_branch) = match repo_res {
        Ok((status, Some(data))) if (200..300).contains(&status) => {
            let def = data
                .get("default_branch")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            (true, def)
        }
        _ => (false, None),
    };

    let raw_branches = match branches_res {
        Ok((status, Some(Value::Array(items)))) if (200..300).contains(&status) => items
            .into_iter()
            .filter_map(|item| {
                item.get("name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };

    let branches = sort_branches(raw_branches, default_branch.as_deref());
    let repo_exists = repo_ok || !branches.is_empty();

    let (releases, releases_loaded, error_kind, error_message) = match releases_state {
        Some((status, data)) if (200..300).contains(&status) => {
            if let Some(ref value) = data {
                if let Some(parsed) = parse_releases_json(value) {
                    (parsed, true, None, None)
                } else if is_not_found(Some(status), Some(value)) {
                    let msg = if tag.is_some() || latest {
                        "未找到该 Tag 对应的 Release 版本或仓库不存在（404）"
                    } else {
                        "该 GitHub 仓库不存在或为私有仓库（404）"
                    };
                    (
                        Vec::new(),
                        false,
                        Some("not_found".to_string()),
                        Some(msg.to_string()),
                    )
                } else {
                    (
                        Vec::new(),
                        false,
                        Some("network".to_string()),
                        Some("无法连接加速节点解析仓库信息".to_string()),
                    )
                }
            } else {
                (
                    Vec::new(),
                    false,
                    Some("network".to_string()),
                    Some("无法连接加速节点解析仓库信息".to_string()),
                )
            }
        }
        Some((status, data)) => {
            if is_not_found(Some(status), data.as_ref()) {
                let msg = if tag.is_some() || latest {
                    "未找到该 Tag 对应的 Release 版本或仓库不存在（404）"
                } else {
                    "该 GitHub 仓库不存在或为私有仓库（404）"
                };
                (
                    Vec::new(),
                    false,
                    Some("not_found".to_string()),
                    Some(msg.to_string()),
                )
            } else if is_rate_limited(Some(status), data.as_ref()) {
                (
                    Vec::new(),
                    false,
                    Some("rate_limit".to_string()),
                    Some("加速节点 API 请求受限（403，已自动重试 3 次）".to_string()),
                )
            } else {
                (
                    Vec::new(),
                    false,
                    Some("network".to_string()),
                    Some("无法连接加速节点解析仓库信息".to_string()),
                )
            }
        }
        None => (
            Vec::new(),
            false,
            Some("network".to_string()),
            Some("无法连接加速节点解析仓库信息".to_string()),
        ),
    };

    Ok(GhProxyRepoInspection {
        owner,
        repo,
        repo_exists,
        default_branch,
        branches,
        releases,
        releases_loaded,
        error_kind,
        error_message,
    })
}

#[tauri::command]
pub async fn inspect_github_readme(
    owner: String,
    repo: String,
    branch: Option<String>,
    path: Option<String>,
    proxy_domain: Option<String>,
) -> Result<GhProxyReadmeInspection, crate::error::AppError> {
    use crate::error::AppError;
    let owner = validate_repo_segment(&owner, "仓库所有者").map_err(AppError::InvalidInput)?;
    let repo = validate_repo_segment(&repo, "仓库名称").map_err(AppError::InvalidInput)?;
    let branch = match branch {
        Some(raw) if !raw.trim().is_empty() => {
            Some(validate_ref_or_path(&raw, "分支名").map_err(AppError::InvalidInput)?)
        }
        _ => None,
    };
    let requested_path = match path {
        Some(raw) if !raw.trim().is_empty() => {
            Some(validate_ref_or_path(&raw, "README 路径").map_err(AppError::InvalidInput)?)
        }
        _ => None,
    };
    let domain = validate_proxy_domain(proxy_domain).map_err(AppError::InvalidInput)?;

    let client = build_client().map_err(AppError::Internal)?;
    inspect_github_readme_fetch(&client, owner, repo, branch, requested_path, domain)
        .await
        .map_err(AppError::Network)
}
async fn inspect_github_readme_fetch(
    client: &reqwest::Client,
    owner: String,
    repo: String,
    branch: Option<String>,
    requested_path: Option<String>,
    domain: &str,
) -> Result<GhProxyReadmeInspection, String> {
    let enc_owner = percent_encode_segment(&owner);
    let enc_repo = percent_encode_segment(&repo);
    let ref_query = branch
        .as_deref()
        .map(|b| format!("?ref={}", percent_encode_segment(b)))
        .unwrap_or_default();

    let mut discovered = Vec::new();
    let mut inline_fallback: Option<(String, String)> = None;

    let contents_path = format!("/repos/{enc_owner}/{enc_repo}/contents{ref_query}");
    if let Ok((status, Some(Value::Array(items)))) =
        fetch_github_api_json(client, &contents_path, CONTENTS_LIMIT).await
    {
        if (200..300).contains(&status) {
            for item in items {
                let is_file = item.get("type").and_then(Value::as_str) == Some("file");
                let name = item.get("name").and_then(Value::as_str);
                let item_path = item.get("path").and_then(Value::as_str);
                if let (true, Some(file_name), Some(full_path)) = (is_file, name, item_path) {
                    if is_readme_file_name(file_name) {
                        discovered.push(full_path.to_string());
                    }
                }
            }
        }
    }

    if discovered.is_empty() {
        let readme_api = format!("/repos/{enc_owner}/{enc_repo}/readme{ref_query}");
        if let Ok((status, Some(data))) =
            fetch_github_api_json(client, &readme_api, CONTENTS_LIMIT).await
        {
            if (200..300).contains(&status) {
                if let Some(found_path) = data.get("path").and_then(Value::as_str) {
                    discovered.push(found_path.to_string());
                    if let Some(encoded) = data.get("content").and_then(Value::as_str) {
                        if let Ok(decoded) = decode_github_base64(encoded) {
                            inline_fallback = Some((found_path.to_string(), decoded));
                        }
                    }
                }
            }
        }
    }

    if let Some(ref req) = requested_path {
        if !discovered.iter().any(|item| item.eq_ignore_ascii_case(req)) {
            discovered.push(req.clone());
        }
    }

    let files = sort_readme_paths(discovered);
    let selected_path = requested_path.or_else(|| files.first().cloned());
    let Some(target_path) = selected_path else {
        return Ok(GhProxyReadmeInspection {
            files,
            selected_path: None,
            content: String::new(),
            truncated: false,
        });
    };

    let ref_segment = branch
        .as_deref()
        .map(encode_path_segments)
        .unwrap_or_else(|| "HEAD".to_string());
    let raw_url = format!(
        "https://{domain}/https://raw.githubusercontent.com/{enc_owner}/{enc_repo}/{ref_segment}/{}",
        encode_path_segments(&target_path)
    );

    let mut content = fetch_text_with_retry(client, &raw_url, README_RAW_LIMIT).await;
    if content.is_none() {
        if let Some((ref fallback_path, ref fallback_text)) = inline_fallback {
            if fallback_path.eq_ignore_ascii_case(&target_path) {
                content = Some(fallback_text.clone());
            }
        }
    }
    if content.is_none() {
        let content_api = format!(
            "/repos/{enc_owner}/{enc_repo}/contents/{}{ref_query}",
            encode_path_segments(&target_path)
        );
        if let Ok((status, Some(data))) =
            fetch_github_api_json(client, &content_api, CONTENTS_LIMIT).await
        {
            if (200..300).contains(&status) {
                if let Some(encoded) = data.get("content").and_then(Value::as_str) {
                    content = decode_github_base64(encoded).ok();
                }
            }
        }
    }

    let raw_content = content.ok_or_else(|| "加载 README 文档失败，请稍后重试".to_string())?;
    let (content, truncated) = truncate_utf8(raw_content, README_PREVIEW_MAX_BYTES);

    Ok(GhProxyReadmeInspection {
        files,
        selected_path: Some(target_path),
        content,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_repo_segments_and_proxy_domains() {
        assert_eq!(
            validate_repo_segment("WJQSERVER-STUDIO", "owner").unwrap(),
            "WJQSERVER-STUDIO"
        );
        assert_eq!(
            validate_repo_segment("repo.name_1", "repo").unwrap(),
            "repo.name_1"
        );
        for invalid in ["", ".", "..", "a/b", "a b", "owner?x=1", &"a".repeat(101)] {
            assert!(
                validate_repo_segment(invalid, "owner").is_err(),
                "{invalid}"
            );
        }

        assert_eq!(validate_proxy_domain(None).unwrap(), "gh-proxy.org");
        for allowed in ALLOWED_PROXY_DOMAINS {
            assert_eq!(
                validate_proxy_domain(Some(allowed.to_uppercase())).unwrap(),
                allowed
            );
        }
        assert!(validate_proxy_domain(Some("evil.example.com".into())).is_err());
    }

    #[test]
    fn encodes_segments_and_paths() {
        assert_eq!(
            percent_encode_segment("v1.0 alpha/beta"),
            "v1.0%20alpha%2Fbeta"
        );
        assert_eq!(
            encode_path_segments("docs//README 中文.md"),
            "docs/README%20%E4%B8%AD%E6%96%87.md"
        );
    }

    #[test]
    fn filters_and_sorts_readme_files_and_branches() {
        for valid in [
            "README",
            "README.md",
            "readme.zh-CN.md",
            "README_en.rst",
            "README.ja",
            "README.zh-hant",
        ] {
            assert!(is_readme_file_name(valid), "{valid} should match");
        }
        for invalid in [
            "README.png",
            "readme.ts",
            "readmes.md",
            "docs/README.md",
            "README.",
        ] {
            assert!(!is_readme_file_name(invalid), "{invalid} should not match");
        }

        assert_eq!(
            sort_branches(
                vec![
                    "zebra".into(),
                    "dev".into(),
                    "main".into(),
                    "release".into(),
                    "alpha".into()
                ],
                Some("release")
            ),
            vec!["release", "main", "dev", "alpha", "zebra"]
        );

        assert_eq!(
            sort_readme_paths(vec![
                "docs/README.md".into(),
                "README.en.md".into(),
                "README.zh-CN.md".into(),
                "README.md".into(),
                "docs/README_zh.md".into(),
                "readme.md".into(),
            ]),
            vec![
                "README.md",
                "README.zh-CN.md",
                "README.en.md",
                "docs/README_zh.md",
                "docs/README.md",
            ]
        );
    }

    #[test]
    fn parses_releases_base64_and_utf8_truncation() {
        let array_payload = json!([
            {
                "id": 1,
                "tag_name": "v1.0.0",
                "name": "",
                "draft": false,
                "prerelease": true,
                "published_at": "2026-01-01T00:00:00Z",
                "body": "notes",
                "assets": [{ "name": "app.zip", "size": 123, "download_count": 9, "browser_download_url": "https://example.com/app.zip" }]
            },
            {
                "id": 2,
                "tag_name": "v2.0.0-draft",
                "draft": true
            }
        ]);
        let parsed = parse_releases_json(&array_payload).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].name, "v1.0.0");
        assert_eq!(parsed[0].assets.len(), 1);

        let single_payload = json!({ "id": 3, "tag_name": "v3.0.0" });
        let parsed_single = parse_releases_json(&single_payload).unwrap();
        assert_eq!(parsed_single.len(), 1);
        assert_eq!(parsed_single[0].tag_name, "v3.0.0");

        let encoded = base64::engine::general_purpose::STANDARD.encode("你好世界");
        let multiline = format!("{}\n{}", &encoded[..4], &encoded[4..]);
        assert_eq!(decode_github_base64(&multiline).unwrap(), "你好世界");

        let (cut, truncated) = truncate_utf8("你好世界".to_string(), 7);
        assert!(truncated);
        assert_eq!(cut, "你好");
    }
}

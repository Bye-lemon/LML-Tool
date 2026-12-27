//! 在线导航镜像：拉取 webstack 风格 YAML，解析并缓存为 JSON；Logo 单独落盘缓存。

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

use crate::paths::{webstack_logos_cache_dir, webstack_mirror_cache_path};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct WebstackMirrorItemDto {
    pub title: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct WebstackMirrorSectionDto {
    pub heading: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subheading: Option<String>,
    pub items: Vec<WebstackMirrorItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct WebstackMirrorPayloadDto {
    pub source_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetched_at_ms: Option<i64>,
    pub sections: Vec<WebstackMirrorSectionDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_sync_error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct YamlTaxonomy {
    taxonomy: String,
    #[serde(default)]
    links: Option<Vec<YamlLink>>,
    #[serde(default)]
    list: Option<Vec<YamlListItem>>,
}

#[derive(Debug, Deserialize)]
struct YamlListItem {
    term: String,
    #[serde(default)]
    links: Vec<YamlLink>,
}

#[derive(Debug, Deserialize)]
struct YamlLink {
    title: String,
    url: String,
    #[serde(default)]
    logo: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct CacheFile {
    source_url: String,
    fetched_at_ms: i64,
    sections: Vec<WebstackMirrorSectionDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_sync_error: Option<String>,
}

fn link_to_dto(l: YamlLink) -> WebstackMirrorItemDto {
    let description = l
        .description
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let logo = l
        .logo
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    WebstackMirrorItemDto {
        title: l.title.trim().to_string(),
        url: l.url.trim().to_string(),
        logo,
        description,
    }
}

fn yaml_rows_to_sections(rows: Vec<YamlTaxonomy>) -> Vec<WebstackMirrorSectionDto> {
    let mut out = Vec::new();
    for row in rows {
        let heading = row.taxonomy.trim().to_string();
        if heading.is_empty() {
            continue;
        }
        if let Some(links) = row.links {
            let items: Vec<WebstackMirrorItemDto> = links
                .into_iter()
                .map(link_to_dto)
                .filter(|i| !i.url.is_empty())
                .collect();
            if !items.is_empty() {
                out.push(WebstackMirrorSectionDto {
                    heading: heading.clone(),
                    subheading: None,
                    items,
                });
            }
        }
        if let Some(list) = row.list {
            for entry in list {
                let term = entry.term.trim().to_string();
                if term.is_empty() {
                    continue;
                }
                let items: Vec<WebstackMirrorItemDto> = entry
                    .links
                    .into_iter()
                    .map(link_to_dto)
                    .filter(|i| !i.url.is_empty())
                    .collect();
                if !items.is_empty() {
                    out.push(WebstackMirrorSectionDto {
                        heading: heading.clone(),
                        subheading: Some(term),
                        items,
                    });
                }
            }
        }
    }
    out
}

fn parse_webstack_yaml(text: &str) -> Result<Vec<WebstackMirrorSectionDto>, String> {
    let trimmed = text.trim_start();
    let to_parse = if trimmed.starts_with("---") {
        trimmed.strip_prefix("---").unwrap_or(trimmed).trim_start()
    } else {
        trimmed
    };
    let rows: Vec<YamlTaxonomy> =
        serde_norway::from_str(to_parse).map_err(|e| format!("YAML 解析失败: {}", e))?;
    Ok(yaml_rows_to_sections(rows))
}

fn read_cache_disk() -> Result<Option<CacheFile>, String> {
    let path = webstack_mirror_cache_path();
    if !path.exists() {
        return Ok(None);
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let v: CacheFile = serde_json::from_str(&s).map_err(|e| e.to_string())?;
    Ok(Some(v))
}

fn write_cache_disk(cache: &CacheFile) -> Result<(), String> {
    let path = webstack_mirror_cache_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = serde_json::to_string_pretty(cache).map_err(|e| e.to_string())?;
    std::fs::write(&path, s).map_err(|e| e.to_string())
}

fn cache_to_payload(cache: CacheFile) -> WebstackMirrorPayloadDto {
    WebstackMirrorPayloadDto {
        source_url: cache.source_url,
        fetched_at_ms: Some(cache.fetched_at_ms),
        sections: cache.sections,
        last_sync_error: cache.last_sync_error,
    }
}

/// 仅读本地缓存；无文件时返回空列表与提示性错误文案（仍 Ok）。
pub fn load_webstack_mirror_cache() -> Result<WebstackMirrorPayloadDto, String> {
    match read_cache_disk()? {
        Some(c) => Ok(cache_to_payload(c)),
        None => Ok(WebstackMirrorPayloadDto {
            source_url: String::new(),
            fetched_at_ms: None,
            sections: vec![],
            last_sync_error: Some("尚未同步：请在 设置 → 通用 → 在线导航镜像 中点击「立即同步在线导航」，或配置自动同步间隔。".to_string()),
        }),
    }
}

/// 从网络拉取并更新缓存；失败时保留原缓存内容并写入 last_sync_error。
pub async fn sync_webstack_mirror_from_url(
    source_url: &str,
) -> Result<WebstackMirrorPayloadDto, String> {
    static SYNC: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = SYNC
        .try_lock()
        .map_err(|_| "导航镜像正在同步，请等待完成".to_string())?;
    let url = source_url.trim();
    if url.is_empty() {
        return Err("镜像 URL 为空，请在通用设置中填写。".to_string());
    }

    let client = crate::http_client::shared()?;

    let fetch_result = client
        .get(url)
        .timeout(std::time::Duration::from_secs(45))
        .header(
            reqwest::header::USER_AGENT,
            "lml-tool-desktop/0.1 (webstack mirror)",
        )
        .send()
        .await;
    let text = match fetch_result {
        Ok(resp) => {
            if !resp.status().is_success() {
                Err(format!(
                    "HTTP {} {}",
                    resp.status().as_u16(),
                    resp.status().canonical_reason().unwrap_or("")
                ))
            } else {
                match crate::bounded_http::read_limited(resp, 4 * 1024 * 1024).await {
                    Ok(bytes) => String::from_utf8(bytes)
                        .map_err(|e| format!("镜像 YAML 不是有效 UTF-8: {e}")),
                    Err(error) => Err(error),
                }
            }
        }
        Err(e) => Err(e.to_string()),
    };

    let now_ms = chrono_now_ms();

    match text {
        Ok(body) => match parse_webstack_yaml(&body) {
            Ok(sections) => {
                let cache = CacheFile {
                    source_url: url.to_string(),
                    fetched_at_ms: now_ms,
                    sections,
                    last_sync_error: None,
                };
                write_cache_disk(&cache)?;
                Ok(cache_to_payload(cache))
            }
            Err(parse_err) => merge_error_keep_cache(url, now_ms, parse_err),
        },
        Err(net_err) => merge_error_keep_cache(url, now_ms, net_err),
    }
}

fn merge_error_keep_cache(
    url: &str,
    now_ms: i64,
    err: String,
) -> Result<WebstackMirrorPayloadDto, String> {
    let prev = read_cache_disk()?;
    let cache = if let Some(mut c) = prev {
        c.source_url = url.to_string();
        c.last_sync_error = Some(err.clone());
        write_cache_disk(&c)?;
        c
    } else {
        let c = CacheFile {
            source_url: url.to_string(),
            fetched_at_ms: now_ms,
            sections: vec![],
            last_sync_error: Some(err.clone()),
        };
        write_cache_disk(&c)?;
        c
    };
    Ok(cache_to_payload(cache))
}

fn chrono_now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn logo_cache_key(url: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(url.as_bytes()))
}

fn logo_existing_cached_path(dir: &Path, key: &str) -> Option<PathBuf> {
    for ext in [".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".svg"] {
        let p = dir.join(format!("{}{}", key, ext));
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn ext_from_content_type(ct: &str) -> Option<&'static str> {
    let base = ct.split(';').next()?.trim().to_lowercase();
    if base.contains("svg") {
        return Some(".svg");
    }
    if base.contains("png") {
        return Some(".png");
    }
    if base.contains("jpeg") || base.ends_with("/jpg") {
        return Some(".jpg");
    }
    if base.contains("webp") {
        return Some(".webp");
    }
    if base.contains("gif") {
        return Some(".gif");
    }
    if base.contains("icon") || base.contains("/ico") {
        return Some(".ico");
    }
    None
}

fn ext_from_url_path(path: &str) -> Option<&'static str> {
    let seg = path
        .split('?')
        .next()?
        .split('/')
        .next_back()?
        .to_lowercase();
    if seg.ends_with(".svg") {
        Some(".svg")
    } else if seg.ends_with(".png") {
        Some(".png")
    } else if seg.ends_with(".jpg") || seg.ends_with(".jpeg") {
        Some(".jpg")
    } else if seg.ends_with(".webp") {
        Some(".webp")
    } else if seg.ends_with(".gif") {
        Some(".gif")
    } else if seg.ends_with(".ico") {
        Some(".ico")
    } else {
        None
    }
}

fn ext_from_bytes(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes[..8] == [137, 80, 78, 71, 13, 10, 26, 10] {
        return Some(".png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some(".jpg");
    }
    if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        return Some(".gif");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(".webp");
    }
    if bytes.len() >= 4 && bytes[..4] == [0x00, 0x00, 0x01, 0x00] {
        return Some(".ico");
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        let head = text
            .trim_start_matches('\u{feff}')
            .trim_start()
            .to_lowercase();
        if head.starts_with("<svg") || head.starts_with("<?xml") && head.contains("<svg") {
            return Some(".svg");
        }
    }
    None
}

fn mime_from_ext(ext: &str) -> Option<&'static str> {
    match ext {
        ".svg" => Some("image/svg+xml"),
        ".png" => Some("image/png"),
        ".jpg" | ".jpeg" => Some("image/jpeg"),
        ".webp" => Some("image/webp"),
        ".gif" => Some("image/gif"),
        ".ico" => Some("image/x-icon"),
        _ => None,
    }
}

fn image_data_url(bytes: &[u8], ext: &str) -> Result<String, String> {
    let mime = mime_from_ext(ext).ok_or_else(|| "不支持的图标格式".to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

/// 将远程 Logo 下载到系统缓存目录下 `lml-tool/webstack-logos/`，命中缓存则直接返回 data URL（前端可直接渲染）。
pub async fn cache_webstack_logo_url(url: &str) -> Result<String, String> {
    const MAX_BYTES: usize = 512 * 1024;

    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("Logo URL 为空".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("URL 无效: {}", e))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("仅支持 http(s) 图片地址".to_string());
    }

    let dir = webstack_logos_cache_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let key = logo_cache_key(trimmed);
    if let Some(p) = logo_existing_cached_path(&dir, &key) {
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| format!(".{}", s.to_lowercase()))
            .ok_or_else(|| "缓存图标扩展名无效".to_string())?;
        let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
        return image_data_url(&bytes, &ext);
    }

    let addresses = crate::bounded_http::resolve_public_addresses(&parsed).await?;
    let client = crate::bounded_http::pin_host(reqwest::Client::builder(), &parsed, &addresses)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(25))
        .user_agent("lml-tool-desktop/0.1 (webstack logo)")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Logo 下载失败 HTTP {}", resp.status().as_u16()));
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = crate::bounded_http::read_limited(resp, MAX_BYTES).await?;

    let ext = ext_from_content_type(ct.as_str())
        .or_else(|| ext_from_url_path(parsed.path()))
        .or_else(|| ext_from_bytes(&bytes))
        .ok_or_else(|| "Logo 格式无法识别，已跳过缓存".to_string())?;

    let path = dir.join(format!("{}{}", key, ext));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    image_data_url(&bytes, ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minimal_yaml() {
        let y = r#"
- taxonomy: 测试
  links:
    - title: A
      url: https://a.test
      description: ""
"#;
        let s = parse_webstack_yaml(y).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].items[0].title, "A");
    }
}

//! Unsplash API: hotlinked previews, photographer credits, and download tracking.
use super::{
    begin_transfer, cancel_hook, cancelled, check, digest, dto::*, finish_transfer, reserve,
    MaterialsState,
};
use crate::activity::TransferHandle;
use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};
use tauri_plugin_dialog::DialogExt;

const API: &str = "https://api.unsplash.com/";
const LICENSE: &str = "https://unsplash.com/license";
const CREDENTIAL: &str = "materials/unsplash/access_key";
const PAGE_SIZE: u32 = 20;
const MAX_PAGES: u32 = 100;
const MAX_JSON: usize = 1024 * 1024;
const MAX_IMAGE: usize = 40 * 1024 * 1024;
const MAX_ARCHIVE: usize = 200 * 1024 * 1024;
const CACHE_TTL: Duration = Duration::from_secs(600);
#[derive(Clone)]
struct CachedSearch {
    created: Instant,
    value: Arc<Value>,
    retrieved: String,
    remaining: Option<u32>,
    limit: Option<u32>,
}
type Cache = HashMap<String, CachedSearch>;

#[derive(Default)]
pub struct MaterialImageSearchCache(Mutex<Cache>);

fn valid_id(id: &str) -> bool {
    (6..=100).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn validate_key(key: &str) -> Result<(), String> {
    if !(16..=256).contains(&key.len())
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(
            "请输入有效的 Unsplash Access Key（16–256 个字母、数字、下划线或短横线）".into(),
        );
    }
    Ok(())
}

fn access_key() -> Result<String, String> {
    let key = crate::secrets::get_checked(CREDENTIAL)?
        .ok_or("尚未配置 Unsplash Access Key，请打开‘图片来源’进行配置")?;
    validate_key(&key)?;
    Ok(key)
}

fn clear_cache(cache: &Mutex<Cache>) -> Result<(), String> {
    cache.lock().map_err(|_| "图片搜索缓存锁失败")?.clear();
    Ok(())
}

#[tauri::command]
pub fn materials_images_source_status() -> Result<bool, crate::error::AppError> {
    materials_images_source_status_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn materials_images_source_status_cmd_inner() -> Result<bool, String> {
    Ok(crate::secrets::get_checked(CREDENTIAL)?.is_some())
}

#[tauri::command]
pub fn materials_images_set_access_key(
    cache: State<'_, MaterialImageSearchCache>,
    access_key: String,
) -> Result<(), crate::error::AppError> {
    materials_images_set_access_key_cmd_inner(cache, access_key)
        .map_err(crate::error::AppError::InvalidInput)
}
fn materials_images_set_access_key_cmd_inner(
    cache: State<'_, MaterialImageSearchCache>,
    access_key: String,
) -> Result<(), String> {
    set_access_key_inner(&cache.0, access_key)
}

fn set_access_key_inner(cache: &Mutex<Cache>, access_key: String) -> Result<(), String> {
    let key = access_key.trim();
    validate_key(key)?;
    crate::secrets::set(CREDENTIAL, key)?;
    clear_cache(cache)
}

#[tauri::command]
pub fn materials_images_remove_access_key(
    cache: State<'_, MaterialImageSearchCache>,
) -> Result<(), crate::error::AppError> {
    materials_images_remove_access_key_cmd_inner(cache).map_err(crate::error::AppError::Internal)
}
fn materials_images_remove_access_key_cmd_inner(
    cache: State<'_, MaterialImageSearchCache>,
) -> Result<(), String> {
    remove_access_key_inner(&cache.0)
}

fn remove_access_key_inner(cache: &Mutex<Cache>) -> Result<(), String> {
    crate::secrets::delete(CREDENTIAL)?;
    clear_cache(cache)
}

fn public_url(raw: &str) -> Result<Url, String> {
    if raw.len() > 4096 {
        return Err("来源链接过长".into());
    }
    let url = Url::parse(raw).map_err(|_| "来源链接无效")?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err("来源需使用不含账号密码的 HTTPS 链接".into());
    }
    let host = url.host_str().ok_or("来源缺少主机名")?;
    if host.eq_ignore_ascii_case("localhost")
        || !host.contains('.') && !host.contains(':')
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host
            .trim_matches(['[', ']'])
            .parse()
            .is_ok_and(|ip| !crate::bounded_http::is_public_ip(ip))
    {
        return Err("来源不是公网地址".into());
    }
    Ok(url)
}

fn cdn_url(raw: &str) -> Result<Url, String> {
    let url = public_url(raw)?;
    if !matches!(
        url.host_str(),
        Some("images.unsplash.com" | "hd.unsplash.com")
    ) || url.port().is_some()
    {
        return Err("图片必须使用 Unsplash 返回的 CDN 地址".into());
    }
    Ok(url)
}

fn credit_url(value: &Value) -> Option<String> {
    let mut url = Url::parse(value.as_str()?).ok()?;
    if url.host_str()? != "unsplash.com"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(url.scheme(), "http" | "https")
    {
        return None;
    }
    url.set_scheme("https").ok()?;
    let pairs: Vec<_> = url
        .query_pairs()
        .filter(|(key, _)| !key.starts_with("utm_"))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.set_query(None);
    url.query_pairs_mut()
        .extend_pairs(pairs)
        .append_pair("utm_source", "lml-tool")
        .append_pair("utm_medium", "referral");
    Some(url.to_string())
}

fn tracking_url(value: &Value, id: &str) -> Result<Url, String> {
    let url = public_url(value.as_str().ok_or("作品缺少下载上报地址")?)?;
    if url.host_str() != Some("api.unsplash.com")
        || url.port().is_some()
        || url.path() != format!("/photos/{id}/download")
        || url.fragment().is_some()
        || url
            .query_pairs()
            .any(|(key, _)| matches!(key.as_ref(), "client_id" | "access_token"))
    {
        return Err("Unsplash 下载上报地址无效".into());
    }
    Ok(url)
}

fn text(value: &Value, max: usize) -> String {
    value
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(max)
        .collect()
}

fn normalize(value: &Value, retrieved: &str) -> Option<MaterialImage> {
    let id = value["id"].as_str()?.to_owned();
    if !valid_id(&id)
        || ["premium", "is_premium", "plus"]
            .iter()
            .any(|key| value[key].as_bool() == Some(true))
    {
        return None;
    }
    let source_url = credit_url(&value["links"]["html"]);
    let creator_url = credit_url(&value["user"]["links"]["html"]);
    let original_url = value["urls"]["full"]
        .as_str()
        .and_then(|s| cdn_url(s).ok())
        .map(|u| u.to_string());
    let thumbnail_url = cdn_url(value["urls"]["small"].as_str()?).ok()?.to_string();
    let preview_url = value["urls"]["regular"]
        .as_str()
        .and_then(|s| cdn_url(s).ok())
        .map(|u| u.to_string());
    let creator = text(&value["user"]["name"], 200);
    let restriction = if source_url.is_none() || creator_url.is_none() || creator.is_empty() {
        Some("作品或摄影师署名链接缺失，无法下载".into())
    } else if original_url.is_none()
        || preview_url.is_none()
        || tracking_url(&value["links"]["download_location"], &id).is_err()
    {
        Some("Unsplash 图片或下载上报地址缺失，无法下载".into())
    } else {
        None
    };
    let mut title = text(&value["description"], 300);
    if title.is_empty() {
        title = text(&value["alt_description"], 300);
    }
    let attribution = format!("Photo by {} on Unsplash\n{}\nhttps://unsplash.com/?utm_source=lml-tool&utm_medium=referral", creator, creator_url.as_deref().unwrap_or_default());
    let dimension = |key: &str| {
        value[key]
            .as_u64()
            .filter(|n| *n > 0 && *n <= u32::MAX as u64)
            .map(|n| n as u32)
    };
    Some(MaterialImage {
        id: id.clone(),
        title: if title.is_empty() {
            "未命名图片".into()
        } else {
            title
        },
        creator: if creator.is_empty() {
            None
        } else {
            Some(creator)
        },
        creator_url,
        source_url,
        original_url,
        preview_url: preview_url.unwrap_or_else(|| thumbnail_url.clone()),
        thumbnail_url,
        provider: "unsplash".into(),
        source: "Unsplash".into(),
        width: dimension("width"),
        height: dimension("height"),
        license: "unsplash".into(),
        license_version: String::new(),
        license_url: Some(LICENSE.into()),
        attribution,
        retrieved_at: retrieved.into(),
        download_allowed: restriction.is_none(),
        restriction,
    })
}

fn translated_query(query: &str) -> String {
    match query.trim() {
        "自然" => "nature",
        "森林" => "forest",
        "山" | "山脉" | "雪山" => "mountain",
        "湖" | "湖泊" => "lake",
        "海" | "海洋" => "ocean",
        "建筑" => "architecture",
        "城市" => "city",
        "室内" => "interior",
        "咖啡" => "coffee",
        "办公" | "办公室" => "office",
        "花" | "花卉" => "flowers",
        "树" | "树木" => "trees",
        "天空" => "sky",
        "日落" => "sunset",
        "科技" => "technology",
        "抽象" => "abstract",
        "纹理" => "texture",
        "背景" => "background",
        "动物" => "animals",
        _ => query.trim(),
    }
    .to_owned()
}

fn search_url(request: &MaterialImageSearchRequest) -> Result<(Url, String), String> {
    let query = request.query.trim();
    if query.is_empty() || query.chars().count() > 128 || query.chars().any(char::is_control) {
        return Err("请输入 1–128 个字符的图片关键词".into());
    }
    if !(1..=MAX_PAGES).contains(&request.page) || ![0, 1920, 3840].contains(&request.min_long_edge)
    {
        return Err("图片分页或尺寸范围无效".into());
    }
    if !["all", "wide", "tall", "square"].contains(&request.orientation.as_str())
        || !["relevant", "latest"].contains(&request.order_by.as_str())
    {
        return Err("不支持的图片方向或类型".into());
    }
    let query = translated_query(query);
    let mut url = Url::parse(&format!("{API}search/photos")).map_err(|e| e.to_string())?;
    {
        let mut params = url.query_pairs_mut();
        params
            .append_pair("query", &query)
            .append_pair("per_page", &PAGE_SIZE.to_string())
            .append_pair("page", &request.page.to_string())
            .append_pair("order_by", &request.order_by)
            .append_pair("content_filter", "high");
        if request.orientation != "all" {
            params.append_pair(
                "orientation",
                match request.orientation.as_str() {
                    "wide" => "landscape",
                    "tall" => "portrait",
                    _ => "squarish",
                },
            );
        }
    }
    Ok((url, query))
}

fn api_headers(key: &str) -> Result<reqwest::header::HeaderMap, String> {
    let mut headers = reqwest::header::HeaderMap::new();
    let mut auth = reqwest::header::HeaderValue::from_str(&format!("Client-ID {key}"))
        .map_err(|_| "Access Key 格式无效")?;
    auth.set_sensitive(true);
    headers.insert(reqwest::header::AUTHORIZATION, auth);
    headers.insert(
        "accept-version",
        reqwest::header::HeaderValue::from_static("v1"),
    );
    Ok(headers)
}

fn client(key: &str) -> Result<Client, String> {
    super::super::network_proxy::builder_for(&super::super::network_proxy::get_network_proxy()?)?
        .default_headers(api_headers(key)?)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(45))
        .user_agent("lml-tool-materials/2 (Unsplash client)")
        .build()
        .map_err(|e| e.to_string())
}

fn status_error(response: &reqwest::Response, source: &str) -> String {
    match response.status().as_u16() {
        429 => {
            let retry = response
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            retry.map_or_else(
                || format!("{source} 请求达到频率限制，请稍后重试"),
                |seconds| format!("{source} 请求达到频率限制，请在 {seconds} 秒后重试"),
            )
        }
        401 => format!("{source} Access Key 无效，请在图片来源中更新"),
        403 if response
            .headers()
            .get("x-ratelimit-remaining")
            .is_some_and(|value| value == "0") =>
        {
            format!("{source} API 请求额度已用完，请等待额度恢复后重试")
        }
        403 => format!("{source} 拒绝当前请求，请检查应用的 API 访问权限"),
        code => format!("{source} 返回 HTTP {code}"),
    }
}

struct ApiResponse {
    body: Value,
    remaining: Option<u32>,
    limit: Option<u32>,
}
async fn read_json(client: &Client, url: Url, cancel: &AtomicBool) -> Result<ApiResponse, String> {
    check(cancel)?;
    tokio::select! {
        _ = cancelled(cancel) => Err("任务已取消".into()),
        result = async {
            let response = client.get(url).send().await.map_err(|e| {
                if e.is_timeout() { "连接 Unsplash 超时，请检查应用的网络代理设置后重试".into() }
                else { format!("Unsplash 请求失败：{e}") }
            })?;
            if !response.status().is_success() { return Err(status_error(&response, "Unsplash")); }
            let header = |name: &str| response.headers().get(name).and_then(|v| v.to_str().ok()).and_then(|s| s.parse().ok());
            let remaining = header("x-ratelimit-remaining");
            let limit = header("x-ratelimit-limit");
            let body = serde_json::from_slice(&crate::bounded_http::read_limited(response, MAX_JSON).await?).map_err(|_| "Unsplash 返回的图片记录无法解析")?;
            Ok(ApiResponse {body, remaining, limit})
        } => result,
    }
}

fn filter_results(
    value: &Value,
    request: &MaterialImageSearchRequest,
    query: String,
    retrieved: String,
    cached: bool,
    remaining_requests: Option<u32>,
    request_limit: Option<u32>,
) -> Result<MaterialImageSearchResult, String> {
    let raw = value["results"]
        .as_array()
        .ok_or("Unsplash 缺少图片结果列表")?;
    if raw.len() > PAGE_SIZE as usize {
        return Err("Unsplash 返回的单页图片数量超出范围".into());
    }
    let mut seen = HashSet::new();
    let items: Vec<_> = raw
        .iter()
        .filter_map(|v| normalize(v, &retrieved))
        .filter(|p| {
            seen.insert(p.id.clone())
                && (request.min_long_edge == 0
                    || p.width
                        .zip(p.height)
                        .is_some_and(|(w, h)| w.max(h) >= request.min_long_edge))
        })
        .collect();
    let page_count = value["total_pages"]
        .as_u64()
        .unwrap_or(1)
        .min(MAX_PAGES as u64) as u32;
    Ok(MaterialImageSearchResult {
        filtered_count: raw.len().saturating_sub(items.len()) as u32,
        items,
        page: request.page,
        page_count,
        result_count: value["total"]
            .as_u64()
            .unwrap_or(raw.len() as u64)
            .min(u32::MAX as u64) as u32,
        search_query: query,
        cached,
        retrieved_at: retrieved,
        remaining_requests,
        request_limit,
    })
}

#[tauri::command]
pub async fn materials_images_search(
    materials: State<'_, MaterialsState>,
    cache: State<'_, MaterialImageSearchCache>,
    id: String,
    request: MaterialImageSearchRequest,
) -> Result<MaterialImageSearchResult, crate::error::AppError> {
    materials_images_search_cmd_inner(materials, cache, id, request)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn materials_images_search_cmd_inner(
    materials: State<'_, MaterialsState>,
    cache: State<'_, MaterialImageSearchCache>,
    id: String,
    request: MaterialImageSearchRequest,
) -> Result<MaterialImageSearchResult, String> {
    let (_job, cancel) = reserve(&materials, &id)?;
    let activity = begin_transfer("图片素材", cancel_hook(&cancel));
    activity.detail(format!("搜索 {}", request.query.trim()));
    let outcome = search_images(&cache.0, request, cancel.clone(), &activity).await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn search_images(
    cache: &Mutex<Cache>,
    request: MaterialImageSearchRequest,
    cancel: Arc<AtomicBool>,
    activity: &TransferHandle,
) -> Result<MaterialImageSearchResult, String> {
    activity.progress(None);
    let (url, query) = search_url(&request)?;
    let key = access_key()?;
    let cache_key = format!("{}:{}", digest(key.as_bytes()), url);
    let hit = {
        let mut entries = cache.lock().map_err(|_| "图片搜索缓存锁失败")?;
        entries.retain(|_, item| item.created.elapsed() < CACHE_TTL);
        entries.get(&cache_key).cloned()
    };
    if let Some(hit) = hit {
        check(&cancel)?;
        return filter_results(
            &hit.value,
            &request,
            query,
            hit.retrieved,
            true,
            hit.remaining,
            hit.limit,
        );
    }
    let response = read_json(&client(&key)?, url.clone(), &cancel).await?;
    let value = Arc::new(response.body);
    check(&cancel)?;
    let retrieved = chrono::Utc::now().to_rfc3339();
    let result = filter_results(
        &value,
        &request,
        query,
        retrieved.clone(),
        false,
        response.remaining,
        response.limit,
    )?;
    {
        let mut entries = cache.lock().map_err(|_| "图片搜索缓存锁失败")?;
        if entries.len() >= 32 {
            if let Some(oldest) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.created)
                .map(|(key, _)| key.clone())
            {
                entries.remove(&oldest);
            }
        }
        entries.insert(
            cache_key,
            CachedSearch {
                created: Instant::now(),
                value,
                retrieved,
                remaining: response.remaining,
                limit: response.limit,
            },
        );
    }
    Ok(result)
}

fn notify(
    output: &Channel<MaterialImageProgress>,
    id: &str,
    status: &str,
    bytes: u64,
    total: Option<u64>,
    error: Option<String>,
) {
    let _ = output.send(MaterialImageProgress {
        key: id.into(),
        status: status.into(),
        bytes,
        total_bytes: total,
        error,
    });
}

async fn read_image(
    url: &str,
    cancel: &AtomicBool,
    output: &Channel<MaterialImageProgress>,
    id: &str,
    activity: Option<&TransferHandle>,
) -> Result<Vec<u8>, String> {
    check(cancel)?;
    let future = async {
        let mut url = cdn_url(url)?;
        for redirects in 0..=5 {
            let addresses = crate::bounded_http::resolve_public_addresses(&url).await?;
            let builder = super::super::network_proxy::builder_for(
                &super::super::network_proxy::get_network_proxy()?,
            )?;
            let client = crate::bounded_http::pin_host(builder, &url, &addresses)
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(12))
                .timeout(Duration::from_secs(45))
                .user_agent("lml-tool-materials/2")
                .build()
                .map_err(|e| e.to_string())?;
            let mut response = client
                .get(url.clone())
                .send()
                .await
                .map_err(|e| format!("原图下载失败：{e}"))?;
            if response.status().is_redirection() {
                if redirects == 5 {
                    return Err("原图链接重定向次数过多".into());
                }
                let location = response
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .ok_or("原图重定向缺少地址")?;
                url = cdn_url(
                    url.join(location)
                        .map_err(|_| "原图重定向地址无效")?
                        .as_str(),
                )?;
                continue;
            }
            if !response.status().is_success() {
                return Err(status_error(&response, "原图站点"));
            }
            let total = response.content_length();
            if total.is_some_and(|n| n > MAX_IMAGE as u64) {
                return Err("单张原图超过 40 MiB".into());
            }
            let mut bytes = Vec::new();
            let mut last = Instant::now();
            notify(output, id, "downloading", 0, total, None);
            if let Some(activity) = activity {
                activity.progress(total.map(|_| 0.0));
            }
            while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
                check(cancel)?;
                if bytes.len().saturating_add(chunk.len()) > MAX_IMAGE {
                    return Err("单张原图超过 40 MiB".into());
                }
                bytes.extend_from_slice(&chunk);
                if last.elapsed() >= Duration::from_millis(150) {
                    notify(output, id, "downloading", bytes.len() as u64, total, None);
                    if let Some(activity) = activity {
                        activity.progress(
                            total.map(|total| (bytes.len() as f64 / total as f64).min(1.0)),
                        );
                    }
                    last = Instant::now();
                }
            }
            notify(output, id, "downloaded", bytes.len() as u64, total, None);
            if let Some(activity) = activity {
                activity.progress(Some(1.0));
            }
            return Ok(bytes);
        }
        Err("原图下载未完成".into())
    };
    tokio::select! {
        _ = cancelled(cancel) => Err("任务已取消".into()),
        result = tokio::time::timeout(Duration::from_secs(90), future) => result.map_err(|_| "原图下载超时".to_owned())?,
    }
}

fn image_info(bytes: &[u8]) -> Result<(&'static str, u32, u32), String> {
    let format = image::guess_format(bytes).map_err(|_| "来源返回的内容不是支持的图片")?;
    let extension = match format {
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::Png => "png",
        image::ImageFormat::WebP => "webp",
        _ => return Err("当前仅支持 JPG、PNG、WebP 原图".into()),
    };
    let (width, height) = image::ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| "原图尺寸无法读取")?;
    if width == 0
        || height == 0
        || width > 30_000
        || height > 30_000
        || u64::from(width) * u64::from(height) > 100_000_000
    {
        return Err("原图画布超过 1 亿像素或单边 30000 像素".into());
    }
    Ok((extension, width, height))
}

fn add_image(
    mut zip: zip::ZipWriter<std::fs::File>,
    item: &MaterialImage,
    bytes: &[u8],
) -> Result<(zip::ZipWriter<std::fs::File>, Value), String> {
    let (extension, width, height) = image_info(bytes)?;
    let filename = format!("images/{}.{}", item.id, extension);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file(&filename, options)
        .map_err(|e| e.to_string())?;
    zip.write_all(bytes).map_err(|e| e.to_string())?;
    let record = json!({"file":filename,"sha256":digest(bytes),"bytes":bytes.len(),"width":width,"height":height,
        "sourceRecord":item,"modifications":"none in this app","downloadVariant":"full","downloadTracking":"reported before transfer","verification":{"indexRecordRefreshedAt":item.retrieved_at,
        "originalSourceVerified":false,"otherRightsVerified":false}});
    Ok((zip, record))
}

struct PartialFile(PathBuf);
impl Drop for PartialFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn publish(temp: &Path, target: &Path, cancel: &AtomicBool) -> Result<(), String> {
    check(cancel)?;
    let mut input = std::fs::File::open(temp).map_err(|e| e.to_string())?;
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|e| format!("无法新建归档（已有文件不会覆盖）：{e}"))?;
    let result = (|| {
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            check(cancel)?;
            let count = input.read(&mut buffer).map_err(|e| e.to_string())?;
            if count == 0 {
                break;
            }
            output
                .write_all(&buffer[..count])
                .map_err(|e| e.to_string())?;
        }
        output.sync_all().map_err(|e| e.to_string())?;
        check(cancel)
    })();
    drop(output);
    if result.is_err() {
        let _ = std::fs::remove_file(target);
    }
    result
}

fn validate_export(request: &MaterialImageExportRequest) -> Result<(), String> {
    if request.items.is_empty() || request.items.len() > 20 {
        return Err("请选择 1–20 张图片".into());
    }
    let mut ids = HashSet::new();
    if request.items.iter().any(|item| {
        !valid_id(&item.id)
            || !ids.insert(item.id.clone())
            || item.license != "unsplash"
            || !item.license_version.is_empty()
            || item.license_url != LICENSE
    }) {
        return Err("图片编号无效、重复或缺少适用许可".into());
    }
    Ok(())
}

fn validate_selection(item: &MaterialImage, selected: &MaterialImageRef) -> Result<(), String> {
    if item.id != selected.id || !item.download_allowed {
        return Err(item
            .restriction
            .clone()
            .unwrap_or("图片许可或来源已变化".into()));
    }
    if item.license != selected.license
        || item.license_version != selected.license_version
        || item.license_url.as_deref() != Some(selected.license_url.as_str())
    {
        return Err("许可信息已变化，请重新搜索并查看当前许可".into());
    }
    Ok(())
}

async fn checked_download<F, Fut>(
    raw: &Value,
    selected: &MaterialImageRef,
    report: F,
) -> Result<MaterialImage, String>
where
    F: FnOnce(Url) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let item = normalize(raw, &chrono::Utc::now().to_rfc3339()).ok_or("图片记录已失效或不适用")?;
    validate_selection(&item, selected)?;
    report(tracking_url(
        &raw["links"]["download_location"],
        &selected.id,
    )?)
    .await?;
    Ok(item)
}

async fn export_archive(
    request: MaterialImageExportRequest,
    target: PathBuf,
    id: &str,
    cancel: Arc<AtomicBool>,
    output: Channel<MaterialImageProgress>,
    activity: Option<&TransferHandle>,
) -> Result<MaterialExportResult, String> {
    validate_export(&request)?;
    if target.exists() {
        return Err("已有同名归档不会覆盖，请选择新文件名".into());
    }
    let filename = target
        .file_name()
        .ok_or("保存路径缺少文件名")?
        .to_string_lossy();
    let temp = target.with_file_name(format!("{filename}.part-{id}"));
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| format!("无法创建临时归档：{e}"))?;
    let _partial = PartialFile(temp.clone());
    let mut zip = zip::ZipWriter::new(file);
    let client = client(&access_key()?)?;
    let mut records = Vec::new();
    let mut attribution = String::from("图片来源与署名\n来源：Unsplash；使用 Unsplash License。下载 full 版本，本应用未修改图片。\n人物、商标等其他权利需按具体用途核对。\n\n");
    let mut total_size = 0;
    for (index, selected) in request.items.iter().enumerate() {
        let id = &selected.id;
        let result: Result<(MaterialImage, Vec<u8>), String> = async {
            check(&cancel)?;
            notify(&output, id, "checking", 0, None, None);
            let raw = read_json(
                &client,
                Url::parse(&format!("{API}photos/{id}")).map_err(|e| e.to_string())?,
                &cancel,
            )
            .await?;
            // Only a confirmed save triggers tracking. Never use the tracking response as an image URL.
            let item = checked_download(&raw.body, selected, |url| async {
                read_json(&client, url, &cancel).await.map(|_| ())
            })
            .await?;
            let bytes = read_image(
                item.original_url.as_deref().ok_or("图片缺少原图地址")?,
                &cancel,
                &output,
                id,
                activity,
            )
            .await?;
            total_size += bytes.len();
            if total_size > MAX_ARCHIVE {
                return Err("所选原图总量超过 200 MiB，请减少图片数量".into());
            }
            Ok((item, bytes))
        }
        .await;
        let (item, bytes) = match result {
            Ok(value) => value,
            Err(error) => {
                notify(
                    &output,
                    id,
                    if check(&cancel).is_err() {
                        "cancelled"
                    } else {
                        "failed"
                    },
                    0,
                    None,
                    Some(error.clone()),
                );
                return Err(format!("图片 {id}：{error}"));
            }
        };
        attribution.push_str(&format!(
            "{}\n作者：{}\n原始作品：{}\n许可：{} {}\n许可链接：{}\n来源署名：{}\n修改：无\n\n",
            item.title,
            item.creator.as_deref().unwrap_or("来源未提供"),
            item.source_url.as_deref().unwrap_or_default(),
            item.license,
            item.license_version,
            item.license_url.as_deref().unwrap_or_default(),
            item.attribution
        ));
        let next = match crate::blocking::run(move || add_image(zip, &item, &bytes)).await? {
            Ok(next) => next,
            Err(error) => {
                notify(&output, id, "failed", 0, None, Some(error.clone()));
                return Err(format!("图片 {id}：{error}"));
            }
        };
        zip = next.0;
        records.push(next.1);
        notify(&output, id, "prepared", 0, None, None);
        if let Some(activity) = activity {
            activity.progress(Some((index + 1) as f64 / request.items.len() as f64));
        }
    }
    let completed_ids: Vec<_> = request.items.iter().map(|item| item.id.clone()).collect();
    let publish_cancel = cancel.clone();
    crate::blocking::run(move || {
        check(&publish_cancel)?;
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let manifest = serde_json::to_vec_pretty(&json!({"schemaVersion":2,"exportedAt":chrono::Utc::now().to_rfc3339(),"index":"Unsplash","items":records})).map_err(|e| e.to_string())?;
        for (name, bytes) in [("source-and-license.json", manifest), ("ATTRIBUTION.txt", attribution.into_bytes())] {
            zip.start_file(name, options).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?.sync_all().map_err(|e| e.to_string())?;
        publish(&temp, &target, &publish_cancel)?;
        for id in completed_ids { notify(&output, &id, "completed", 0, None, None); }
        Ok(MaterialExportResult { path: target.to_string_lossy().into_owned(), files: request.items.len() as u32 })
    }).await?
}

#[tauri::command]
pub async fn materials_images_export(
    app: tauri::AppHandle,
    materials: State<'_, MaterialsState>,
    id: String,
    request: MaterialImageExportRequest,
    output: Channel<MaterialImageProgress>,
) -> Result<Option<MaterialExportResult>, crate::error::AppError> {
    materials_images_export_cmd_inner(app, &materials, id, request, output)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn materials_images_export_cmd_inner(
    app: tauri::AppHandle,
    materials: &MaterialsState,
    id: String,
    request: MaterialImageExportRequest,
    output: Channel<MaterialImageProgress>,
) -> Result<Option<MaterialExportResult>, String> {
    validate_export(&request)?;
    let (_job, cancel) = reserve(materials, &id)?;
    // 先登记再弹对话框：挑路径的这段时间面板上也看得见这一行。取消钩子等路径
    // 定了再挂，所以等待期间不给按钮；放弃选择时句柄一丢，行自动撤掉。
    let activity = begin_transfer("图片素材", None);
    activity.detail("等待选择保存位置");
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(format!(
            "images-{}.zip",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        ))
        .add_filter("图片与来源记录", &["zip"])
        .save_file(move |file| {
            let _ = tx.send(file);
        });
    let file = tokio::select! {
        _ = cancelled(&cancel) => {
            let error = "任务已取消".to_string();
            finish_transfer(activity, Some(&error), &cancel);
            return Err(error);
        }
        file = rx => file.map_err(|_| "保存对话框失败")?,
    };
    let Some(file) = file else {
        return Ok(None);
    };
    let target = file.into_path().map_err(|_| "仅支持本地文件路径")?;
    activity.arm(cancel_hook(&cancel));
    activity.detail(format!("导出 {} 张原图", request.items.len()));
    let outcome = export_archive(
        request,
        target,
        &id,
        cancel.clone(),
        output,
        Some(&activity),
    )
    .await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome.map(Some)
}

#[cfg(test)]
mod tests;

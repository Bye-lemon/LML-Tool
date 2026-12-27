//! GPT-Image 生图：OpenAI 兼容 `/v1/images/generations` 与 `/v1/images/edits`。

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use base64::Engine;
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::unified_config;

const ERR_BODY_MAX: usize = 800;
const MAX_EDIT_IMAGES: usize = 16;
const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;
const MAX_RESPONSE_IMAGES: usize = 16;

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        // Some compatible gateways reject requests without a User-Agent before authentication.
        .user_agent(concat!("lml-tool/", env!("CARGO_PKG_VERSION")))
        .use_rustls_tls()
        .timeout(Duration::from_secs(300))
        .connect_timeout(Duration::from_secs(30))
}

/// Image generation may involve long prompts and large base64 response bodies.
/// Use a dedicated client with extended timeout and body size limit.
fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| client_builder().build().expect("image gen reqwest client"))
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, specta::Type)]
pub struct ImageGenSettings {
    #[serde(default)]
    pub active: String,
    #[serde(default)]
    pub services: HashMap<String, ImageGenService>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, specta::Type)]
pub struct ImageGenService {
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ImageGenServiceSummary {
    pub id: String,
    pub label: String,
    pub model: String,
    pub base_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ImageGenServicesResponse {
    pub active: String,
    pub services: Vec<ImageGenServiceSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ImageGenRequest {
    pub service_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub prompt: String,
    pub quality: String,
    pub aspect_ratio: String,
    pub count: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference_image_paths: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ImageEditRequest {
    pub service_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub prompt: String,
    pub quality: String,
    pub aspect_ratio: String,
    pub count: u8,
    pub image_paths: Vec<String>,
    pub mask_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mask_base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct GeneratedImage {
    pub b64: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revised_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_format: Option<String>,
}

pub fn load_settings() -> Result<ImageGenSettings, String> {
    let snippet = unified_config::read_section("image-gen.toml")?;
    if snippet.trim().is_empty() {
        return Ok(ImageGenSettings::default());
    }
    parse_image_gen_from_snippet(&snippet)
}

fn parse_image_gen_from_snippet(snippet: &str) -> Result<ImageGenSettings, String> {
    let val: toml::Value =
        toml::from_str(snippet).map_err(|e| format!("解析 image_gen 配置失败: {e}"))?;
    let section = val.get("image_gen").cloned().unwrap_or(val);
    section
        .try_into()
        .map_err(|e| format!("解析 image_gen 配置失败: {e}"))
}

#[derive(Serialize)]
struct ImageGenTomlRoot<'a> {
    image_gen: &'a ImageGenSettings,
}

pub fn save_settings(cfg: &ImageGenSettings) -> Result<(), String> {
    let root = ImageGenTomlRoot { image_gen: cfg };
    let snippet = toml::to_string_pretty(&root).map_err(|e| e.to_string())?;
    unified_config::write_section("image-gen.toml", &snippet)
}

pub fn list_services() -> Result<ImageGenServicesResponse, String> {
    let settings = load_settings()?;
    let mut services: Vec<ImageGenServiceSummary> = settings
        .services
        .iter()
        .map(|(id, svc)| ImageGenServiceSummary {
            id: id.clone(),
            label: if svc.label.trim().is_empty() {
                id.clone()
            } else {
                svc.label.trim().to_string()
            },
            model: svc.model.trim().to_string(),
            base_url: svc.base_url.trim().to_string(),
        })
        .collect();
    services.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(ImageGenServicesResponse {
        active: settings.active.trim().to_string(),
        services,
    })
}

fn resolve_service<'a>(
    settings: &'a ImageGenSettings,
    service_id: &str,
) -> Result<&'a ImageGenService, String> {
    let id = service_id.trim();
    if id.is_empty() {
        return Err("请选择服务".to_string());
    }
    settings
        .services
        .get(id)
        .ok_or_else(|| format!("未找到服务「{id}」"))
}

fn resolve_model<'a>(requested: Option<&'a str>, configured: &'a str) -> Result<&'a str, String> {
    let model = requested.unwrap_or(configured).trim();
    if model.is_empty() {
        return Err("请输入模型名称".into());
    }
    Ok(model)
}

fn normalize_openai_base(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("base_url 不能为空".to_string());
    }
    if trimmed.ends_with('#') {
        let base = trimmed
            .trim_end_matches('#')
            .trim()
            .trim_end_matches('/')
            .to_string();
        if base.is_empty() {
            return Err("base_url 无效".to_string());
        }
        return Ok(base);
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

pub fn normalize_images_url(raw: &str, endpoint: &str) -> Result<String, String> {
    let base = normalize_openai_base(raw)?;
    reqwest::Url::parse(&base).map_err(|_| "base_url 无效".to_string())?;
    let suffix = format!("/images/{endpoint}");
    if base.ends_with(&suffix) {
        return Ok(base);
    }
    if base.ends_with("/v1") {
        return Ok(format!("{base}{suffix}"));
    }
    Ok(format!("{base}/v1{suffix}"))
}

fn validate_api_key_transport(endpoint: &str, api_key: &str) -> Result<(), String> {
    if api_key.trim().is_empty() {
        return Ok(());
    }
    let url = reqwest::Url::parse(endpoint).map_err(|_| "base_url 无效".to_string())?;
    if !crate::bounded_http::credential_url_is_transport_safe(&url) {
        return Err("包含 API Key 的生图请求必须使用 HTTPS；仅允许 localhost 回环 HTTP".into());
    }
    Ok(())
}

pub fn aspect_ratio_to_size(aspect_ratio: &str) -> Option<&'static str> {
    match aspect_ratio.trim() {
        "1:1" => Some("1024x1024"),
        "16:9" => Some("1536x864"),
        "9:16" => Some("864x1536"),
        "4:3" => Some("1472x1104"),
        "3:4" => Some("1104x1472"),
        "auto" | "" => None,
        _ => None,
    }
}

/// Read response body as text, with explicit error context including
/// HTTP status, Content-Type, and Content-Length to aid debugging.
/// Uses `bytes()` first (not `text()`) so we get the raw bytes even
/// when the response body is truncated/corrupted by upstream proxies.
async fn read_response_text(
    resp: reqwest::Response,
) -> Result<(String, reqwest::StatusCode), String> {
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("unknown")
        .to_string();
    let content_length: Option<u64> = resp.content_length();

    let cl_str = || content_length.map_or(String::new(), |n| format!(", Content-Length: {n}"));

    let bytes = crate::bounded_http::read_limited(resp, MAX_RESPONSE_BYTES)
        .await
        .map_err(|e| {
            format!(
                "读取响应失败 (HTTP {}{}, Content-Type: {content_type}): {e}",
                status.as_u16(),
                cl_str(),
            )
        })?;

    if bytes.is_empty() && status.is_success() {
        return Err(format!(
            "服务返回空响应 (HTTP {}{})",
            status.as_u16(),
            cl_str()
        ));
    }

    // Try strict UTF-8 first; fall back to lossy with a note on non-success.
    let text = match String::from_utf8(bytes) {
        Ok(t) => t,
        Err(e) => {
            if status.is_success() {
                return Err(format!(
                    "响应包含非 UTF-8 数据 (HTTP {}{}, Content-Type: {content_type}): {e}",
                    status.as_u16(),
                    cl_str(),
                ));
            }
            // On error status, use lossy decode so we can still surface the error body
            String::from_utf8_lossy(&e.into_bytes()).into_owned()
        }
    };

    Ok((text, status))
}

fn truncate_body(s: &str) -> String {
    crate::text::truncate(s.trim(), ERR_BODY_MAX)
}

/// Persist only locally generated classifications, never provider text or URLs.
pub fn safe_task_error(error: &str) -> String {
    let status = ["生图失败 (HTTP ", "编辑失败 (HTTP "]
        .iter()
        .find_map(|prefix| error.strip_prefix(prefix))
        .and_then(|rest| rest.split_once("): "))
        .and_then(|(code, _)| code.parse::<u16>().ok())
        .filter(|code| (400..600).contains(code));
    let reason = match status {
        Some(401) => "身份验证未通过；请检查当前服务的凭据与认证方式。",
        Some(403) => "访问被拒绝；请检查网关访问策略、IP 限制和模型权限，不能仅据此判定 Key 错误。",
        Some(404) => "接口或模型不存在；请检查服务地址与模型名称。",
        Some(400 | 422) => "请求参数被拒绝；请检查模型支持的尺寸、画质和输出参数。",
        Some(429) => "请求受限；请检查服务配额、余额与速率限制。",
        Some(500..=599) => "网关或上游服务异常。",
        Some(_) => "服务拒绝了请求。",
        None if error == "API Key 未配置" => {
            return "API Key 未配置，任务未提交；请检查当前服务的凭据。".into()
        }
        None if error.starts_with("请求失败:") => {
            "网络请求失败；请检查连接、代理、TLS 与超时。"
        }
        None if error.starts_with("读取响应失败") => {
            "读取服务响应失败；可能发生超时或连接中断。"
        }
        None if error.starts_with("JSON 解析失败")
            || error.starts_with("响应缺少")
            || error == "API 未返回图片" =>
        {
            "服务响应格式不兼容或未返回图片。"
        }
        None => "请求未成功完成。",
    };
    let prefix = status
        .map(|code| format!("HTTP {code}："))
        .unwrap_or_default();
    format!("{prefix}{reason}服务端可能已处理或计费，请核实后显式重试；不会自动重发。")
}

fn validate_quality(quality: &str) -> Result<&str, String> {
    match quality.trim() {
        "low" | "medium" | "high" | "auto" => Ok(quality.trim()),
        other => Err(format!("无效画质选项: {other}")),
    }
}

fn validate_count(count: u8) -> Result<u8, String> {
    if (1..=10).contains(&count) {
        Ok(count)
    } else {
        Err("生成数量须在 1–10 之间".to_string())
    }
}

fn validate_background(raw: &Option<String>) -> Result<Option<&'static str>, String> {
    let Some(s) = raw.as_ref().map(|v| v.trim()).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    match s {
        "auto" => Ok(None),
        "opaque" => Ok(Some("opaque")),
        "transparent" => Ok(Some("transparent")),
        _ => Err(format!("不支持的背景选项: {s}")),
    }
}

fn effective_output_format(
    background: &Option<String>,
    output_format: &Option<String>,
) -> Result<String, String> {
    let bg = background.as_deref().unwrap_or("auto").trim();
    let fmt = output_format
        .as_deref()
        .unwrap_or("png")
        .trim()
        .to_lowercase();
    if !matches!(fmt.as_str(), "png" | "jpeg" | "webp") {
        return Err("输出格式须为 png、jpeg 或 webp".to_string());
    }
    if bg == "transparent" && fmt == "jpeg" {
        return Err("透明背景须使用 PNG 或 WebP 格式".to_string());
    }
    Ok(fmt)
}

fn tag_output_format(mut images: Vec<GeneratedImage>, fmt: &str) -> Vec<GeneratedImage> {
    for img in &mut images {
        img.output_format = Some(fmt.to_string());
    }
    images
}

fn auth_headers(api_key: &str) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let key = api_key.trim();
    if key.is_empty() {
        return Err("API Key 未配置".to_string());
    }
    let auth = format!("Bearer {key}");
    headers.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&auth).map_err(|e| e.to_string())?,
    );
    Ok(headers)
}

fn parse_generated_images(v: &Value) -> Result<Vec<GeneratedImage>, String> {
    let data = v
        .get("data")
        .and_then(|d| d.as_array())
        .ok_or_else(|| "响应缺少 data".to_string())?;
    if data.is_empty() {
        return Err("API 未返回图片".to_string());
    }
    if data.len() > MAX_RESPONSE_IMAGES {
        return Err(format!("响应包含过多图片（最多 {MAX_RESPONSE_IMAGES} 张）"));
    }
    let mut out = Vec::with_capacity(data.len());
    for item in data {
        let b64 = item
            .get("b64_json")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "响应缺少 b64_json".to_string())?;
        let revised_prompt = item
            .get("revised_prompt")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        out.push(GeneratedImage {
            b64: b64.to_string(),
            revised_prompt,
            output_format: None,
        });
    }
    Ok(out)
}

fn mime_for_path(path: &str) -> Result<&'static str, String> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => Ok("image/png"),
        "jpg" | "jpeg" => Ok("image/jpeg"),
        "webp" => Ok("image/webp"),
        other => Err(format!("不支持的图片格式: {other}")),
    }
}

fn filename_for_path(path: &str, fallback: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| fallback.to_string())
}

fn read_image_part(path: &str, fallback_name: &str) -> Result<Part, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("图片路径为空".to_string());
    }
    let mime = mime_for_path(trimmed)?;
    let bytes = std::fs::read(trimmed).map_err(|e| format!("读取图片失败 ({trimmed}): {e}"))?;
    let name = filename_for_path(trimmed, fallback_name);
    Part::bytes(bytes)
        .file_name(name)
        .mime_str(mime)
        .map_err(|e| e.to_string())
}

fn append_image_paths(form: Form, paths: &[String]) -> Result<Form, String> {
    let mut out = form;
    for (i, path) in paths.iter().enumerate() {
        if path.trim().is_empty() {
            continue;
        }
        let part = read_image_part(path, &format!("image{i}.png"))?;
        out = out.part("image", part);
    }
    Ok(out)
}

fn normalize_reference_paths(paths: &Option<Vec<String>>) -> Vec<String> {
    paths
        .as_ref()
        .map(|list| {
            list.iter()
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .take(MAX_EDIT_IMAGES)
                .collect()
        })
        .unwrap_or_default()
}

pub async fn generate_images(req: &ImageGenRequest) -> Result<Vec<GeneratedImage>, String> {
    let references = normalize_reference_paths(&req.reference_image_paths);
    // OpenAI 与多数兼容网关：带参考图应走 /images/edits，而非 multipart 打到 generations
    if !references.is_empty() {
        let edit_req = ImageEditRequest {
            service_id: req.service_id.clone(),
            model: req.model.clone(),
            prompt: req.prompt.clone(),
            quality: req.quality.clone(),
            aspect_ratio: req.aspect_ratio.clone(),
            count: req.count,
            image_paths: references,
            mask_path: None,
            mask_base64: None,
            background: req.background.clone(),
            output_format: req.output_format.clone(),
        };
        return edit_images(&edit_req).await;
    }

    let settings = load_settings()?;
    let svc = resolve_service(&settings, &req.service_id)?;
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err("请输入 prompt".to_string());
    }
    let quality = validate_quality(&req.quality)?;
    let count = validate_count(req.count)?;
    let background = validate_background(&req.background)?;
    let output_format = effective_output_format(&req.background, &req.output_format)?;
    let model = resolve_model(req.model.as_deref(), &svc.model)?;

    let url = normalize_images_url(&svc.base_url, "generations")?;
    validate_api_key_transport(&url, &svc.api_key)?;
    let headers = auth_headers(&svc.api_key)?;

    let mut body = json!({
        "model": model,
        "prompt": prompt,
        "n": count,
        "quality": quality,
    });
    if let Some(size) = aspect_ratio_to_size(&req.aspect_ratio) {
        if let Some(obj) = body.as_object_mut() {
            obj.insert("size".to_string(), json!(size));
        }
    }
    if let Some(obj) = body.as_object_mut() {
        obj.insert("output_format".to_string(), json!(output_format));
        if let Some(bg) = background {
            obj.insert("background".to_string(), json!(bg));
        }
    }

    let resp = http_client()
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let (text, status) = read_response_text(resp).await?;

    if !status.is_success() {
        return Err(format!(
            "生图失败 (HTTP {}): {}",
            status.as_u16(),
            truncate_body(&text)
        ));
    }

    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    Ok(tag_output_format(
        parse_generated_images(&v)?,
        &output_format,
    ))
}

pub async fn edit_images(req: &ImageEditRequest) -> Result<Vec<GeneratedImage>, String> {
    let settings = load_settings()?;
    let svc = resolve_service(&settings, &req.service_id)?;
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err("请输入编辑指令".to_string());
    }
    if req.image_paths.is_empty() {
        return Err("请至少上传一张原图".to_string());
    }
    if req.image_paths.len() > MAX_EDIT_IMAGES {
        return Err(format!("最多支持 {MAX_EDIT_IMAGES} 张原图"));
    }
    let quality = validate_quality(&req.quality)?;
    let count = validate_count(req.count)?;
    let background = validate_background(&req.background)?;
    let output_format = effective_output_format(&req.background, &req.output_format)?;
    let model = resolve_model(req.model.as_deref(), &svc.model)?;

    let url = normalize_images_url(&svc.base_url, "edits")?;
    let key = svc.api_key.trim();
    if key.is_empty() {
        return Err("API Key 未配置".to_string());
    }
    validate_api_key_transport(&url, key)?;

    let mut form = Form::new()
        .text("model", model.to_string())
        .text("prompt", prompt.to_string())
        .text("n", count.to_string())
        .text("quality", quality.to_string())
        .text("output_format", output_format.clone());

    if let Some(bg) = background {
        form = form.text("background", bg.to_string());
    }

    if let Some(size) = aspect_ratio_to_size(&req.aspect_ratio) {
        form = form.text("size", size.to_string());
    }

    form = append_image_paths(form, &req.image_paths)?;

    if let Some(mask_path) = req
        .mask_path
        .as_ref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let bytes =
            std::fs::read(mask_path).map_err(|e| format!("读取 mask 失败 ({mask_path}): {e}"))?;
        let name = filename_for_path(mask_path, "mask.png");
        let part = Part::bytes(bytes)
            .file_name(name)
            .mime_str("image/png")
            .map_err(|e| e.to_string())?;
        form = form.part("mask", part);
    } else if let Some(mask_b64) = req
        .mask_base64
        .as_ref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let payload = mask_b64
            .strip_prefix("data:")
            .and_then(|rest| rest.split_once(',').map(|(_, p)| p))
            .unwrap_or(mask_b64);
        let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
            .decode(payload.replace(['\n', '\r', ' '], ""))
            .map_err(|e| format!("解析 mask base64 失败: {e}"))?;
        if bytes.is_empty() {
            return Err("mask 数据为空".to_string());
        }
        let part = Part::bytes(bytes)
            .file_name("mask.png")
            .mime_str("image/png")
            .map_err(|e| e.to_string())?;
        form = form.part("mask", part);
    }

    let resp = http_client()
        .post(&url)
        .header(AUTHORIZATION, format!("Bearer {key}"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let (text, status) = read_response_text(resp).await?;

    if !status.is_success() {
        return Err(format!(
            "编辑失败 (HTTP {}): {}",
            status.as_u16(),
            truncate_body(&text)
        ));
    }

    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    Ok(tag_output_format(
        parse_generated_images(&v)?,
        &output_format,
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn request_model_overrides_service_and_legacy_requests_fall_back() {
        assert_eq!(
            super::resolve_model(Some(" gpt-image-2.5 "), "gpt-image-2").unwrap(),
            "gpt-image-2.5"
        );
        assert_eq!(
            super::resolve_model(None, "gpt-image-2").unwrap(),
            "gpt-image-2"
        );
        assert!(super::resolve_model(Some("  "), "gpt-image-2").is_err());
        let legacy = serde_json::json!({"service_id":"test", "prompt":"test", "quality":"auto", "aspect_ratio":"auto", "count":1});
        let request: super::ImageGenRequest = serde_json::from_value(legacy).unwrap();
        assert!(request.model.is_none());
    }

    use super::*;

    #[tokio::test]
    async fn image_client_sends_user_agent() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(stream.read_u8().await.unwrap());
                assert!(request.len() < 16384);
            }
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
            String::from_utf8(request).unwrap().to_lowercase()
        });
        client_builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap()
            .post(format!("http://{address}/v1/images/generations"))
            .send()
            .await
            .unwrap();
        let request = tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .unwrap()
            .unwrap();
        assert!(request.contains(concat!("user-agent: lml-tool/", env!("CARGO_PKG_VERSION"))));
    }

    #[test]
    fn task_errors_keep_status_without_provider_secrets() {
        for operation in ["生图", "编辑"] {
            for code in [400, 401, 403, 404, 422, 429, 500, 502] {
                let error = safe_task_error(&format!(
                    "{operation}失败 (HTTP {code}): secret-key reflected prompt"
                ));
                assert!(error.contains(&format!("HTTP {code}")));
                assert!(!error.contains("secret-key"));
                assert!(!error.contains("reflected prompt"));
            }
        }
        assert!(safe_task_error("生图失败 (HTTP 403): <html>secret</html>")
            .contains("不能仅据此判定 Key 错误"));
        assert!(
            !safe_task_error("请求失败: https://secret.example/?key=secret").contains("secret")
        );
        assert!(!safe_task_error("unrecognized secret").contains("secret"));
        assert!(safe_task_error("API Key 未配置").contains("任务未提交"));
    }

    #[test]
    fn normalize_strips_hash_comment() {
        assert_eq!(
            normalize_openai_base("https://api.openai.com/v1#").unwrap(),
            "https://api.openai.com/v1"
        );
    }

    #[test]
    fn normalize_images_generations_url() {
        assert_eq!(
            normalize_images_url("https://api.openai.com/v1", "generations").unwrap(),
            "https://api.openai.com/v1/images/generations"
        );
        assert_eq!(
            normalize_images_url("https://gateway.example.com", "edits").unwrap(),
            "https://gateway.example.com/v1/images/edits"
        );
        assert_eq!(
            normalize_images_url(
                "https://api.openai.com/v1/images/generations",
                "generations"
            )
            .unwrap(),
            "https://api.openai.com/v1/images/generations"
        );
    }

    #[test]
    fn image_api_key_transport_only_allows_plain_http_without_a_key_or_on_loopback() {
        assert!(
            validate_api_key_transport("http://gateway.example/v1/images/generations", "").is_ok()
        );
        assert!(validate_api_key_transport(
            "http://gateway.example/v1/images/generations",
            "secret"
        )
        .is_err());
        assert!(validate_api_key_transport(
            "http://127.0.0.1:8080/v1/images/generations",
            "secret"
        )
        .is_ok());
        assert!(validate_api_key_transport(
            "https://gateway.example/v1/images/generations",
            "secret"
        )
        .is_ok());
    }

    #[test]
    fn aspect_ratio_mapping() {
        assert_eq!(aspect_ratio_to_size("1:1"), Some("1024x1024"));
        assert_eq!(aspect_ratio_to_size("16:9"), Some("1536x864"));
        assert_eq!(aspect_ratio_to_size("9:16"), Some("864x1536"));
        assert_eq!(aspect_ratio_to_size("4:3"), Some("1472x1104"));
        assert_eq!(aspect_ratio_to_size("3:4"), Some("1104x1472"));
        assert_eq!(aspect_ratio_to_size("auto"), None);
        assert_eq!(aspect_ratio_to_size("unknown"), None);
    }

    #[test]
    fn parse_generated_images_response() {
        let v = json!({
            "data": [
                { "b64_json": "abc123", "revised_prompt": "revised" },
                { "b64_json": "def456" }
            ]
        });
        let imgs = parse_generated_images(&v).unwrap();
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0].b64, "abc123");
        assert_eq!(imgs[0].revised_prompt.as_deref(), Some("revised"));
        assert!(imgs[1].revised_prompt.is_none());
    }

    #[test]
    fn rejects_excessive_response_image_entries() {
        let value = json!({
            "data": vec![json!({"b64_json":"eA=="}); MAX_RESPONSE_IMAGES + 1]
        });
        assert!(parse_generated_images(&value)
            .unwrap_err()
            .contains("过多图片"));
    }
}

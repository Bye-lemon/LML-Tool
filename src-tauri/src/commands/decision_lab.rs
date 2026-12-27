//! System One and OpenAI Decisions transport. Exact endpoint, one request, no automatic retries.
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_IMAGE_REQUEST_BYTES: usize = 32 * 1024 * 1024;

fn validate_image_assets(payload: &Value) -> Result<bool, String> {
    use base64::Engine;
    let Some(assets) = payload.get("assets") else {
        return Ok(false);
    };
    if payload.get("input").is_some() {
        return Err("图片 assets 仅用于 System One".into());
    }
    let assets = assets.as_object().ok_or("assets 须为对象")?;
    let mut total = 0;
    for (reference, asset) in assets {
        if reference.trim().is_empty() || reference.len() > 1024 {
            return Err("图片引用无效".into());
        }
        let format = match asset.get("format").and_then(Value::as_str) {
            Some("png") => image::ImageFormat::Png,
            Some("jpg" | "jpeg") => image::ImageFormat::Jpeg,
            _ => return Err("Jev 图片仅支持 PNG、JPEG".into()),
        };
        let encoded = asset
            .get("data_base64")
            .and_then(Value::as_str)
            .ok_or("图片缺少 base64 数据")?;
        let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
            .decode(encoded)
            .map_err(|_| "图片 base64 无效")?;
        total += bytes.len();
        if bytes.len() > 16 * 1024 * 1024 || total > MAX_IMAGE_REQUEST_BYTES {
            return Err("图片超过大小限制".into());
        }
        if image::guess_format(&bytes).ok() != Some(format) {
            return Err("图片格式与内容不一致".into());
        }
        let (width, height) = image::ImageReader::with_format(std::io::Cursor::new(&bytes), format)
            .into_dimensions()
            .map_err(|_| "无法读取图片尺寸")?;
        if !(280..=1568).contains(&width) || !(280..=1568).contains(&height) {
            return Err("Jev 图片每边须为 280–1568 像素".into());
        }
        if format == image::ImageFormat::Png {
            let decoder = image::codecs::png::PngDecoder::new(std::io::Cursor::new(&bytes))
                .map_err(|_| "PNG 图片无效")?;
            if decoder.is_apng().map_err(|_| "PNG 图片无效")? {
                return Err("Jev 不支持动画 PNG".into());
            }
        }
    }
    Ok(!assets.is_empty())
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DecisionResponse {
    status: u16,
    duration_ms: f64,
    body: String,
}

fn validate_endpoint(endpoint: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(endpoint).map_err(|_| "接口地址无效")?;
    if endpoint.len() > 4096
        || !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "带 API Key 的接口须使用 HTTPS（localhost 可用 HTTP），且不得包含凭据、查询参数或片段"
                .into(),
        );
    }
    Ok(url)
}

#[tauri::command]
pub async fn run_decision_experiment(
    endpoint: String,
    api_key: String,
    payload: Value,
    timeout_seconds: u64,
    long_context: Option<bool>,
) -> Result<DecisionResponse, crate::error::AppError> {
    use crate::error::AppError;
    let url = validate_endpoint(endpoint.trim()).map_err(AppError::InvalidInput)?;
    if !(1..=300).contains(&timeout_seconds) {
        return Err(AppError::InvalidInput("超时须为 1–300 秒".into()));
    }
    if api_key.len() > 8192 || api_key.chars().any(char::is_control) {
        return Err(AppError::InvalidInput("API Key 格式无效".into()));
    }
    if !api_key.trim().is_empty() && !crate::bounded_http::credential_url_is_transport_safe(&url) {
        return Err(AppError::InvalidInput(
            "带 API Key 的接口须使用 HTTPS（localhost 可用 HTTP）".into(),
        ));
    }
    let body = serde_json::to_vec(&payload)
        .map_err(|_| AppError::InvalidInput("请求序列化失败".into()))?;
    let system_one = payload.get("state").is_some();
    let request_limit = if system_one {
        MAX_IMAGE_REQUEST_BYTES
    } else {
        MAX_BYTES
    };
    if body.len() > request_limit {
        return Err(AppError::InvalidInput(format!(
            "请求不得超过 {} MiB",
            request_limit / 1024 / 1024
        )));
    }
    let has_images = validate_image_assets(&payload).map_err(AppError::InvalidInput)?;
    let has_box = payload
        .get("questions")
        .and_then(Value::as_object)
        .is_some_and(|questions| {
            questions
                .values()
                .any(|q| q.get("type").and_then(Value::as_str) == Some("box"))
        });
    if has_box && !has_images {
        return Err(AppError::InvalidInput("Box 问题需要图片".into()));
    }
    if payload
        .get("model")
        .is_none_or(|v| v.as_str().is_none_or(|s| s.trim().is_empty()))
        || !(payload
            .get("state")
            .is_some_and(|v| v.is_string() || v.is_object() || v.is_array())
            && payload
                .get("questions")
                .is_some_and(|v| v.as_object().is_some_and(|q| !q.is_empty()))
            || payload
                .get("input")
                .is_some_and(|v| v.is_string() || v.is_array())
                && payload
                    .get("questions")
                    .is_some_and(|v| v.as_array().is_some_and(|q| !q.is_empty())))
    {
        return Err(AppError::InvalidInput(
            "请求须包含 model，以及 System One 的 state/questions 对象或 OpenAI 的 input/questions 数组".into(),
        ));
    }
    let client = crate::http_client::no_redirect().map_err(AppError::Internal)?;
    let mut request = client
        .post(url)
        .timeout(Duration::from_secs(timeout_seconds))
        .header("Content-Type", "application/json")
        .body(body);
    if has_images || has_box {
        request = request.header("TypeSafe-Danger-Zone-Images", "true");
    }
    if system_one && long_context.unwrap_or(false) {
        request = request.header("TypeSafe-Danger-Zone-Long-Context", "true");
    }
    if !api_key.trim().is_empty() {
        request = request.bearer_auth(api_key.trim());
    }
    let started = Instant::now();
    let mut response = request.send().await.map_err(|e| {
        AppError::Network(
            if e.is_timeout() {
                "请求超时"
            } else {
                "连接失败，请检查接口地址、代理和证书"
            }
            .to_string(),
        )
    })?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        AppError::Network(
            if e.is_timeout() {
                "读取响应超时"
            } else {
                "读取响应失败"
            }
            .to_string(),
        )
    })? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(AppError::Network("响应超过 2 MiB，已停止读取".into()));
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();
    // Gateways may echo request headers in error bodies; never retain the supplied key.
    let body = if api_key.trim().is_empty() {
        body
    } else {
        body.replace(api_key.trim(), "[REDACTED]")
    };
    Ok(DecisionResponse {
        status,
        duration_ms: started.elapsed().as_secs_f64() * 1000.0,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn image_payload(width: u32, height: u32) -> Value {
        use base64::Engine;
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, height)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        serde_json::json!({"model":"jev-1.14.0", "state":{"photo":"image_test"}, "assets":{"image_test":{"type":"image", "format":"png", "data_base64":base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())}},"questions":{"target":{"type":"box","instructions":"target in photo"}}})
    }

    #[test]
    fn validates_image_formats_dimensions_and_base64() {
        assert!(validate_image_assets(&image_payload(280, 280)).unwrap());
        assert!(validate_image_assets(&image_payload(279, 280)).is_err());
        assert!(validate_image_assets(&image_payload(1569, 280)).is_err());
        let mut invalid = image_payload(280, 280);
        invalid["assets"]["image_test"]["format"] = serde_json::json!("jpeg");
        assert!(validate_image_assets(&invalid).is_err());
        invalid["assets"]["image_test"]["data_base64"] = serde_json::json!("not base64");
        assert!(validate_image_assets(&invalid).is_err());
    }

    #[tokio::test]
    async fn sends_image_assets_with_opt_in_headers() {
        assert_transport(image_payload(280, 280)).await;
    }
    #[test]
    fn exact_endpoint_and_credentials() {
        assert_eq!(
            validate_endpoint("http://localhost:9000/custom/decisions")
                .unwrap()
                .path(),
            "/custom/decisions"
        );
        for url in [
            "file:///tmp/key",
            "https://user:secret@host/v1",
            "https://host/v1?key=secret",
            "https://host/v1#key",
        ] {
            assert!(validate_endpoint(url).is_err());
        }
    }

    #[tokio::test]
    async fn sends_native_payload_and_preserves_http_failure() {
        assert_transport(serde_json::json!({"model":"jev-latest", "state":"test", "questions":{"q":{"type":"noul","instructions":"valid?"}}})).await;
    }

    #[tokio::test]
    async fn sends_openai_payload_and_preserves_http_failure() {
        assert_transport(serde_json::json!({"model":"gpt-6-luna", "input":"test", "questions":[{"name":"q","type":"predicate","instructions":"valid?"}]})).await;
    }

    async fn assert_transport(payload: Value) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/custom/decisions", listener.local_addr().unwrap());
        let expected = payload.clone();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0; 4096];
            loop {
                let n = stream.read(&mut buffer).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buffer[..n]);
                if let Some(header_end) = bytes.windows(4).position(|v| v == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&bytes[..header_end]).to_lowercase();
                    let length: usize = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:"))
                        .unwrap()
                        .trim()
                        .parse()
                        .unwrap();
                    if bytes.len() >= header_end + 4 + length {
                        break;
                    }
                }
            }
            let request = String::from_utf8(bytes).unwrap();
            assert!(request.starts_with("POST /custom/decisions HTTP/1.1"));
            assert!(request
                .to_lowercase()
                .contains("authorization: bearer secret-test"));
            assert!(request.contains("\"questions\""));
            let headers = request.to_lowercase();
            assert_eq!(
                headers.contains("typesafe-danger-zone-images: true"),
                expected.get("assets").is_some()
            );
            assert_eq!(
                headers.contains("typesafe-danger-zone-long-context: true"),
                expected.get("state").is_some()
            );
            let (_, body) = request.split_once("\r\n\r\n").unwrap();
            assert_eq!(serde_json::from_str::<Value>(body).unwrap(), expected);
            let body = "{\"error\":\"secret-test rate limited\"}";
            let response = format!("HTTP/1.1 429 Too Many Requests\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
            stream.write_all(response.as_bytes()).await.unwrap();
        });
        let result =
            run_decision_experiment(endpoint, "secret-test".into(), payload, 10, Some(true))
                .await
                .unwrap();
        server.await.unwrap();
        assert_eq!(result.status, 429);
        assert!(result.body.contains("[REDACTED]"));
        assert!(!result.body.contains("secret-test"));
    }
}

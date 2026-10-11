//! System One and OpenAI Decisions transport. Exact endpoint, one request, no automatic retries.
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};

const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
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
) -> Result<DecisionResponse, String> {
    let url = validate_endpoint(endpoint.trim())?;
    if !(1..=300).contains(&timeout_seconds) {
        return Err("超时须为 1–300 秒".into());
    }
    if api_key.len() > 8192 || api_key.chars().any(char::is_control) {
        return Err("API Key 格式无效".into());
    }
    if !api_key.trim().is_empty() && !crate::bounded_http::credential_url_is_transport_safe(&url) {
        return Err("带 API Key 的接口须使用 HTTPS（localhost 可用 HTTP）".into());
    }
    let body = serde_json::to_vec(&payload).map_err(|_| "请求序列化失败")?;
    if body.len() > MAX_BYTES {
        return Err("请求不得超过 2 MiB".into());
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
        return Err("请求须包含 model，以及 System One 的 state/questions 对象或 OpenAI 的 input/questions 数组".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(timeout_seconds))
        .build()
        .map_err(|_| "HTTP 客户端初始化失败")?;
    let mut request = client
        .post(url)
        .header("Content-Type", "application/json")
        .body(body);
    if !api_key.trim().is_empty() {
        request = request.bearer_auth(api_key.trim());
    }
    let started = Instant::now();
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "请求超时"
        } else {
            "连接失败，请检查接口地址、代理和证书"
        }
        .to_string()
    })?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        if e.is_timeout() {
            "读取响应超时"
        } else {
            "读取响应失败"
        }
        .to_string()
    })? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err("响应超过 2 MiB，已停止读取".into());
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
            let (_, body) = request.split_once("\r\n\r\n").unwrap();
            assert_eq!(serde_json::from_str::<Value>(body).unwrap(), expected);
            let body = "{\"error\":\"secret-test rate limited\"}";
            let response = format!("HTTP/1.1 429 Too Many Requests\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
            stream.write_all(response.as_bytes()).await.unwrap();
        });
        let result = run_decision_experiment(endpoint, "secret-test".into(), payload, 10)
            .await
            .unwrap();
        server.await.unwrap();
        assert_eq!(result.status, 429);
        assert!(result.body.contains("[REDACTED]"));
        assert!(!result.body.contains("secret-test"));
    }
}

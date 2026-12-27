use super::protocol::handle_jsonrpc;
use crate::{audit::mcp_audit_log, GeneralSettings};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Router,
};
use serde_json::json;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

/// MCP HTTP 请求体最大字节数（JSON-RPC 单请求，防止恶意大包占内存）
const MAX_MCP_BODY_BYTES: usize = 256 * 1024;

/// MCP HTTP 鉴权 token 提取（优先：Authorization: Bearer / X-MCP-Auth；`?token=` 已弃用但仍兼容）
fn extract_request_token(uri: &Uri, headers: &HeaderMap) -> Option<String> {
    if let Some(value) = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        let trimmed = value.trim();
        if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("Bearer ") {
            let token = trimmed[7..].trim();
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }
    if let Some(value) = headers.get("x-mcp-auth").and_then(|v| v.to_str().ok()) {
        let token = value.trim();
        if !token.is_empty() {
            return Some(token.to_string());
        }
    }

    // POST /path?token=xxx — deprecated; prefer Authorization header
    let query = uri.query()?;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("").trim();
        let v = it.next().unwrap_or("").trim();
        if k.eq_ignore_ascii_case("token") && !v.is_empty() {
            crate::logging::warn(
                "mcp",
                "URL ?token= 鉴权已弃用，请改用 Authorization: Bearer 或 X-MCP-Auth 请求头",
            );
            return Some(v.to_string());
        }
    }
    None
}

fn trusted_http_headers(headers: &HeaderMap, port: u16) -> bool {
    let allowed_hosts = [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    let hosts: Vec<_> = headers.get_all(axum::http::header::HOST).iter().collect();
    if hosts.len() != 1
        || !hosts[0].to_str().is_ok_and(|s| {
            allowed_hosts
                .iter()
                .any(|h| h.eq_ignore_ascii_case(s.trim()))
        })
    {
        return false;
    }
    let origins: Vec<_> = headers.get_all(axum::http::header::ORIGIN).iter().collect();
    if origins.len() > 1 {
        return false;
    }
    origins.first().is_none_or(|h| {
        h.to_str().is_ok_and(|origin| {
            allowed_hosts
                .iter()
                .any(|host| origin.eq_ignore_ascii_case(&format!("http://{host}")))
        })
    })
}

async fn handle_request(
    State(settings): State<Arc<GeneralSettings>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !trusted_http_headers(&headers, settings.mcp_port) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if method != Method::POST {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    if headers.contains_key(axum::http::header::TRANSFER_ENCODING) {
        return StatusCode::BAD_REQUEST.into_response();
    }

    if let Some(ref expected) = settings.mcp_auth_token {
        if !expected.is_empty() {
            let provided_token = extract_request_token(&uri, &headers);
            let matched = provided_token.as_deref().is_some_and(|tok| {
                crate::confirm_token::constant_time_eq(tok.as_bytes(), expected.as_bytes())
            });
            if !matched {
                mcp_audit_log(
                    "auth_failed",
                    json!({
                        "has_token": provided_token.is_some(),
                        "provided_len": provided_token.as_ref().map(|s| s.len()).unwrap_or(0),
                    }),
                );
                return StatusCode::UNAUTHORIZED.into_response();
            }
        }
    }

    let Ok(body_str) = std::str::from_utf8(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Some(response_body) = handle_jsonrpc(body_str.trim(), &settings).await else {
        return StatusCode::NO_CONTENT.into_response();
    };
    (
        StatusCode::OK,
        [(
            axum::http::header::CONTENT_TYPE,
            "application/json; charset=utf-8",
        )],
        response_body,
    )
        .into_response()
}

fn build_router(settings: Arc<GeneralSettings>) -> Router {
    Router::new()
        .fallback(handle_request)
        .layer(DefaultBodyLimit::max(MAX_MCP_BODY_BYTES))
        .with_state(settings)
}

/// 启动 MCP 服务：绑定端口，基于 axum 提供 HTTP/1.1 服务；收到 shutdown 信号时优雅退出
pub async fn run_server(
    settings: GeneralSettings,
    shutdown: oneshot::Receiver<()>,
) -> std::io::Result<()> {
    if settings
        .mcp_auth_token
        .as_deref()
        .is_none_or(|token| token.trim().is_empty())
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "MCP service requires an authentication token",
        ));
    }
    let addr = format!("127.0.0.1:{}", settings.mcp_port);
    let listener = TcpListener::bind(&addr).await?;
    let router = build_router(Arc::new(settings));
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            let _ = shutdown.await;
        })
        .await
}

#[cfg(test)]
mod auth_tests {
    use super::extract_request_token;
    use axum::http::{header, HeaderMap, HeaderValue, Uri};

    #[test]
    fn extract_bearer_token() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer secret-token"),
        );
        let uri: Uri = "/mcp".parse().unwrap();
        assert_eq!(
            extract_request_token(&uri, &headers).as_deref(),
            Some("secret-token")
        );
    }

    #[test]
    fn extract_x_mcp_auth_header() {
        let mut headers = HeaderMap::new();
        headers.insert("x-mcp-auth", HeaderValue::from_static("header-token"));
        let uri: Uri = "/mcp".parse().unwrap();
        assert_eq!(
            extract_request_token(&uri, &headers).as_deref(),
            Some("header-token")
        );
    }

    #[test]
    fn extract_query_token() {
        let uri: Uri = "/mcp?token=query-token".parse().unwrap();
        assert_eq!(
            extract_request_token(&uri, &HeaderMap::new()).as_deref(),
            Some("query-token")
        );
    }

    #[test]
    fn extract_missing_token() {
        let mut headers = HeaderMap::new();
        headers.insert(header::AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        let uri: Uri = "/mcp".parse().unwrap();
        assert_eq!(extract_request_token(&uri, &headers), None);
    }
}

#[cfg(test)]
mod http_boundary_tests {
    use super::*;
    use axum::http::{header, HeaderValue};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn request(origin: Option<&str>, host: Option<&str>, token: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let settings = Arc::new(GeneralSettings {
            mcp_port: port,
            mcp_auth_token: Some("test-token".into()),
            ..GeneralSettings::default()
        });
        let (tx, rx) = oneshot::channel();
        let router = build_router(settings);
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = rx.await;
                })
                .await;
        });
        let mut client = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let host = host
            .map(str::to_owned)
            .unwrap_or_else(|| format!("127.0.0.1:{port}"));
        let origin = origin
            .map(|s| format!("Origin: {s}\r\n"))
            .unwrap_or_default();
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#;
        client
            .write_all(
                format!(
                    "POST /mcp HTTP/1.1\r\nHost: {host}\r\n{origin}Authorization: Bearer {token}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).await.unwrap();
        let _ = tx.send(());
        server.await.unwrap();
        response
    }

    #[tokio::test]
    async fn rejects_browser_origin_and_rebinding_but_accepts_local_client() {
        assert!(request(Some("https://evil.example"), None, "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(Some("null"), None, "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(None, Some("rebind.example:12806"), "test-token")
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(request(None, None, "wrong")
            .await
            .starts_with("HTTP/1.1 401"));
        assert!(request(None, None, "test-token")
            .await
            .starts_with("HTTP/1.1 200"));
    }

    #[test]
    fn only_exact_origin_and_single_host_are_trusted() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, HeaderValue::from_static("localhost:12806"));
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("http://localhost:12806"),
        );
        assert!(trusted_http_headers(&headers, 12806));
        assert!(!trusted_http_headers(&headers, 12807));
        headers.append(header::HOST, HeaderValue::from_static("localhost:12806"));
        assert!(!trusted_http_headers(&headers, 12806));
    }
}

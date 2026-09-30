use super::protocol::handle_jsonrpc;
use crate::{audit::mcp_audit_log, GeneralSettings};
use httparse::{Request, Status};
use serde_json::json;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

/// MCP HTTP 鉴权 token 提取（优先：Authorization: Bearer / X-MCP-Auth；`?token=` 已弃用但仍兼容）
fn extract_request_token(path: &str, headers: &[httparse::Header<'_>]) -> Option<String> {
    for h in headers {
        if h.name.eq_ignore_ascii_case("authorization") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                let v = v.trim();
                if v.len() > 7 && v[..7].eq_ignore_ascii_case("Bearer ") {
                    let t = v[7..].trim();
                    if !t.is_empty() {
                        return Some(t.to_string());
                    }
                }
            }
        } else if h.name.eq_ignore_ascii_case("x-mcp-auth") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                let t = v.trim();
                if !t.is_empty() {
                    return Some(t.to_string());
                }
            }
        }
    }

    // POST /path?token=xxx — deprecated; prefer Authorization header
    let query = path.split('?').nth(1)?;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("").trim();
        let v = it.next().unwrap_or("").trim();
        if k.eq_ignore_ascii_case("token") && !v.is_empty() {
            eprintln!(
                "[lml-tool mcp] 警告: URL ?token= 鉴权已弃用，请改用 Authorization: Bearer 或 X-MCP-Auth 请求头"
            );
            return Some(v.to_string());
        }
    }
    None
}

/// MCP HTTP 请求体最大字节数（JSON-RPC 单请求，防止恶意大包占内存）
const MAX_MCP_BODY_BYTES: usize = 256 * 1024;
const MAX_MCP_HEADER_BYTES: usize = 16 * 1024;

fn trusted_http_headers(headers: &[httparse::Header<'_>], port: u16) -> bool {
    let allowed_hosts = [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    let hosts: Vec<_> = headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("host"))
        .collect();
    if hosts.len() != 1
        || !std::str::from_utf8(hosts[0].value).is_ok_and(|s| {
            allowed_hosts
                .iter()
                .any(|h| h.eq_ignore_ascii_case(s.trim()))
        })
    {
        return false;
    }
    let origins: Vec<_> = headers
        .iter()
        .filter(|h| h.name.eq_ignore_ascii_case("origin"))
        .collect();
    if origins.len() > 1 {
        return false;
    }
    origins.first().is_none_or(|h| {
        std::str::from_utf8(h.value).is_ok_and(|origin| {
            allowed_hosts
                .iter()
                .any(|host| origin.eq_ignore_ascii_case(&format!("http://{host}")))
        })
    })
}

async fn read_http(
    stream: &mut tokio::net::TcpStream,
    buffer: &mut [u8],
) -> std::io::Result<usize> {
    tokio::time::timeout(std::time::Duration::from_secs(15), stream.read(buffer))
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "MCP read timeout"))?
}

fn parse_content_length(headers: &[httparse::Header<'_>]) -> Option<usize> {
    for h in headers {
        if h.name.eq_ignore_ascii_case("content-length") {
            if let Ok(v) = std::str::from_utf8(h.value) {
                return v.trim().parse().ok();
            }
        }
    }
    None
}

/// 单连接处理：解析 HTTP，校验鉴权（若配置了 token），取 body，按 JSON-RPC 处理，写回 HTTP 响应
async fn serve_connection(mut stream: tokio::net::TcpStream, settings: Arc<GeneralSettings>) {
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];

    // 读取并解析到完整 HTTP 头（body 可能已跟在后面，一并处理）
    let (header_len, declared) = loop {
        let n = match read_http(&mut stream, &mut tmp).await {
            Ok(0) => return,
            Ok(n) => n,
            Err(_) => return,
        };
        buf.extend_from_slice(&tmp[..n]);
        let header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|n| n + 4);
        if header_end.unwrap_or(buf.len()) > MAX_MCP_HEADER_BYTES {
            let resp =
                "HTTP/1.1 431 Request Header Fields Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }

        let mut headers = [httparse::EMPTY_HEADER; 32];
        let mut req = Request::new(&mut headers);

        match req.parse(&buf) {
            Ok(Status::Complete(n)) => {
                if !trusted_http_headers(req.headers, settings.mcp_port) {
                    let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }
                let method = req.method.unwrap_or("").to_string();
                let path = req.path.unwrap_or("/").to_string();

                if method != "POST" {
                    let resp = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes()).await;
                    return;
                }

                let declared = parse_content_length(req.headers);
                if declared.is_none()
                    || req
                        .headers
                        .iter()
                        .filter(|h| h.name.eq_ignore_ascii_case("content-length"))
                        .count()
                        != 1
                    || req
                        .headers
                        .iter()
                        .any(|h| h.name.eq_ignore_ascii_case("transfer-encoding"))
                {
                    let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    return;
                }

                // 若配置了 MCP 鉴权 token，要求请求必须携带且一致（这里在读取 body 前完成）
                if let Some(ref expected) = settings.mcp_auth_token {
                    if !expected.is_empty() {
                        let provided_token = extract_request_token(&path, req.headers);
                        if provided_token.as_deref() != Some(expected.as_str()) {
                            // 记录一次鉴权失败，但不泄露完整 token
                            mcp_audit_log(
                                "auth_failed",
                                json!({
                                    "has_token": provided_token.is_some(),
                                    "provided_len": provided_token.as_ref().map(|s| s.len()).unwrap_or(0),
                                }),
                            );
                            let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = stream.write_all(resp.as_bytes()).await;
                            return;
                        }
                    }
                }

                break (n, declared);
            }
            Ok(Status::Partial) => continue,
            Err(_) => {
                let resp =
                    "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            }
        }
    };

    let mut body = if buf.len() > header_len {
        buf[header_len..].to_vec()
    } else {
        vec![]
    };

    if let Some(len) = declared {
        if len > MAX_MCP_BODY_BYTES {
            let resp =
                "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }

        while body.len() < len {
            let k = match read_http(&mut stream, &mut tmp).await {
                Ok(0) => break,
                Ok(k) => k,
                Err(_) => break,
            };
            body.extend_from_slice(&tmp[..k]);
            if body.len() > MAX_MCP_BODY_BYTES {
                let resp = "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            }
        }

        if body.len() < len {
            return;
        }
        body.truncate(len);
    } else if body.len() > MAX_MCP_BODY_BYTES {
        body.truncate(MAX_MCP_BODY_BYTES);
    }

    let body_str = match std::str::from_utf8(&body) {
        Ok(s) => s,
        Err(_) => return,
    };
    let response_body = match handle_jsonrpc(body_str.trim(), &settings).await {
        Some(r) => r,
        None => return,
    };

    let status = "HTTP/1.1 200 OK\r\n";
    let ctype = "Content-Type: application/json; charset=utf-8\r\n";
    let clen = format!("Content-Length: {}\r\n", response_body.len());
    let conn = "Connection: close\r\n\r\n";
    let _ = stream.write_all(status.as_bytes()).await;
    let _ = stream.write_all(ctype.as_bytes()).await;
    let _ = stream.write_all(clen.as_bytes()).await;
    let _ = stream.write_all(conn.as_bytes()).await;
    let _ = stream.write_all(response_body.as_bytes()).await;
}

/// 启动 MCP 服务：绑定端口，循环接受连接；收到 shutdown 信号时退出
pub async fn run_server(
    settings: GeneralSettings,
    mut shutdown: oneshot::Receiver<()>,
) -> std::io::Result<()> {
    if !settings
        .mcp_auth_token
        .as_deref()
        .is_some_and(|token| !token.trim().is_empty())
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "MCP service requires an authentication token",
        ));
    }
    let port = settings.mcp_port;
    let addr = format!("127.0.0.1:{}", port);
    let listener = TcpListener::bind(&addr).await?;
    let settings = Arc::new(settings);
    let permits = Arc::new(tokio::sync::Semaphore::new(64));
    let mut connections = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            accept_result = listener.accept() => {
                let (stream, _) = match accept_result {
                    Ok(x) => x,
                    Err(_) => continue,
                };
                let set = Arc::clone(&settings);
                let Ok(permit) = permits.clone().try_acquire_owned() else { continue; };
                connections.spawn(async move {
                    let _permit = permit;
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(180), serve_connection(stream, set)).await;
                });
            }
        }
    }
    connections.abort_all();
    while connections.join_next().await.is_some() {}
    Ok(())
}

#[cfg(test)]
mod auth_tests {
    use super::extract_request_token;

    #[test]
    fn extract_bearer_token() {
        let headers = [httparse::Header {
            name: "Authorization",
            value: b"Bearer secret-token",
        }];
        assert_eq!(
            extract_request_token("/mcp", &headers).as_deref(),
            Some("secret-token")
        );
    }

    #[test]
    fn extract_x_mcp_auth_header() {
        let headers = [httparse::Header {
            name: "X-MCP-Auth",
            value: b"header-token",
        }];
        assert_eq!(
            extract_request_token("/mcp", &headers).as_deref(),
            Some("header-token")
        );
    }

    #[test]
    fn extract_query_token() {
        assert_eq!(
            extract_request_token("/mcp?token=query-token", &[]).as_deref(),
            Some("query-token")
        );
    }

    #[test]
    fn extract_missing_token() {
        let headers = [httparse::Header {
            name: "Authorization",
            value: b"Basic abc",
        }];
        assert_eq!(extract_request_token("/mcp", &headers), None);
    }
}

#[cfg(test)]
mod http_boundary_tests {
    use super::*;

    async fn request(origin: Option<&str>, host: Option<&str>, token: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let settings = Arc::new(GeneralSettings {
            mcp_port: port,
            mcp_auth_token: Some("test-token".into()),
            ..GeneralSettings::default()
        });
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            serve_connection(stream, settings).await;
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
        client.write_all(format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\n{origin}Authorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).await.unwrap();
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
        let headers = [
            httparse::Header {
                name: "Host",
                value: b"localhost:12806",
            },
            httparse::Header {
                name: "Origin",
                value: b"http://localhost:12806",
            },
        ];
        assert!(trusted_http_headers(&headers, 12806));
        assert!(!trusted_http_headers(&headers, 12807));
        assert!(!trusted_http_headers(&[headers[0], headers[0]], 12806));
    }
}

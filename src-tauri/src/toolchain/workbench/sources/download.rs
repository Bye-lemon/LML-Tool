//! Bounded, unauthenticated reachability probes for configured source URLs.
use super::super::{dto::WorkbenchDownloadTest, now_ms};
use std::time::{Duration, Instant};

pub fn validated_url(value: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(value).map_err(|_| "请输入完整 HTTP(S) 地址")?;
    if !["https", "http"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || value.len() > 2048
    {
        return Err("仅允许不含用户名、密码、查询参数和片段的 HTTP(S) 地址".into());
    }
    Ok(url.to_string())
}

pub async fn test_download(value: String) -> Result<WorkbenchDownloadTest, String> {
    let url = validated_url(value.trim())?;
    let started = Instant::now();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(&url)
        .header(reqwest::header::RANGE, "bytes=0-1023")
        .send()
        .await;
    let (status, http_status, detail) = match response {
        Ok(mut response) => {
            let code = response.status();
            if code.is_success() {
                match response.chunk().await {
                    Ok(chunk) => ("reachable", Some(code.as_u16()), format!("已收到响应头与首段数据（{} 字节），随后停止读取。仅证明该地址可访问，不代表完整包下载或安装成功。", chunk.map(|c| c.len()).unwrap_or(0))),
                    Err(error) => ("body_error", Some(code.as_u16()), format!("响应头可达，但读取数据失败：{}", error.without_url())),
                }
            } else if code.is_redirection() {
                (
                    "redirect",
                    Some(code.as_u16()),
                    "服务返回重定向；未自动访问其他地址，请检查实际下载目标。".into(),
                )
            } else if code.as_u16() == 401 || code.as_u16() == 403 {
                (
                    "auth_error",
                    Some(code.as_u16()),
                    "服务拒绝访问；请检查鉴权或访问策略。测试不会发送包管理器的凭据。".into(),
                )
            } else {
                (
                    "http_error",
                    Some(code.as_u16()),
                    format!("HTTP {}；请核对资源路径。", code.as_u16()),
                )
            }
        }
        Err(error) => {
            let status = if error.is_timeout() {
                "timeout"
            } else if error.is_connect() {
                "connection_error"
            } else {
                "request_error"
            };
            (
                status,
                None,
                format!(
                    "{}。连接错误可能来自 DNS、代理或 TLS；当前证据不足以进一步区分。",
                    error.without_url()
                ),
            )
        }
    };
    Ok(WorkbenchDownloadTest {
        url,
        checked_at_ms: now_ms(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        status: status.into(),
        http_status,
        detail: format!(
            "{detail} 测试使用应用 HTTP 客户端的代理环境，不加载包管理器专用代理配置。"
        ),
    })
}

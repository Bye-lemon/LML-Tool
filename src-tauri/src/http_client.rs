//! 共享的 `reqwest::Client` 池，避免各命令每次请求重建 TLS 配置与连接池。
//! 需要自定义超时或 User-Agent 的调用点可在 `RequestBuilder` 上覆盖。
//! 只有需要 SSRF DNS pin 或自定义代理配置的请求才应单独使用 `Client::builder()`。

use std::sync::OnceLock;
use std::time::Duration;

fn build_client(follow_redirects: bool) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .use_rustls_tls()
        .connect_timeout(Duration::from_secs(15));
    if !follow_redirects {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

/// 共享默认客户端（允许重定向，15s 连接超时）。
pub(crate) fn shared() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| build_client(true))
        .as_ref()
        .map_err(Clone::clone)
}

/// 共享禁止重定向客户端（用于安全下载、代理检测与 API 调用）。
pub(crate) fn no_redirect() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| build_client(false))
        .as_ref()
        .map_err(Clone::clone)
}

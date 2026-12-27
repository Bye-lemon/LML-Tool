//! rg-adguard's HTML link API. Parse data only; never render or execute returned HTML.
use super::{architecture, client, product_id, response, version, StorePackage, StoreProduct};
use chrono::{DateTime, Utc};
use dom_query::Document;
use std::{collections::BTreeMap, time::Duration};

const ENDPOINT: &str = "https://store.rg-adguard.net/api/GetFiles";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

fn error_chain(error: &(dyn std::error::Error + 'static)) -> String {
    let mut details = vec![error.to_string()];
    let mut source = error.source();
    // Bound traversal for defensive handling of third-party error implementations.
    while let Some(cause) = source {
        if details.len() >= 8 {
            break;
        }
        let text = cause.to_string();
        if details.last() != Some(&text) {
            details.push(text);
        }
        source = cause.source();
    }
    details.join(" → ")
}

fn request_error(error: reqwest::Error) -> String {
    let timed_out = error.is_timeout();
    let connection_failed = error.is_connect();
    let details = error_chain(&error.without_url());
    let lower = details.to_ascii_lowercase();
    let stage = if timed_out {
        "请求超时"
    } else if lower.contains("tls") || lower.contains("certificate") || lower.contains("ssl") {
        "TLS 握手失败"
    } else if connection_failed {
        "连接建立失败"
    } else {
        "请求发送失败"
    };
    format!("rg-adguard {stage}：{details}。请检查当前网络或系统代理能否访问 store.rg-adguard.net；也可选择官方渠道。")
}

fn download_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "rg-adguard 返回的下载地址无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.host_str().is_some_and(|host| {
            host == "delivery.mp.microsoft.com" || host.ends_with(".delivery.mp.microsoft.com")
        })
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err("rg-adguard 返回的下载地址不属于微软分发服务".into());
    }
    Ok(url)
}

fn size_bytes(value: &str) -> Option<u64> {
    let value = value.trim().replace(',', "").replace('\u{a0}', " ");
    if let Ok(bytes) = value.parse() {
        return Some(bytes);
    }
    let parts: Vec<_> = value.split_whitespace().collect();
    if parts.len() != 2 {
        return None;
    }
    let amount: f64 = parts[0].parse().ok()?;
    let scale = match parts[1].to_ascii_lowercase().as_str() {
        "b" | "bytes" => 1.0,
        "kb" | "kib" => 1024.0,
        "mb" | "mib" => 1024.0 * 1024.0,
        "gb" | "gib" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    let bytes = amount * scale;
    (bytes.is_finite() && bytes > 0.0 && bytes < u64::MAX as f64).then_some(bytes.round() as u64)
}

fn parse_packages(body: &str, arch: &str) -> Result<Vec<StorePackage>, String> {
    let document = Document::from(body);
    let mut packages = BTreeMap::new();
    let mut compatible = false;
    for row in document.select("table tr").iter() {
        let cells: Vec<_> = row
            .select("td")
            .iter()
            .map(|cell| cell.text().to_string())
            .collect();
        for anchor in row.select("a[href]").iter() {
            let filename = anchor.text().trim().to_owned();
            let Some((identity, extension)) = filename.rsplit_once('.') else {
                continue;
            };
            if !matches!(
                extension.to_ascii_lowercase().as_str(),
                "msix" | "appx" | "msixbundle" | "appxbundle"
            ) || filename.contains(['/', '\\'])
            {
                continue;
            }
            // Package full names: name_version_architecture_resourceId_publisherId.
            let parts: Vec<_> = identity.rsplitn(5, '_').collect();
            if parts.len() != 5 || version(parts[3]).is_none() {
                continue;
            }
            if parts[2] != arch && parts[2] != "neutral" {
                continue;
            }
            compatible = true;
            let url = download_url(&anchor.attr("href").unwrap_or_default())?;
            let expires_at = url
                .query_pairs()
                .find(|(key, _)| key == "P1")
                .and_then(|(_, value)| value.parse::<i64>().ok())
                .and_then(|timestamp| DateTime::from_timestamp(timestamp, 0))
                .map(|timestamp| timestamp.to_rfc3339());
            let sha1 = cells
                .iter()
                .map(|cell| cell.trim())
                .find(|cell| cell.len() == 40 && cell.bytes().all(|byte| byte.is_ascii_hexdigit()))
                .map(str::to_ascii_lowercase);
            let bytes = cells.last().and_then(|cell| size_bytes(cell)).unwrap_or(0);
            packages
                .entry(filename.clone())
                .or_insert_with(|| StorePackage {
                    identity: identity.into(),
                    version: parts[3].into(),
                    architecture: parts[2].into(),
                    filename: filename.clone(),
                    bytes,
                    sha256: String::new(),
                    sha1,
                    update_id: String::new(),
                    revision: String::new(),
                    digest: String::new(),
                    url: Some(url.into()),
                    expires_at,
                });
        }
    }
    if packages.is_empty() {
        let text = document.select("body").text().to_ascii_lowercase();
        if text.contains("just a moment") || text.contains("cloudflare") || text.contains("captcha")
        {
            return Err("rg-adguard 要求人机验证，当前接口无法查询；可选择官方渠道".into());
        }
        if text.contains("empty list") {
            return Err("rg-adguard 返回空列表，请检查 Product ID 或稍后重试".into());
        }
        return Err(if compatible {
            "rg-adguard 未返回有效下载链接"
        } else {
            "rg-adguard 未返回所选架构或 neutral 的 MSIX/AppX 安装包；可能没有适用包，或接口返回格式已变化"
        }.into());
    }
    Ok(packages.into_values().collect())
}

async fn query_at(
    client: &reqwest::Client,
    endpoint: &str,
    id: &str,
    arch: &str,
) -> Result<StoreProduct, String> {
    let result = client
        .post(endpoint)
        .header("User-Agent", USER_AGENT)
        .header("Origin", "https://store.rg-adguard.net")
        .header("Referer", "https://store.rg-adguard.net/")
        .timeout(Duration::from_secs(90))
        .form(&[
            ("type", "ProductId"),
            ("url", id),
            ("ring", "Retail"),
            ("lang", "en-US"),
        ])
        .send()
        .await
        .map_err(request_error)?;
    if matches!(result.status().as_u16(), 403 | 429) {
        return Err(format!(
            "rg-adguard 拒绝请求或限制查询频率（HTTP {}）；请稍后重试或选择官方渠道",
            result.status()
        ));
    }
    let body = response(result, "rg-adguard 查询接口").await?;
    Ok(StoreProduct {
        product_id: id.into(),
        title: "安装包查询结果".into(),
        checked_at: Utc::now().to_rfc3339(),
        packages: parse_packages(&body, arch)?,
    })
}

pub(super) async fn query(input: &str, arch: &str) -> Result<StoreProduct, String> {
    architecture(arch)?;
    let id = product_id(input)?;
    query_at(&client()?, ENDPOINT, &id, arch).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_nested_error_causes() {
        #[derive(Debug)]
        struct Outer(std::io::Error);
        impl std::fmt::Display for Outer {
            fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                write!(formatter, "request failed")
            }
        }
        impl std::error::Error for Outer {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                Some(&self.0)
            }
        }
        let error = Outer(std::io::Error::other("TLS handshake EOF"));
        assert_eq!(error_chain(&error), "request failed → TLS handshake EOF");
    }

    #[tokio::test]
    async fn reports_connection_cause_without_request_url() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!(
            "http://{}/private?token=secret",
            listener.local_addr().unwrap()
        );
        drop(listener);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let error = client.post(endpoint).send().await.unwrap_err();
        let error = request_error(error);
        assert!(error.contains("连接建立失败"));
        assert!(error.contains(" → "));
        assert!(!error.contains("token=secret"));
    }

    fn row(filename: &str, url: &str) -> String {
        format!("<tr><td><a href='{url}'><span>{filename}</span></a></td><td>2026-10-10 12:00:00</td><td>{}</td><td>1,024 KB</td></tr>", "a".repeat(40))
    }
    fn sample() -> String {
        format!("<table><tr><th>File</th><th>Expire</th><th>SHA-1</th><th>Size</th></tr>{}{}{}{}{}</table>",
            row("App_1.0.0.0_x64__pub.msix", "http://tlu.dl.delivery.mp.microsoft.com/a?P1=1800000000&amp;P2=2"),
            row("App_2.0.0.0_x64__pub.msix", "https://tlu.dl.delivery.mp.microsoft.com/b"),
            row("Dependency_1.0.0.0_neutral_~_pub.appxbundle", "https://tlu.dl.delivery.mp.microsoft.com/c"),
            row("App_2.0.0.0_arm64__pub.msix", "https://tlu.dl.delivery.mp.microsoft.com/d"),
            row("App_1.0.0.0_x64__pub.msix", "https://tlu.dl.delivery.mp.microsoft.com/a"))
    }
    #[test]
    fn parses_html_entities_filters_architecture_and_keeps_dependencies_and_versions() {
        let packages = parse_packages(&sample(), "x64").unwrap();
        assert_eq!(packages.len(), 3);
        let package = packages
            .iter()
            .find(|p| p.version == "1.0.0.0" && p.architecture == "x64")
            .unwrap();
        assert!(package.url.as_ref().unwrap().contains("&P2=2"));
        assert!(!package.url.as_ref().unwrap().contains("&amp;"));
        assert!(package.expires_at.is_some());
        assert_eq!(package.bytes, 1024 * 1024);
        assert_eq!(package.sha1, Some("a".repeat(40)));
        assert!(package.sha256.is_empty());
        assert_eq!(parse_packages(&sample(), "arm64").unwrap().len(), 2);
    }
    #[test]
    fn rejects_untrusted_links_and_reports_empty_and_challenge_responses() {
        for url in [
            "javascript:alert(1)",
            "https://evil.example/app",
            "https://delivery.mp.microsoft.com.evil.example/app",
            "https://user@tlu.dl.delivery.mp.microsoft.com/app",
        ] {
            assert!(parse_packages(
                &format!("<table>{}</table>", row("App_1.0.0.0_x64__pub.msix", url)),
                "x64"
            )
            .is_err());
        }
        assert!(
            parse_packages("<p>The server returned an empty list</p>", "x64")
                .unwrap_err()
                .contains("空列表")
        );
        assert!(
            parse_packages("<title>Cloudflare</title><p>Just a moment</p>", "x64")
                .unwrap_err()
                .contains("人机验证")
        );
        assert!(parse_packages("<table><tr><td><a href='https://evil.example/app'>App_1.0.0.0_x64__pub.msix.blockmap</a></td></tr></table>", "x64").is_err());
    }
    #[test]
    fn size_formats_and_invalid_input() {
        assert_eq!(size_bytes("1,234"), Some(1234));
        assert_eq!(size_bytes("1.5 MB"), Some(1572864));
        assert_eq!(size_bytes("unknown"), None);
        assert_eq!(size_bytes("NaN MB"), None);
        assert_eq!(size_bytes("-1 MB"), None);
    }
    #[tokio::test]
    async fn sends_form_and_returns_packages_without_microsoft_catalog() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/api/GetFiles", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                let mut buffer = [0; 2048];
                let count = socket.read(&mut buffer).await.unwrap();
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
                let raw = String::from_utf8_lossy(&request);
                if let Some((headers, body)) = raw.split_once("\r\n\r\n") {
                    let length: usize = headers
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse().ok())
                        })
                        .unwrap();
                    if body.len() >= length {
                        break;
                    }
                }
            }
            let request = String::from_utf8(request).unwrap();
            assert!(request.starts_with("POST /api/GetFiles HTTP/1.1"));
            assert!(request
                .to_ascii_lowercase()
                .contains("content-type: application/x-www-form-urlencoded"));
            assert!(request.ends_with("type=ProductId&url=9PLM9XGG6VKS&ring=Retail&lang=en-US"));
            let body = sample();
            socket
                .write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .as_bytes(),
                )
                .await
                .unwrap();
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let product = query_at(&client, &endpoint, "9PLM9XGG6VKS", "x64")
            .await
            .unwrap();
        assert_eq!(product.packages.len(), 3);
        server.await.unwrap();
    }
    #[tokio::test]
    #[ignore = "real rg-adguard endpoint; run explicitly"]
    async fn live_links() {
        let product = query("9PLM9XGG6VKS", "x64").await.unwrap();
        assert!(!product.packages.is_empty());
        for package in product.packages {
            download_url(package.url.as_deref().unwrap()).unwrap();
        }
    }
    #[tokio::test]
    async fn rejects_invalid_input_before_requesting() {
        assert!(query("https://example.com/9PLM9XGG6VKS", "x64")
            .await
            .unwrap_err()
            .contains("微软商店"));
        assert!(query("9PLM9XGG6VKS", "mips")
            .await
            .unwrap_err()
            .contains("架构"));
        assert!(super::super::store_query(
            "9PLM9XGG6VKS".into(),
            "x64".into(),
            Some("unknown".into())
        )
        .await
        .unwrap_err()
        .to_string()
        .contains("渠道"));
    }
}

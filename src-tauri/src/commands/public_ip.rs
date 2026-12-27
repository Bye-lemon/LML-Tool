use serde::{Deserialize, Serialize};
use std::{net::IpAddr, time::Duration};

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct PublicIpInfo {
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub country: String,
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub city: String,
}

#[derive(Deserialize)]
struct LookupResponse {
    success: bool,
    #[serde(default)]
    message: String,
    #[serde(flatten)]
    info: PublicIpInfo,
}

fn parse_lookup(bytes: &[u8]) -> Result<PublicIpInfo, String> {
    let result: LookupResponse =
        serde_json::from_slice(bytes).map_err(|_| "公网 IP 服务响应格式异常".to_string())?;
    if !result.success {
        return Err(format!("公网 IP 查询失败：{}", result.message));
    }
    let ip: IpAddr = result
        .info
        .ip
        .parse()
        .map_err(|_| "公网 IP 服务返回了无效地址")?;
    if !crate::bounded_http::is_public_ip(ip) {
        return Err("公网 IP 服务返回了非公网地址".into());
    }
    Ok(result.info)
}

/// Uses the service-observed outbound address, including the active system proxy.
#[tauri::command]
pub async fn get_public_ip_info() -> Result<PublicIpInfo, crate::error::AppError> {
    let client = crate::http_client::no_redirect().map_err(crate::error::AppError::Internal)?;
    let response = client
        .get("https://ipwho.is/?lang=zh-CN&fields=success,message,ip,country,region,city")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| crate::error::AppError::Network(format!("公网 IP 查询失败：{e}")))?;
    let bytes = crate::bounded_http::read_limited(response, 16 * 1024)
        .await
        .map_err(crate::error::AppError::Network)?;
    parse_lookup(&bytes).map_err(crate::error::AppError::Network)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_public_ipv4_and_ipv6_with_optional_location() {
        let info =
            parse_lookup(br#"{"success":true,"ip":"8.8.8.8","country":"US","city":""}"#).unwrap();
        assert_eq!(info.country, "US");
        assert!(info.region.is_empty());
        assert!(parse_lookup(br#"{"success":true,"ip":"2606:4700:4700::1111"}"#).is_ok());
    }

    #[test]
    fn rejects_invalid_private_and_failed_responses() {
        for ip in ["invalid", "127.0.0.1", "192.168.1.1"] {
            let body = format!(r#"{{"success":true,"ip":"{ip}"}}"#);
            assert!(parse_lookup(body.as_bytes()).is_err());
        }
        assert!(parse_lookup(br#"{"success":false,"message":"rate limit"}"#)
            .unwrap_err()
            .contains("rate limit"));
    }
}

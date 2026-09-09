/// Navigation opens web pages only; executable/custom schemes require their own explicit feature.
pub fn normalize_external_url(input: &str) -> Result<String, String> {
    if input.len() > 8192 || input.chars().any(char::is_control) {
        return Err("链接过长或包含控制字符".into());
    }
    let url = reqwest::Url::parse(input.trim()).map_err(|_| "链接格式无效")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("仅支持 HTTP 或 HTTPS 网页链接".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("链接不得内嵌用户名或密码".into());
    }
    Ok(url.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_executable_credentials_and_control_characters() {
        for value in [
            "javascript:alert(1)",
            "file:///C:/Windows/notepad.exe",
            "ms-settings:privacy",
            "https://user:secret@example.com",
            "https://example.com\n",
        ] {
            assert!(normalize_external_url(value).is_err(), "{value}");
        }
        assert_eq!(
            normalize_external_url("http://localhost:8080/page").unwrap(),
            "http://localhost:8080/page"
        );
        assert!(normalize_external_url("https://example.com/?q=hello#x").is_ok());
    }
}

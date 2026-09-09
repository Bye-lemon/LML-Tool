//! Windows development maintenance: evidence first, changes via immutable plans.
pub mod actions;
pub mod custom_sources;
pub mod dto;
pub mod installation;
pub mod inventory;
pub mod sources;

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn token() -> String {
    format!("{:032x}", rand::random::<u128>())
}

/// Reports never contain URL credentials, query strings or common bearer tokens.
pub fn redact(text: &str) -> String {
    let text: String = text
        .split_inclusive('\n')
        .map(|line| {
            let lower = line.to_ascii_lowercase();
            if [
                "authorization:",
                "authorization=",
                "_authtoken",
                "password=",
                "password:",
                "token=",
                "token:",
                "api_key=",
                "api-key:",
                "bearer ",
            ]
            .iter()
            .any(|key| lower.contains(key))
            {
                "[包含凭据的输出行已隐藏]\n".to_string()
            } else {
                line.to_string()
            }
        })
        .collect();
    text.split_inclusive(|c: char| c.is_whitespace() || [',', '|'].contains(&c))
        .map(|word| {
            let trimmed =
                word.trim_end_matches(|c: char| c.is_whitespace() || [',', '|'].contains(&c));
            let whitespace = &word[trimmed.len()..];
            if trimmed.contains("://") {
                let prefix_len = trimmed.find("http").unwrap_or(0);
                let (prefix, candidate) = trimmed.split_at(prefix_len);
                if let Ok(mut url) = reqwest::Url::parse(candidate) {
                    let _ = url.set_username("");
                    let _ = url.set_password(None);
                    url.set_query(None);
                    url.set_fragment(None);
                    return format!("{prefix}{url}{whitespace}");
                }
            }
            if ["ghp_", "github_pat_", "npm_", "sk-"]
                .iter()
                .any(|p| trimmed.starts_with(p))
            {
                return format!("[已隐藏凭据]{whitespace}");
            }
            word.to_string()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reports_hide_credentials_and_url_secrets() {
        let text = redact("Authorization: Bearer abc-secret\nhttps://alice:secret@example.com/simple/?key=x\nhttps://a:p@first.example/,https://b:q@second.example/\nnpm_123456\n");
        for secret in [
            "abc-secret",
            "alice",
            ":secret",
            "key=x",
            "a:p",
            "b:q",
            "npm_123456",
        ] {
            assert!(!text.contains(secret), "{text}");
        }
        assert!(text.contains("example.com"));
    }
}

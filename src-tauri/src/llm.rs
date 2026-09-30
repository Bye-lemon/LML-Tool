//! PageAgent 页面自动化用的 OpenAI 兼容 LLM 配置（config.toml 的 [llm] 段）。

use std::sync::OnceLock;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::unified_config;

const ERR_BODY_MAX: usize = 800;
const MAX_CONNECTION_TEST_RESPONSE_BYTES: usize = 1024 * 1024;

fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .use_rustls_tls()
            .timeout(Duration::from_secs(120))
            .connect_timeout(Duration::from_secs(30))
            .build()
            .expect("reqwest client")
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LlmSettings {
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmConnectionTestResult {
    pub success: bool,
    pub connectivity: String,
    pub auth: String,
    pub model: String,
    pub detail: String,
}

pub fn load_settings() -> Result<LlmSettings, String> {
    let snippet = unified_config::read_section("llm.toml")?;
    if snippet.trim().is_empty() {
        return Ok(LlmSettings::default());
    }

    parse_llm_from_snippet(&snippet)
}

fn parse_llm_from_snippet(snippet: &str) -> Result<LlmSettings, String> {
    let val: toml::Value =
        toml::from_str(snippet).map_err(|e| format!("解析 llm 配置失败: {e}"))?;
    let llm_val = val.get("llm").cloned().unwrap_or(val);

    llm_val
        .try_into()
        .map_err(|e| format!("解析 llm 配置失败: {e}"))
}

pub fn save_settings(cfg: &LlmSettings) -> Result<(), String> {
    let inner = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    let snippet = format!("[llm]\n{inner}");
    unified_config::write_section("llm.toml", &snippet)
}

pub(crate) fn normalize_openai_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("base_url 不能为空".to_string());
    }
    if trimmed.ends_with('#') {
        let base = trimmed
            .trim_end_matches('#')
            .trim()
            .trim_end_matches('/')
            .to_string();
        if base.is_empty() {
            return Err("base_url 无效".to_string());
        }
        return Ok(base);
    }
    let base = trimmed.trim_end_matches('/').to_string();
    if base.ends_with("/chat/completions") {
        return Ok(base);
    }
    if base.ends_with("/v1") {
        return Ok(format!("{}/chat/completions", base));
    }
    Ok(format!("{}/v1/chat/completions", base))
}

pub(crate) fn validate_api_key_transport(endpoint: &str, api_key: &str) -> Result<(), String> {
    if api_key.trim().is_empty() {
        return Ok(());
    }
    let url = reqwest::Url::parse(endpoint).map_err(|_| "base_url 无效".to_string())?;
    if !crate::bounded_http::credential_url_is_transport_safe(&url) {
        return Err("包含 API Key 的 LLM 请求必须使用 HTTPS；仅允许 localhost 回环 HTTP".into());
    }
    Ok(())
}

fn truncate_body(s: &str) -> String {
    crate::text::truncate(s.trim(), ERR_BODY_MAX)
}

#[cfg(test)]
mod endpoint_contract_tests {
    #[test]
    fn shared_frontend_backend_fixtures() {
        let fixtures: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/openai-urls.json")).unwrap();
        for case in fixtures.as_array().unwrap() {
            assert_eq!(
                super::normalize_openai_url(case["input"].as_str().unwrap()).unwrap(),
                case["endpoint"].as_str().unwrap()
            );
        }
    }
}

fn extract_content_text(content: &Value) -> Option<String> {
    match content {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Value::Array(parts) => {
            let mut out = String::new();
            for part in parts {
                if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
                    out.push_str(t);
                } else if let Some(t) = part.as_str() {
                    out.push_str(t);
                }
            }
            let t = out.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Value::Null => None,
        _ => None,
    }
}

fn extract_choice_text(choice: &Value) -> Option<String> {
    let message = choice.get("message")?;
    if let Some(text) = message.get("content").and_then(extract_content_text) {
        return Some(text);
    }
    for key in ["reasoning_content", "reasoning"] {
        if let Some(text) = message.get(key).and_then(|v| v.as_str()) {
            let t = text.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    None
}

/// 解析 chat/completions 响应；`Ok(None)` 表示 HTTP 成功但无文本（仍视为连通）。
fn parse_openai_content(v: &Value) -> Result<Option<String>, String> {
    let choices = v
        .get("choices")
        .and_then(|c| c.as_array())
        .ok_or_else(|| "响应缺少 choices".to_string())?;
    let first = choices.first().ok_or_else(|| "choices 为空".to_string())?;
    if let Some(text) = extract_choice_text(first) {
        return Ok(Some(text));
    }
    let finish = first
        .get("finish_reason")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if matches!(finish, "stop" | "length" | "") {
        return Ok(None);
    }
    Err("模型返回空内容".to_string())
}

pub async fn test_connection(cfg: &LlmSettings) -> Result<LlmConnectionTestResult, String> {
    let base_url = cfg.base_url.trim();
    let api_key = cfg.api_key.trim();
    let model = cfg.model.trim();

    if base_url.is_empty() {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "未配置".to_string(),
            auth: "未配置".to_string(),
            model: model.to_string(),
            detail: "请先填写 base_url".to_string(),
        });
    }

    let url = match normalize_openai_url(base_url) {
        Ok(u) => u,
        Err(e) => {
            return Ok(LlmConnectionTestResult {
                success: false,
                connectivity: "URL 无效".to_string(),
                auth: "—".to_string(),
                model: model.to_string(),
                detail: e,
            });
        }
    };

    let test_model = if model.is_empty() {
        "gpt-4o-mini".to_string()
    } else {
        model.to_string()
    };

    if let Err(error) = validate_api_key_transport(&url, api_key) {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "URL 不安全".to_string(),
            auth: "—".to_string(),
            model: test_model,
            detail: error,
        });
    }

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    if !api_key.is_empty() {
        let auth = format!("Bearer {}", api_key);
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(&auth).map_err(|e| e.to_string())?,
        );
    }

    let body = json!({
        "model": test_model,
        "messages": [{"role": "user", "content": "ping"}],
        "max_tokens": 32
    });

    let resp = http_client()
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let status = resp.status();
    let text = crate::bounded_http::read_limited(resp, MAX_CONNECTION_TEST_RESPONSE_BYTES)
        .await
        .and_then(|bytes| {
            String::from_utf8(bytes).map_err(|e| format!("响应不是有效 UTF-8: {e}"))
        })?;

    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "可达".to_string(),
            auth: "失败".to_string(),
            model: test_model,
            detail: truncate_body(&text),
        });
    }

    if !status.is_success() {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: format!("HTTP {}", status.as_u16()),
            auth: if api_key.is_empty() {
                "未提供 API Key".to_string()
            } else {
                "未知".to_string()
            },
            model: test_model,
            detail: truncate_body(&text),
        });
    }

    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    match parse_openai_content(&v) {
        Ok(content) => Ok(LlmConnectionTestResult {
            success: true,
            connectivity: "正常".to_string(),
            auth: if api_key.is_empty() {
                "未使用 Key（网关允许）".to_string()
            } else {
                "通过".to_string()
            },
            model: test_model,
            detail: match content {
                Some(sample) => format!("连接成功，模型回复：{}", truncate_body(&sample)),
                None => "连接与鉴权成功（接口正常，测试回复无文本内容）".to_string(),
            },
        }),
        Err(e) => Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "响应异常".to_string(),
            auth: "—".to_string(),
            model: test_model,
            detail: e,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_string_content() {
        let v = json!({
            "choices": [{"message": {"content": "pong"}, "finish_reason": "stop"}]
        });
        assert_eq!(parse_openai_content(&v).unwrap(), Some("pong".into()));
    }

    #[test]
    fn parse_array_content_parts() {
        let v = json!({
            "choices": [{
                "message": {"content": [{"type": "text", "text": "ok"}]},
                "finish_reason": "stop"
            }]
        });
        assert_eq!(parse_openai_content(&v).unwrap(), Some("ok".into()));
    }

    #[test]
    fn empty_content_with_stop_is_success() {
        let v = json!({
            "choices": [{"message": {"content": ""}, "finish_reason": "stop"}]
        });
        assert_eq!(parse_openai_content(&v).unwrap(), None);
    }

    #[test]
    fn reasoning_content_counts_as_reply() {
        let v = json!({
            "choices": [{
                "message": {"content": "", "reasoning_content": "thinking"},
                "finish_reason": "stop"
            }]
        });
        assert_eq!(parse_openai_content(&v).unwrap(), Some("thinking".into()));
    }
}

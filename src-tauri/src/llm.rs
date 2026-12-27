//! OpenAI 兼容 LLM 服务配置（config.toml 的 [llm] 段，支持多模型服务与默认项）。

use std::collections::BTreeMap;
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

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, specta::Type)]
pub struct LlmSettings {
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, specta::Type)]
pub struct LlmService {
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, specta::Type)]
pub struct LlmRegistry {
    #[serde(default)]
    pub active: String,
    #[serde(default)]
    pub services: BTreeMap<String, LlmService>,
}

impl LlmService {
    pub fn into_settings(self) -> LlmSettings {
        LlmSettings {
            base_url: self.base_url,
            api_key: self.api_key,
            model: self.model,
        }
    }
}

impl LlmRegistry {
    pub fn resolved_active(&self) -> Option<(&str, &LlmService)> {
        if !self.active.is_empty() {
            if let Some((id, svc)) = self.services.get_key_value(self.active.as_str()) {
                return Some((id.as_str(), svc));
            }
        }
        self.services
            .iter()
            .next()
            .map(|(id, svc)| (id.as_str(), svc))
    }

    pub fn validate(&self) -> Result<(), String> {
        for id in self.services.keys() {
            let trimmed = id.trim();
            if trimmed.is_empty() || trimmed != id {
                return Err("模型服务 ID 不能为空或包含首尾空格".into());
            }
        }
        Ok(())
    }

    fn normalized(mut self) -> Self {
        let mut cleaned = BTreeMap::new();
        for (id, mut svc) in self.services {
            let key = id.trim().to_string();
            if key.is_empty() {
                continue;
            }
            svc.label = svc.label.trim().to_string();
            if svc.label.is_empty() {
                svc.label = key.clone();
            }
            svc.base_url = svc.base_url.trim().to_string();
            svc.api_key = svc.api_key.trim().to_string();
            svc.model = svc.model.trim().to_string();
            cleaned.insert(key, svc);
        }
        self.services = cleaned;
        let active = self.active.trim().to_string();
        self.active = if !active.is_empty() && self.services.contains_key(&active) {
            active
        } else {
            self.services.keys().next().cloned().unwrap_or_default()
        };
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct LlmConnectionTestResult {
    pub success: bool,
    pub connectivity: String,
    pub auth: String,
    pub model: String,
    pub detail: String,
}

pub fn load_registry() -> Result<LlmRegistry, String> {
    let snippet = unified_config::read_section("llm.toml")?;
    if snippet.trim().is_empty() {
        return Ok(LlmRegistry::default());
    }
    parse_llm_registry_from_snippet(&snippet)
}

fn parse_llm_registry_from_snippet(snippet: &str) -> Result<LlmRegistry, String> {
    let val: toml::Value =
        toml::from_str(snippet).map_err(|e| format!("解析 llm 配置失败: {e}"))?;
    let llm_val = val.get("llm").cloned().unwrap_or(val);
    let Some(table) = llm_val.as_table() else {
        return Ok(LlmRegistry::default());
    };
    if table
        .get("services")
        .and_then(toml::Value::as_table)
        .is_some()
    {
        let registry: LlmRegistry = llm_val
            .try_into()
            .map_err(|e| format!("解析 llm 服务列表失败: {e}"))?;
        return Ok(registry.normalized());
    }
    let legacy: LlmSettings = llm_val
        .try_into()
        .map_err(|e| format!("解析 llm 配置失败: {e}"))?;
    if legacy.base_url.trim().is_empty()
        && legacy.api_key.trim().is_empty()
        && legacy.model.trim().is_empty()
    {
        return Ok(LlmRegistry::default());
    }
    let mut services = BTreeMap::new();
    services.insert(
        "default".to_string(),
        LlmService {
            label: "默认模型".to_string(),
            base_url: legacy.base_url,
            api_key: legacy.api_key,
            model: legacy.model,
        },
    );
    Ok(LlmRegistry {
        active: "default".to_string(),
        services,
    }
    .normalized())
}

#[derive(Serialize)]
struct LlmTomlRoot<'a> {
    llm: &'a LlmRegistry,
}

pub fn save_registry(cfg: &LlmRegistry) -> Result<(), String> {
    cfg.validate()?;
    let normalized = cfg.clone().normalized();
    let root = LlmTomlRoot { llm: &normalized };
    let snippet = toml::to_string_pretty(&root).map_err(|e| e.to_string())?;
    unified_config::write_section("llm.toml", &snippet)
}

pub fn load_settings() -> Result<LlmSettings, String> {
    let registry = load_registry()?;
    Ok(registry
        .resolved_active()
        .map(|(_, svc)| svc.clone().into_settings())
        .unwrap_or_default())
}

pub fn save_settings(cfg: &LlmSettings) -> Result<(), String> {
    let mut registry = load_registry()?;
    let target_id = registry
        .resolved_active()
        .map(|(id, _)| id.to_string())
        .unwrap_or_else(|| "default".to_string());
    let existing_label = registry
        .services
        .get(&target_id)
        .map(|s| s.label.clone())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "默认模型".to_string());
    registry.services.insert(
        target_id.clone(),
        LlmService {
            label: existing_label,
            base_url: cfg.base_url.clone(),
            api_key: cfg.api_key.clone(),
            model: cfg.model.clone(),
        },
    );
    registry.active = target_id;
    save_registry(&registry)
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
            serde_json::from_str(include_str!("../../tests/data/openai-urls.json")).unwrap();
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
    fn parse_legacy_single_llm_as_default_service() {
        let snippet = r#"
[llm]
base_url = "https://api.deepseek.com/v1"
api_key = "sk-legacy"
model = "deepseek-flash"
"#;
        let reg = parse_llm_registry_from_snippet(snippet).unwrap();
        assert_eq!(reg.active, "default");
        assert_eq!(reg.services.len(), 1);
        let svc = &reg.services["default"];
        assert_eq!(svc.label, "默认模型");
        assert_eq!(svc.base_url, "https://api.deepseek.com/v1");
        assert_eq!(svc.api_key, "sk-legacy");
        assert_eq!(svc.model, "deepseek-flash");
    }

    #[test]
    fn parse_multi_service_registry_and_normalize_active() {
        let snippet = r#"
[llm]
active = "missing"

[llm.services.deepseek]
label = "DeepSeek"
base_url = "https://api.deepseek.com/v1"
model = "deepseek-flash"

[llm.services.openai]
label = "OpenAI"
base_url = "https://api.openai.com/v1"
model = "gpt-4o-mini"
"#;
        let reg = parse_llm_registry_from_snippet(snippet).unwrap();
        assert_eq!(reg.services.len(), 2);
        assert_eq!(reg.active, "deepseek");
        assert_eq!(reg.resolved_active().unwrap().0, "deepseek");
    }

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

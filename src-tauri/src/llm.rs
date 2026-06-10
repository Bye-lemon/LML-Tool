//! PageAgent 页面自动化用的 OpenAI 兼容 LLM 配置（config.toml 的 [llm] 段）。

use std::sync::OnceLock;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::unified_config;

const ERR_BODY_MAX: usize = 800;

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

/// 旧版 llm.toml 结构，用于一次性迁移。
#[derive(Debug, Clone, Deserialize, Default)]
struct LegacyLlmSettings {
    #[serde(default)]
    providers: Vec<LegacyLlmProvider>,
    #[serde(default)]
    default_provider_id: Option<String>,
    #[serde(default)]
    page_agent_provider_id: Option<String>,
    #[serde(default)]
    page_agent_model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct LegacyLlmProvider {
    id: String,
    protocol: LegacyLlmProtocol,
    base_url: String,
    #[serde(default)]
    api_key: String,
    #[serde(default)]
    default_model: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum LegacyLlmProtocol {
    OpenaiChat,
    AnthropicMessages,
}

fn is_legacy_format(raw: &str) -> bool {
    raw.contains("providers")
        || raw.contains("default_provider_id")
        || raw.contains("page_agent_provider_id")
        || raw.contains("translation_provider_id")
}

fn migrate_from_legacy(legacy: LegacyLlmSettings) -> LlmSettings {
    let pick_id = legacy.page_agent_provider_id.or(legacy.default_provider_id);
    let provider = pick_id
        .as_deref()
        .and_then(|id| legacy.providers.iter().find(|p| p.id == id))
        .or_else(|| {
            legacy
                .providers
                .iter()
                .find(|p| p.protocol == LegacyLlmProtocol::OpenaiChat)
        });

    let Some(p) = provider else {
        return LlmSettings::default();
    };

    if p.protocol != LegacyLlmProtocol::OpenaiChat {
        return LlmSettings::default();
    }

    let model = legacy
        .page_agent_model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| p.default_model.clone());

    LlmSettings {
        base_url: p.base_url.clone(),
        api_key: p.api_key.clone(),
        model,
    }
}

fn parse_llm_from_snippet(snippet: &str) -> Result<LlmSettings, String> {
    let val: toml::Value =
        toml::from_str(snippet).map_err(|e| format!("解析 llm 配置失败: {e}"))?;
    let llm_val = val.get("llm").cloned().unwrap_or(val);

    let llm_str = toml::to_string_pretty(&llm_val).map_err(|e| e.to_string())?;
    if is_legacy_format(&llm_str) {
        let legacy: LegacyLlmSettings = llm_val
            .try_into()
            .map_err(|e| format!("解析旧版 llm 配置失败: {e}"))?;
        return Ok(migrate_from_legacy(legacy));
    }

    llm_val
        .try_into()
        .map_err(|e| format!("解析 llm 配置失败: {e}"))
}

pub fn load_settings() -> Result<LlmSettings, String> {
    let snippet = unified_config::read_section("llm.toml")?;
    if snippet.trim().is_empty() {
        return Ok(LlmSettings::default());
    }

    let cfg = parse_llm_from_snippet(&snippet)?;
    if is_legacy_format(&snippet) {
        let _ = save_settings(&cfg);
    }
    Ok(cfg)
}

pub fn save_settings(cfg: &LlmSettings) -> Result<(), String> {
    let inner = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    let snippet = format!("[llm]\n{inner}");
    unified_config::write_section("llm.toml", &snippet)
}

fn normalize_openai_url(raw: &str) -> Result<String, String> {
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

fn truncate_body(s: &str) -> String {
    let t = s.trim();
    if t.len() <= ERR_BODY_MAX {
        t.to_string()
    } else {
        format!("{}…", &t[..ERR_BODY_MAX])
    }
}

fn parse_openai_content(v: &Value) -> Result<String, String> {
    let choices = v
        .get("choices")
        .and_then(|c| c.as_array())
        .ok_or_else(|| "响应缺少 choices".to_string())?;
    let first = choices.first().ok_or_else(|| "choices 为空".to_string())?;
    let content = first
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    if content.is_empty() {
        return Err("模型返回空内容".to_string());
    }
    Ok(content.to_string())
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
        "max_tokens": 5
    });

    let resp = http_client()
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取响应失败: {e}"))?;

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
        Ok(_) => Ok(LlmConnectionTestResult {
            success: true,
            connectivity: "正常".to_string(),
            auth: if api_key.is_empty() {
                "未使用 Key（网关允许）".to_string()
            } else {
                "通过".to_string()
            },
            model: test_model,
            detail: "连接与鉴权成功".to_string(),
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

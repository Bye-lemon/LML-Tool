//! LLM Provider 配置与 OpenAI / Anthropic 协议适配（翻译等调用 `llm_chat`）。

use std::sync::OnceLock;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::paths::llm_config_path;

const DEFAULT_ANTHROPIC_VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 4096;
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LlmProtocol {
    OpenaiChat,
    AnthropicMessages,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmProvider {
    pub id: String,
    pub name: String,
    pub protocol: LlmProtocol,
    pub base_url: String,
    pub api_key: String,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub anthropic_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LlmSettings {
    #[serde(default)]
    pub providers: Vec<LlmProvider>,
    /// 应用全局默认 Provider（未单独指定时使用）
    #[serde(default)]
    pub default_provider_id: Option<String>,
    /// 翻译工具默认 Provider（未指定时回退到 default_provider_id）
    #[serde(default)]
    pub translation_provider_id: Option<String>,
    /// PageAgent 页面自动化专用 Provider（未指定时回退到 default_provider_id）
    #[serde(default)]
    pub page_agent_provider_id: Option<String>,
    /// PageAgent 专用模型名（非空时覆盖该 Provider 的 default_model）
    #[serde(default)]
    pub page_agent_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmProviderPreset {
    pub provider_key: String,
    pub provider_name: String,
    pub protocol: LlmProtocol,
    pub base_url: String,
    pub default_model: String,
    pub name_template: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessageDto {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmConnectionTestResult {
    pub success: bool,
    pub connectivity: String,
    pub auth: String,
    pub model: String,
    pub detail: String,
}

/// 参考 cc-switch 当前预设的 Coding Plan 默认项（OpenAI 兼容）：
/// - Kimi For Coding: `https://api.kimi.com/v1`, model=`kimi-for-coding`
/// - MiniMax（中国区）: `https://api.minimaxi.com/v1`, model=`MiniMax-M2.5`
/// - Xiaomi MiMo: `https://api.xiaomimimo.com/v1`, model=`mimo-v2-flash`
fn seed_coding_plan_providers() -> Vec<LlmProvider> {
    vec![
        LlmProvider {
            id: "kimi-coding-plan".to_string(),
            name: "Kimi Coding Plan".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            base_url: "https://api.kimi.com/v1".to_string(),
            api_key: String::new(),
            default_model: "kimi-for-coding".to_string(),
            max_tokens: None,
            anthropic_version: None,
        },
        LlmProvider {
            id: "minimax-coding-plan".to_string(),
            name: "Minimax Coding Plan".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            // 默认中国区；海外用户可在设置中改为 https://api.minimax.io/v1
            base_url: "https://api.minimaxi.com/v1".to_string(),
            api_key: String::new(),
            default_model: "MiniMax-M2.5".to_string(),
            max_tokens: None,
            anthropic_version: None,
        },
        LlmProvider {
            id: "xiaomi-mimo-coding-plan".to_string(),
            name: "Xiaomi MiMo Coding Plan".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            base_url: "https://api.xiaomimimo.com/v1".to_string(),
            api_key: String::new(),
            default_model: "mimo-v2-flash".to_string(),
            max_tokens: None,
            anthropic_version: None,
        },
    ]
}

fn provider_presets() -> Vec<LlmProviderPreset> {
    vec![
        LlmProviderPreset {
            provider_key: "kimi".to_string(),
            provider_name: "Kimi".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            base_url: "https://api.kimi.com/v1".to_string(),
            default_model: "kimi-for-coding".to_string(),
            name_template: "Kimi (OpenAI)".to_string(),
        },
        LlmProviderPreset {
            provider_key: "kimi".to_string(),
            provider_name: "Kimi".to_string(),
            protocol: LlmProtocol::AnthropicMessages,
            base_url: "https://api.moonshot.cn/anthropic".to_string(),
            default_model: "kimi-k2.5".to_string(),
            name_template: "Kimi (Anthropic)".to_string(),
        },
        LlmProviderPreset {
            provider_key: "minimax".to_string(),
            provider_name: "MiniMax".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            base_url: "https://api.minimaxi.com/v1".to_string(),
            default_model: "MiniMax-M2.5".to_string(),
            name_template: "MiniMax (OpenAI)".to_string(),
        },
        LlmProviderPreset {
            provider_key: "minimax".to_string(),
            provider_name: "MiniMax".to_string(),
            protocol: LlmProtocol::AnthropicMessages,
            base_url: "https://api.minimaxi.com/anthropic".to_string(),
            default_model: "MiniMax-M2.5".to_string(),
            name_template: "MiniMax (Anthropic)".to_string(),
        },
        LlmProviderPreset {
            provider_key: "xiaomi_mimo".to_string(),
            provider_name: "Xiaomi MiMo".to_string(),
            protocol: LlmProtocol::OpenaiChat,
            base_url: "https://api.xiaomimimo.com/v1".to_string(),
            default_model: "mimo-v2-flash".to_string(),
            name_template: "Xiaomi MiMo (OpenAI)".to_string(),
        },
        LlmProviderPreset {
            provider_key: "xiaomi_mimo".to_string(),
            provider_name: "Xiaomi MiMo".to_string(),
            protocol: LlmProtocol::AnthropicMessages,
            base_url: "https://api.xiaomimimo.com/anthropic".to_string(),
            default_model: "mimo-v2-flash".to_string(),
            name_template: "Xiaomi MiMo (Anthropic)".to_string(),
        },
    ]
}

pub fn get_provider_presets() -> Vec<LlmProviderPreset> {
    provider_presets()
}

pub fn load_settings() -> Result<LlmSettings, String> {
    let path = llm_config_path();
    let mut cfg: LlmSettings = match std::fs::read_to_string(&path) {
        Ok(s) => toml::from_str(&s).map_err(|e| format!("解析 llm.toml 失败: {e}"))?,
        Err(_) => LlmSettings::default(),
    };
    if cfg.providers.is_empty() {
        cfg.providers = seed_coding_plan_providers();
    }
    Ok(cfg)
}

pub fn save_settings(cfg: &LlmSettings) -> Result<(), String> {
    let path = llm_config_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let s = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    std::fs::write(&path, s).map_err(|e| e.to_string())
}

fn normalize_openai_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("base_url 不能为空".to_string());
    }
    if trimmed.ends_with('#') {
        let base = trimmed.trim_end_matches('#').trim().trim_end_matches('/').to_string();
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

fn normalize_anthropic_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("base_url 不能为空".to_string());
    }
    if trimmed.ends_with('#') {
        let base = trimmed.trim_end_matches('#').trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Err("base_url 无效".to_string());
        }
        return Ok(base);
    }
    let base = trimmed.trim_end_matches('/').to_string();
    if base.ends_with("/messages") {
        return Ok(base);
    }
    if base.ends_with("/v1") {
        return Ok(format!("{}/messages", base));
    }
    Ok(format!("{}/v1/messages", base))
}

fn resolve_url(protocol: &LlmProtocol, base_url: &str) -> Result<String, String> {
    match protocol {
        LlmProtocol::OpenaiChat => normalize_openai_url(base_url),
        LlmProtocol::AnthropicMessages => normalize_anthropic_url(base_url),
    }
}

fn pick_provider<'a>(
    settings: &'a LlmSettings,
    provider_id: Option<String>,
) -> Result<&'a LlmProvider, String> {
    let id = provider_id
        .as_deref()
        .or(settings.default_provider_id.as_deref())
        .ok_or_else(|| "未选择 Provider 且未设置默认 Provider".to_string())?;
    settings
        .providers
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("找不到 Provider: {id}"))
}

fn validate_messages(messages: &[ChatMessageDto]) -> Result<(), String> {
    if messages.is_empty() {
        return Err("messages 不能为空".to_string());
    }
    for m in messages {
        let r = m.role.as_str();
        if r != "system" && r != "user" && r != "assistant" {
            return Err(format!("非法 role: {}", m.role));
        }
    }
    Ok(())
}

fn split_system_and_rest(
    messages: &[ChatMessageDto],
) -> (Option<String>, Vec<(String, String)>) {
    let mut system_parts: Vec<String> = Vec::new();
    let mut rest: Vec<(String, String)> = Vec::new();
    for m in messages {
        match m.role.as_str() {
            "system" => system_parts.push(m.content.clone()),
            "user" | "assistant" => rest.push((m.role.clone(), m.content.clone())),
            _ => rest.push((m.role.clone(), m.content.clone())),
        }
    }
    let system = if system_parts.is_empty() {
        None
    } else {
        Some(system_parts.join("\n\n"))
    };

    let mut merged: Vec<(String, String)> = Vec::new();
    for (role, content) in rest {
        if let Some((lr, lc)) = merged.last_mut() {
            if lr == &role {
                lc.push_str("\n\n");
                lc.push_str(&content);
                continue;
            }
        }
        merged.push((role, content));
    }

    if merged.first().map(|(r, _)| r.as_str()) == Some("assistant") {
        merged.insert(0, ("user".to_string(), "…".to_string()));
    }

    (system, merged)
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
    let choice0 = v
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|a| a.first())
        .ok_or_else(|| "OpenAI 响应缺少 choices".to_string())?;
    let msg = choice0
        .get("message")
        .ok_or_else(|| "OpenAI 响应缺少 message".to_string())?;
    let content = msg.get("content").ok_or_else(|| "OpenAI 响应缺少 content".to_string())?;
    match content {
        Value::String(s) => Ok(s.clone()),
        Value::Array(parts) => {
            let mut out = String::new();
            for p in parts {
                if let Some(t) = p.get("text").and_then(|x| x.as_str()) {
                    out.push_str(t);
                }
            }
            if out.is_empty() {
                Err("OpenAI content 无法解析为文本".to_string())
            } else {
                Ok(out)
            }
        }
        _ => Err("OpenAI content 类型不支持".to_string()),
    }
}

fn parse_anthropic_content(v: &Value) -> Result<String, String> {
    let blocks = v
        .get("content")
        .and_then(|c| c.as_array())
        .ok_or_else(|| "Anthropic 响应缺少 content 数组".to_string())?;
    let mut out = String::new();
    for b in blocks {
        if b.get("type").and_then(|t| t.as_str()) == Some("text") {
            if let Some(t) = b.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
    }
    if out.is_empty() {
        Err("Anthropic 未返回文本块".to_string())
    } else {
        Ok(out)
    }
}

async fn chat_openai(
    url: &str,
    api_key: &str,
    model: &str,
    messages: &[ChatMessageDto],
    json_mode: bool,
) -> Result<String, String> {
    let mut body = json!({
        "model": model,
        "messages": messages.iter().map(|m| json!({"role": m.role, "content": m.content})).collect::<Vec<_>>(),
    });
    if json_mode {
        body.as_object_mut()
            .unwrap()
            .insert("response_format".to_string(), json!({"type": "json_object"}));
    }

    let mut headers = HeaderMap::new();
    headers.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", api_key.trim()))
            .map_err(|e| format!("Authorization 头无效: {e}"))?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    let res = http_client()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络错误: {e}"))?;

    let status = res.status();
    let text = res.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {} — {}", status, truncate_body(&text)));
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    if let Some(err) = v.get("error") {
        return Err(format!("API 错误: {}", err));
    }
    parse_openai_content(&v)
}

async fn chat_anthropic(
    url: &str,
    api_key: &str,
    model: &str,
    messages: &[ChatMessageDto],
    max_tokens: u32,
    anthropic_version: &str,
) -> Result<String, String> {
    let (system_opt, merged) = split_system_and_rest(messages);
    if merged.is_empty() {
        return Err("Anthropic 需要至少一条 user 或 assistant 消息".to_string());
    }

    let anthropic_messages: Vec<Value> = merged
        .into_iter()
        .map(|(role, content)| {
            json!({
                "role": role,
                "content": [{"type": "text", "text": content}]
            })
        })
        .collect();

    let mut body = json!({
        "model": model,
        "max_tokens": max_tokens,
        "messages": anthropic_messages,
    });
    if let Some(s) = system_opt {
        if !s.is_empty() {
            body.as_object_mut()
                .unwrap()
                .insert("system".to_string(), Value::String(s));
        }
    }

    let mut headers = HeaderMap::new();
    headers.insert(
        "x-api-key",
        HeaderValue::from_str(api_key.trim()).map_err(|e| format!("x-api-key 无效: {e}"))?,
    );
    headers.insert(
        "anthropic-version",
        HeaderValue::from_str(anthropic_version).map_err(|e| format!("anthropic-version 无效: {e}"))?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    let res = http_client()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络错误: {e}"))?;

    let status = res.status();
    let text = res.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {} — {}", status, truncate_body(&text)));
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    if let Some(err) = v.get("error") {
        return Err(format!("API 错误: {}", err));
    }
    parse_anthropic_content(&v)
}

pub async fn chat_completion(
    settings: &LlmSettings,
    provider_id: Option<String>,
    model_override: Option<String>,
    messages: Vec<ChatMessageDto>,
    json_mode: bool,
) -> Result<String, String> {
    validate_messages(&messages)?;
    let p = pick_provider(settings, provider_id)?;
    if p.api_key.trim().is_empty() {
        return Err("该 Provider 未配置 API Key".to_string());
    }

    let model = model_override
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            let d = p.default_model.trim();
            if d.is_empty() {
                None
            } else {
                Some(d.to_string())
            }
        })
        .ok_or_else(|| "未指定 model 且 Provider 无默认模型".to_string())?;

    let url = resolve_url(&p.protocol, &p.base_url)?;

    match &p.protocol {
        LlmProtocol::OpenaiChat => {
            chat_openai(&url, &p.api_key, &model, &messages, json_mode).await
        }
        LlmProtocol::AnthropicMessages => {
            let max_tok = p.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS);
            let ver = p
                .anthropic_version
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(DEFAULT_ANTHROPIC_VERSION);
            chat_anthropic(&url, &p.api_key, &model, &messages, max_tok, ver).await
        }
    }
}

fn classify_http_error(status: StatusCode, body: &str) -> (String, String, String, String) {
    let body_lc = body.to_lowercase();
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return (
            "通过".to_string(),
            "失败".to_string(),
            "未验证".to_string(),
            "鉴权失败（API Key 无效、过期或权限不足）".to_string(),
        );
    }
    if status == StatusCode::NOT_FOUND {
        if body_lc.contains("model") {
            return (
                "通过".to_string(),
                "通过".to_string(),
                "失败".to_string(),
                "模型不存在或当前账号不可用".to_string(),
            );
        }
        return (
            "失败".to_string(),
            "未验证".to_string(),
            "未验证".to_string(),
            "接口路径不存在，请检查 Base URL 与协议类型".to_string(),
        );
    }
    if status == StatusCode::TOO_MANY_REQUESTS {
        return (
            "通过".to_string(),
            "通过".to_string(),
            "未验证".to_string(),
            "触发限流，请稍后重试".to_string(),
        );
    }
    if status.is_server_error() {
        return (
            "通过".to_string(),
            "未验证".to_string(),
            "未验证".to_string(),
            "服务端错误，请稍后重试".to_string(),
        );
    }
    (
        "通过".to_string(),
        "未验证".to_string(),
        "未验证".to_string(),
        "请求失败，请检查 Base URL、协议与模型配置".to_string(),
    )
}

async fn probe_openai(
    url: &str,
    api_key: &str,
    model: &str,
) -> Result<LlmConnectionTestResult, String> {
    let body = json!({
        "model": model,
        "messages": [{"role":"user","content":"Reply with OK only."}],
    });
    let mut headers = HeaderMap::new();
    headers.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", api_key.trim()))
            .map_err(|e| format!("Authorization 头无效: {e}"))?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let res = http_client()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络错误: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    if !status.is_success() {
        let (connectivity, auth, model_state, reason) = classify_http_error(status, &text);
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity,
            auth,
            model: model_state,
            detail: format!("HTTP {} — {}；{}", status, truncate_body(&text), reason),
        });
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    if let Some(err) = v.get("error") {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "通过".to_string(),
            auth: "未验证".to_string(),
            model: "未验证".to_string(),
            detail: format!("API 返回错误字段：{}", err),
        });
    }
    let preview = parse_openai_content(&v).unwrap_or_else(|_| "".to_string());
    let short = if preview.chars().count() > 80 {
        let p: String = preview.chars().take(80).collect();
        format!("{p}...")
    } else {
        preview
    };
    Ok(LlmConnectionTestResult {
        success: true,
        connectivity: "通过".to_string(),
        auth: "通过".to_string(),
        model: "通过".to_string(),
        detail: if short.is_empty() {
            "连接成功，模型已响应".to_string()
        } else {
            format!("连接成功，模型响应：{short}")
        },
    })
}

async fn probe_anthropic(
    url: &str,
    api_key: &str,
    model: &str,
    max_tokens: u32,
    anthropic_version: &str,
) -> Result<LlmConnectionTestResult, String> {
    let body = json!({
        "model": model,
        "max_tokens": max_tokens,
        "messages": [{"role":"user","content":[{"type":"text","text":"Reply with OK only."}]}],
    });
    let mut headers = HeaderMap::new();
    headers.insert(
        "x-api-key",
        HeaderValue::from_str(api_key.trim()).map_err(|e| format!("x-api-key 无效: {e}"))?,
    );
    headers.insert(
        "anthropic-version",
        HeaderValue::from_str(anthropic_version).map_err(|e| format!("anthropic-version 无效: {e}"))?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let res = http_client()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("网络错误: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    if !status.is_success() {
        let (connectivity, auth, model_state, reason) = classify_http_error(status, &text);
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity,
            auth,
            model: model_state,
            detail: format!("HTTP {} — {}；{}", status, truncate_body(&text), reason),
        });
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("JSON 解析失败: {e}"))?;
    if let Some(err) = v.get("error") {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "通过".to_string(),
            auth: "未验证".to_string(),
            model: "未验证".to_string(),
            detail: format!("API 返回错误字段：{}", err),
        });
    }
    let preview = parse_anthropic_content(&v).unwrap_or_else(|_| "".to_string());
    let short = if preview.chars().count() > 80 {
        let p: String = preview.chars().take(80).collect();
        format!("{p}...")
    } else {
        preview
    };
    Ok(LlmConnectionTestResult {
        success: true,
        connectivity: "通过".to_string(),
        auth: "通过".to_string(),
        model: "通过".to_string(),
        detail: if short.is_empty() {
            "连接成功，模型已响应".to_string()
        } else {
            format!("连接成功，模型响应：{short}")
        },
    })
}

pub async fn test_provider_connection_detailed(
    provider: &LlmProvider,
) -> Result<LlmConnectionTestResult, String> {
    if provider.api_key.trim().is_empty() {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "未验证".to_string(),
            auth: "失败".to_string(),
            model: "未验证".to_string(),
            detail: "请先填写 API Key".to_string(),
        });
    }
    let model = provider.default_model.trim();
    if model.is_empty() {
        return Ok(LlmConnectionTestResult {
            success: false,
            connectivity: "未验证".to_string(),
            auth: "未验证".to_string(),
            model: "失败".to_string(),
            detail: "请先填写默认模型".to_string(),
        });
    }
    let url = resolve_url(&provider.protocol, &provider.base_url)?;
    match provider.protocol {
        LlmProtocol::OpenaiChat => probe_openai(&url, &provider.api_key, model).await,
        LlmProtocol::AnthropicMessages => {
            let max_tok = provider.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS);
            let ver = provider
                .anthropic_version
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(DEFAULT_ANTHROPIC_VERSION);
            probe_anthropic(&url, &provider.api_key, model, max_tok, ver).await
        }
    }
}

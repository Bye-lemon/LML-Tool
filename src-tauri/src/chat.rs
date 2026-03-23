use base64::Engine;
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

use crate::llm;
use crate::paths::{chat_exports_dir, chat_kb_path, chat_settings_path, chat_snapshot_path, chat_store_path};
use crate::GeneralSettings;

fn file_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn stream_registry() -> &'static Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>> {
    static REG: OnceLock<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

fn register_stream(stream_id: &str, handle: tauri::async_runtime::JoinHandle<()>) -> Result<(), String> {
    let mut guard = stream_registry().lock().map_err(|e| e.to_string())?;
    guard.insert(stream_id.to_string(), handle);
    Ok(())
}

fn remove_stream(stream_id: &str) {
    if let Ok(mut guard) = stream_registry().lock() {
        guard.remove(stream_id);
    }
}

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn new_id(prefix: &str) -> String {
    let mut buf = [0u8; 8];
    let _ = getrandom::getrandom(&mut buf);
    let ts = now_ts();
    let rand = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf);
    format!("{prefix}_{ts}_{rand}")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Assistant {
    pub id: String,
    pub name: String,
    pub prompt: String,
    pub default_provider_id: Option<String>,
    pub default_model: Option<String>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub max_tokens: Option<u32>,
    pub context_window: Option<usize>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Topic {
    pub id: String,
    pub assistant_id: String,
    pub title: String,
    pub model_override: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_topic_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forked_from_topic_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork_anchor_message_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch_label: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub id: String,
    pub topic_id: String,
    pub role: String,
    pub content: String,
    pub attachments: Vec<String>,
    pub token_usage: Option<u32>,
    pub parent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regenerate_of_message_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub message_id: String,
    pub tool_name: String,
    pub input: serde_json::Value,
    pub output: serde_json::Value,
    pub status: String,
    pub latency_ms: u64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChatStoreData {
    pub assistants: Vec<Assistant>,
    pub topics: Vec<Topic>,
    pub messages: Vec<Message>,
    pub tool_calls: Vec<ToolCall>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSettings {
    pub message_style: String,
    pub code_line_numbers: bool,
    pub code_collapsible: bool,
    pub code_wrap: bool,
    pub auto_collapse_thinking: bool,
    pub show_token_estimate: bool,
    pub markdown_input: bool,
    pub target_language: String,
}

impl Default for ChatSettings {
    fn default() -> Self {
        Self {
            message_style: "bubble".to_string(),
            code_line_numbers: true,
            code_collapsible: true,
            code_wrap: true,
            auto_collapse_thinking: true,
            show_token_estimate: true,
            markdown_input: true,
            target_language: "en".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateAssistantInput {
    pub name: String,
    pub prompt: String,
    pub default_provider_id: Option<String>,
    pub default_model: Option<String>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub max_tokens: Option<u32>,
    pub context_window: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTopicInput {
    pub assistant_id: String,
    pub title: Option<String>,
    pub model_override: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResultItem {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KnowledgeChunk {
    pub id: String,
    pub title: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct KnowledgeBaseStore {
    pub chunks: Vec<KnowledgeChunk>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSendInput {
    pub topic_id: String,
    pub content: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    #[serde(default)]
    pub attachments: Vec<ChatAttachmentInput>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub max_tokens: Option<u32>,
    pub context_window: Option<usize>,
    pub use_web_search: bool,
    pub use_knowledge_base: bool,
    pub use_mcp: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatAttachmentInput {
    pub name: String,
    pub mime: String,
    pub text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSendOutput {
    pub user_message: Message,
    pub assistant_message: Message,
    pub token_estimate: u32,
    pub tool_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSnapshot {
    pub active_assistant_id: Option<String>,
    pub active_topic_id: Option<String>,
    pub draft_text: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub use_web_search: bool,
    pub use_mcp: bool,
    pub attachments: Vec<ChatAttachmentInput>,
    pub saved_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatStreamStartOutput {
    pub stream_id: String,
    pub user_message: Message,
    pub token_estimate: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatStreamDeltaEvent {
    pub stream_id: String,
    pub delta: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatStreamDoneEvent {
    pub stream_id: String,
    pub assistant_message: Message,
    pub tool_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatStreamErrorEvent {
    pub stream_id: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatStreamStoppedEvent {
    pub stream_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatRegenerateInput {
    pub topic_id: String,
    pub parent_user_message_id: String,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub use_web_search: Option<bool>,
    pub use_mcp: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatForkInput {
    pub source_topic_id: String,
    pub anchor_message_id: String,
    pub branch_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatAdoptInput {
    pub target_topic_id: String,
    pub source_message_id: String,
}

fn read_store_inner() -> Result<ChatStoreData, String> {
    let path = chat_store_path();
    if !path.exists() {
        return Ok(ChatStoreData::default());
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| format!("解析 chat_store 失败: {e}"))
}

fn write_store_inner(store: &ChatStoreData) -> Result<(), String> {
    let path = chat_store_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

pub fn read_store() -> Result<ChatStoreData, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    read_store_inner()
}

pub fn list_assistants() -> Result<Vec<Assistant>, String> {
    Ok(read_store()?.assistants)
}

pub fn create_assistant(input: CreateAssistantInput) -> Result<Assistant, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let ts = now_ts();
    let assistant = Assistant {
        id: new_id("asst"),
        name: input.name.trim().to_string(),
        prompt: input.prompt,
        default_provider_id: input.default_provider_id,
        default_model: input.default_model,
        temperature: input.temperature,
        top_p: input.top_p,
        max_tokens: input.max_tokens,
        context_window: input.context_window,
        created_at: ts,
        updated_at: ts,
    };
    store.assistants.push(assistant.clone());
    write_store_inner(&store)?;
    Ok(assistant)
}

pub fn update_assistant(assistant: Assistant) -> Result<Assistant, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let idx = store
        .assistants
        .iter()
        .position(|a| a.id == assistant.id)
        .ok_or_else(|| "assistant 不存在".to_string())?;
    let mut next = assistant;
    next.updated_at = now_ts();
    store.assistants[idx] = next.clone();
    write_store_inner(&store)?;
    Ok(next)
}

pub fn delete_assistant(assistant_id: String) -> Result<(), String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let topic_ids: Vec<String> = store
        .topics
        .iter()
        .filter(|t| t.assistant_id == assistant_id)
        .map(|t| t.id.clone())
        .collect();
    store.assistants.retain(|a| a.id != assistant_id);
    store.topics.retain(|t| !topic_ids.contains(&t.id));
    store.messages.retain(|m| !topic_ids.contains(&m.topic_id));
    write_store_inner(&store)
}

pub fn list_topics(assistant_id: Option<String>, include_archived: bool) -> Result<Vec<Topic>, String> {
    let mut list = read_store()?.topics;
    if let Some(id) = assistant_id {
        list.retain(|t| t.assistant_id == id);
    }
    if !include_archived {
        list.retain(|t| !t.archived);
    }
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(list)
}

pub fn create_topic(input: CreateTopicInput) -> Result<Topic, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    if !store.assistants.iter().any(|a| a.id == input.assistant_id) {
        return Err("assistant 不存在".to_string());
    }
    let ts = now_ts();
    let topic = Topic {
        id: new_id("topic"),
        assistant_id: input.assistant_id,
        title: input
            .title
            .unwrap_or_else(|| "新话题".to_string())
            .trim()
            .to_string(),
        model_override: input.model_override,
        root_topic_id: None,
        forked_from_topic_id: None,
        fork_anchor_message_id: None,
        branch_label: None,
        created_at: ts,
        updated_at: ts,
        archived: false,
    };
    store.topics.push(topic.clone());
    write_store_inner(&store)?;
    Ok(topic)
}

pub fn rename_topic(topic_id: String, title: String) -> Result<Topic, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let topic = store
        .topics
        .iter_mut()
        .find(|t| t.id == topic_id)
        .ok_or_else(|| "topic 不存在".to_string())?;
    topic.title = title.trim().to_string();
    topic.updated_at = now_ts();
    let out = topic.clone();
    write_store_inner(&store)?;
    Ok(out)
}

pub fn delete_topic(topic_id: String) -> Result<(), String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    store.topics.retain(|t| t.id != topic_id);
    store.messages.retain(|m| m.topic_id != topic_id);
    repair_topic_references_after_delete(&mut store);
    write_store_inner(&store)
}

fn repair_topic_references_after_delete(store: &mut ChatStoreData) {
    let existing_topic_ids: HashSet<String> = store.topics.iter().map(|t| t.id.clone()).collect();
    let existing_message_ids: HashSet<String> = store.messages.iter().map(|m| m.id.clone()).collect();
    for topic in &mut store.topics {
        let mut changed = false;
        if topic
            .forked_from_topic_id
            .as_ref()
            .is_some_and(|id| !existing_topic_ids.contains(id))
        {
            topic.forked_from_topic_id = None;
            changed = true;
        }
        if topic
            .root_topic_id
            .as_ref()
            .is_some_and(|id| !existing_topic_ids.contains(id))
        {
            topic.root_topic_id = None;
            changed = true;
        }
        if topic
            .fork_anchor_message_id
            .as_ref()
            .is_some_and(|id| !existing_message_ids.contains(id))
        {
            topic.fork_anchor_message_id = None;
            changed = true;
        }
        if changed {
            topic.updated_at = now_ts();
        }
    }
}

pub fn set_topic_archived(topic_id: String, archived: bool) -> Result<Topic, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let topic = store
        .topics
        .iter_mut()
        .find(|t| t.id == topic_id)
        .ok_or_else(|| "topic 不存在".to_string())?;
    topic.archived = archived;
    topic.updated_at = now_ts();
    let out = topic.clone();
    write_store_inner(&store)?;
    Ok(out)
}

pub fn set_topic_model_override(topic_id: String, model_override: Option<String>) -> Result<Topic, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let topic = store
        .topics
        .iter_mut()
        .find(|t| t.id == topic_id)
        .ok_or_else(|| "topic 不存在".to_string())?;
    topic.model_override = model_override.and_then(|s| {
        let t = s.trim().to_string();
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    });
    topic.updated_at = now_ts();
    let out = topic.clone();
    write_store_inner(&store)?;
    Ok(out)
}

pub fn clear_topic_messages(topic_id: String, keep_last_n: usize) -> Result<(), String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let mut topic_msgs: Vec<Message> = store
        .messages
        .iter()
        .filter(|m| m.topic_id == topic_id)
        .cloned()
        .collect();
    topic_msgs.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let keep: Vec<String> = topic_msgs
        .into_iter()
        .rev()
        .take(keep_last_n)
        .map(|m| m.id)
        .collect();
    store
        .messages
        .retain(|m| m.topic_id != topic_id || keep.contains(&m.id));
    write_store_inner(&store)
}

pub fn get_topic_messages(topic_id: String) -> Result<Vec<Message>, String> {
    let mut msgs: Vec<Message> = read_store()?
        .messages
        .into_iter()
        .filter(|m| m.topic_id == topic_id)
        .collect();
    msgs.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(msgs)
}

pub fn estimate_tokens(text: String) -> u32 {
    let chars = text.chars().count() as u32;
    // 维持与前端 `estimateTokensLocal` 的一致性：
    // - 空串：返回 0
    // - 非空：按 chars/4 取向上取整（ceil），且至少为 1
    if chars == 0 {
        0
    } else {
        (chars + 3) / 4
    }
}

pub fn load_chat_settings() -> Result<ChatSettings, String> {
    let path = chat_settings_path();
    if !path.exists() {
        return Ok(ChatSettings::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    toml::from_str(&s).map_err(|e| format!("解析 chat_settings 失败: {e}"))
}

pub fn save_chat_settings(cfg: &ChatSettings) -> Result<(), String> {
    let path = chat_settings_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = toml::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

fn read_kb() -> Result<KnowledgeBaseStore, String> {
    let path = chat_kb_path();
    if !path.exists() {
        return Ok(KnowledgeBaseStore::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| format!("解析知识库失败: {e}"))
}

fn save_kb(store: &KnowledgeBaseStore) -> Result<(), String> {
    let path = chat_kb_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

fn split_chunks(title: &str, content: &str, chunk_size: usize) -> Vec<KnowledgeChunk> {
    let mut out = Vec::new();
    let lines: Vec<&str> = content.lines().collect();
    let mut i = 0usize;
    while i < lines.len() {
        let end = (i + chunk_size).min(lines.len());
        let body = lines[i..end].join("\n").trim().to_string();
        if !body.is_empty() {
            out.push(KnowledgeChunk {
                id: new_id("kb"),
                title: title.to_string(),
                content: body,
            });
        }
        i = end;
    }
    out
}

pub fn kb_add_document(title: String, content: String) -> Result<usize, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_kb()?;
    let chunks = split_chunks(title.trim(), content.trim(), 24);
    let n = chunks.len();
    store.chunks.extend(chunks);
    save_kb(&store)?;
    Ok(n)
}

pub fn kb_search(query: String, limit: usize) -> Result<Vec<KnowledgeChunk>, String> {
    let store = read_kb()?;
    let q = query.to_lowercase();
    let mut scored: Vec<(i32, KnowledgeChunk)> = store
        .chunks
        .into_iter()
        .map(|c| {
            let text = format!("{}\n{}", c.title.to_lowercase(), c.content.to_lowercase());
            let mut score = 0i32;
            for token in q.split_whitespace() {
                if token.len() < 2 {
                    continue;
                }
                if text.contains(token) {
                    score += 1;
                }
            }
            (score, c)
        })
        .filter(|(s, _)| *s > 0)
        .collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(scored.into_iter().take(limit.max(1)).map(|(_, c)| c).collect())
}

pub async fn web_search(query: String, limit: usize) -> Result<Vec<SearchResultItem>, String> {
    let encoded = query.trim().replace(' ', "%20");
    let endpoint = format!(
        "https://en.wikipedia.org/w/api.php?action=opensearch&search={}&limit={}&namespace=0&format=json",
        encoded,
        limit.max(1).min(8)
    );
    let v: serde_json::Value = reqwest::Client::new()
        .get(endpoint)
        .send()
        .await
        .map_err(|e| format!("搜索网络错误: {e}"))?
        .json()
        .await
        .map_err(|e| format!("解析搜索结果失败: {e}"))?;
    let titles = v.get(1).and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let snippets = v.get(2).and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let links = v.get(3).and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let mut out = Vec::new();
    for i in 0..titles.len().min(limit.max(1)) {
        let title = titles.get(i).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let snippet = snippets.get(i).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let url = links.get(i).and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !title.is_empty() && !url.is_empty() {
            out.push(SearchResultItem { title, url, snippet });
        }
    }
    Ok(out)
}

pub async fn mcp_list_tools(settings: &GeneralSettings) -> Result<Vec<serde_json::Value>, String> {
    let url = format!("http://127.0.0.1:{}/", settings.mcp_port);
    let mut req_body = json!({
        "jsonrpc": "2.0",
        "id": "chat-list-tools",
        "method": "tools/list",
        "params": {}
    });
    if settings.mcp_auth_token.is_some() {
        req_body["params"] = json!({});
    }
    let mut req = reqwest::Client::new().post(url).json(&req_body);
    if let Some(t) = settings.mcp_auth_token.as_deref() {
        if !t.is_empty() {
            req = req.header("Authorization", format!("Bearer {}", t));
        }
    }
    let v: serde_json::Value = req
        .send()
        .await
        .map_err(|e| format!("MCP 请求失败: {e}"))?
        .json()
        .await
        .map_err(|e| format!("MCP 响应解析失败: {e}"))?;
    let tools = v
        .get("result")
        .and_then(|r| r.get("tools"))
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(tools)
}

pub async fn mcp_call_tool(
    settings: &GeneralSettings,
    name: String,
    arguments: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let url = format!("http://127.0.0.1:{}/", settings.mcp_port);
    let req_body = json!({
        "jsonrpc": "2.0",
        "id": "chat-call-tool",
        "method": "tools/call",
        "params": {
            "name": name,
            "arguments": arguments
        }
    });
    let mut req = reqwest::Client::new().post(url).json(&req_body);
    if let Some(t) = settings.mcp_auth_token.as_deref() {
        if !t.is_empty() {
            req = req.header("Authorization", format!("Bearer {}", t));
        }
    }
    let v: serde_json::Value = req
        .send()
        .await
        .map_err(|e| format!("MCP 请求失败: {e}"))?
        .json()
        .await
        .map_err(|e| format!("MCP 响应解析失败: {e}"))?;
    if v.get("error").is_some() {
        return Err(format!(
            "MCP 工具调用失败: {}",
            v.get("error").cloned().unwrap_or(json!({}))
        ));
    }
    Ok(v.get("result").cloned().unwrap_or(json!({})))
}

fn normalize_openai_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/').to_string();
    if trimmed.ends_with("/chat/completions") {
        return trimmed;
    }
    if trimmed.ends_with("/v1") {
        return format!("{}/chat/completions", trimmed);
    }
    format!("{}/v1/chat/completions", trimmed)
}

fn normalize_anthropic_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/').to_string();
    if trimmed.ends_with("/messages") {
        return trimmed;
    }
    if trimmed.ends_with("/v1") {
        return format!("{}/messages", trimmed);
    }
    format!("{}/v1/messages", trimmed)
}

fn pick_provider_for_stream(
    settings: &llm::LlmSettings,
    provider_id: Option<String>,
) -> Result<llm::LlmProvider, String> {
    let id = provider_id
        .as_deref()
        .or(settings.default_provider_id.as_deref())
        .ok_or_else(|| "未选择 Provider 且未设置默认 Provider".to_string())?;
    settings
        .providers
        .iter()
        .find(|p| p.id == id)
        .cloned()
        .ok_or_else(|| format!("找不到 Provider: {id}"))
}

fn parse_sse_data_blocks(buffer: &str) -> Vec<String> {
    let mut out = Vec::new();
    for block in buffer.split("\n\n") {
        let lines = block
            .lines()
            .filter_map(|line| line.strip_prefix("data: ").map(|s| s.trim().to_string()))
            .collect::<Vec<_>>();
        if !lines.is_empty() {
            out.push(lines.join("\n"));
        }
    }
    out
}

async fn stream_openai_chat(
    provider: &llm::LlmProvider,
    model: &str,
    messages: &[llm::ChatMessageDto],
    app: &tauri::AppHandle,
    stream_id: &str,
) -> Result<String, String> {
    let url = normalize_openai_url(&provider.base_url);
    let mut headers = HeaderMap::new();
    headers.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", provider.api_key.trim())).map_err(|e| e.to_string())?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let body = json!({
        "model": model,
        "stream": true,
        "messages": messages.iter().map(|m| json!({"role": m.role, "content": m.content})).collect::<Vec<_>>()
    });
    let mut res = reqwest::Client::new()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("流式请求失败: {e}"))?;
    let status = res.status();
    if !status.is_success() {
        let text = res.text().await.unwrap_or_default();
        return Err(format!("HTTP {} - {}", status, text));
    }
    let mut final_text = String::new();
    let mut buf = String::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        let seg = String::from_utf8_lossy(&chunk);
        buf.push_str(&seg);
        if !buf.contains("\n\n") {
            continue;
        }
        let mut parts = buf.split("\n\n").map(|s| s.to_string()).collect::<Vec<_>>();
        let tail = parts.pop().unwrap_or_default();
        for part in parts {
            let block_lines = parse_sse_data_blocks(&part);
            for data in block_lines {
                if data == "[DONE]" {
                    continue;
                }
                let v: serde_json::Value = match serde_json::from_str(&data) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let delta = v
                    .get("choices")
                    .and_then(|x| x.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|c| c.get("delta"))
                    .and_then(|d| d.get("content"))
                    .and_then(|c| c.as_str())
                    .unwrap_or("");
                if !delta.is_empty() {
                    final_text.push_str(delta);
                    let _ = app.emit(
                        "chat_stream_delta",
                        ChatStreamDeltaEvent {
                            stream_id: stream_id.to_string(),
                            delta: delta.to_string(),
                        },
                    );
                }
            }
        }
        buf = tail;
    }
    Ok(final_text)
}

async fn stream_anthropic_chat(
    provider: &llm::LlmProvider,
    model: &str,
    messages: &[llm::ChatMessageDto],
    app: &tauri::AppHandle,
    stream_id: &str,
) -> Result<String, String> {
    let url = normalize_anthropic_url(&provider.base_url);
    let mut headers = HeaderMap::new();
    headers.insert(
        "x-api-key",
        HeaderValue::from_str(provider.api_key.trim()).map_err(|e| e.to_string())?,
    );
    headers.insert(
        "anthropic-version",
        HeaderValue::from_str(
            provider
                .anthropic_version
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("2023-06-01"),
        )
        .map_err(|e| e.to_string())?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    let body = json!({
        "model": model,
        "max_tokens": provider.max_tokens.unwrap_or(4096),
        "stream": true,
        "messages": messages.iter().map(|m| json!({"role": m.role, "content":[{"type":"text","text": m.content}]})).collect::<Vec<_>>()
    });

    let mut res = reqwest::Client::new()
        .post(url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("流式请求失败: {e}"))?;
    let status = res.status();
    if !status.is_success() {
        let text = res.text().await.unwrap_or_default();
        return Err(format!("HTTP {} - {}", status, text));
    }
    let mut final_text = String::new();
    let mut buf = String::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        let seg = String::from_utf8_lossy(&chunk);
        buf.push_str(&seg);
        if !buf.contains("\n\n") {
            continue;
        }
        let mut parts = buf.split("\n\n").map(|s| s.to_string()).collect::<Vec<_>>();
        let tail = parts.pop().unwrap_or_default();
        for part in parts {
            let block_lines = parse_sse_data_blocks(&part);
            for data in block_lines {
                let v: serde_json::Value = match serde_json::from_str(&data) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let event_type = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if event_type == "content_block_delta" {
                    let delta = v
                        .get("delta")
                        .and_then(|d| d.get("text"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    if !delta.is_empty() {
                        final_text.push_str(delta);
                        let _ = app.emit(
                            "chat_stream_delta",
                            ChatStreamDeltaEvent {
                                stream_id: stream_id.to_string(),
                                delta: delta.to_string(),
                            },
                        );
                    }
                }
            }
        }
        buf = tail;
    }
    Ok(final_text)
}

fn build_context_enhancements(
    kb_hits: &[KnowledgeChunk],
    web_hits: &[SearchResultItem],
    mcp_notes: &[String],
) -> String {
    let mut parts = Vec::new();
    if !kb_hits.is_empty() {
        let mut s = String::from("Knowledge Base snippets:\n");
        for (idx, item) in kb_hits.iter().enumerate() {
            s.push_str(&format!(
                "[KB-{}] {} \n{}\n\n",
                idx + 1,
                item.title,
                item.content
            ));
        }
        parts.push(s);
    }
    if !web_hits.is_empty() {
        let mut s = String::from("Web search references:\n");
        for (idx, item) in web_hits.iter().enumerate() {
            s.push_str(&format!(
                "[WEB-{}] {} - {}\n{}\n\n",
                idx + 1,
                item.title,
                item.url,
                item.snippet
            ));
        }
        parts.push(s);
    }
    if !mcp_notes.is_empty() {
        parts.push(format!("MCP context:\n{}\n", mcp_notes.join("\n")));
    }
    parts.join("\n")
}

pub async fn chat_send(
    input: ChatSendInput,
    general_settings: &GeneralSettings,
) -> Result<ChatSendOutput, String> {
    let token_estimate = estimate_tokens(input.content.clone());
    let attachment_labels: Vec<String> = input
        .attachments
        .iter()
        .map(|a| format!("{} ({})", a.name.trim(), a.mime.trim()))
        .collect();
    let attachment_text_blocks: Vec<String> = input
        .attachments
        .iter()
        .filter_map(|a| {
            let text = a.text.clone().unwrap_or_default().trim().to_string();
            if text.is_empty() {
                None
            } else {
                Some(format!("Attachment [{}]:\n{}", a.name.trim(), text))
            }
        })
        .collect();
    let store = read_store()?;
    let topic = store
        .topics
        .iter()
        .find(|t| t.id == input.topic_id)
        .cloned()
        .ok_or_else(|| "topic 不存在".to_string())?;
    let assistant = store
        .assistants
        .iter()
        .find(|a| a.id == topic.assistant_id)
        .cloned()
        .ok_or_else(|| "assistant 不存在".to_string())?;
    let ts = now_ts();
    let user_message = Message {
        id: new_id("msg"),
        topic_id: topic.id.clone(),
        role: "user".to_string(),
        content: input.content.trim().to_string(),
        attachments: attachment_labels.clone(),
        token_usage: Some(token_estimate),
        parent_id: None,
        regenerate_of_message_id: None,
        status: Some("completed".to_string()),
        created_at: ts,
    };
    let mut topic_messages: Vec<Message> = store
        .messages
        .iter()
        .filter(|m| m.topic_id == topic.id)
        .cloned()
        .collect();
    topic_messages.sort_by(|a, b| a.created_at.cmp(&b.created_at));

    let context_window = input
        .context_window
        .or(assistant.context_window)
        .unwrap_or(20)
        .max(2);
    let msg_window: Vec<Message> = topic_messages.into_iter().rev().take(context_window).collect();
    let mut llm_messages = Vec::new();
    let mut tool_notes: Vec<String> = Vec::new();
    if !assistant.prompt.trim().is_empty() {
        llm_messages.push(llm::ChatMessageDto {
            role: "system".to_string(),
            content: assistant.prompt.clone(),
        });
    }

    let mut kb_hits = Vec::new();
    if input.use_knowledge_base {
        kb_hits = kb_search(input.content.clone(), 3)?;
        if !kb_hits.is_empty() {
            tool_notes.push(format!("知识库命中 {} 条", kb_hits.len()));
        }
    }
    let mut web_hits = Vec::new();
    if input.use_web_search {
        web_hits = web_search(input.content.clone(), 3).await?;
        if !web_hits.is_empty() {
            tool_notes.push(format!("联网搜索命中 {} 条", web_hits.len()));
        }
    }
    let mut mcp_ctx = Vec::new();
    if input.use_mcp && input.content.trim_start().starts_with("/tool ") {
        let cmd = input.content.trim_start().trim_start_matches("/tool ").trim();
        let mut parts = cmd.splitn(2, ' ');
        let tool = parts.next().unwrap_or("").trim().to_string();
        let args_text = parts.next().unwrap_or("{}").trim();
        let args: serde_json::Value = serde_json::from_str(args_text).unwrap_or(json!({}));
        if !tool.is_empty() {
            let v = mcp_call_tool(general_settings, tool.clone(), args).await?;
            let text = format!("MCP {} 返回: {}", tool, v);
            mcp_ctx.push(text.clone());
            tool_notes.push(format!("已调用 MCP 工具 {}", tool));
        }
    }
    let extra_ctx = build_context_enhancements(&kb_hits, &web_hits, &mcp_ctx);
    if !extra_ctx.is_empty() {
        llm_messages.push(llm::ChatMessageDto {
            role: "system".to_string(),
            content: format!("Use the following context when relevant:\n\n{}", extra_ctx),
        });
    }
    if !attachment_text_blocks.is_empty() {
        llm_messages.push(llm::ChatMessageDto {
            role: "system".to_string(),
            content: format!(
                "User uploaded extra attachment text. Use as reference when relevant:\n\n{}",
                attachment_text_blocks.join("\n\n")
            ),
        });
    }

    for m in msg_window.into_iter().rev() {
        llm_messages.push(llm::ChatMessageDto {
            role: m.role,
            content: m.content,
        });
    }

    let provider_id = input
        .provider_id
        .or(assistant.default_provider_id.clone());
    let model = input
        .model
        .or(topic.model_override.clone())
        .or(assistant.default_model.clone());
    let llm_settings = llm::load_settings()?;
    let out = llm::chat_completion(&llm_settings, provider_id, model, llm_messages, false).await?;

    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    store.messages.push(user_message.clone());
    let assistant_message = Message {
        id: new_id("msg"),
        topic_id: topic.id.clone(),
        role: "assistant".to_string(),
        content: out,
        attachments: Vec::new(),
        token_usage: None,
        parent_id: Some(user_message.id.clone()),
        regenerate_of_message_id: None,
        status: Some("completed".to_string()),
        created_at: now_ts(),
    };
    store.messages.push(assistant_message.clone());
    if let Some(topic_mut) = store.topics.iter_mut().find(|t| t.id == topic.id) {
        topic_mut.updated_at = now_ts();
        if topic_mut.title == "新话题" {
            topic_mut.title = user_message.content.chars().take(24).collect();
        }
    }
    write_store_inner(&store)?;
    Ok(ChatSendOutput {
        user_message,
        assistant_message,
        token_estimate,
        tool_notes,
    })
}

pub async fn chat_send_stream_start(
    app: tauri::AppHandle,
    input: ChatSendInput,
    general_settings: &GeneralSettings,
) -> Result<ChatStreamStartOutput, String> {
    let token_estimate = estimate_tokens(input.content.clone());
    let snapshot_topic_id = input.topic_id.clone();
    let store = read_store()?;
    let topic = store
        .topics
        .iter()
        .find(|t| t.id == input.topic_id)
        .cloned()
        .ok_or_else(|| "topic 不存在".to_string())?;
    let assistant = store
        .assistants
        .iter()
        .find(|a| a.id == topic.assistant_id)
        .cloned()
        .ok_or_else(|| "assistant 不存在".to_string())?;
    let ts = now_ts();
    let attachment_labels: Vec<String> = input
        .attachments
        .iter()
        .map(|a| format!("{} ({})", a.name.trim(), a.mime.trim()))
        .collect();
    let user_message = Message {
        id: new_id("msg"),
        topic_id: topic.id.clone(),
        role: "user".to_string(),
        content: input.content.trim().to_string(),
        attachments: attachment_labels,
        token_usage: Some(token_estimate),
        parent_id: None,
        regenerate_of_message_id: None,
        status: Some("completed".to_string()),
        created_at: ts,
    };
    {
        let _guard = file_lock().lock().map_err(|e| e.to_string())?;
        let mut writable = read_store_inner()?;
        writable.messages.push(user_message.clone());
        if let Some(topic_mut) = writable.topics.iter_mut().find(|t| t.id == snapshot_topic_id) {
            topic_mut.updated_at = now_ts();
        }
        write_store_inner(&writable)?;
    }

    let llm_settings = llm::load_settings()?;
    let provider_id = input
        .provider_id
        .clone()
        .or(assistant.default_provider_id.clone());
    let provider = pick_provider_for_stream(&llm_settings, provider_id)?;
    if provider.api_key.trim().is_empty() {
        return Err("该 Provider 未配置 API Key".to_string());
    }
    let model = input
        .model
        .clone()
        .or(topic.model_override.clone())
        .or(assistant.default_model.clone())
        .unwrap_or_else(|| provider.default_model.clone());
    if model.trim().is_empty() {
        return Err("未指定 model 且 Provider 无默认模型".to_string());
    }
    let mut topic_messages: Vec<Message> = store
        .messages
        .iter()
        .filter(|m| m.topic_id == topic.id)
        .cloned()
        .collect();
    topic_messages.push(user_message.clone());
    topic_messages.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let context_window = input
        .context_window
        .or(assistant.context_window)
        .unwrap_or(20)
        .max(2);
    let msg_window: Vec<Message> = topic_messages.into_iter().rev().take(context_window).collect();
    let mut llm_messages = Vec::new();
    if !assistant.prompt.trim().is_empty() {
        llm_messages.push(llm::ChatMessageDto {
            role: "system".to_string(),
            content: assistant.prompt.clone(),
        });
    }
    if input.use_web_search {
        let web_hits = web_search(input.content.clone(), 3).await.unwrap_or_default();
        if !web_hits.is_empty() {
            let mut s = String::from("Web search references:\n");
            for (idx, item) in web_hits.iter().enumerate() {
                s.push_str(&format!(
                    "[WEB-{}] {} - {}\n{}\n\n",
                    idx + 1,
                    item.title,
                    item.url,
                    item.snippet
                ));
            }
            llm_messages.push(llm::ChatMessageDto {
                role: "system".to_string(),
                content: s,
            });
        }
    }
    for m in msg_window.into_iter().rev() {
        llm_messages.push(llm::ChatMessageDto {
            role: m.role,
            content: m.content,
        });
    }
    let stream_id = new_id("stream");
    let stream_id_for_registry = stream_id.clone();
    let stream_id_for_task_cleanup = stream_id.clone();
    let stream_id_clone = stream_id.clone();
    let topic_id_clone = topic.id.clone();
    let user_id_clone = user_message.id.clone();
    let provider_clone = provider.clone();
    let model_clone = model.clone();
    let mut messages_for_task = llm_messages.clone();
    let app_handle = app.clone();
    let _settings = general_settings.clone();
    let join = tauri::async_runtime::spawn(async move {
        let mut built = String::new();
        let stream_result = match provider_clone.protocol {
            llm::LlmProtocol::OpenaiChat => {
                stream_openai_chat(
                    &provider_clone,
                    &model_clone,
                    &messages_for_task,
                    &app_handle,
                    &stream_id_clone,
                )
                .await
            }
            llm::LlmProtocol::AnthropicMessages => {
                // 这里沿用 messages 结构，后端函数内部会做 Anthropic 结构映射
                for m in &mut messages_for_task {
                    if m.role != "system" && m.role != "user" && m.role != "assistant" {
                        m.role = "user".to_string();
                    }
                }
                stream_anthropic_chat(
                    &provider_clone,
                    &model_clone,
                    &messages_for_task,
                    &app_handle,
                    &stream_id_clone,
                )
                .await
            }
        };
        match stream_result {
            Ok(text) => {
                built.push_str(&text);
                let assistant_message = Message {
                    id: new_id("msg"),
                    topic_id: topic_id_clone.clone(),
                    role: "assistant".to_string(),
                    content: built.clone(),
                    attachments: Vec::new(),
                    token_usage: None,
                    parent_id: Some(user_id_clone.clone()),
                    regenerate_of_message_id: None,
                    status: Some("completed".to_string()),
                    created_at: now_ts(),
                };
                let save_res = (|| -> Result<(), String> {
                    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
                    let mut writable = read_store_inner()?;
                    writable.messages.push(assistant_message.clone());
                    if let Some(topic_mut) = writable.topics.iter_mut().find(|t| t.id == topic_id_clone) {
                        topic_mut.updated_at = now_ts();
                        if topic_mut.title == "新话题" {
                            topic_mut.title = assistant_message
                                .content
                                .chars()
                                .take(24)
                                .collect::<String>()
                                .trim()
                                .to_string();
                        }
                    }
                    write_store_inner(&writable)?;
                    Ok(())
                })();
                if let Err(err) = save_res {
                    let _ = app_handle.emit(
                        "chat_stream_error",
                        ChatStreamErrorEvent {
                            stream_id: stream_id_clone.clone(),
                            error: err,
                        },
                    );
                    return;
                }
                let _ = app_handle.emit(
                    "chat_stream_done",
                    ChatStreamDoneEvent {
                        stream_id: stream_id_clone,
                        assistant_message,
                        tool_notes: Vec::new(),
                    },
                );
                remove_stream(&stream_id_for_task_cleanup);
            }
            Err(err) => {
                let _ = app_handle.emit(
                    "chat_stream_error",
                    ChatStreamErrorEvent {
                        stream_id: stream_id_clone,
                        error: err,
                    },
                );
                remove_stream(&stream_id_for_task_cleanup);
            }
        }
    });
    register_stream(&stream_id_for_registry, join)?;
    Ok(ChatStreamStartOutput {
        stream_id,
        user_message,
        token_estimate,
    })
}

pub fn save_chat_snapshot(snapshot: ChatSnapshot) -> Result<(), String> {
    let path = chat_snapshot_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(&snapshot).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

pub fn load_chat_snapshot() -> Result<Option<ChatSnapshot>, String> {
    let path = chat_snapshot_path();
    if !path.exists() {
        return Ok(None);
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let data = serde_json::from_str(&s).map_err(|e| format!("解析 chat_snapshot 失败: {e}"))?;
    Ok(Some(data))
}

pub fn clear_chat_snapshot() -> Result<(), String> {
    let path = chat_snapshot_path();
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn export_topic(topic_id: String, format: String) -> Result<String, String> {
    let store = read_store()?;
    let topic = store
        .topics
        .iter()
        .find(|t| t.id == topic_id)
        .cloned()
        .ok_or_else(|| "topic 不存在".to_string())?;
    let assistant = store
        .assistants
        .iter()
        .find(|a| a.id == topic.assistant_id)
        .cloned()
        .ok_or_else(|| "assistant 不存在".to_string())?;
    let mut messages: Vec<Message> = store.messages.into_iter().filter(|m| m.topic_id == topic.id).collect();
    messages.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let dir = chat_exports_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = now_ts();
    let safe_title = topic
        .title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();
    let kind = format.trim().to_lowercase();
    let (filename, content) = if kind == "json" {
        (
            format!("{}_{}.json", safe_title, ts),
            serde_json::to_string_pretty(&json!({
                "assistant": assistant,
                "topic": topic,
                "messages": messages,
            }))
            .map_err(|e| e.to_string())?,
        )
    } else {
        let mut md = String::new();
        md.push_str(&format!("# {}\n\n", topic.title));
        md.push_str(&format!("Assistant: {}\n\n", assistant.name));
        for m in messages {
            md.push_str(&format!("## {}\n\n{}\n\n", m.role, m.content));
        }
        (format!("{}_{}.md", safe_title, ts), md)
    };
    let path = dir.join(filename);
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

pub fn stop_stream(stream_id: String) -> Result<bool, String> {
    let mut guard = stream_registry().lock().map_err(|e| e.to_string())?;
    if let Some(handle) = guard.remove(&stream_id) {
        handle.abort();
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn list_branches(root_topic_id: String) -> Result<Vec<Topic>, String> {
    let store = read_store()?;
    let out = store
        .topics
        .into_iter()
        .filter(|t| {
            t.id == root_topic_id
                || t.root_topic_id.as_deref() == Some(root_topic_id.as_str())
                || t.forked_from_topic_id.as_deref() == Some(root_topic_id.as_str())
        })
        .collect::<Vec<_>>();
    Ok(out)
}

pub fn fork_from_message(input: ChatForkInput) -> Result<Topic, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let src_topic = store
        .topics
        .iter()
        .find(|t| t.id == input.source_topic_id)
        .cloned()
        .ok_or_else(|| "source topic 不存在".to_string())?;
    let anchor = store
        .messages
        .iter()
        .find(|m| m.id == input.anchor_message_id && m.topic_id == input.source_topic_id)
        .cloned()
        .ok_or_else(|| "anchor message 不存在".to_string())?;
    let root_id = src_topic.root_topic_id.clone().unwrap_or_else(|| src_topic.id.clone());
    let ts = now_ts();
    let new_topic = Topic {
        id: new_id("topic"),
        assistant_id: src_topic.assistant_id.clone(),
        title: input
            .branch_label
            .clone()
            .unwrap_or_else(|| format!("会话 {}", ts)),
        model_override: src_topic.model_override.clone(),
        root_topic_id: Some(root_id),
        forked_from_topic_id: Some(src_topic.id),
        fork_anchor_message_id: Some(anchor.id.clone()),
        branch_label: input.branch_label,
        created_at: ts,
        updated_at: ts,
        archived: false,
    };
    let mut history: Vec<Message> = store
        .messages
        .iter()
        .filter(|m| m.topic_id == input.source_topic_id && m.created_at <= anchor.created_at)
        .cloned()
        .collect();
    history.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    for msg in history {
        let mut c = msg.clone();
        c.id = new_id("msg");
        c.topic_id = new_topic.id.clone();
        c.created_at = now_ts();
        store.messages.push(c);
    }
    store.topics.push(new_topic.clone());
    write_store_inner(&store)?;
    Ok(new_topic)
}

pub async fn regenerate(
    app: tauri::AppHandle,
    input: ChatRegenerateInput,
    _general_settings: &GeneralSettings,
) -> Result<ChatStreamStartOutput, String> {
    let store = read_store()?;
    let topic = store
        .topics
        .iter()
        .find(|t| t.id == input.topic_id)
        .cloned()
        .ok_or_else(|| "topic 不存在".to_string())?;
    let assistant = store
        .assistants
        .iter()
        .find(|a| a.id == topic.assistant_id)
        .cloned()
        .ok_or_else(|| "assistant 不存在".to_string())?;
    let parent_user = store
        .messages
        .iter()
        .find(|m| m.id == input.parent_user_message_id && m.topic_id == input.topic_id && m.role == "user")
        .cloned()
        .ok_or_else(|| "待重生成的用户消息不存在".to_string())?;
    let previous_variant_id = store
        .messages
        .iter()
        .filter(|m| m.topic_id == input.topic_id && m.role == "assistant" && m.parent_id.as_deref() == Some(parent_user.id.as_str()))
        .max_by(|a, b| a.created_at.cmp(&b.created_at))
        .map(|m| m.id.clone());

    let llm_settings = llm::load_settings()?;
    let provider_id = input
        .provider_id
        .clone()
        .or(assistant.default_provider_id.clone());
    let provider = pick_provider_for_stream(&llm_settings, provider_id)?;
    if provider.api_key.trim().is_empty() {
        return Err("该 Provider 未配置 API Key".to_string());
    }
    let model = input
        .model
        .clone()
        .or(topic.model_override.clone())
        .or(assistant.default_model.clone())
        .unwrap_or_else(|| provider.default_model.clone());
    if model.trim().is_empty() {
        return Err("未指定 model 且 Provider 无默认模型".to_string());
    }

    let mut topic_messages: Vec<Message> = store
        .messages
        .iter()
        .filter(|m| {
            m.topic_id == topic.id
                && (m.created_at <= parent_user.created_at
                    || (m.role == "assistant" && m.parent_id.as_deref() == Some(parent_user.id.as_str())))
        })
        .cloned()
        .collect();
    topic_messages.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let context_window = assistant.context_window.unwrap_or(20).max(2);
    let msg_window: Vec<Message> = topic_messages.into_iter().rev().take(context_window).collect();
    let mut llm_messages = Vec::new();
    if !assistant.prompt.trim().is_empty() {
        llm_messages.push(llm::ChatMessageDto {
            role: "system".to_string(),
            content: assistant.prompt.clone(),
        });
    }
    if input.use_web_search.unwrap_or(false) {
        let web_hits = web_search(parent_user.content.clone(), 3).await.unwrap_or_default();
        if !web_hits.is_empty() {
            let mut s = String::from("Web search references:\n");
            for (idx, item) in web_hits.iter().enumerate() {
                s.push_str(&format!(
                    "[WEB-{}] {} - {}\n{}\n\n",
                    idx + 1,
                    item.title,
                    item.url,
                    item.snippet
                ));
            }
            llm_messages.push(llm::ChatMessageDto {
                role: "system".to_string(),
                content: s,
            });
        }
    }
    for m in msg_window.into_iter().rev() {
        llm_messages.push(llm::ChatMessageDto {
            role: m.role,
            content: m.content,
        });
    }

    let stream_id = new_id("stream");
    let stream_id_for_registry = stream_id.clone();
    let stream_id_for_task_cleanup = stream_id.clone();
    let stream_id_clone = stream_id.clone();
    let topic_id_clone = topic.id.clone();
    let user_id_clone = parent_user.id.clone();
    let provider_clone = provider.clone();
    let model_clone = model.clone();
    let mut messages_for_task = llm_messages.clone();
    let app_handle = app.clone();
    let previous_variant_id_clone = previous_variant_id.clone();
    let join = tauri::async_runtime::spawn(async move {
        let mut built = String::new();
        let stream_result = match provider_clone.protocol {
            llm::LlmProtocol::OpenaiChat => {
                stream_openai_chat(
                    &provider_clone,
                    &model_clone,
                    &messages_for_task,
                    &app_handle,
                    &stream_id_clone,
                )
                .await
            }
            llm::LlmProtocol::AnthropicMessages => {
                for m in &mut messages_for_task {
                    if m.role != "system" && m.role != "user" && m.role != "assistant" {
                        m.role = "user".to_string();
                    }
                }
                stream_anthropic_chat(
                    &provider_clone,
                    &model_clone,
                    &messages_for_task,
                    &app_handle,
                    &stream_id_clone,
                )
                .await
            }
        };
        match stream_result {
            Ok(text) => {
                built.push_str(&text);
                let assistant_message = Message {
                    id: new_id("msg"),
                    topic_id: topic_id_clone.clone(),
                    role: "assistant".to_string(),
                    content: built.clone(),
                    attachments: Vec::new(),
                    token_usage: None,
                    parent_id: Some(user_id_clone.clone()),
                    regenerate_of_message_id: previous_variant_id_clone.clone(),
                    status: Some("completed".to_string()),
                    created_at: now_ts(),
                };
                let save_res = (|| -> Result<(), String> {
                    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
                    let mut writable = read_store_inner()?;
                    writable.messages.push(assistant_message.clone());
                    if let Some(topic_mut) = writable.topics.iter_mut().find(|t| t.id == topic_id_clone) {
                        topic_mut.updated_at = now_ts();
                    }
                    write_store_inner(&writable)?;
                    Ok(())
                })();
                if let Err(err) = save_res {
                    let _ = app_handle.emit(
                        "chat_stream_error",
                        ChatStreamErrorEvent {
                            stream_id: stream_id_clone.clone(),
                            error: err,
                        },
                    );
                    return;
                }
                let _ = app_handle.emit(
                    "chat_stream_done",
                    ChatStreamDoneEvent {
                        stream_id: stream_id_clone,
                        assistant_message,
                        tool_notes: Vec::new(),
                    },
                );
                remove_stream(&stream_id_for_task_cleanup);
            }
            Err(err) => {
                let _ = app_handle.emit(
                    "chat_stream_error",
                    ChatStreamErrorEvent {
                        stream_id: stream_id_clone,
                        error: err,
                    },
                );
                remove_stream(&stream_id_for_task_cleanup);
            }
        }
    });
    register_stream(&stream_id_for_registry, join)?;
    Ok(ChatStreamStartOutput {
        stream_id,
        user_message: parent_user,
        token_estimate: estimate_tokens("regenerate".to_string()),
    })
}

pub fn adopt_branch_result(input: ChatAdoptInput) -> Result<Message, String> {
    let _guard = file_lock().lock().map_err(|e| e.to_string())?;
    let mut store = read_store_inner()?;
    let src = store
        .messages
        .iter()
        .find(|m| m.id == input.source_message_id && m.role == "assistant")
        .cloned()
        .ok_or_else(|| "source assistant message 不存在".to_string())?;
    if !store.topics.iter().any(|t| t.id == input.target_topic_id) {
        return Err("target topic 不存在".to_string());
    }
    let copied = Message {
        id: new_id("msg"),
        topic_id: input.target_topic_id.clone(),
        role: "assistant".to_string(),
        content: src.content,
        attachments: src.attachments,
        token_usage: src.token_usage,
        parent_id: None,
        regenerate_of_message_id: Some(src.id),
        status: Some("completed".to_string()),
        created_at: now_ts(),
    };
    store.messages.push(copied.clone());
    if let Some(t) = store.topics.iter_mut().find(|t| t.id == input.target_topic_id) {
        t.updated_at = now_ts();
    }
    write_store_inner(&store)?;
    Ok(copied)
}

pub fn chat_metrics() -> Result<serde_json::Value, String> {
    let store = read_store()?;
    let mut topic_count = 0usize;
    let mut message_count = 0usize;
    let mut active_topics_by_assistant: HashMap<String, usize> = HashMap::new();
    topic_count += store.topics.len();
    message_count += store.messages.len();
    for t in store.topics {
        let c = active_topics_by_assistant.entry(t.assistant_id).or_insert(0);
        *c += 1;
    }
    Ok(json!({
        "topic_count": topic_count,
        "message_count": message_count,
        "topics_by_assistant": active_topics_by_assistant,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_topic(id: &str) -> Topic {
        Topic {
            id: id.to_string(),
            assistant_id: "asst_1".to_string(),
            title: id.to_string(),
            model_override: None,
            root_topic_id: None,
            forked_from_topic_id: None,
            fork_anchor_message_id: None,
            branch_label: None,
            created_at: 1,
            updated_at: 1,
            archived: false,
        }
    }

    fn mk_msg(id: &str, topic_id: &str) -> Message {
        Message {
            id: id.to_string(),
            topic_id: topic_id.to_string(),
            role: "assistant".to_string(),
            content: "x".to_string(),
            attachments: Vec::new(),
            token_usage: None,
            parent_id: None,
            regenerate_of_message_id: None,
            status: Some("completed".to_string()),
            created_at: 1,
        }
    }

    #[test]
    fn repair_topic_references_clears_stale_fields() {
        let mut root = mk_topic("t_root");
        root.root_topic_id = Some("t_root".to_string());

        let mut child = mk_topic("t_child");
        child.root_topic_id = Some("t_root".to_string());
        child.forked_from_topic_id = Some("t_root".to_string());
        child.fork_anchor_message_id = Some("m_missing".to_string());

        let mut store = ChatStoreData {
            assistants: Vec::new(),
            topics: vec![root, child],
            messages: vec![mk_msg("m1", "t_child")],
            tool_calls: Vec::new(),
        };

        store.topics.retain(|t| t.id != "t_root");
        repair_topic_references_after_delete(&mut store);

        let repaired = store.topics.iter().find(|t| t.id == "t_child").unwrap();
        assert_eq!(repaired.root_topic_id, None);
        assert_eq!(repaired.forked_from_topic_id, None);
        assert_eq!(repaired.fork_anchor_message_id, None);
    }

    #[test]
    fn estimate_tokens_matches_frontend() {
        // 空串：前端返回 0
        assert_eq!(estimate_tokens("".to_string()), 0);

        // 1~4 chars：向上取整后为 1
        assert_eq!(estimate_tokens("a".to_string()), 1);
        assert_eq!(estimate_tokens("1234".to_string()), 1);

        // 5 chars：ceil(5/4)=2
        assert_eq!(estimate_tokens("12345".to_string()), 2);

        // 大长度：ceil(chars/4)
        let s = "x".repeat(40);
        assert_eq!(estimate_tokens(s), 10);
    }
}

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::Duration,
};
use tauri::ipc::Channel;

type ActiveRequests = HashMap<String, (Arc<AtomicBool>, bool)>;

static REQUESTS: LazyLock<Mutex<ActiveRequests>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static STORE_LOCK: Mutex<()> = Mutex::new(());
const MAX_STORE: usize = 24 * 1024 * 1024;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;

#[derive(Deserialize, Serialize, Clone)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatInput {
    #[serde(default)]
    pub tools_enabled: bool,
    pub request_id: String,
    pub messages: Vec<ChatMessage>,
    pub model: String,
    pub system: String,
    pub max_tokens: u32,
    pub temperature: f64,
}

fn validate(input: &ChatInput) -> Result<(), String> {
    if input.model.trim().is_empty()
        || input.model.len() > 128
        || input.model.chars().any(char::is_whitespace)
        || input.model.starts_with('-')
    {
        return Err("请输入有效模型 ID。".into());
    }
    if input.messages.is_empty()
        || input.messages.len() > 1000
        || input.messages.iter().any(|m| {
            !["user", "assistant"].contains(&m.role.as_str()) || m.content.trim().is_empty()
        })
    {
        return Err("对话消息格式不正确。".into());
    }
    if input
        .messages
        .iter()
        .map(|m| m.content.len())
        .sum::<usize>()
        + input.system.len()
        > 2 * 1024 * 1024
    {
        return Err("对话上下文超过 2 MB，请新建会话。".into());
    }
    if !(1..=32768).contains(&input.max_tokens)
        || !input.temperature.is_finite()
        || input.temperature <= 0.0
        || input.temperature > 1.0
    {
        return Err("最大输出为 1–32768 tokens，温度必须大于 0 且不超过 1。".into());
    }
    Ok(())
}

#[tauri::command]
pub fn minimax_chat_prepare() -> Result<String, String> {
    let mut requests = REQUESTS.lock().map_err(|_| "任务状态不可用")?;
    if requests.len() >= 16 {
        return Err("同时运行的对话过多，请先停止部分任务。".into());
    }
    let id = format!("{:032x}", rand::random::<u128>());
    requests.insert(id.clone(), (Arc::new(AtomicBool::new(false)), false));
    Ok(id)
}
#[tauri::command]
pub fn minimax_chat_cancel(request_id: String) -> Result<(), String> {
    if let Some((flag, _)) = REQUESTS
        .lock()
        .map_err(|_| "任务状态不可用")?
        .get(&request_id)
    {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

// Preserve partial UTF-8 code points across stdout reads; never emit replacement characters.
#[derive(Default)]
struct StreamText {
    bytes: Vec<u8>,
    overflow: bool,
    latest: String,
}
impl StreamText {
    fn push(&mut self, bytes: &[u8]) -> String {
        let keep = bytes
            .len()
            .min(MAX_RESPONSE.saturating_sub(self.bytes.len()));
        self.bytes.extend_from_slice(&bytes[..keep]);
        self.overflow |= keep < bytes.len();
        let valid = std::str::from_utf8(&self.bytes).map_or_else(|e| e.valid_up_to(), |s| s.len());
        String::from_utf8_lossy(&self.bytes[..valid]).into_owned()
    }
}

#[tauri::command]
pub async fn minimax_chat_stream(
    input: ChatInput,
    on_text: Channel<String>,
) -> Result<String, String> {
    let flag = {
        let mut requests = REQUESTS.lock().map_err(|_| "任务状态不可用")?;
        let entry = requests
            .get_mut(&input.request_id)
            .ok_or("对话任务不存在，请重试。")?;
        if entry.1 {
            return Err("对话任务已经启动。".into());
        }
        entry.1 = true;
        entry.0.clone()
    };
    let id = input.request_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        validate(&input)?;
        let directory = std::env::temp_dir().join(format!("lml-mmx-chat-{}", input.request_id));
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        struct Temp(std::path::PathBuf);
        impl Drop for Temp {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _temp = Temp(directory.clone());
        let path = directory.join("messages.json");
        std::fs::write(
            &path,
            serde_json::to_vec(&input).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let cli = super::minimax::command()?;
        let entry = std::path::PathBuf::from(cli.get_args().next().ok_or("MMX 路径不可用")?);
        let sdk = entry.parent().ok_or("MMX SDK 路径不可用")?.join("sdk.mjs");
        if !sdk.is_file() {
            return Err("当前 MMX 不包含 SDK，请更新 mmx-cli。".into());
        }
        let bridge = directory.join("bridge.mjs");
        std::fs::write(&bridge, include_str!("minimax_bridge.mjs")).map_err(|e| e.to_string())?;
        let mut command = std::process::Command::new(cli.get_program());
        command.arg(bridge).arg(sdk).arg(path);
        let text = Arc::new(Mutex::new(StreamText::default()));
        let state = text.clone();
        let cancelled = flag.clone();
        let observer: crate::process::OutputObserver = Arc::new(move |bytes, stderr| {
            if stderr || cancelled.load(Ordering::Acquire) {
                return;
            }
            if let Ok(mut state) = state.lock() {
                let output = state.push(bytes);
                let latest = output
                    .lines()
                    .rev()
                    .find(|line| serde_json::from_str::<serde_json::Value>(line).is_ok());
                if state.overflow
                    || latest.is_some_and(|line| on_text.send(line.to_owned()).is_err())
                {
                    cancelled.store(true, Ordering::Release);
                }
                if let Some(line) = latest {
                    state.latest = line.to_owned();
                }
                if let Some(end) = state.bytes.iter().rposition(|byte| *byte == b'\n') {
                    state.bytes.drain(..=end);
                }
            }
        });
        let output = crate::process::run_observed(
            &mut command,
            Duration::from_secs(320),
            Some(&flag),
            Some(observer),
        );
        if text.lock().map_err(|_| "流状态不可用")?.overflow {
            return Err("回答超过 2 MB，已停止生成。".into());
        }
        if flag.load(Ordering::Acquire) {
            return Err("已停止生成。".into());
        }
        let output = output?;
        if !output.status.success() {
            return Err(match output.status.code() {
                Some(3) => "认证失败，请在终端运行 mmx auth login 后重试。",
                Some(4) => "额度不足或套餐不支持此模型。",
                Some(5) => "请求超时，服务端可能仍在生成。",
                Some(10) => "内容未通过服务审核。",
                _ => "MMX 对话请求失败。",
            }
            .into());
        }
        let output_text = text.lock().map_err(|_| "流状态不可用")?.latest.clone();
        let answer = output_text
            .lines()
            .last()
            .and_then(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .and_then(|value| {
                value
                    .get("text")
                    .and_then(|v| v.as_str())
                    .map(str::to_owned)
            })
            .ok_or("MMX 返回格式无效")?;
        if answer.is_empty() {
            return Err("MMX 未返回回答，请重试。".into());
        }
        Ok(answer)
    })
    .await
    .map_err(|e| e.to_string());
    REQUESTS.lock().map_err(|_| "任务状态不可用")?.remove(&id);
    result?
}

fn store_path() -> std::path::PathBuf {
    crate::paths::config_dir().join("minimax/chat.json")
}
fn validate_store(value: &serde_json::Value) -> Result<(), String> {
    if value.get("version").and_then(|v| v.as_u64()) != Some(1)
        || !value
            .get("threads")
            .is_some_and(|v| v.is_array() && v.as_array().unwrap().len() <= 200)
    {
        return Err("会话存储格式不正确。".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn minimax_chat_load() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _guard = STORE_LOCK.lock().map_err(|_| "存储不可用")?;
        let path = store_path();
        if !path.exists() {
            return Ok(serde_json::json!({"version":1,"threads":[]}));
        }
        if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_STORE as u64 {
            return Err("会话文件超过 24 MB。".into());
        }
        let value = serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|_| "会话文件损坏，未覆盖原文件")?;
        validate_store(&value)?;
        Ok(value)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn minimax_chat_save(value: serde_json::Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_store(&value)?;
        let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_STORE {
            return Err("会话存储超过 24 MB，未覆盖原文件。".into());
        }
        let _guard = STORE_LOCK.lock().map_err(|_| "存储不可用")?;
        crate::toolchain::workbench::sources::atomic_write(&store_path(), &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stream_preserves_split_unicode() {
        let mut s = StreamText::default();
        let bytes = "中文🙂".as_bytes();
        assert_eq!(s.push(&bytes[..2]), "");
        assert_eq!(s.push(&bytes[2..7]), "中文");
        assert_eq!(s.push(&bytes[7..]), "中文🙂");
    }
    #[test]
    fn rejects_invalid_context() {
        let mut i = ChatInput {
            tools_enabled: false,
            request_id: "id".into(),
            messages: vec![ChatMessage {
                role: "user".into(),
                content: "hello".into(),
            }],
            model: "MiniMax-M3".into(),
            system: "".into(),
            max_tokens: 4096,
            temperature: 1.0,
        };
        assert!(validate(&i).is_ok());
        i.temperature = f64::NAN;
        assert!(validate(&i).is_err());
        i.temperature = 1.0;
        i.messages[0].role = "tool".into();
        assert!(validate(&i).is_err());
    }
    #[test]
    fn cancellation_before_start_is_preserved() {
        let id = minimax_chat_prepare().unwrap();
        minimax_chat_cancel(id.clone()).unwrap();
        let (flag, _) = REQUESTS.lock().unwrap().remove(&id).unwrap();
        assert!(flag.load(Ordering::Acquire));
    }
}

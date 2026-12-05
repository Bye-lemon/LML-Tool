//! 智能输入法使用的 MMX 账号命令。
//!
//! 工作台页面已移除，这里只保留认证状态查询；CLI 调用与取消逻辑在
//! `voice_input::provider` 中，随智能输入一起维护。
use serde_json::Value;

#[tauri::command]
pub async fn minimax_status() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let auth = crate::voice_input::provider::auth_status()?;
        let authenticated = auth.get("authenticated").and_then(Value::as_bool) != Some(false)
            && auth.get("method").and_then(Value::as_str).is_some();
        Ok(serde_json::json!({
            "authenticated": authenticated,
            "method": auth.get("method"),
            "account": auth.get("account"),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

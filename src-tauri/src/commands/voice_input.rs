use crate::voice_input::{
    audio::DeviceInfo,
    history::{self, CorrectionSuggestion, HistoryEntry},
    provider::ProviderStatus,
    service::{Service, Status},
    settings::{self, Settings},
};
use tauri::Manager;

fn service(app: &tauri::AppHandle) -> Result<tauri::State<'_, Service>, String> {
    app.try_state::<Service>()
        .ok_or_else(|| "语音输入服务未启动，请重启工具箱并检查诊断".into())
}

#[tauri::command]
pub fn voice_input_settings() -> Result<Settings, String> {
    settings::load()
}

#[tauri::command]
pub fn voice_input_save_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    service(&app)?.configure(settings)
}

#[tauri::command]
pub fn voice_input_status(app: tauri::AppHandle) -> Result<Status, String> {
    let state = service(&app)?;
    let result = state.status.lock().map_err(|_| "语音状态不可用")?.clone();
    Ok(result)
}

#[tauri::command]
pub fn voice_input_cancel(app: tauri::AppHandle) -> Result<(), String> {
    service(&app)?.cancel()
}

#[tauri::command]
pub fn voice_input_devices() -> Result<Vec<DeviceInfo>, String> {
    crate::voice_input::audio::devices()
}

/// 页面自动化与智能输入法共用 [llm] 配置；这里只返回是否可用与原因，不回传密钥。
#[tauri::command]
pub async fn voice_input_provider_status() -> Result<ProviderStatus, String> {
    tauri::async_runtime::spawn_blocking(crate::voice_input::provider::status)
        .await
        .map_err(|error| error.to_string())
}

/// 列出本机听写历史，最新的在前。历史只在用户开启保存后才会新增。
#[tauri::command]
pub fn voice_history_list() -> Result<Vec<HistoryEntry>, String> {
    history::list()
}

/// 保存用户对某条记录最终文本的修正（只更新 final_text）。
#[tauri::command]
pub fn voice_history_correct(id: String, final_text: String) -> Result<HistoryEntry, String> {
    history::correct_final(&id, &final_text)
}

/// 删除一条听写历史。
#[tauri::command]
pub fn voice_history_delete(id: String) -> Result<(), String> {
    history::remove(&id)
}

/// 清空全部听写历史。
#[tauri::command]
pub fn voice_history_clear() -> Result<(), String> {
    history::clear()
}

/// 从最终文本与自动结果的差异生成候选替换规则；只返回建议，不写入任何设置或词典。
#[tauri::command]
pub fn voice_history_suggestions(id: String) -> Result<Vec<CorrectionSuggestion>, String> {
    history::suggestions(&id)
}

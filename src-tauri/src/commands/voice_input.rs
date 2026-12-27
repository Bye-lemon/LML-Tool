use crate::error::AppError;
use crate::voice_input::{
    audio::DeviceInfo,
    history::{self, CorrectionSuggestion, HistoryEntry},
    provider::{self, ProviderStatus, VoiceProviderSettings},
    service::{Service, Status},
    settings::{self, Settings},
};
use tauri::Manager;

fn service(app: &tauri::AppHandle) -> Result<tauri::State<'_, Service>, AppError> {
    app.try_state::<Service>()
        .ok_or_else(|| AppError::Internal("语音输入服务未启动，请重启工具箱并检查诊断".into()))
}

#[tauri::command]
pub fn voice_input_settings() -> Result<Settings, AppError> {
    settings::load().map_err(AppError::Io)
}

#[tauri::command]
pub fn voice_input_save_settings(
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<(), AppError> {
    service(&app)?
        .configure(settings)
        .map_err(AppError::InvalidInput)
}

#[tauri::command]
pub fn voice_input_status(app: tauri::AppHandle) -> Result<Status, AppError> {
    let state = service(&app)?;
    let result = state
        .status
        .lock()
        .map_err(|_| AppError::Internal("语音状态不可用".into()))?
        .clone();
    Ok(result)
}

#[tauri::command]
pub fn voice_input_cancel(app: tauri::AppHandle) -> Result<(), AppError> {
    service(&app)?.cancel().map_err(AppError::Internal)
}

#[tauri::command]
pub fn voice_input_devices() -> Result<Vec<DeviceInfo>, AppError> {
    crate::voice_input::audio::devices().map_err(AppError::Internal)
}

/// 语音服务独立配置（支持复用某个 LLM 服务或填写独立凭据）；不回传到 status。
#[tauri::command]
pub async fn voice_input_provider_status() -> Result<ProviderStatus, AppError> {
    tauri::async_runtime::spawn_blocking(provider::status)
        .await
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub fn voice_input_get_provider_settings() -> Result<VoiceProviderSettings, AppError> {
    provider::load_provider_settings().map_err(AppError::Io)
}

#[tauri::command]
pub fn voice_input_save_provider_settings(cfg: VoiceProviderSettings) -> Result<(), AppError> {
    provider::save_provider_settings(cfg).map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn voice_input_test_provider_connection(
    cfg: VoiceProviderSettings,
) -> Result<crate::llm::LlmConnectionTestResult, AppError> {
    provider::test_provider_connection(&cfg)
        .await
        .map_err(AppError::Network)
}

/// 列出本机听写历史，最新的在前。历史只在用户开启保存后才会新增。
#[tauri::command]
pub fn voice_history_list() -> Result<Vec<HistoryEntry>, AppError> {
    history::list().map_err(AppError::Io)
}

/// 保存用户对某条记录最终文本的修正（只更新 final_text）。
#[tauri::command]
pub fn voice_history_correct(id: String, final_text: String) -> Result<HistoryEntry, AppError> {
    history::correct_final(&id, &final_text).map_err(AppError::InvalidInput)
}

/// 删除一条听写历史。
#[tauri::command]
pub fn voice_history_delete(id: String) -> Result<(), AppError> {
    history::remove(&id).map_err(AppError::Io)
}

/// 清空全部听写历史。
#[tauri::command]
pub fn voice_history_clear() -> Result<(), AppError> {
    history::clear().map_err(AppError::Io)
}

/// 从最终文本与自动结果的差异生成候选替换规则；只返回建议，不写入任何设置或词典。
#[tauri::command]
pub fn voice_history_suggestions(id: String) -> Result<Vec<CorrectionSuggestion>, AppError> {
    history::suggestions(&id).map_err(AppError::Io)
}

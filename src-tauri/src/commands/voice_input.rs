use crate::voice_input::{
    audio::DeviceInfo,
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

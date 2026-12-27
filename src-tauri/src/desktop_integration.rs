use tauri_plugin_opener::OpenerExt;

#[derive(serde::Serialize, serde::Deserialize, specta::Type)]
pub struct DesktopDestination {
    pub label: String,
    pub route: String,
}
fn recent_path() -> std::path::PathBuf {
    crate::paths::config_dir().join("desktop-destinations.json")
}
pub fn recent_destinations() -> Vec<DesktopDestination> {
    std::fs::read(recent_path())
        .ok()
        .and_then(|data| serde_json::from_slice::<Vec<DesktopDestination>>(&data).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| {
            crate::startup_nav::normalize_route(&entry.route).is_some() && entry.label.len() <= 120
        })
        .take(6)
        .collect()
}

use crate::error::AppError;

#[tauri::command]
pub async fn sync_desktop_destinations(entries: Vec<DesktopDestination>) -> Result<(), AppError> {
    if entries.len() > 6
        || entries.iter().any(|entry| {
            entry.label.len() > 120 || crate::startup_nav::normalize_route(&entry.route).is_none()
        })
    {
        return Err(AppError::InvalidInput("无效的工具入口".into()));
    }
    crate::blocking::run(move || {
        let path = recent_path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(
            path,
            serde_json::to_vec(&entries).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let extra = crate::commands::nav_links_for_jump_list_internal().unwrap_or_default();
        let refs = extra
            .iter()
            .map(|(title, url)| (title.as_str(), url.as_str()))
            .collect::<Vec<_>>();
        crate::platform::refresh_jump_list(&refs)
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Io)
}

#[tauri::command]
pub fn reveal_in_explorer(app: tauri::AppHandle, path: String) -> Result<(), AppError> {
    let path = std::path::PathBuf::from(path);
    if !path.is_absolute() {
        return Err(AppError::InvalidInput("需要完整的磁盘路径".into()));
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| AppError::NotFound("路径不存在或不可访问".into()))?;
    app.opener()
        .reveal_item_in_dir(canonical)
        .map_err(|e| AppError::Internal(e.to_string()))
}

fn xml(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[tauri::command]
pub fn show_native_notification(
    title: String,
    body: String,
    route: String,
) -> Result<(), AppError> {
    let route = crate::startup_nav::normalize_route(&route)
        .ok_or_else(|| AppError::InvalidInput("无效的通知目标".into()))?;
    if title.len() > 512 || body.len() > 4096 {
        return Err(AppError::InvalidInput("通知内容过长".into()));
    }
    #[cfg(windows)]
    {
        use windows::{
            core::HSTRING,
            Data::Xml::Dom::XmlDocument,
            Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
            UI::Notifications::{ToastNotification, ToastNotificationManager},
        };
        // Protocol activation survives both a running process and a cold start after installation.
        // SAFETY: Initializes WinRT on the current worker thread; paired with `RoUninitialize` below if `S_OK`.
        let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED).is_ok() };
        let result = (|| -> windows::core::Result<()> {
            let document = XmlDocument::new()?;
            document.LoadXml(&HSTRING::from(format!(
                "<toast activationType=\"protocol\" launch=\"lml-tool://open{}\"><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
                xml(&route), xml(&title), xml(&body))))?;
            let toast = ToastNotification::CreateToastNotification(&document)?;
            let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
                "com.lml-tool.desktop",
            ))?;
            notifier.Show(&toast)
        })();
        if initialized {
            // SAFETY: Matches the successful `RoInitialize` call above on the same thread.
            unsafe {
                RoUninitialize();
            }
        }
        result.map_err(|e| AppError::Internal(e.to_string()))
    }
    #[cfg(not(windows))]
    Err(AppError::Internal("Windows only".into()))
}

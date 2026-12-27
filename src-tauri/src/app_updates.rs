use crate::error::AppError;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<tauri_plugin_updater::Update>>,
    operation: tokio::sync::Mutex<()>,
}
#[derive(Serialize, specta::Type)]
pub struct ChannelStatus {
    current_version: String,
    configured: bool,
}
#[derive(Serialize, specta::Type)]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum UpdatePhase {
    Downloading,
    Installing,
}

#[derive(Clone, Serialize, specta::Type)]
pub struct UpdateProgress {
    phase: UpdatePhase,
    downloaded: usize,
    total: Option<u64>,
}

fn configured(app: &tauri::AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

#[tauri::command]
pub fn get_update_channel_status(app: tauri::AppHandle) -> ChannelStatus {
    ChannelStatus {
        current_version: app.package_info().version.to_string(),
        configured: configured(&app),
    }
}

#[tauri::command]
pub async fn check_app_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
) -> Result<Option<UpdateInfo>, AppError> {
    if !configured(&app) {
        return Err(AppError::InvalidInput(
            "当前版本尚未启用签名更新，请从发布页获取安装包。".into(),
        ));
    }
    let _operation = state
        .operation
        .try_lock()
        .map_err(|_| AppError::Conflict("更新操作正在进行".into()))?;
    *state
        .pending
        .lock()
        .map_err(|e| AppError::Internal(e.to_string()))? = None;
    let exiting_app = app.clone();
    let update = app
        .updater_builder()
        .on_before_exit(move || {
            crate::window_state::flush();
            // Preserve the cleanup installed by Tauri's default updater builder.
            exiting_app.cleanup_before_exit();
        })
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?
        .check()
        .await
        .map_err(|e| AppError::Network(e.to_string()))?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone(),
    });
    *state
        .pending
        .lock()
        .map_err(|e| AppError::Internal(e.to_string()))? = update;
    Ok(info)
}

#[tauri::command]
pub async fn install_app_update(
    state: tauri::State<'_, UpdateState>,
    version: String,
    on_progress: tauri::ipc::Channel<UpdateProgress>,
) -> Result<(), AppError> {
    let _operation = state
        .operation
        .try_lock()
        .map_err(|_| AppError::Conflict("更新操作正在进行".into()))?;
    let update = {
        let mut pending = state
            .pending
            .lock()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        if pending.as_ref().is_none_or(|u| u.version != version) {
            return Err(AppError::Conflict("更新信息已变化，请重新检查。".into()));
        }
        pending
            .take()
            .ok_or_else(|| AppError::Conflict("请先检查更新".into()))?
    };
    // 更新下载也登进面板：updater 没有中止 API，所以这一行只报进度、不给按钮。
    let activity = Arc::new(crate::activity::begin_transfer("应用更新", None));
    activity.detail(format!("下载 {version}"));
    let mut downloaded = 0;
    let download_report = Arc::clone(&activity);
    let installing_report = Arc::clone(&activity);
    let download_channel = on_progress.clone();
    let installing_channel = on_progress.clone();
    // The official updater verifies the signature before executing the installer.
    // It retains the installed app if downloading/verification fails and restarts after installation.
    let result = update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk;
                if let Some(total) = total.filter(|total| *total > 0) {
                    download_report.progress(Some(downloaded as f64 / total as f64));
                }
                let _ = download_channel.send(UpdateProgress {
                    phase: UpdatePhase::Downloading,
                    downloaded,
                    total,
                });
            },
            move || {
                installing_report.detail("下载完成，正在安装");
                installing_report.progress(None);
                let _ = installing_channel.send(UpdateProgress {
                    phase: UpdatePhase::Installing,
                    downloaded: 0,
                    total: None,
                });
            },
        )
        .await;
    if let Ok(activity) = Arc::try_unwrap(activity) {
        match &result {
            Ok(()) => activity.finish(Ok(())),
            Err(error) => activity.finish(Err(crate::task_manager::TaskError::failed(
                error.to_string(),
            ))),
        }
    }
    if let Err(error) = result {
        *state
            .pending
            .lock()
            .map_err(|e| AppError::Internal(e.to_string()))? = Some(update);
        return Err(AppError::Network(error.to_string()));
    }
    Ok(())
}

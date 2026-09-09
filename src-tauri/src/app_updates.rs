use serde::Serialize;
use std::sync::Mutex;
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<tauri_plugin_updater::Update>>,
    operation: tokio::sync::Mutex<()>,
}
#[derive(Serialize)]
pub struct ChannelStatus {
    current_version: String,
    configured: bool,
}
#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}
#[derive(Clone, Serialize)]
pub struct UpdateProgress {
    phase: &'static str,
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
) -> Result<Option<UpdateInfo>, String> {
    if !configured(&app) {
        return Err("当前版本尚未启用签名更新，请从发布页获取安装包。".into());
    }
    let _operation = state.operation.try_lock().map_err(|_| "更新操作正在进行")?;
    *state.pending.lock().map_err(|e| e.to_string())? = None;
    let exiting_app = app.clone();
    let update = app
        .updater_builder()
        .on_before_exit(move || {
            crate::window_state::flush();
            // Preserve the cleanup installed by Tauri's default updater builder.
            exiting_app.cleanup_before_exit();
        })
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone(),
    });
    *state.pending.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
}

#[tauri::command]
pub async fn install_app_update(
    state: tauri::State<'_, UpdateState>,
    version: String,
    on_progress: tauri::ipc::Channel<UpdateProgress>,
) -> Result<(), String> {
    let _operation = state.operation.try_lock().map_err(|_| "更新操作正在进行")?;
    let update = {
        let mut pending = state.pending.lock().map_err(|e| e.to_string())?;
        if pending.as_ref().is_none_or(|u| u.version != version) {
            return Err("更新信息已变化，请重新检查。".into());
        }
        pending.take().ok_or("请先检查更新")?
    };
    let mut downloaded = 0;
    // The official updater verifies the signature before executing the installer.
    // It retains the installed app if downloading/verification fails and restarts after installation.
    let result = update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk;
                let _ = on_progress.send(UpdateProgress {
                    phase: "downloading",
                    downloaded,
                    total,
                });
            },
            || {
                let _ = on_progress.send(UpdateProgress {
                    phase: "installing",
                    downloaded: 0,
                    total: None,
                });
            },
        )
        .await;
    if let Err(error) = result {
        *state.pending.lock().map_err(|e| e.to_string())? = Some(update);
        return Err(error.to_string());
    }
    Ok(())
}

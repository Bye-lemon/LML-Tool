//! 系统开机自启动（Windows 注册表 / 其它平台 auto-launch）。

use crate::error::AppError;
use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

#[tauri::command]
pub fn sync_autostart(app: AppHandle, enable: bool) -> Result<(), AppError> {
    let exe =
        std::env::current_exe().map_err(|e| AppError::Io(format!("无法定位程序路径: {e}")))?;
    if !exe.exists() {
        return Err(AppError::NotFound(format!(
            "找不到程序文件 {}，请使用已安装的正式版设置自启动",
            exe.display()
        )));
    }
    let app_name = app.package_info().name.clone();
    let autolaunch = app.autolaunch();
    let currently = autolaunch.is_enabled().unwrap_or(false);
    if enable == currently {
        return Ok(());
    }

    if enable {
        return autolaunch
            .enable()
            .map_err(|e| AppError::Internal(format!("启用自启动失败: {e}")));
    }

    autolaunch.disable().or_else(|e| {
        let msg = e.to_string();
        if is_missing_autostart_target(&msg) {
            force_clear_autostart(&app_name).map_err(AppError::Io)
        } else {
            Err(AppError::Internal(format!("关闭自启动失败: {msg}")))
        }
    })
}

fn is_missing_autostart_target(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("os error 2")
        || lower.contains("not found")
        || lower.contains("找不到")
        || lower.contains("系统找不到")
}

#[cfg(windows)]
fn force_clear_autostart(app_name: &str) -> Result<(), String> {
    use std::io;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu
        .open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_SET_VALUE,
        )
        .map_err(|e| format!("打开 Run 注册表项失败: {e}"))?;
    match run.delete_value(app_name) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("清除自启动注册表项失败: {e}")),
    }
}

#[cfg(not(windows))]
fn force_clear_autostart(_app_name: &str) -> Result<(), String> {
    Ok(())
}

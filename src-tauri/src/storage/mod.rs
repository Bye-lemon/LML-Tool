pub(crate) mod migration;
pub(crate) mod scan;
mod windows;
use std::{fs, path::PathBuf, sync::Mutex};

pub(crate) static OPERATIONS: Mutex<()> = Mutex::new(());

pub(crate) fn control_dir() -> PathBuf {
    // 诊断/开发逃生口（仅 debug 构建）：安全软件拦截 %LOCALAPPDATA% 时把存储锁挪到别处。
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("LML_TOOL_STORAGE_DIR") {
        return PathBuf::from(dir);
    }
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("lml-tool-storage")
}

/// Held by every GUI/CLI process. Shared handles permit multiple normal
/// instances, but offline migration requires the only open handle.
pub struct StorageSession {
    _file: fs::File,
}

pub fn startup() -> Result<StorageSession, String> {
    let control = control_dir();
    fs::create_dir_all(&control).map_err(|e| e.to_string())?;
    scan::regular(&control, true)?;
    let lock = control.join("session.lock");
    if let Ok(exclusive) = windows::lock_file(&lock, true) {
        // No writer from this application's GUI or CLI can be active now.
        migration::run_pending(&control, &crate::paths::config_dir())?;
        drop(exclusive);
    }
    let file = windows::lock_file(&lock, false)
        .map_err(|error| format!("{error}\n存储目录：{}", control.display()))?;
    Ok(StorageSession { _file: file })
}

pub fn startup_or_report() -> Option<StorageSession> {
    match startup() {
        Ok(session) => Some(session),
        Err(error) => {
            windows::show_startup_error(&format!("存储暂不可用，未启动应用。\n{error}"));
            None
        }
    }
}

#[cfg(test)]
mod tests;

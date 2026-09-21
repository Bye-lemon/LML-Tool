/// Apply Mica through the documented Windows 11 22H2+ DWM API.
/// A false result leaves the frontend's opaque surface in place.
#[tauri::command]
pub fn set_window_backdrop(
    window: tauri::WebviewWindow,
    dark: bool,
    enabled: bool,
) -> Result<bool, String> {
    if !matches!(window.label(), "main" | "codex-workbench") {
        return Err("Window backdrop is unavailable for this window".into());
    }

    let theme = if dark {
        tauri::Theme::Dark
    } else {
        tauri::Theme::Light
    };
    if window.theme().ok() != Some(theme) {
        window
            .set_theme(Some(theme))
            .map_err(|error| error.to_string())?;
    }

    #[cfg(windows)]
    {
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMSBT_MAINWINDOW, DWMSBT_NONE, DWMWA_SYSTEMBACKDROP_TYPE,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
        };
        let preferences = crate::windows_preferences::read();
        let enabled = enabled
            && preferences.transparency
            && !preferences.high_contrast
            && !preferences.battery_saver;
        // Tauri uses a newer windows crate; rewrap the same native handle in ours.
        let hwnd =
            windows::Win32::Foundation::HWND(window.hwnd().map_err(|error| error.to_string())?.0);
        let dark = i32::from(dark);
        let backdrop = if enabled {
            DWMSBT_MAINWINDOW
        } else {
            DWMSBT_NONE
        };

        // SAFETY: hwnd belongs to the calling Tauri window. Both pointers refer
        // to live, correctly sized DWM attribute values for these synchronous calls.
        let applied = unsafe {
            let theme = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&dark as *const i32).cast(),
                std::mem::size_of_val(&dark) as u32,
            );
            let material = DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                &backdrop as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&backdrop) as u32,
            );
            theme.is_ok() && material.is_ok()
        };
        Ok(enabled && applied)
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(false)
    }
}

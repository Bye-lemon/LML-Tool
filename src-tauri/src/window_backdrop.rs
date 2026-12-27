/// Apply Mica (main window) or Acrylic (transient tray popover) through the
/// documented Windows 11 22H2+ DWM API. A false result leaves the frontend's
/// opaque surface in place.
pub(crate) fn apply_backdrop(
    window: &tauri::WebviewWindow,
    dark: bool,
    enabled: bool,
    transient: bool,
) -> Result<bool, String> {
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
            DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMNCRP_ENABLED,
            DWMSBT_MAINWINDOW, DWMSBT_NONE, DWMSBT_TRANSIENTWINDOW, DWMWA_BORDER_COLOR,
            DWMWA_COLOR_DEFAULT, DWMWA_NCRENDERING_POLICY, DWMWA_SYSTEMBACKDROP_TYPE,
            DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
        };
        use windows::Win32::UI::Controls::MARGINS;
        let preferences = crate::windows_preferences::read();
        let enabled = enabled
            && preferences.transparency
            && !preferences.high_contrast
            && !preferences.battery_saver;
        // Tauri uses a newer windows crate; rewrap the same native handle in ours.
        let hwnd =
            windows::Win32::Foundation::HWND(window.hwnd().map_err(|error| error.to_string())?.0);
        let dark = i32::from(dark);
        let backdrop = if !enabled {
            DWMSBT_NONE
        } else if transient {
            DWMSBT_TRANSIENTWINDOW
        } else {
            DWMSBT_MAINWINDOW
        };

        // Keep the DWM frame active for the custom chrome: this is what gives an
        // undecorated window the Windows 11 rounded clip, border and drop shadow.
        // Attribute 33/34 are Windows 11-only; older systems simply reject them.
        let corner = DWMWCP_ROUND;
        let border = if preferences.high_contrast {
            DWMWA_COLOR_DEFAULT
        } else if dark != 0 {
            0x0033_3333
        } else {
            0x00E5_E5E5
        };
        let rendering = DWMNCRP_ENABLED.0;
        let margins = MARGINS {
            cxLeftWidth: 1,
            cxRightWidth: 1,
            cyTopHeight: 1,
            cyBottomHeight: 1,
        };

        // SAFETY: hwnd belongs to the calling Tauri window. All pointers refer
        // to live, correctly sized DWM values for these synchronous calls.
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
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&corner) as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&border as *const u32).cast(),
                std::mem::size_of_val(&border) as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_NCRENDERING_POLICY,
                (&rendering as *const i32).cast(),
                std::mem::size_of_val(&rendering) as u32,
            );
            let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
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

use crate::error::AppError;

#[tauri::command]
pub fn set_window_backdrop(
    window: tauri::WebviewWindow,
    dark: bool,
    enabled: bool,
) -> Result<bool, AppError> {
    let transient = match window.label() {
        "main" => false,
        crate::tray_popover::WINDOW_LABEL => true,
        _ => {
            return Err(AppError::InvalidInput(
                "Window backdrop is unavailable for this window".into(),
            ))
        }
    };
    apply_backdrop(&window, dark, enabled, transient).map_err(AppError::Internal)
}

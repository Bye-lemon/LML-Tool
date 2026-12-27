use serde::Serialize;

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WindowsPreferences {
    pub accent: String,
    pub transparency: bool,
    pub high_contrast: bool,
    pub battery_saver: bool,
    pub animations: bool,
    pub auto_hide_scrollbars: bool,
    pub text_scale: f64,
}

pub fn read() -> WindowsPreferences {
    let mut result = WindowsPreferences {
        accent: "#0078d4".into(),
        transparency: true,
        high_contrast: false,
        battery_saver: false,
        animations: true,
        auto_hide_scrollbars: true,
        text_scale: 1.0,
    };
    #[cfg(windows)]
    {
        use windows::core::BOOL;
        use windows::Win32::{
            Graphics::Dwm::DwmGetColorizationColor,
            System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            UI::Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
            UI::WindowsAndMessaging::*,
        };
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let read_dword = |path: &str, name: &str| {
            hkcu.open_subkey(path)
                .and_then(|key| key.get_value::<u32, _>(name))
                .ok()
        };
        result.transparency = read_dword(
            "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
            "EnableTransparency",
        )
        .unwrap_or(1)
            != 0;
        result.auto_hide_scrollbars =
            read_dword("Control Panel\\Accessibility", "DynamicScrollbars").unwrap_or(1) != 0;
        result.text_scale = (read_dword("Software\\Microsoft\\Accessibility", "TextScaleFactor")
            .unwrap_or(100) as f64
            / 100.0)
            .clamp(1.0, 2.25);
        // SAFETY: Win32 fills stack-owned structures of the required size.
        unsafe {
            let mut accent = 0u32;
            let mut opaque = BOOL::default();
            if DwmGetColorizationColor(&mut accent, &mut opaque).is_ok() {
                result.accent = format!("#{:06x}", accent & 0xffffff);
            }
            let mut contrast = HIGHCONTRASTW {
                cbSize: std::mem::size_of::<HIGHCONTRASTW>() as u32,
                ..Default::default()
            };
            if SystemParametersInfoW(
                SPI_GETHIGHCONTRAST,
                contrast.cbSize,
                Some((&mut contrast as *mut HIGHCONTRASTW).cast()),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
            .is_ok()
            {
                result.high_contrast = contrast.dwFlags.contains(HCF_HIGHCONTRASTON);
            }
            let mut animations = BOOL(1);
            let _ = SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                Some((&mut animations as *mut BOOL).cast()),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            );
            result.animations = animations.as_bool();
            let mut power = SYSTEM_POWER_STATUS::default();
            if GetSystemPowerStatus(&mut power).is_ok() {
                result.battery_saver = power.SystemStatusFlag == 1;
            }
        }
    }
    result
}

#[tauri::command]
pub fn get_windows_preferences() -> WindowsPreferences {
    read()
}

/// Windows 全局亮/暗色：应用与系统（任务栏、开始菜单）两个开关。
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WindowsColorMode {
    pub apps_dark: bool,
    pub system_dark: bool,
}

#[cfg(windows)]
const PERSONALIZE_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

#[tauri::command]
pub fn get_windows_color_mode() -> WindowsColorMode {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(PERSONALIZE_KEY);
        // 缺省值为亮色（1）；系统开关缺失时跟随应用开关。
        let light = |name: &str| {
            key.as_ref()
                .ok()
                .and_then(|k| k.get_value::<u32, _>(name).ok())
        };
        let apps_light = light("AppsUseLightTheme").unwrap_or(1);
        let system_light = light("SystemUsesLightTheme").unwrap_or(apps_light);
        WindowsColorMode {
            apps_dark: apps_light == 0,
            system_dark: system_light == 0,
        }
    }
    #[cfg(not(windows))]
    {
        WindowsColorMode {
            apps_dark: false,
            system_dark: false,
        }
    }
}

#[tauri::command]
pub async fn set_windows_color_mode(
    dark: bool,
) -> Result<WindowsColorMode, crate::error::AppError> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
                .create_subkey(PERSONALIZE_KEY)
                .map_err(|e| format!("无法打开 Windows 个性化设置：{e}"))?;
            let value = u32::from(!dark);
            for name in ["AppsUseLightTheme", "SystemUsesLightTheme"] {
                key.set_value(name, &value)
                    .map_err(|e| format!("无法写入 {name}：{e}"))?;
            }
            broadcast_theme_change();
            Ok(get_windows_color_mode())
        })
        .await
        .map_err(|e| crate::error::AppError::Internal(e.to_string()))?
        .map_err(crate::error::AppError::Io)
    }
    #[cfg(not(windows))]
    {
        let _ = dark;
        Err(crate::error::AppError::Internal("仅支持 Windows".into()))
    }
}

/// 通知资源管理器、任务栏与其他窗口主题已变；超时或挂起的窗口不阻塞。
#[cfg(windows)]
fn broadcast_theme_change() {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn SendMessageTimeoutW(
            h_wnd: isize,
            msg: u32,
            wparam: usize,
            lparam: *const u16,
            flags: u32,
            timeout: u32,
            result: *mut usize,
        ) -> isize;
    }

    const HWND_BROADCAST: isize = 0xFFFF;
    const WM_SETTINGCHANGE: u32 = 0x001A;
    const SMTO_ABORTIFHUNG: u32 = 0x0002;

    let area: Vec<u16> = std::ffi::OsStr::new("ImmersiveColorSet")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut result = 0usize;
    // SAFETY: `area` 以 NUL 结尾并活过调用；`result` 是栈上的合法输出位置。
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            area.as_ptr(),
            SMTO_ABORTIFHUNG,
            1000,
            &mut result,
        );
    }
}

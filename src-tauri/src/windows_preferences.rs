use serde::Serialize;

#[derive(Serialize)]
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

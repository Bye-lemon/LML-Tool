//! 平台环境变量读写与 DTO 组装。

use super::dto::{EnvVarDto, ManagerEnvStateDto};

#[cfg(windows)]
pub(crate) fn notify_env_changed() {
    use std::ffi::OsStr;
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

    let env_wide: Vec<u16> = OsStr::new("Environment")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut result: usize = 0;
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            env_wide.as_ptr(),
            SMTO_ABORTIFHUNG,
            1000,
            &mut result,
        );
    }
}

#[cfg(windows)]
pub(crate) fn read_user_env(name: &str) -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let env = hkcu.open_subkey("Environment").ok()?;
    if let Ok(v) = env.get_value::<String, _>(name) {
        if !v.is_empty() {
            return Some(v);
        }
    }
    for item in env.enum_values().filter_map(Result::ok) {
        if item.0.eq_ignore_ascii_case(name) {
            if let Ok(v) = env.get_value::<String, _>(&item.0) {
                if !v.is_empty() {
                    return Some(v);
                }
            }
        }
    }
    None
}

#[cfg(not(windows))]
pub(crate) fn read_user_env(_name: &str) -> Option<String> {
    None
}

#[cfg(windows)]
pub(crate) fn set_user_env(name: &str, value: Option<&str>) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (env, _) = hkcu
        .create_subkey("Environment")
        .map_err(|e| format!("打开 Environment 注册表失败: {e}"))?;
    match value {
        Some(v) if !v.is_empty() => {
            env.set_value(name, &v)
                .map_err(|e| format!("设置 env {name} 失败: {e}"))?;
            std::env::set_var(name, v);
        }
        _ => {
            let _ = env.delete_value(name);
            std::env::remove_var(name);
        }
    }
    notify_env_changed();
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn set_user_env(_name: &str, _value: Option<&str>) -> Result<(), String> {
    Err("非 Windows 平台请手动写入 shell 环境变量".to_string())
}

pub(crate) fn read_process_env(name: &str) -> Option<String> {
    if let Ok(v) = std::env::var(name) {
        if !v.is_empty() {
            return Some(v);
        }
    }
    for (key, val) in std::env::vars() {
        if key.eq_ignore_ascii_case(name) && !val.is_empty() {
            return Some(val);
        }
    }
    None
}

pub(crate) fn read_effective_env(name: &str) -> Option<String> {
    #[cfg(windows)]
    if let Some(v) = read_user_env(name) {
        return Some(v);
    }
    read_process_env(name)
}

pub(crate) fn collect_env_var(name: &str) -> EnvVarDto {
    let persisted = read_user_env(name).unwrap_or_default();
    EnvVarDto {
        name: name.to_string(),
        value: read_effective_env(name).unwrap_or_default(),
        persisted: !persisted.is_empty(),
    }
}

pub(crate) fn mask_secret(value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    if value.len() <= 8 {
        return "*".repeat(value.len());
    }
    format!("{}…{}", &value[..4], &value[value.len() - 4..])
}

pub(crate) fn collect_env_var_secret(name: &str) -> EnvVarDto {
    let mut dto = collect_env_var(name);
    if !dto.value.is_empty() {
        dto.value = mask_secret(&dto.value);
    }
    dto
}

pub(crate) fn state_shell(
    manager: &str,
    active: &str,
    env_vars: Vec<EnvVarDto>,
    effective_value: String,
    matched: Option<String>,
) -> ManagerEnvStateDto {
    let has_env = env_vars.iter().any(|e| !e.value.is_empty());
    ManagerEnvStateDto {
        manager: manager.to_string(),
        env_vars,
        effective_value,
        effective_source: if has_env {
            "env".to_string()
        } else {
            "none".to_string()
        },
        active_profile_id: active.to_string(),
        matched_profile_id: matched,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_secret_short() {
        assert_eq!(mask_secret("abc"), "***");
    }
}

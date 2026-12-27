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
    // SAFETY: `HWND_BROADCAST` and `lparam` point to valid NUL-terminated wide text kept alive for the call.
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
    let _guard = ENV_WRITE_LOCK.lock().map_err(|_| "环境变量操作锁不可用")?;
    write_user_env(name, value)?;
    notify_env_changed();
    Ok(())
}

#[cfg(windows)]
fn write_user_env(name: &str, value: Option<&str>) -> Result<(), String> {
    write_persisted_user_env(name, value)?;
    match value {
        Some(v) if !v.is_empty() => std::env::set_var(name, v),
        _ => std::env::remove_var(name),
    }
    Ok(())
}

/// Update only the persisted user layer; inherited process values are independent.
#[cfg(windows)]
pub(crate) fn set_persisted_user_env(name: &str, value: Option<&str>) -> Result<(), String> {
    let _guard = ENV_WRITE_LOCK.lock().map_err(|_| "环境变量操作锁不可用")?;
    write_persisted_user_env(name, value)?;
    notify_env_changed();
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn set_persisted_user_env(_name: &str, _value: Option<&str>) -> Result<(), String> {
    Err("非 Windows 平台请手动写入 shell 环境变量".to_string())
}

#[cfg(windows)]
fn write_persisted_user_env(name: &str, value: Option<&str>) -> Result<(), String> {
    validate_env_input(name, value)?;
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
        }
        _ => {
            deletion_result(env.delete_value(name), name)?;
        }
    }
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
    env_var_from_values(name, read_user_env(name), read_process_env(name))
}

fn env_var_from_values(
    name: &str,
    persisted: Option<String>,
    process: Option<String>,
) -> EnvVarDto {
    EnvVarDto {
        name: name.to_string(),
        value: persisted
            .as_ref()
            .or(process.as_ref())
            .cloned()
            .unwrap_or_default(),
        source: if persisted.is_some() {
            "user"
        } else if process.is_some() {
            "process"
        } else {
            "unset"
        }
        .into(),
        process_differs: persisted != process,
        persisted: persisted.is_some(),
        persisted_value: persisted,
        process_value: process,
    }
}

pub(crate) fn mask_secret(value: &str) -> String {
    crate::text::mask(value, 4, 4)
}

pub(crate) fn collect_env_var_secret(name: &str) -> EnvVarDto {
    mask_env_var(collect_env_var(name))
}

fn mask_env_var(mut dto: EnvVarDto) -> EnvVarDto {
    if !dto.value.is_empty() {
        dto.value = mask_secret(&dto.value);
    }
    dto.persisted_value = dto.persisted_value.map(|value| mask_secret(&value));
    dto.process_value = dto.process_value.map(|value| mask_secret(&value));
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
pub(crate) static ENV_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn validate_env_input(name: &str, value: Option<&str>) -> Result<(), String> {
    if name.is_empty() || name.contains(['=', '\0']) {
        return Err("环境变量名称不能为空或包含等号、空字符".into());
    }
    if value.is_some_and(|v| v.contains('\0')) {
        return Err(format!("环境变量 {name} 的值不能包含空字符"));
    }
    Ok(())
}

fn deletion_result(result: std::io::Result<()>, name: &str) -> Result<(), String> {
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("删除 env {name} 失败: {error}")),
    }
}

pub(crate) struct NativeEnvStore;
#[cfg(windows)]
#[derive(PartialEq)]
pub(crate) struct NativeSnapshot {
    persisted: Option<winreg::RegValue<'static>>,
    process: Option<std::ffi::OsString>,
}

#[cfg(windows)]
impl NativeSnapshot {
    pub(crate) fn matches_target(&self, value: Option<&str>) -> bool {
        use winreg::types::ToRegValue;
        let persisted_matches = match (self.persisted.as_ref(), value) {
            (None, None) => true,
            (Some(persisted), Some(value)) => {
                let expected = value.to_reg_value();
                persisted.bytes == expected.bytes && persisted.vtype == expected.vtype
            }
            _ => false,
        };
        persisted_matches && self.process.as_deref() == value.map(std::ffi::OsStr::new)
    }
}

#[cfg(windows)]
impl super::transaction::EnvStore for NativeEnvStore {
    type Snapshot = NativeSnapshot;
    fn snapshot(&mut self, name: &str) -> Result<Self::Snapshot, String> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let persisted = match RegKey::predef(HKEY_CURRENT_USER).open_subkey("Environment") {
            Ok(env) => match env.get_raw_value(name) {
                Ok(value) => Some(value),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(format!("读取 env {name} 快照失败: {error}")),
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(format!("打开 Environment 快照失败: {error}")),
        };
        Ok(NativeSnapshot {
            persisted,
            process: std::env::var_os(name),
        })
    }
    fn write(&mut self, name: &str, value: Option<&str>) -> Result<(), String> {
        write_user_env(name, value)
    }
    fn restore(&mut self, name: &str, snapshot: &Self::Snapshot) -> Result<(), String> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let (env, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey("Environment")
            .map_err(|error| format!("打开 Environment 恢复失败: {error}"))?;
        match &snapshot.persisted {
            Some(value) => env
                .set_raw_value(name, value)
                .map_err(|error| format!("恢复 env {name} 失败: {error}"))?,
            None => deletion_result(env.delete_value(name), name)?,
        }
        match &snapshot.process {
            Some(value) => std::env::set_var(name, value),
            None => std::env::remove_var(name),
        }
        Ok(())
    }
    fn notify(&mut self) {
        notify_env_changed();
    }
}

#[cfg(not(windows))]
impl super::transaction::EnvStore for NativeEnvStore {
    type Snapshot = ();
    fn snapshot(&mut self, _: &str) -> Result<(), String> {
        Err("仅支持 Windows 环境变量操作".into())
    }
    fn write(&mut self, _: &str, _: Option<&str>) -> Result<(), String> {
        Err("仅支持 Windows 环境变量操作".into())
    }
    fn restore(&mut self, _: &str, _: &()) -> Result<(), String> {
        Err("仅支持 Windows 环境变量操作".into())
    }
    fn notify(&mut self) {}
}

#[cfg(test)]
mod mutation_contract_tests {
    use super::*;
    #[test]
    fn values_identify_sources_without_reading_native_environment() {
        let same = env_var_from_values("MOCK", Some("new".into()), Some("new".into()));
        assert!(!same.process_differs);
        assert_eq!(same.source, "user");
        let old = env_var_from_values("MOCK", Some("new".into()), Some("old".into()));
        assert!(old.process_differs);
        assert_eq!(old.value, "new");
        assert_eq!(old.process_value.as_deref(), Some("old"));
        let inherited = env_var_from_values("MOCK", None, Some("inherited".into()));
        assert_eq!(inherited.source, "process");
        assert_eq!(inherited.value, "inherited");
        let absent = env_var_from_values("MOCK", None, None);
        assert_eq!(absent.source, "unset");
        assert!(!absent.process_differs);
    }
    #[test]
    fn every_secret_source_is_masked_and_drift_is_retained() {
        let secret = "mock-secret-persisted-1234";
        let process = "mock-secret-inherited-1234";
        let dto = mask_env_var(env_var_from_values(
            "MOCK",
            Some(secret.into()),
            Some(process.into()),
        ));
        let json = serde_json::to_string(&dto).unwrap();
        assert!(!json.contains(secret));
        assert!(!json.contains(process));
        assert!(dto.process_differs);
    }
    #[test]
    fn only_missing_registry_value_is_benign() {
        assert!(deletion_result(Err(std::io::ErrorKind::NotFound.into()), "TEST").is_ok());
        assert!(
            deletion_result(Err(std::io::ErrorKind::PermissionDenied.into()), "TEST")
                .unwrap_err()
                .contains("删除 env TEST 失败")
        );
    }
}

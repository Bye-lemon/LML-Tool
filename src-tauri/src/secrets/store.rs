//! keyring 封装（Windows 凭据管理器 / 其它平台钥匙串）。

#[cfg_attr(test, allow(dead_code))]
const SERVICE: &str = "lml-tool";

#[cfg(test)]
use std::collections::HashMap;
#[cfg(test)]
use std::sync::{Mutex, OnceLock};

#[cfg(test)]
fn test_store() -> &'static Mutex<HashMap<String, String>> {
    static STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn get(key: &str) -> Option<String> {
    #[cfg(test)]
    {
        return test_store().lock().ok()?.get(key).cloned();
    }
    #[cfg(not(test))]
    {
        let entry = keyring::Entry::new(SERVICE, key).ok()?;
        match entry.get_password() {
            Ok(v) if !v.is_empty() => Some(v),
            _ => None,
        }
    }
}

pub fn set(key: &str, value: &str) -> Result<(), String> {
    #[cfg(test)]
    {
        test_store()
            .lock()
            .map_err(|_| "test store lock".to_string())?
            .insert(key.to_string(), value.to_string());
        Ok(())
    }
    #[cfg(not(test))]
    {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        entry
            .set_password(value)
            .map_err(|e| format!("写入凭据 {key} 失败: {e}"))
    }
}

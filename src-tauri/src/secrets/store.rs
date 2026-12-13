//! keyring 封装（Windows 凭据管理器 / 其它平台钥匙串）。

#[cfg_attr(test, allow(dead_code))]
const SERVICE: &str = "lml-tool";

#[cfg(test)]
pub(crate) static TEST_SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
thread_local! {
    static FAILURE: std::cell::RefCell<Option<(&'static str, String)>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) fn fail_once(operation: &'static str, key: &str) {
    FAILURE.with(|failure| *failure.borrow_mut() = Some((operation, key.into())));
}

#[cfg(test)]
fn check_failure(operation: &str, key: &str) -> Result<(), String> {
    FAILURE.with(|failure| {
        let mut failure = failure.borrow_mut();
        if failure
            .as_ref()
            .is_some_and(|(op, k)| *op == operation && k == key)
        {
            *failure = None;
            return Err(format!("injected {operation} failure for {key}"));
        }
        Ok(())
    })
}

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
    get_checked(key).ok().flatten()
}

/// 平台凭据存储是否可用。首次调用会初始化平台钥匙串，与 get_checked 里的
/// Entry::new 共用同一次初始化结果，因此不会额外打开凭据条目。
pub(crate) fn health() -> Result<(), String> {
    #[cfg(test)]
    {
        Ok(())
    }
    #[cfg(not(test))]
    {
        match keyring::Entry::store_status() {
            Ok(()) => Ok(()),
            Err(error) => Err(format!("凭据存储不可用: {error}")),
        }
    }
}

pub fn get_checked(key: &str) -> Result<Option<String>, String> {
    #[cfg(test)]
    check_failure("get", key)?;
    #[cfg(test)]
    {
        return Ok(test_store()
            .lock()
            .map_err(|_| "test store lock".to_string())?
            .get(key)
            .cloned());
    }
    #[cfg(not(test))]
    {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(v) if !v.is_empty() => Ok(Some(v)),
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("读取凭据 {key} 失败: {e}")),
        }
    }
}

pub fn set(key: &str, value: &str) -> Result<(), String> {
    #[cfg(test)]
    check_failure("set", key)?;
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

pub fn delete(key: &str) -> Result<(), String> {
    #[cfg(test)]
    check_failure("delete", key)?;
    #[cfg(test)]
    {
        test_store()
            .lock()
            .map_err(|_| "test store lock".to_string())?
            .remove(key);
        Ok(())
    }
    #[cfg(not(test))]
    {
        let entry = keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("删除凭据 {key} 失败: {e}")),
        }
    }
}

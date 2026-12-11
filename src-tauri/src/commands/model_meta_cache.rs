//! Short-lived metadata cache for Hub requests.
//!
//! Automatic re-estimation re-reads the same listing, config and Safetensors headers on
//! every keystroke. Caching them for a few minutes keeps the request count low enough to
//! stay clear of rate limits without changing what the estimate means.
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

const TTL: Duration = Duration::from_secs(600);
const MAX_ENTRIES: usize = 128;

struct Entry {
    value: Value,
    at: Instant,
}

fn store() -> &'static Mutex<HashMap<String, Entry>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// Cache keys are built from the fields that identify one Hub response.
pub fn key(parts: &[&str]) -> String {
    parts.join("\u{1}")
}

/// A request may pass refresh=true to bypass the cache after a repository changes.
pub fn allowed(request: &Value) -> bool {
    request["refresh"].as_bool() != Some(true)
}

pub fn get(key: &str) -> Option<Value> {
    let mut cache = store().lock().unwrap_or_else(|error| error.into_inner());
    let entry = cache.get(key)?;
    if entry.at.elapsed() >= TTL {
        cache.remove(key);
        return None;
    }
    Some(entry.value.clone())
}

pub fn put(key: &str, value: Value) {
    let mut cache = store().lock().unwrap_or_else(|error| error.into_inner());
    if cache.len() >= MAX_ENTRIES && !cache.contains_key(key) {
        cache.retain(|_, entry| entry.at.elapsed() < TTL);
        if cache.len() >= MAX_ENTRIES {
            if let Some(oldest) = cache
                .iter()
                .min_by_key(|(_, entry)| entry.at)
                .map(|(key, _)| key.clone())
            {
                cache.remove(&oldest);
            }
        }
    }
    cache.insert(
        key.to_owned(),
        Entry {
            value,
            at: Instant::now(),
        },
    );
}

#[cfg(test)]
pub fn clear() {
    store()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clear();
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stores_and_clears_entries() {
        clear();
        put(&key(&["a", "b"]), json!({"ok": true}));
        assert_eq!(get(&key(&["a", "b"])).unwrap()["ok"], true);
        assert!(get(&key(&["a", "c"])).is_none());
        clear();
        assert!(get(&key(&["a", "b"])).is_none());
    }

    #[test]
    fn refresh_flag_bypasses_the_cache() {
        assert!(allowed(&json!({})));
        assert!(!allowed(&json!({"refresh": true})));
    }

    #[test]
    fn keys_do_not_collide_across_fields() {
        assert_ne!(key(&["a", "bc"]), key(&["ab", "c"]));
    }
}

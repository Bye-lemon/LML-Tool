//! 配置与数据目录路径（~/.lml-tool）与应用缓存路径（系统缓存目录）

use std::path::PathBuf;

/// 系统缓存下的应用子目录（Linux: `~/.cache/lml-tool`，macOS: `~/Library/Caches/lml-tool`，Windows: `%LOCALAPPDATA%` 下等）。
pub(crate) fn app_cache_dir() -> PathBuf {
    dirs::cache_dir()
        .or_else(dirs::data_local_dir)
        .unwrap_or_else(|| std::env::temp_dir())
        .join("lml-tool")
}

pub(crate) fn config_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".lml-tool")
}

pub(crate) fn ec2_config_path() -> PathBuf {
    config_dir().join("ec2.toml")
}

pub(crate) fn nav_config_path() -> PathBuf {
    config_dir().join("nav.toml")
}

pub(crate) fn network_config_path() -> PathBuf {
    config_dir().join("network.toml")
}

pub(crate) fn proxy_config_path() -> PathBuf {
    config_dir().join("proxy.toml")
}

pub(crate) fn general_config_path() -> PathBuf {
    config_dir().join("general.toml")
}

pub(crate) fn llm_config_path() -> PathBuf {
    config_dir().join("llm.toml")
}

pub(crate) fn translate_config_path() -> PathBuf {
    config_dir().join("translate.toml")
}

pub(crate) fn chat_store_path() -> PathBuf {
    config_dir().join("chat_store.json")
}

pub(crate) fn chat_settings_path() -> PathBuf {
    config_dir().join("chat_settings.toml")
}

pub(crate) fn chat_kb_path() -> PathBuf {
    config_dir().join("chat_kb.json")
}

pub(crate) fn chat_snapshot_path() -> PathBuf {
    config_dir().join("chat_snapshot.json")
}

pub(crate) fn chat_exports_dir() -> PathBuf {
    config_dir().join("chat_exports")
}

pub(crate) fn quote_settings_path() -> PathBuf {
    config_dir().join("quote_settings.json")
}

pub(crate) fn quote_data_dir() -> PathBuf {
    config_dir().join("quotes")
}

pub(crate) fn quote_index_path() -> PathBuf {
    quote_data_dir().join("index.json")
}

pub(crate) fn quote_item_path(quote_id: &str) -> PathBuf {
    quote_data_dir().join(format!("{}.json", quote_id))
}

pub(crate) fn webstack_mirror_cache_path() -> PathBuf {
    app_cache_dir().join("webstack_mirror_cache.json")
}

pub(crate) fn webstack_logos_cache_dir() -> PathBuf {
    app_cache_dir().join("webstack-logos")
}

/// 旧版将镜像缓存放在配置目录；若新位置尚无文件则迁移一次，避免用户重复同步。
pub(crate) fn migrate_legacy_webstack_mirror_cache_json() {
    let new_path = webstack_mirror_cache_path();
    if new_path.exists() {
        return;
    }
    let old_path = config_dir().join("webstack_mirror_cache.json");
    if !old_path.exists() {
        return;
    }
    if let Some(parent) = new_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::rename(&old_path, &new_path);
}

/// 旧版 Logo 目录在配置目录下，若新位置尚不存在则整体搬迁。
pub(crate) fn migrate_legacy_webstack_logos_dir() {
    let new_path = webstack_logos_cache_dir();
    if new_path.exists() {
        return;
    }
    let old_path = config_dir().join("webstack-logos");
    if !old_path.is_dir() {
        return;
    }
    if let Some(parent) = new_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::rename(&old_path, &new_path);
}

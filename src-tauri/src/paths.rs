//! 配置与数据目录路径（~/.lml-tool）与应用缓存路径（系统缓存目录）

use std::path::PathBuf;

/// 系统缓存下的应用子目录（Linux: `~/.cache/lml-tool`，macOS: `~/Library/Caches/lml-tool`，Windows: `%LOCALAPPDATA%` 下等）。
pub(crate) fn app_cache_dir() -> PathBuf {
    dirs::cache_dir()
        .or_else(dirs::data_local_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("lml-tool")
}

pub(crate) fn config_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".lml-tool")
}

pub(crate) fn agent_trace_dir() -> PathBuf {
    config_dir().join("agent-trace")
}

/// 统一配置文件路径（~/.lml-tool/config.toml）
pub(crate) fn config_path() -> PathBuf {
    config_dir().join("config.toml")
}

pub(crate) fn ec2_config_path() -> PathBuf {
    config_path()
}

pub(crate) fn nav_config_path() -> PathBuf {
    config_path()
}

pub(crate) fn network_config_path() -> PathBuf {
    config_path()
}

pub(crate) fn proxy_config_path() -> PathBuf {
    config_path()
}

pub(crate) fn general_config_path() -> PathBuf {
    config_path()
}

#[allow(dead_code)]
pub(crate) fn llm_config_path() -> PathBuf {
    config_path()
}

pub(crate) fn env_config_path() -> PathBuf {
    config_path()
}

/// 镜像配置文件备份根目录（~/.lml-tool/backups/）
pub(crate) fn mirrors_backup_dir() -> PathBuf {
    config_dir().join("backups")
}

pub(crate) fn webstack_mirror_cache_path() -> PathBuf {
    app_cache_dir().join("webstack_mirror_cache.json")
}

pub(crate) fn webstack_logos_cache_dir() -> PathBuf {
    app_cache_dir().join("webstack-logos")
}

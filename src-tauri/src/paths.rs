//! 配置与数据目录路径（~/.lml-tool）

use std::path::PathBuf;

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

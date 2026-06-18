//! 敏感配置：Windows Credential Manager（经 keyring），TOML 中不落明文。

mod config;
mod store;

pub use config::{hydrate_root, redact_root};
pub use store::{get, set};

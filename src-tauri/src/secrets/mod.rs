//! 敏感配置：Windows Credential Manager（经 keyring），TOML 中不落明文。

mod config;
mod store;

#[cfg(test)]
pub(crate) use store::{fail_once, TEST_SERIAL};

pub(crate) use config::env_credential_key;
pub(crate) use config::{credential_keys, env_credential_keys};
pub use config::{hydrate_root, redact_root, scrub_root};
pub use store::get;
pub(crate) use store::{delete, get_checked, health, set};

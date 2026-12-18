//! Windows global dictation service.
#[cfg(windows)]
pub mod audio;
#[cfg(windows)]
pub mod clipboard;
#[cfg(windows)]
pub mod context;
#[cfg(windows)]
pub mod delivery;
pub mod diagnostics;
pub mod history;
pub mod hotkey;
#[cfg(windows)]
pub mod keyboard;
#[cfg(all(test, windows))]
mod native_tests;
#[cfg(windows)]
pub mod overlay;
#[cfg(windows)]
pub mod provider;
pub mod segments;
#[cfg(windows)]
pub mod service;
pub mod session;
pub mod settings;
pub mod signal;
pub mod text_rules;

//! 启动参数 / 二次打开时的待处理导航（Jump List、单实例传参）。

use std::sync::{Mutex, OnceLock};

#[derive(Default)]
struct StartupNavState {
    pending_path: Option<String>,
    pending_open_url: Option<String>,
}

static STARTUP_NAV: OnceLock<Mutex<StartupNavState>> = OnceLock::new();

fn state() -> &'static Mutex<StartupNavState> {
    STARTUP_NAV.get_or_init(|| Mutex::new(StartupNavState::default()))
}

pub fn set_startup_navigation(path: Option<String>, open_url: Option<String>) {
    if let Ok(mut guard) = state().lock() {
        guard.pending_path = path;
        guard.pending_open_url = open_url;
    }
}

pub fn apply_runtime_args(args: &[String]) {
    let mut path = None;
    let mut open_url = None;
    for arg in args {
        if let Some(p) = arg.strip_prefix("--deep-link=") {
            let normalized = p.trim_start_matches('/');
            path = Some(format!("/{normalized}"));
        } else if let Some(u) = arg.strip_prefix("--open-url=") {
            open_url = Some(u.to_string());
        } else if arg == "--show" {
            path.get_or_insert_with(|| "/home".to_string());
        }
    }
    if path.is_some() || open_url.is_some() {
        set_startup_navigation(path, open_url);
    }
}

pub fn take_pending_path() -> Option<String> {
    state().lock().ok()?.pending_path.take()
}

pub fn take_pending_open_url() -> Option<String> {
    state().lock().ok()?.pending_open_url.take()
}

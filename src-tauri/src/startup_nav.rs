//! 启动参数 / 二次打开时的待处理导航（Jump List、单实例传参）。

use std::sync::{Mutex, OnceLock};

pub use crate::startup_protocol::normalize_route;

#[derive(Default)]
struct StartupNavState {
    pending_path: Option<String>,
    pending_open_url: Option<String>,
    pending_pdf: Option<String>,
}

impl StartupNavState {
    fn has_pending_navigation(&self) -> bool {
        self.pending_path.is_some() || self.pending_open_url.is_some() || self.pending_pdf.is_some()
    }
}

static STARTUP_NAV: OnceLock<Mutex<StartupNavState>> = OnceLock::new();

fn state() -> &'static Mutex<StartupNavState> {
    STARTUP_NAV.get_or_init(|| Mutex::new(StartupNavState::default()))
}

/// Inspect without consuming navigation, before the WebView can process it.
pub fn has_pending_navigation() -> bool {
    state()
        .lock()
        .is_ok_and(|pending| pending.has_pending_navigation())
}

fn navigation_from_args(args: &[String]) -> StartupNavState {
    // The single-instance callback uses the same strict protocol entry as main.
    match crate::startup_protocol::parse_protocol_launch(args) {
        Ok(Some(path)) => {
            return StartupNavState {
                pending_path: Some(path),
                ..Default::default()
            };
        }
        Err(_) => return StartupNavState::default(),
        Ok(None) => {}
    }
    let mut path = None;
    let mut open_url = None;
    let mut pdf = None;
    for arg in args.iter().skip(1) {
        if let Some(p) = arg.strip_prefix("--deep-link=") {
            path = normalize_route(p);
        } else if let Some(u) = arg.strip_prefix("--open-url=") {
            open_url = Some(u.to_string());
        } else if arg == "--show" {
            path.get_or_insert_with(|| "/home".to_string());
        } else {
            let candidate = arg.strip_prefix("--open-file=").unwrap_or(arg);
            let file = std::path::Path::new(candidate);
            if file.is_absolute()
                && file
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
            {
                pdf = Some(candidate.to_string());
                path = Some("/pdf-viewer".into());
            }
        }
    }
    StartupNavState {
        pending_path: path,
        pending_open_url: open_url,
        pending_pdf: pdf,
    }
}

pub fn apply_runtime_args(args: &[String]) {
    let navigation = navigation_from_args(args);
    if let Ok(mut pending) = state().lock() {
        if navigation.pending_path.is_some() || navigation.pending_open_url.is_some() {
            pending.pending_path = navigation.pending_path;
            pending.pending_open_url = navigation.pending_open_url;
        }
        if navigation.pending_pdf.is_some() {
            pending.pending_pdf = navigation.pending_pdf;
        }
    }
}

#[tauri::command]
pub fn consume_startup_pdf(
    allow: tauri::State<'_, crate::PdfPickAllowlist>,
) -> Result<Option<String>, crate::error::AppError> {
    let pending = state()
        .lock()
        .map_err(|e| crate::error::AppError::Internal(e.to_string()))?
        .pending_pdf
        .take();
    if let Some(path) = &pending {
        crate::commands::grant_startup_pdf(path, &allow).map_err(crate::error::AppError::Io)?;
    }
    Ok(pending)
}

pub fn take_pending_path() -> Option<String> {
    state().lock().ok()?.pending_path.take()
}

pub fn take_pending_open_url() -> Option<String> {
    state().lock().ok()?.pending_open_url.take()
}

#[cfg(test)]
mod tests {
    use super::navigation_from_args;

    fn args(values: &[&str]) -> Vec<String> {
        std::iter::once("lml-tool-desktop.exe")
            .chain(values.iter().copied())
            .map(String::from)
            .collect()
    }

    #[test]
    fn explicit_launch_arguments_request_a_visible_window_and_preserve_the_target() {
        let pdf = std::env::temp_dir()
            .join("冷启动 test file.PDF")
            .to_string_lossy()
            .into_owned();
        let open_file = format!("--open-file={pdf}");
        for (values, route, file) in [
            (vec!["--show"], Some("/home"), None),
            (vec!["--deep-link=nlp/diff"], Some("/nlp/diff"), None),
            (
                vec!["--open-protocol", "lml-tool://open/settings/general"],
                Some("/settings/general"),
                None,
            ),
            (
                vec!["lml-tool://open/pdf-viewer"],
                Some("/pdf-viewer"),
                None,
            ),
            (vec![pdf.as_str()], Some("/pdf-viewer"), Some(pdf.as_str())),
            (
                vec![open_file.as_str()],
                Some("/pdf-viewer"),
                Some(pdf.as_str()),
            ),
            (vec!["--open-url=https://example.com"], None, None),
        ] {
            let navigation = navigation_from_args(&args(&values));
            assert!(navigation.has_pending_navigation(), "{values:?}");
            assert_eq!(navigation.pending_path.as_deref(), route, "{values:?}");
            assert_eq!(navigation.pending_pdf.as_deref(), file, "{values:?}");
            // Inspecting the launch intent must not consume the queued target.
            assert!(navigation.has_pending_navigation(), "{values:?}");
        }
    }

    #[test]
    fn ordinary_or_invalid_arguments_do_not_override_background_start() {
        for values in [
            vec![],
            vec!["--unknown"],
            vec!["relative.pdf"],
            vec!["--deep-link=unknown"],
            vec!["--open-protocol", "lml-tool://open/unknown"],
            vec!["--open-protocol", "lml-tool://open/home", "--show"],
            vec!["--show", "lml-tool://open/home"],
        ] {
            let navigation = navigation_from_args(&args(&values));
            assert!(!navigation.has_pending_navigation(), "{values:?}");
        }
    }
}

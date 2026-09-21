//! Restore only visible, non-minimized geometry; persist separately from user configuration.
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, OnceLock,
};

#[derive(Clone, Serialize, Deserialize)]
struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
    maximized: bool,
    #[serde(default)]
    layout_version: u8,
}
static READY: AtomicBool = AtomicBool::new(false);
static LAST: Mutex<Option<Geometry>> = Mutex::new(None);
static WRITE_LOCK: Mutex<()> = Mutex::new(());
static WRITER: OnceLock<std::sync::mpsc::Sender<()>> = OnceLock::new();

fn path() -> std::path::PathBuf {
    crate::paths::config_dir().join("window-state.json")
}
// Serialize with the worker and read LAST after taking the write lock so a queued
// background write can never replace the exit flush with an older snapshot.
pub fn flush() {
    let Ok(_write) = WRITE_LOCK.lock() else {
        return;
    };
    let saved = LAST.lock().ok().and_then(|last| last.clone());
    let Some(saved) = saved else {
        return;
    };
    let destination = path();
    if let Some(parent) = destination.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_vec(&saved) {
        let temporary = destination.with_extension("json.tmp");
        if std::fs::write(&temporary, json).is_ok() {
            let _ = std::fs::rename(temporary, &destination);
        }
    }
}

fn writer() -> &'static std::sync::mpsc::Sender<()> {
    WRITER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let _ = std::thread::Builder::new()
            .name("window-state".into())
            .spawn(move || {
                while rx.recv().is_ok() {
                    while rx
                        .recv_timeout(std::time::Duration::from_millis(250))
                        .is_ok()
                    {}
                    flush();
                }
            });
        tx
    })
}

pub fn restore(window: &tauri::WebviewWindow) {
    let saved = std::fs::read(path())
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Geometry>(&bytes).ok());
    let monitors = window.available_monitors().unwrap_or_default();
    if let Some(saved) =
        saved.filter(|s| s.scale.is_finite() && s.scale >= 0.5 && s.width > 0 && s.height > 0)
    {
        let monitor = monitors
            .iter()
            .find(|m| {
                let a = m.work_area();
                saved.x >= a.position.x
                    && saved.y >= a.position.y
                    && (saved.x as i64) < a.position.x as i64 + a.size.width as i64
                    && (saved.y as i64) < a.position.y as i64 + a.size.height as i64
            })
            .or_else(|| monitors.first());
        if let Some(monitor) = monitor {
            let area = monitor.work_area();
            let scale = monitor.scale_factor();
            let width = ((saved.width as f64 / saved.scale * scale).round() as u32)
                .max((500.0 * scale) as u32)
                .min(area.size.width);
            let height = ((saved.height as f64 / saved.scale * scale).round() as u32)
                .max((480.0 * scale) as u32)
                .min(area.size.height);
            let x = saved.x.clamp(
                area.position.x,
                area.position
                    .x
                    .saturating_add(area.size.width.saturating_sub(width) as i32),
            );
            let y = saved.y.clamp(
                area.position.y,
                area.position
                    .y
                    .saturating_add(area.size.height.saturating_sub(height) as i32),
            );
            // Moving across monitors lets WM_DPICHANGED apply its own resize.
            // Set our final physical size afterwards to avoid scaling it twice.
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
            let _ = window.set_size(tauri::PhysicalSize::new(width, height));
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
            if let (Ok(position), Ok(size), Ok(actual_scale), Ok(mut last)) = (
                window.outer_position(),
                window.inner_size(),
                window.scale_factor(),
                LAST.lock(),
            ) {
                *last = Some(Geometry {
                    x: position.x,
                    y: position.y,
                    width: size.width,
                    height: size.height,
                    scale: actual_scale,
                    maximized: saved.maximized || saved.layout_version == 0,
                    layout_version: 1,
                });
            }
            // Adopt the large workspace once, then keep subsequent user choices.
            if saved.maximized || saved.layout_version == 0 {
                let _ = window.maximize();
            }
        }
    } else if let Ok(Some(monitor)) = window.current_monitor() {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        // Large workbench default in logical pixels; keep in sync with tauri.conf.json.
        let width = (2560.0 * scale).min(area.size.width as f64) as u32;
        let height = (1600.0 * scale).min(area.size.height as f64) as u32;
        let _ = window.set_size(tauri::PhysicalSize::new(width, height));
        let _ = window.center();
        if let (Ok(position), Ok(mut last)) = (window.outer_position(), LAST.lock()) {
            *last = Some(Geometry {
                x: position.x,
                y: position.y,
                width,
                height,
                scale,
                maximized: true,
                layout_version: 1,
            });
        }
        let _ = window.maximize();
    }
    READY.store(true, Ordering::Release);
    flush();
}

pub fn observe(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != "main"
        || !READY.load(Ordering::Acquire)
        || !matches!(
            event,
            tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::CloseRequested { .. }
        )
    {
        return;
    }
    if window.is_minimized().unwrap_or(true) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let Ok(mut last) = LAST.lock() else {
        return;
    };
    if maximized {
        if let Some(saved) = last.as_mut() {
            saved.maximized = true;
        }
    } else if let (Ok(position), Ok(size), Ok(scale)) = (
        window.outer_position(),
        window.inner_size(),
        window.scale_factor(),
    ) {
        if size.width > 0 && size.height > 0 {
            *last = Some(Geometry {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
                scale,
                maximized: false,
                layout_version: 1,
            });
        }
    }
    if last.is_some() {
        let _ = writer().send(());
    }
}

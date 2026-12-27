//! Native tray control card window: positioning, focus-hide, and actions.
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const WINDOW_LABEL: &str = "tray-popover";
pub const SHOWN_EVENT: &str = "tray-popover-shown";

const DEFAULT_WIDTH: f64 = 336.0;
const DEFAULT_HEIGHT: f64 = 420.0;
const MIN_HEIGHT: f64 = 240.0;
const MAX_HEIGHT: f64 = 560.0;
const EDGE_GAP_LOGICAL: f64 = 8.0;
/// Guard against the hide-on-blur -> tray-right-click-reopen flicker race.
const REOPEN_GUARD: Duration = Duration::from_millis(180);

#[derive(Debug, Clone, Copy, PartialEq)]
struct MonitorWorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct MonitorBounds {
    full_x: i32,
    full_y: i32,
    full_width: u32,
    full_height: u32,
    work: MonitorWorkArea,
}

impl MonitorBounds {
    fn contains(&self, point: (i32, i32)) -> bool {
        let x = point.0 as i64;
        let y = point.1 as i64;
        x >= self.full_x as i64
            && x < self.full_x as i64 + self.full_width as i64
            && y >= self.full_y as i64
            && y < self.full_y as i64 + self.full_height as i64
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct AnchorRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl AnchorRect {
    fn center(self) -> (i32, i32) {
        (
            self.x.saturating_add((self.width / 2) as i32),
            self.y.saturating_add((self.height / 2) as i32),
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Placement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Default)]
struct PopoverState {
    last_hidden_at: Option<Instant>,
    last_anchor: Option<AnchorRect>,
}

fn state() -> &'static Mutex<PopoverState> {
    static STATE: OnceLock<Mutex<PopoverState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(PopoverState::default()))
}

fn normalize_scale(scale: f64) -> f64 {
    if scale.is_finite() && scale >= 0.5 {
        scale
    } else {
        1.0
    }
}

fn rect_to_anchor(rect: Rect, fallback: PhysicalPosition<f64>) -> AnchorRect {
    let pos = rect.position.to_physical::<i32>(1.0);
    let size = rect.size.to_physical::<u32>(1.0);
    if size.width > 0 || size.height > 0 {
        AnchorRect {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        }
    } else {
        AnchorRect {
            x: fallback.x.round() as i32,
            y: fallback.y.round() as i32,
            width: 0,
            height: 0,
        }
    }
}

fn select_monitor(monitors: &[MonitorBounds], anchor: AnchorRect) -> Option<MonitorBounds> {
    let center = anchor.center();
    monitors
        .iter()
        .copied()
        .find(|m| m.contains(center))
        .or_else(|| monitors.first().copied())
}

fn compute_placement(
    bounds: MonitorBounds,
    anchor: AnchorRect,
    logical_width: f64,
    logical_height: f64,
) -> Placement {
    let work = bounds.work;
    let scale = normalize_scale(work.scale);
    let gap = (EDGE_GAP_LOGICAL * scale).round() as i64;
    let max_w = (work.width as i64 - gap * 2).max(1);
    let max_h = (work.height as i64 - gap * 2).max(1);
    let width = ((logical_width * scale).round() as i64).clamp(1, max_w);
    let height = ((logical_height * scale).round() as i64).clamp(1, max_h);

    let (cx, cy) = anchor.center();
    let min_x = work.x as i64 + gap;
    let max_x = (work.x as i64 + work.width as i64 - width - gap).max(min_x);
    let x = (cx as i64 - width / 2).clamp(min_x, max_x);

    let min_y = work.y as i64 + gap;
    let max_y = (work.y as i64 + work.height as i64 - height - gap).max(min_y);
    let work_bottom = work.y as i64 + work.height as i64;
    let y = if cy as i64 >= work_bottom {
        // Bottom taskbar: sit cleanly above the work-area edge.
        max_y
    } else if (cy as i64) < work.y as i64 {
        // Top taskbar: drop directly below the work-area edge.
        min_y
    } else {
        // Overflow flyout or side taskbar: prefer opening upward from the anchor.
        (anchor.y as i64 - height - gap).clamp(min_y, max_y)
    };

    Placement {
        x: x.clamp(i32::MIN as i64, i32::MAX as i64) as i32,
        y: y.clamp(i32::MIN as i64, i32::MAX as i64) as i32,
        width: width.min(u32::MAX as i64) as u32,
        height: height.min(u32::MAX as i64) as u32,
    }
}

fn monitor_bounds(monitor: &tauri::Monitor) -> MonitorBounds {
    let pos = monitor.position();
    let size = monitor.size();
    let work = monitor.work_area();
    MonitorBounds {
        full_x: pos.x,
        full_y: pos.y,
        full_width: size.width,
        full_height: size.height,
        work: MonitorWorkArea {
            x: work.position.x,
            y: work.position.y,
            width: work.size.width,
            height: work.size.height,
            scale: monitor.scale_factor(),
        },
    }
}

fn position_window(
    window: &WebviewWindow,
    anchor: AnchorRect,
    logical_width: f64,
    logical_height: f64,
) -> Result<(), String> {
    let monitors: Vec<_> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(monitor_bounds)
        .collect();
    let target = select_monitor(&monitors, anchor)
        .or_else(|| {
            window
                .current_monitor()
                .ok()
                .flatten()
                .as_ref()
                .map(monitor_bounds)
        })
        .ok_or_else(|| "没有可用显示器".to_string())?;
    let placement = compute_placement(target, anchor, logical_width, logical_height);
    // Move first so Windows applies the target monitor's DPI before sizing.
    window
        .set_position(PhysicalPosition::new(placement.x, placement.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(PhysicalSize::new(placement.width, placement.height))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(placement.x, placement.y))
        .map_err(|e| e.to_string())
}

pub fn create(app: &tauri::AppHandle) -> Result<(), String> {
    if app.get_webview_window(WINDOW_LABEL).is_some() {
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("tray-popover.html".into()),
    )
    .title("英平的工具箱 · 快捷控制")
    .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
    .transparent(true)
    .decorations(false)
    .resizable(false)
    .scroll_bar_style(tauri::webview::ScrollBarStyle::FluentOverlay)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;

    let dark = crate::windows_preferences::get_windows_color_mode().apps_dark;
    let _ = crate::window_backdrop::apply_backdrop(&window, dark, true, true);
    Ok(())
}

pub fn hide(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let was_visible = window.is_visible().unwrap_or(false);
        if was_visible {
            let _ = window.hide();
            if let Ok(mut guard) = state().lock() {
                guard.last_hidden_at = Some(Instant::now());
            }
        }
    }
}

pub fn toggle(app: &tauri::AppHandle, rect: Rect, position: PhysicalPosition<f64>) {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        hide(app);
        return;
    }
    if let Ok(guard) = state().lock() {
        if let Some(hidden_at) = guard.last_hidden_at {
            if hidden_at.elapsed() < REOPEN_GUARD {
                return;
            }
        }
    }

    let anchor = rect_to_anchor(rect, position);
    if let Ok(mut guard) = state().lock() {
        guard.last_anchor = Some(anchor);
    }

    let current_height = window
        .inner_size()
        .ok()
        .and_then(|size| {
            let scale = window.scale_factor().unwrap_or(1.0);
            let h = size.height as f64 / normalize_scale(scale);
            (MIN_HEIGHT..=MAX_HEIGHT).contains(&h).then_some(h)
        })
        .unwrap_or(DEFAULT_HEIGHT);

    if let Err(error) = position_window(&window, anchor, DEFAULT_WIDTH, current_height) {
        crate::logging::warn(
            "tray",
            format!("Tray popover position unavailable: {error}"),
        );
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(WINDOW_LABEL, SHOWN_EVENT, ());
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrayPopoverMeta {
    pub version: String,
}

#[tauri::command]
pub fn tray_popover_meta() -> TrayPopoverMeta {
    TrayPopoverMeta {
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
pub fn tray_popover_hide(app: tauri::AppHandle) {
    hide(&app);
}

#[tauri::command]
pub fn tray_popover_open_main(app: tauri::AppHandle, destination: Option<String>) {
    hide(&app);
    let destination = match destination.as_deref() {
        Some("/home") => Some("/home"),
        Some("/settings/general") => Some("/settings/general"),
        Some("/settings/diagnostics") => Some("/settings/diagnostics"),
        Some("/net/proxy") => Some("/net/proxy"),
        Some("/scenarios") => Some("/scenarios"),
        Some("/smart-input") => Some("/smart-input"),
        _ => None,
    };
    crate::tray::open(&app, destination);
}

#[tauri::command]
pub fn tray_popover_resize(
    app: tauri::AppHandle,
    height: f64,
) -> Result<(), crate::error::AppError> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let clamped = height.clamp(MIN_HEIGHT, MAX_HEIGHT);
    let anchor = state().lock().ok().and_then(|g| g.last_anchor);
    if let Some(anchor) = anchor {
        position_window(&window, anchor, DEFAULT_WIDTH, clamped)
            .map_err(crate::error::AppError::Internal)?;
    } else {
        let scale = normalize_scale(window.scale_factor().unwrap_or(1.0));
        window
            .set_size(PhysicalSize::new(
                (DEFAULT_WIDTH * scale).round() as u32,
                (clamped * scale).round() as u32,
            ))
            .map_err(|e| crate::error::AppError::Internal(e.to_string()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn primary_1080p() -> MonitorBounds {
        MonitorBounds {
            full_x: 0,
            full_y: 0,
            full_width: 1920,
            full_height: 1080,
            work: MonitorWorkArea {
                x: 0,
                y: 0,
                width: 1920,
                height: 1032,
                scale: 1.0,
            },
        }
    }

    #[test]
    fn places_above_bottom_taskbar_and_clamps_right_edge() {
        let anchor = AnchorRect {
            x: 1860,
            y: 1044,
            width: 24,
            height: 24,
        };
        let p = compute_placement(primary_1080p(), anchor, 336.0, 400.0);
        assert_eq!(p.width, 336);
        assert_eq!(p.height, 400);
        assert_eq!(p.x, 1920 - 336 - 8);
        assert_eq!(p.y, 1032 - 400 - 8);
    }

    #[test]
    fn centers_over_anchor_when_room_available() {
        let anchor = AnchorRect {
            x: 1200,
            y: 1040,
            width: 24,
            height: 24,
        };
        let p = compute_placement(primary_1080p(), anchor, 336.0, 360.0);
        assert_eq!(p.x, 1212 - 168);
        assert_eq!(p.y, 1032 - 360 - 8);
    }

    #[test]
    fn drops_below_top_taskbar() {
        let bounds = MonitorBounds {
            full_x: 0,
            full_y: 0,
            full_width: 1920,
            full_height: 1080,
            work: MonitorWorkArea {
                x: 0,
                y: 48,
                width: 1920,
                height: 1032,
                scale: 1.0,
            },
        };
        let anchor = AnchorRect {
            x: 1500,
            y: 12,
            width: 24,
            height: 24,
        };
        let p = compute_placement(bounds, anchor, 336.0, 360.0);
        assert_eq!(p.y, 48 + 8);
    }

    #[test]
    fn scales_with_secondary_high_dpi_monitor() {
        let secondary = MonitorBounds {
            full_x: -2560,
            full_y: 0,
            full_width: 2560,
            full_height: 1440,
            work: MonitorWorkArea {
                x: -2560,
                y: 0,
                width: 2560,
                height: 1368,
                scale: 1.5,
            },
        };
        let monitors = [primary_1080p(), secondary];
        let anchor = AnchorRect {
            x: -100,
            y: 1390,
            width: 32,
            height: 32,
        };
        let selected = select_monitor(&monitors, anchor).unwrap();
        assert_eq!(selected.full_x, -2560);
        let p = compute_placement(selected, anchor, 336.0, 400.0);
        assert_eq!(p.width, 504);
        assert_eq!(p.height, 600);
        assert_eq!(p.x, -504 - 12);
        assert_eq!(p.y, 1368 - 600 - 12);
    }
}

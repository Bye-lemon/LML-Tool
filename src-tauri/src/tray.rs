//! Native tray actions remain available when the main WebView is hidden or busy.
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};

/// 托盘图标是独立的单色字形，不沿用应用砖块图标：16×16、透明底、品牌青。
/// 运行期按系统小图标尺寸栅格化，避免把 32px 图案缩到 16px 后糊成一团。
const TRAY_SVG: &str = include_str!("../icons/tray.svg");
const TRAY_ID: &str = "main-tray";
/// 通知区域只给 `SM_CXSMICON` 这么大的位置，取不到时按 100% 缩放算。
const TRAY_ICON_FALLBACK_SIZE: u32 = 16;
/// 当前位图按多大的小图标渲染；用它跳过与缩放无关的设置变更广播。
static APPLIED_TRAY_ICON_SIZE: AtomicU32 = AtomicU32::new(0);

#[cfg(windows)]
fn tray_icon_size() -> u32 {
    // 与 tray-icon 内部一致：托盘用 SM_CXSMICON，而不是 LoadImageW 默认的大图标。
    // SAFETY: `GetSystemMetrics(SM_CXSMICON)` is a stateless Win32 query with no pointer arguments.
    let size = unsafe { GetSystemMetrics(SM_CXSMICON) };
    u32::try_from(size).map_or(TRAY_ICON_FALLBACK_SIZE, |size| {
        size.max(TRAY_ICON_FALLBACK_SIZE)
    })
}

#[cfg(not(windows))]
fn tray_icon_size() -> u32 {
    TRAY_ICON_FALLBACK_SIZE
}

/// 渲染成直通 alpha 的 RGBA：tiny-skia 输出预乘 alpha，Windows 图标要非预乘，
/// 否则抗锯齿边缘会发黑。
fn rasterize_tray_icon(size: u32) -> Option<(Vec<u8>, u32, u32)> {
    let tree = resvg::usvg::Tree::from_str(
        TRAY_SVG,
        &resvg::usvg::Options::default(),
        &resvg::usvg::Resolvers::default(),
    )
    .ok()?;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(size, size)?;
    let scale = size as f32 / tree.size().width();
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    for pixel in pixmap.pixels() {
        let color = pixel.demultiply();
        rgba.extend_from_slice(&[color.red(), color.green(), color.blue(), color.alpha()]);
    }
    Some((rgba, size, size))
}

fn build_tray_icon(size: u32) -> Option<Image<'static>> {
    rasterize_tray_icon(size).map(|(rgba, width, height)| Image::new_owned(rgba, width, height))
}

/// 缩放比例变化后重绘托盘：位图不会自己跟着 DPI 走，旧图会被系统拉伸。
///
/// 窗口隐藏到托盘时收不到 `ScaleFactorChanged`，所以窗口过程里的
/// `WM_SETTINGCHANGE` / `WM_DISPLAYCHANGE` 也会调这里；尺寸没变就直接返回。
pub(crate) fn refresh_icon(app: &tauri::AppHandle) {
    let size = tray_icon_size();
    if APPLIED_TRAY_ICON_SIZE.load(Ordering::Relaxed) == size {
        return;
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let Some(icon) = build_tray_icon(size) else {
        return;
    };
    match tray.set_icon(Some(icon)) {
        Ok(()) => APPLIED_TRAY_ICON_SIZE.store(size, Ordering::Relaxed),
        Err(error) => crate::logging::warn("tray", format!("Tray icon refresh failed: {error}")),
    }
}

pub(crate) fn open(app: &tauri::AppHandle, destination: Option<&'static str>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = crate::commands::show_main_window(app.clone()) {
            crate::logging::warn("tray", format!("Tray window restore failed: {error}"));
            return;
        }
        if let Some(destination) = destination {
            if let Err(error) = app.emit_to("main", "tray-navigate", destination) {
                crate::audit::audit_command_err(
                    "tray_navigate",
                    serde_json::json!({ "destination": destination }),
                    &error.to_string(),
                );
            }
        }
    });
}

fn build_fallback_menu(app: &tauri::App) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let open_item = item("open", "打开窗口")?;
    let home = item("home", "Home")?;
    let settings = item("settings", "设置")?;
    let health = item("health", "健康检查")?;
    let enabled = crate::load_general_settings().mcp_enabled;
    let status = MenuItem::with_id(
        app,
        "mcp-status",
        format!("MCP 服务：{}", if enabled { "已开" } else { "已关" }),
        false,
        None::<&str>,
    )?;
    let toggle = item("mcp-toggle", "切换 MCP 服务")?;
    let quit = item("quit", "退出")?;
    Menu::with_items(
        app,
        &[
            &open_item, &home, &settings, &health, &status, &toggle, &quit,
        ],
    )
}

pub(crate) fn setup(app: &tauri::App, use_popover: bool) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("英平的工具箱")
        .show_menu_on_left_click(false);

    if use_popover {
        builder = builder.on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => {
                crate::tray_popover::hide(tray.app_handle());
                open(tray.app_handle(), None);
            }
            TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                rect,
                position,
                ..
            } => {
                crate::tray_popover::toggle(tray.app_handle(), rect, position);
            }
            _ => {}
        });
    } else {
        let menu = build_fallback_menu(app)?;
        let status = menu
            .get("mcp-status")
            .and_then(|item| item.as_menuitem().cloned());
        builder = builder
            .menu(&menu)
            .on_menu_event(move |app, event| match event.id.as_ref() {
                "open" => open(app, None),
                "home" => open(app, Some("/home")),
                "settings" => open(app, Some("/settings/general")),
                "health" => open(app, Some("/settings/diagnostics")),
                "mcp-toggle" => {
                    let app = app.clone();
                    let status = status.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        match crate::commands::toggle_mcp_server(app.state::<crate::McpState>()) {
                            Ok(enabled) => {
                                if let Some(status) = status {
                                    if let Err(error) = status.set_text(format!(
                                        "MCP 服务：{}",
                                        if enabled { "已开" } else { "已关" }
                                    )) {
                                        crate::logging::warn(
                                            "tray",
                                            format!("Tray MCP status update failed: {error}"),
                                        );
                                    }
                                }
                            }
                            Err(error) => crate::logging::warn(
                                "tray",
                                format!("Tray MCP toggle failed: {error}"),
                            ),
                        }
                    });
                }
                "quit" => crate::commands::quit_app(app.clone()),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    }
                ) {
                    open(tray.app_handle(), None);
                }
            });
    }
    let icon_size = tray_icon_size();
    if let Some(icon) = build_tray_icon(icon_size) {
        builder = builder.icon(icon);
        APPLIED_TRAY_ICON_SIZE.store(icon_size, Ordering::Relaxed);
    } else if let Some(icon) = app.default_window_icon() {
        // 栅格化失败不该让托盘消失，退回应用图标至少还能用。
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_icon_is_a_transparent_monochrome_glyph() {
        let (rgba, width, height) = rasterize_tray_icon(16).expect("栅格化托盘图标");
        assert_eq!((width, height), (16, 16));
        let mut painted = 0;
        let mut clear = 0;
        for &[r, g, b, a] in rgba.as_chunks::<4>().0 {
            if a == 0 {
                clear += 1;
                continue;
            }
            // 单色：不透明像素都落在品牌青 #14A89A 附近，没有渐变或第二种颜色。
            // 抗锯齿边缘的低 alpha 像素经预乘再还原会有舍入误差，只检查 alpha 足够高的像素。
            assert!(
                a < 128
                    || (r.abs_diff(0x14) <= 3 && g.abs_diff(0xA8) <= 3 && b.abs_diff(0x9A) <= 3),
                "托盘图标出现第二种颜色：{r},{g},{b}"
            );
            painted += 1;
        }
        assert!(clear > 0, "托盘图标必须有透明底");
        assert!(painted > 30, "六角螺母字形太小：{painted}");
        assert!(painted < 160, "托盘图标缺少留白：{painted}");
    }

    #[test]
    fn tray_icon_matches_shell_sizes() {
        for size in [16u32, 20, 24, 32] {
            let (rgba, width, height) = rasterize_tray_icon(size).expect("栅格化托盘图标");
            assert_eq!((width, height), (size, size));
            assert_eq!(rgba.len() as u32, size * size * 4);
        }
    }

    #[test]
    fn tray_icon_uses_the_shell_small_icon_size() {
        let size = tray_icon_size();
        let (rgba, width, height) = rasterize_tray_icon(size).expect("栅格化托盘图标");
        assert_eq!((width, height), (size, size));
        assert_eq!(rgba.len() as u32, size * size * 4);
    }
}

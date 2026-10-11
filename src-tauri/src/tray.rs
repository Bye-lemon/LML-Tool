//! Native tray actions remain available when the main WebView is hidden or busy.
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

fn open(app: &tauri::AppHandle, destination: Option<&'static str>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = crate::commands::show_main_window(app.clone()) {
            eprintln!("Tray window restore failed: {error}");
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

pub(crate) fn setup(app: &tauri::App) -> tauri::Result<()> {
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
    let menu = Menu::with_items(
        app,
        &[
            &open_item, &home, &settings, &health, &status, &toggle, &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("英平的工具箱")
        .menu(&menu)
        .show_menu_on_left_click(false)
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
                            if let Err(error) = status.set_text(format!(
                                "MCP 服务：{}",
                                if enabled { "已开" } else { "已关" }
                            )) {
                                eprintln!("Tray MCP status update failed: {error}");
                            }
                        }
                        Err(error) => eprintln!("Tray MCP toggle failed: {error}"),
                    }
                });
            }
            "quit" => crate::commands::quit_app(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                open(tray.app_handle(), None);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

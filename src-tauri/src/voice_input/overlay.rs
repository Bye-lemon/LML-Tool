use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub fn create(app: &tauri::AppHandle) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(
        app,
        "voice-overlay",
        WebviewUrl::App("voice-overlay.html".into()),
    )
    .title("语音输入状态")
    .inner_size(344.0, 64.0)
    .transparent(true)
    .decorations(false)
    .resizable(false)
    .scroll_bar_style(tauri::webview::ScrollBarStyle::FluentOverlay)
    .focused(false)
    .focusable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    window
        .set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    if let Some(monitor) = window.primary_monitor().map_err(|e| e.to_string())? {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let origin = monitor.position();
        let x = origin.x + (size.width as f64 / 2.0 - 172.0 * scale) as i32;
        let y = origin.y + (size.height as f64 - 150.0 * scale) as i32;
        window
            .set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn update(app: &tauri::AppHandle, active: bool) {
    if let Some(window) = app.get_webview_window("voice-overlay") {
        let result = if active { window.show() } else { window.hide() };
        if let Err(error) = result {
            eprintln!("Voice overlay unavailable: {error}");
        }
    }
}

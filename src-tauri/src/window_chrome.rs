//! The WebView owns client hit testing. A small nonpainting child HWND above
//! the maximize button gives Windows a real HTMAXBUTTON target for Snap Layout.
//! All HWND access and state below stay on the window's UI thread.
#[cfg(windows)]
mod native {
    use std::cell::RefCell;
    use tauri::{Emitter, Manager};
    use windows::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
            Graphics::Gdi::{GetStockObject, HBRUSH, NULL_BRUSH},
            System::LibraryLoader::GetModuleHandleW,
            System::Power::{
                RegisterPowerSettingNotification, UnregisterPowerSettingNotification, HPOWERNOTIFY,
            },
            System::SystemServices::GUID_POWER_SAVING_STATUS,
            UI::{
                HiDpi::GetDpiForWindow,
                Input::KeyboardAndMouse::{
                    TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT,
                },
                Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
                WindowsAndMessaging::*,
            },
        },
    };

    const SUBCLASS_ID: usize = 0x4c4d4c;
    // Win32 SDK constants exposed under the separate Controls metadata feature.
    const HOVER_DEFAULT: u32 = u32::MAX;
    const WM_MOUSELEAVE: u32 = 0x02a3;
    struct Chrome {
        parent: HWND,
        overlay: HWND,
        window: tauri::WebviewWindow,
        hovered: bool,
        pressed: bool,
        tracking_mouse: bool,
        power: Option<HPOWERNOTIFY>,
    }
    thread_local! { static CHROME: RefCell<Option<Chrome>> = const { RefCell::new(None) }; }

    fn notify(hovered: bool, pressed: bool) {
        let window = CHROME.with(|slot| {
            let mut state = slot.borrow_mut();
            let state = state.as_mut()?;
            if (state.hovered, state.pressed) == (hovered, pressed) {
                return None;
            }
            state.hovered = hovered;
            state.pressed = pressed;
            Some(state.window.clone())
        });
        if let Some(window) = window {
            let _ = window.emit(
                "windows-caption-state",
                serde_json::json!({"hovered": hovered, "pressed": pressed}),
            );
        }
    }

    // SAFETY: Positions the owned overlay child window against the parent HWND on the UI thread.
    unsafe fn position(parent: HWND) {
        let overlay = CHROME.with(|slot| slot.borrow().as_ref().map(|s| s.overlay));
        let Some(overlay) = overlay else {
            return;
        };
        let mut rect = RECT::default();
        if GetClientRect(parent, &mut rect).is_err() {
            return;
        }
        let dpi = GetDpiForWindow(parent).max(96) as i32;
        let button = (46 * dpi + 48) / 96;
        let height = (32 * dpi + 48) / 96;
        let _ = SetWindowPos(
            overlay,
            Some(HWND_TOP),
            (rect.right - button * 2).max(0),
            0,
            button,
            height,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }

    unsafe extern "system" fn overlay_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        match msg {
            WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
            WM_NCMOUSEMOVE => {
                let (pressed, tracking_mouse) = CHROME.with(|slot| {
                    slot.borrow()
                        .as_ref()
                        .map(|state| (state.pressed, state.tracking_mouse))
                        .unwrap_or_default()
                });
                notify(true, pressed);
                if !tracking_mouse {
                    let mut track = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE | TME_NONCLIENT,
                        hwndTrack: hwnd,
                        dwHoverTime: HOVER_DEFAULT,
                    };
                    if TrackMouseEvent(&mut track).is_ok() {
                        CHROME.with(|slot| {
                            if let Some(state) = slot.borrow_mut().as_mut() {
                                state.tracking_mouse = true;
                            }
                        });
                    }
                }
                // Like Windows Terminal's input sink, keep default non-client
                // hover processing on the child HWND so Windows can show Snap.
            }
            WM_NCMOUSELEAVE | WM_MOUSELEAVE => {
                notify(false, false);
                CHROME.with(|slot| {
                    if let Some(state) = slot.borrow_mut().as_mut() {
                        state.tracking_mouse = false;
                    }
                });
            }
            WM_NCLBUTTONDOWN => {
                notify(true, true);
                return LRESULT(0);
            }
            WM_NCLBUTTONUP => {
                let target =
                    CHROME.with(|s| s.borrow().as_ref().filter(|s| s.pressed).map(|s| s.parent));
                notify(true, false);
                if let Some(parent) = target {
                    let command = if IsZoomed(parent).as_bool() {
                        SC_RESTORE
                    } else {
                        SC_MAXIMIZE
                    };
                    let _ = PostMessageW(
                        Some(parent),
                        WM_SYSCOMMAND,
                        WPARAM(command as usize),
                        LPARAM(0),
                    );
                }
                return LRESULT(0);
            }
            WM_ERASEBKGND => return LRESULT(1),
            _ => {}
        }
        DefWindowProcW(hwnd, msg, w, l)
    }

    unsafe extern "system" fn parent_proc(
        hwnd: HWND,
        msg: u32,
        w: WPARAM,
        l: LPARAM,
        id: usize,
        _: usize,
    ) -> LRESULT {
        // Process the DPI/size change before positioning the child against the new client area.
        if msg == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(parent_proc), id);
            let power = CHROME.with(|slot| slot.borrow_mut().take().and_then(|s| s.power));
            if let Some(power) = power {
                let _ = UnregisterPowerSettingNotification(power);
            }
            return DefSubclassProc(hwnd, msg, w, l);
        }
        let result = DefSubclassProc(hwnd, msg, w, l);
        if msg == WM_SIZE || msg == WM_DPICHANGED {
            position(hwnd);
        }
        if matches!(msg, WM_DPICHANGED | WM_SETTINGCHANGE | WM_DISPLAYCHANGE) {
            // 缩放或显示设置变了，托盘位图要按新的 SM_CXSMICON 重画。
            let window = CHROME.with(|slot| slot.borrow().as_ref().map(|s| s.window.clone()));
            if let Some(window) = window {
                crate::tray::refresh_icon(window.app_handle());
            }
        }
        if matches!(
            msg,
            WM_SETTINGCHANGE | WM_THEMECHANGED | WM_DWMCOLORIZATIONCOLORCHANGED | WM_POWERBROADCAST
        ) {
            let window = CHROME.with(|slot| slot.borrow().as_ref().map(|s| s.window.clone()));
            if let Some(window) = window {
                let _ = window.emit("windows-preferences-changed", ());
            }
        }
        result
    }

    pub fn install(window: tauri::WebviewWindow) -> Result<(), String> {
        // SAFETY: called on the UI thread; the child is owned/destroyed by the main HWND.
        unsafe {
            let parent = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
            if CHROME.with(|slot| slot.borrow().as_ref().is_some_and(|s| s.parent == parent)) {
                return Ok(());
            }
            let instance = GetModuleHandleW(None).map_err(|e| e.to_string())?;
            let class = WNDCLASSW {
                lpfnWndProc: Some(overlay_proc),
                hInstance: instance.into(),
                lpszClassName: w!("LmlNativeMaximizeTarget"),
                hbrBackground: HBRUSH(GetStockObject(NULL_BRUSH).0),
                ..Default::default()
            };
            RegisterClassW(&class);
            let overlay = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                class.lpszClassName,
                w!(""),
                WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
                0,
                0,
                0,
                0,
                Some(parent),
                None,
                Some(instance.into()),
                None,
            )
            .map_err(|e| e.to_string())?;
            if !SetWindowSubclass(parent, Some(parent_proc), SUBCLASS_ID, 0).as_bool() {
                let _ = DestroyWindow(overlay);
                return Err("Cannot install native window message handler".into());
            }
            let power = RegisterPowerSettingNotification(
                parent.into(),
                &GUID_POWER_SAVING_STATUS,
                DEVICE_NOTIFY_WINDOW_HANDLE,
            )
            .ok();
            CHROME.with(|slot| {
                *slot.borrow_mut() = Some(Chrome {
                    parent,
                    overlay,
                    window,
                    hovered: false,
                    pressed: false,
                    tracking_mouse: false,
                    power,
                });
            });
            position(parent);
        }
        Ok(())
    }

    pub fn system_menu(window: tauri::WebviewWindow, cursor: bool) -> Result<(), String> {
        // SAFETY: `hwnd` is obtained from the live Tauri window; `GetSystemMenu` returns a borrowed menu handle.
        unsafe {
            let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
            let menu = GetSystemMenu(hwnd, false);
            if menu.is_invalid() {
                return Err("System menu is unavailable".into());
            }
            let maximized = IsZoomed(hwnd).as_bool();
            for (command, enabled) in [
                (SC_RESTORE, maximized),
                (SC_MAXIMIZE, !maximized),
                (SC_MOVE, !maximized),
                (SC_SIZE, !maximized),
            ] {
                let _ = EnableMenuItem(
                    menu,
                    command,
                    MF_BYCOMMAND | if enabled { MF_ENABLED } else { MF_GRAYED },
                );
            }
            let mut point = windows::Win32::Foundation::POINT::default();
            if cursor {
                GetCursorPos(&mut point).map_err(|e| e.to_string())?;
            } else {
                let mut rect = RECT::default();
                GetWindowRect(hwnd, &mut rect).map_err(|e| e.to_string())?;
                point.x = rect.left + 8;
                point.y = rect.top + (32 * GetDpiForWindow(hwnd).max(96) as i32 / 96);
            }
            let selected = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                point.x,
                point.y,
                Some(0),
                hwnd,
                None,
            )
            .0;
            if selected != 0 {
                let _ = PostMessageW(
                    Some(hwnd),
                    WM_SYSCOMMAND,
                    WPARAM(selected as usize),
                    LPARAM(0),
                );
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn install_window_chrome(
    window: tauri::WebviewWindow,
) -> Result<(), crate::error::AppError> {
    if window.label() != "main" {
        return Err(crate::error::AppError::InvalidInput(
            "Main window only".into(),
        ));
    }
    #[cfg(windows)]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                let _ = tx.send(native::install(target));
            })
            .map_err(|e| crate::error::AppError::Internal(e.to_string()))?;
        rx.await
            .map_err(|e| crate::error::AppError::Internal(e.to_string()))?
            .map_err(crate::error::AppError::Internal)
    }
    #[cfg(not(windows))]
    Ok(())
}

#[tauri::command]
pub async fn show_window_system_menu(
    window: tauri::WebviewWindow,
    at_cursor: bool,
) -> Result<(), crate::error::AppError> {
    if window.label() != "main" {
        return Err(crate::error::AppError::InvalidInput(
            "Main window only".into(),
        ));
    }
    #[cfg(windows)]
    {
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                if let Err(e) = native::system_menu(target, at_cursor) {
                    crate::logging::error("window_chrome", e);
                }
            })
            .map_err(|e| crate::error::AppError::Internal(e.to_string()))?;
    }
    Ok(())
}

//! Dedicated message thread for the low-level keyboard hook.
use super::hotkey::{Action, Gesture};
use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::Sender,
        Arc,
    },
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
            KEYEVENTF_KEYUP, VIRTUAL_KEY,
        },
        WindowsAndMessaging::*,
    },
};

struct State {
    gesture: Gesture,
    sender: Sender<Action>,
    enabled: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
    epoch: Instant,
}
thread_local! { static STATE: RefCell<Option<State>> = const { RefCell::new(None) }; }

pub struct Hook {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Hook {
    pub fn start(
        sender: Sender<Action>,
        enabled: Arc<AtomicBool>,
        cancelled: Arc<AtomicBool>,
    ) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();
        let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel(1);
        let thread = std::thread::Builder::new()
            .name("voice-keyboard".into())
            .spawn(move || {
                STATE.with(|state| {
                    *state.borrow_mut() = Some(State {
                        gesture: Gesture::default(),
                        sender,
                        enabled,
                        cancelled,
                        epoch: Instant::now(),
                    })
                });
                // SAFETY: Registers a low-level keyboard hook with a static extern "system" callback on this message-pump thread.
                let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(callback), None, 0) };
                let hook = match hook {
                    Ok(hook) => {
                        let _ = ready_tx.send(Ok(()));
                        hook
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("全局语音按键注册失败：{e}")));
                        return;
                    }
                };
                while !thread_stop.load(Ordering::Acquire) {
                    // SAFETY: Pumps queued Win32 messages on the thread that installed the keyboard hook.
                    unsafe {
                        let mut message = MSG::default();
                        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                            if message.message == WM_QUIT {
                                thread_stop.store(true, Ordering::Release);
                                break;
                            }
                            let _ = TranslateMessage(&message);
                            DispatchMessageW(&message);
                        }
                    }
                    STATE.with(|state| {
                        if let Some(state) = state.borrow_mut().as_mut() {
                            if state.enabled.load(Ordering::Acquire) {
                                if let Some(action) =
                                    state.gesture.tick(state.epoch.elapsed().as_millis() as u64)
                                {
                                    // Mask standalone Alt menu activation without
                                    // releasing Alt or synthesizing Ctrl/Shift.
                                    // VK_FF is the no-mapping menu mask used by AHK.
                                    // SAFETY: Calls `mask_menu` to emit two initialized `INPUT` keyboard events (down/up for VK_FF).
                                    let masked = unsafe { mask_menu() };
                                    if !masked {
                                        state.gesture.cancel();
                                        return;
                                    }
                                    let _ = state.sender.send(action);
                                }
                            } else {
                                state.gesture = Gesture::default();
                            }
                        }
                    });
                    std::thread::sleep(Duration::from_millis(8));
                }
                // SAFETY: Unhooks the hook handle registered on this same thread before exit.
                unsafe {
                    let _ = UnhookWindowsHookEx(hook);
                }
                STATE.with(|state| *state.borrow_mut() = None);
            })
            .map_err(|e| e.to_string())?;
        match ready_rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                thread: Some(thread),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Release);
                let _ = thread.join();
                Err(e)
            }
            Err(e) => {
                stop.store(true, Ordering::Release);
                Err(format!("按键线程启动失败：{e}"))
            }
        }
    }
}

impl Drop for Hook {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

unsafe extern "system" fn callback(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let event = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        if !event.flags.contains(LLKHF_INJECTED) {
            STATE.with(|state| {
                if let Some(state) = state.borrow_mut().as_mut() {
                    if !state.enabled.load(Ordering::Acquire) {
                        return;
                    }
                    let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
                    let up = matches!(wparam.0 as u32, WM_KEYUP | WM_SYSKEYUP);
                    let action = if event.vkCode == 0xA4
                        || (event.vkCode == 0x12 && !event.flags.contains(LLKHF_EXTENDED))
                    {
                        if down {
                            let modified = [0x10, 0x11, 0x5B, 0x5C, 0xA5]
                                .iter()
                                .any(|key| GetAsyncKeyState(*key) < 0);
                            state
                                .gesture
                                .alt_down(state.epoch.elapsed().as_millis() as u64, modified);
                            None
                        } else if up {
                            state.gesture.alt_up()
                        } else {
                            None
                        }
                    } else if down && event.vkCode == 0x1B {
                        Some(state.gesture.cancel())
                    } else if down {
                        state.gesture.other_key()
                    } else {
                        None
                    };
                    if let Some(action) = action {
                        if action == Action::Cancel {
                            state.cancelled.store(true, Ordering::Release);
                        }
                        let _ = state.sender.send(action);
                    }
                }
            });
        }
    }
    // Preserve ordinary shortcuts; a confirmed hold injects the menu mask.
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe fn mask_menu() -> bool {
    let events: Vec<INPUT> = [false, true]
        .iter()
        .map(|up| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0xFF),
                    dwFlags: if *up {
                        KEYEVENTF_KEYUP
                    } else {
                        Default::default()
                    },
                    ..Default::default()
                },
            },
        })
        .collect();
    SendInput(&events, std::mem::size_of::<INPUT>() as i32) == 2
}

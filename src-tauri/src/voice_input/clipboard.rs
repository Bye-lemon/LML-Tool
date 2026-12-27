use super::settings::DeliveryMethod;
use super::{context::ContextReader, session::InputTarget};
use std::sync::atomic::{AtomicBool, Ordering};
use windows::Win32::{
    Foundation::{GlobalFree, HANDLE, HWND},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
    },
    UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
    },
};

/// Explicit clipboard delivery keeps the dictated text available for recovery.
#[cfg(test)]
pub fn paste(
    reader: &ContextReader,
    target: &InputTarget,
    owner: HWND,
    text: &str,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    paste_with_method(
        reader,
        target,
        owner,
        text,
        cancelled,
        DeliveryMethod::CtrlV,
    )
}

pub fn paste_with_method(
    reader: &ContextReader,
    target: &InputTarget,
    owner: HWND,
    text: &str,
    cancelled: &AtomicBool,
    method: DeliveryMethod,
) -> Result<(), String> {
    if method == DeliveryMethod::Unicode {
        return Err("直接输入不能使用剪贴板路径".into());
    }
    if cancelled.load(Ordering::Acquire) {
        return Err("本次语音输入已取消".into());
    }
    if text.is_empty() {
        return Ok(());
    }
    if text.contains('\0') || text.chars().count() > 32768 {
        return Err("识别文字包含无效字符或过长，结果已保留".into());
    }
    super::delivery::validate_target(reader, target)?;
    // SAFETY: Allocates movable HGLOBAL sized for `units.len() * 2`, copies UTF-16 bytes while locked, and frees on failure before transfer.
    unsafe {
        let units: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let memory = GlobalAlloc(GMEM_MOVEABLE, units.len() * 2).map_err(|e| e.to_string())?;
        let pointer = GlobalLock(memory);
        if pointer.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err("剪贴板内存不可用".into());
        }
        std::ptr::copy_nonoverlapping(units.as_ptr(), pointer.cast::<u16>(), units.len());
        let _ = GlobalUnlock(memory);
        if let Err(error) = OpenClipboard(Some(owner)) {
            let _ = GlobalFree(Some(memory));
            return Err(format!("剪贴板被占用：{error}"));
        }
        if cancelled.load(Ordering::Acquire) {
            let _ = CloseClipboard();
            let _ = GlobalFree(Some(memory));
            return Err("本次语音输入已取消".into());
        }
        let result = EmptyClipboard().and_then(|_| SetClipboardData(13, Some(HANDLE(memory.0))));
        let _ = CloseClipboard();
        if let Err(error) = result {
            let _ = GlobalFree(Some(memory));
            return Err(format!("剪贴板写入失败：{error}"));
        }
        super::delivery::validate_target(reader, target)?;
        if method == DeliveryMethod::CopyOnly {
            return Ok(());
        }
        let sequence = paste_sequence(method);
        let events: Vec<INPUT> = sequence
            .iter()
            .map(|(key, up)| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(*key),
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
        if cancelled.load(Ordering::Acquire) {
            return Err("本次语音输入已取消，结果已保留在剪贴板".into());
        }
        super::delivery::validate_target(reader, target)?;
        let inserted = SendInput(&events, std::mem::size_of::<INPUT>() as i32);
        if inserted != events.len() as u32 {
            // Release only keys which this sequence may have pressed. Never retry paste.
            if inserted > 0 {
                let releases: Vec<INPUT> = events[..inserted as usize]
                    .iter()
                    .rev()
                    .filter(|event| event.Anonymous.ki.dwFlags != KEYEVENTF_KEYUP)
                    .map(|event| {
                        let mut release = *event;
                        release.Anonymous.ki.dwFlags = KEYEVENTF_KEYUP;
                        release
                    })
                    .collect();
                let _ = SendInput(&releases, std::mem::size_of::<INPUT>() as i32);
            }
            return Err("粘贴未完成，请检查权限；结果已保留在剪贴板".into());
        }
    }
    Ok(())
}

fn paste_sequence(method: DeliveryMethod) -> Vec<(u16, bool)> {
    let keys: &[u16] = match method {
        DeliveryMethod::ShiftInsert => &[0x10, 0x2D],
        DeliveryMethod::CtrlShiftV => &[0x11, 0x10, 0x56],
        DeliveryMethod::CtrlV => &[0x11, 0x56],
        _ => &[],
    };
    keys.iter()
        .map(|k| (*k, false))
        .chain(keys.iter().rev().map(|k| (*k, true)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paste_chords_release_every_pressed_key_in_reverse_order() {
        assert_eq!(
            paste_sequence(DeliveryMethod::CtrlShiftV),
            vec![
                (0x11, false),
                (0x10, false),
                (0x56, false),
                (0x56, true),
                (0x10, true),
                (0x11, true)
            ]
        );
        assert_eq!(
            paste_sequence(DeliveryMethod::ShiftInsert),
            vec![(0x10, false), (0x2D, false), (0x2D, true), (0x10, true)]
        );
        assert!(paste_sequence(DeliveryMethod::CopyOnly).is_empty());
    }
}

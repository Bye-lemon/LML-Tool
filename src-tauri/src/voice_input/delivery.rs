use super::settings::Scene;
use super::{context::ContextReader, session::InputTarget};
use std::sync::atomic::{AtomicBool, Ordering};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE,
};

pub fn validate_text(scene: &Scene, clipboard: bool, text: &str) -> Result<(), String> {
    if text
        .chars()
        .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
    {
        return Err("结果含不支持的控制字符，已保留供核对".into());
    }
    if matches!(scene, Scene::Terminal) && text.contains(['\n', '\r', '\t']) {
        return Err("终端结果包含换行或制表符，已保留供核对，不自动写入".into());
    }
    if !clipboard && text.contains(['\n', '\r', '\t']) {
        return Err("多行或含制表符的结果需要剪贴板写入，已保留供复制".into());
    }
    Ok(())
}

/// Unicode fallback. Never sends Enter as a command or changes window focus.
pub fn validate_target(reader: &ContextReader, target: &InputTarget) -> Result<(), String> {
    if target.password || reader.target()? != *target {
        return Err("输入目标已变化，结果已保留".into());
    }
    reader.validate_position(target)?;
    // SAFETY: `GetAsyncKeyState` is a stateless Win32 query taking only virtual-key scalar codes.
    if unsafe {
        [0x10, 0x11, 0x12, 0x5B, 0x5C]
            .iter()
            .any(|key| GetAsyncKeyState(*key) < 0)
    } {
        return Err("修饰键仍按下，结果已保留".into());
    }
    Ok(())
}

pub fn type_text(
    reader: &ContextReader,
    target: &InputTarget,
    text: &str,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    if cancelled.load(Ordering::Acquire) {
        return Err("本次语音输入已取消".into());
    }
    validate_text(&Scene::Plain, false, text)?;
    if text.is_empty() {
        return Ok(());
    }
    if text.chars().count() > 32_768 {
        return Err("输入文字过长，请复制结果后手动粘贴".into());
    }
    validate_target(reader, target)?;
    let mut events = Vec::with_capacity(text.len() * 2);
    for unit in text.encode_utf16() {
        for flags in [KEYEVENTF_UNICODE, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP] {
            events.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wScan: unit,
                        dwFlags: flags,
                        ..Default::default()
                    },
                },
            });
        }
    }
    validate_target(reader, target)?;
    if cancelled.load(Ordering::Acquire) {
        return Err("本次语音输入已取消".into());
    }
    // SAFETY: `events` is a contiguous initialized slice of `INPUT` structs with matching element size.
    let sent = unsafe { SendInput(&events, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize != events.len() {
        if sent > 0
            // SAFETY: Every element in `events` was constructed with the `ki` union variant active.
            && unsafe { events[sent as usize - 1].Anonymous.ki.dwFlags == KEYEVENTF_UNICODE }
        {
            let mut release = events[sent as usize - 1];
            // SAFETY: `release` was initialized with the `ki` variant active; slice has one valid `INPUT`.
            unsafe {
                release.Anonymous.ki.dwFlags |= KEYEVENTF_KEYUP;
                let _ = SendInput(&[release], std::mem::size_of::<INPUT>() as i32);
            }
        }
        return Err(format!(
            "文本写入未完成（{sent}/{} 个事件），请检查权限；结果已保留，避免重复输入",
            events.len()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn control_characters_never_become_key_actions() {
        assert!(validate_text(&Scene::Plain, false, "正文123").is_ok());
        assert!(validate_text(&Scene::Chat, false, "第一行\n第二行").is_err());
        assert!(validate_text(&Scene::Document, true, "第一行\n第二行").is_ok());
        assert!(validate_text(&Scene::Terminal, true, "echo safe\r\nwhoami").is_err());
        assert!(validate_text(&Scene::Terminal, true, "git\tstatus").is_err());
        assert!(validate_text(&Scene::Plain, true, "正文\0").is_err());
    }
}

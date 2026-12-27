//! Focus snapshot on a COM-initialized worker. Password check precedes text reads.
use super::session::InputTarget;
use std::{
    cell::RefCell,
    hash::{Hash, Hasher},
};
use windows::Win32::{
    System::{
        Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        Ole::{
            SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetElement, SafeArrayGetElemsize,
            SafeArrayGetLBound, SafeArrayGetUBound,
        },
    },
    UI::{
        Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationTextPattern, TextPatternRangeEndpoint_End,
            TextPatternRangeEndpoint_Start, TextUnit_Character, UIA_TextPatternId,
        },
        WindowsAndMessaging::{
            GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
        },
    },
};

pub struct ContextReader {
    automation: IUIAutomation,
    guard: RefCell<Option<(InputTarget, PositionSnapshot)>>,
}

/// Local-only bounded fingerprint. Neither text nor fingerprint enters IPC or diagnostics.
#[derive(Debug, PartialEq, Eq)]
struct PositionSnapshot {
    selections: Vec<(i32, i32, u64)>,
}

impl ContextReader {
    pub fn executable(&self, target: &InputTarget) -> Result<String, String> {
        use windows::{
            core::PWSTR,
            Win32::{
                Foundation::CloseHandle,
                System::Threading::{
                    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                    PROCESS_QUERY_LIMITED_INFORMATION,
                },
            },
        };
        // SAFETY: Opens the target process handle, writes into the sized stack/heap buffer, and closes the handle before returning.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, target.process_id)
                .map_err(|e| e.to_string())?;
            let mut buffer = vec![0u16; 32768];
            let mut length = buffer.len() as u32;
            let result = QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(buffer.as_mut_ptr()),
                &mut length,
            );
            let _ = CloseHandle(process);
            result.map_err(|e| e.to_string())?;
            let path = String::from_utf16_lossy(&buffer[..length as usize]);
            Ok(std::path::Path::new(&path)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default())
        }
    }
    /// Caller must initialize COM on this thread and retain it for this reader.
    pub fn new() -> Result<Self, String> {
        // SAFETY: Caller guarantees COM is initialized on this thread for the lifetime of `ContextReader`.
        let automation = unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }
            .map_err(|e| format!("场景接口初始化失败：{e}"))?;
        Ok(Self {
            automation,
            guard: RefCell::new(None),
        })
    }

    pub fn capture_position(&self, target: &InputTarget) -> Result<bool, String> {
        self.guard.borrow_mut().take();
        let snapshot = self.position(target)?;
        let supported = snapshot.is_some();
        if let Some(snapshot) = snapshot {
            *self.guard.borrow_mut() = Some((target.clone(), snapshot));
        }
        Ok(supported)
    }

    pub fn validate_position(&self, target: &InputTarget) -> Result<(), String> {
        let guard = self.guard.borrow();
        if let Some((expected, snapshot)) = guard.as_ref() {
            if expected != target || self.position(target)?.as_ref() != Some(snapshot) {
                return Err("光标、选区或附近文字已变化，结果已保留，请核对后复制".into());
            }
        }
        Ok(())
    }

    fn position(&self, expected: &InputTarget) -> Result<Option<PositionSnapshot>, String> {
        if expected.password || self.target()? != *expected {
            return Err("输入目标已变化，结果已保留".into());
        }
        if let Some(snapshot) = self.native_edit_position(expected)? {
            return Ok(Some(snapshot));
        }
        // SAFETY: Uses `self.automation` on its owning COM thread; skips password controls before reading text.
        let result = unsafe {
            let element = self
                .automation
                .GetFocusedElement()
                .map_err(|e| e.to_string())?;
            if element
                .CurrentIsPassword()
                .map_err(|e| e.to_string())?
                .as_bool()
            {
                return Err("密码控件不读取输入位置".into());
            }
            let pattern: IUIAutomationTextPattern =
                match element.GetCurrentPatternAs(UIA_TextPatternId) {
                    Ok(pattern) => pattern,
                    Err(_) => return Ok(None),
                };
            (|| -> windows::core::Result<Option<PositionSnapshot>> {
                let ranges = pattern.GetSelection()?;
                let count = ranges.Length()?;
                if !(1..=16).contains(&count) {
                    return Ok(None);
                }
                let mut selections = Vec::new();
                for index in 0..count {
                    let range = ranges.GetElement(index)?;
                    let start = range.Clone()?;
                    start.MoveEndpointByRange(
                        TextPatternRangeEndpoint_End,
                        &range,
                        TextPatternRangeEndpoint_Start,
                    )?;
                    let start_offset = start.MoveEndpointByUnit(
                        TextPatternRangeEndpoint_Start,
                        TextUnit_Character,
                        -65536,
                    )?;
                    let end = range.Clone()?;
                    end.MoveEndpointByRange(
                        TextPatternRangeEndpoint_Start,
                        &range,
                        TextPatternRangeEndpoint_End,
                    )?;
                    let end_offset = end.MoveEndpointByUnit(
                        TextPatternRangeEndpoint_Start,
                        TextUnit_Character,
                        -65536,
                    )?;
                    if start_offset == -65536 || end_offset == -65536 {
                        return Ok(None);
                    }
                    let mut fingerprint = std::collections::hash_map::DefaultHasher::new();
                    for endpoint in [TextPatternRangeEndpoint_Start, TextPatternRangeEndpoint_End] {
                        let nearby = range.Clone()?;
                        nearby.MoveEndpointByRange(
                            TextPatternRangeEndpoint_Start,
                            &range,
                            endpoint,
                        )?;
                        nearby.MoveEndpointByRange(
                            TextPatternRangeEndpoint_End,
                            &range,
                            endpoint,
                        )?;
                        nearby.MoveEndpointByUnit(
                            TextPatternRangeEndpoint_Start,
                            TextUnit_Character,
                            -256,
                        )?;
                        nearby.MoveEndpointByUnit(
                            TextPatternRangeEndpoint_End,
                            TextUnit_Character,
                            256,
                        )?;
                        nearby
                            .GetText(512)?
                            .display()
                            .to_string()
                            .hash(&mut fingerprint);
                    }
                    selections.push((start_offset, end_offset, fingerprint.finish()));
                }
                Ok(Some(PositionSnapshot { selections }))
            })()
            .ok()
            .flatten()
        };
        if self.target()? != *expected {
            return Err("读取输入位置期间焦点已变化".into());
        }
        Ok(result)
    }

    // Classic EDIT providers may omit TextPattern. Read only small non-password controls.
    fn native_edit_position(
        &self,
        expected: &InputTarget,
    ) -> Result<Option<PositionSnapshot>, String> {
        use windows::Win32::{
            Foundation::{HWND, LPARAM, WPARAM},
            UI::WindowsAndMessaging::{
                GetClassNameW, SendMessageTimeoutW, SMTO_ABORTIFHUNG, SMTO_BLOCK, WM_GETTEXT,
                WM_GETTEXTLENGTH,
            },
        };
        let Some(identity) = expected.control.as_ref().filter(|id| id.len() >= 2) else {
            return Ok(None);
        };
        let handle = (identity[0] as u32 as u64) | ((identity[1] as u32 as u64) << 32);
        let hwnd = HWND(handle as usize as *mut _);
        // SAFETY: Verifies window class is `Edit` and sends bounded timeout-guarded Win32 messages into valid local buffers.
        unsafe {
            let mut class = [0u16; 64];
            let length = GetClassNameW(hwnd, &mut class);
            if String::from_utf16_lossy(&class[..length.max(0) as usize]) != "Edit" {
                return Ok(None);
            }
            let send = |message, wparam, lparam| -> Option<usize> {
                let mut result = 0;
                let ok = SendMessageTimeoutW(
                    hwnd,
                    message,
                    WPARAM(wparam),
                    LPARAM(lparam),
                    SMTO_ABORTIFHUNG | SMTO_BLOCK,
                    100,
                    Some(&mut result),
                );
                (ok.0 != 0).then_some(result)
            };
            let Some(length) = send(WM_GETTEXTLENGTH, 0, 0).filter(|length| *length <= 4096) else {
                return Ok(None);
            };
            let Some(selection) = send(0x00B0, 0, 0) else {
                return Ok(None);
            }; // EM_GETSEL
            let mut text = vec![0u16; length + 1];
            let Some(read) = send(WM_GETTEXT, text.len(), text.as_mut_ptr() as isize)
                .filter(|read| *read <= length)
            else {
                return Ok(None);
            };
            let mut fingerprint = std::collections::hash_map::DefaultHasher::new();
            text[..read].hash(&mut fingerprint);
            if self.target()? != *expected {
                return Err("读取输入位置期间焦点已变化".into());
            }
            Ok(Some(PositionSnapshot {
                selections: vec![(
                    (selection & 0xffff) as i32,
                    ((selection >> 16) & 0xffff) as i32,
                    fingerprint.finish(),
                )],
            }))
        }
    }

    pub fn target(&self) -> Result<InputTarget, String> {
        // SAFETY: Queries foreground GUI thread/focus and reads the returned runtime-ID SAFEARRAY with bounds checks before destroying it.
        unsafe {
            let window = GetForegroundWindow();
            if window.0.is_null() {
                return Err("没有可用前台窗口".into());
            }
            let mut process_id = 0;
            let thread = GetWindowThreadProcessId(window, Some(&mut process_id));
            let mut info = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            GetGUIThreadInfo(thread, &mut info).map_err(|e| format!("读取输入焦点失败：{e}"))?;
            let element = self
                .automation
                .GetFocusedElement()
                .map_err(|e| format!("无法检查输入控件：{e}"))?;
            let password = element
                .CurrentIsPassword()
                .map_err(|e| format!("无法检查密码控件：{e}"))?
                .as_bool();
            let focus = info.hwndFocus.0 as usize as u64;
            let array = element
                .GetRuntimeId()
                .map_err(|e| format!("无法识别输入控件：{e}"))?;
            if array.is_null() {
                return Err("输入控件没有稳定标识".into());
            }
            let identity = (|| -> Result<Vec<i32>, String> {
                if SafeArrayGetDim(array) != 1 || SafeArrayGetElemsize(array) != 4 {
                    return Err("输入控件标识格式无效".into());
                }
                let lower = SafeArrayGetLBound(array, 1).map_err(|e| e.to_string())?;
                let upper = SafeArrayGetUBound(array, 1).map_err(|e| e.to_string())?;
                let count = upper as i64 - lower as i64 + 1;
                if !(1..=128).contains(&count) {
                    return Err("输入控件标识长度无效".into());
                }
                let mut result = vec![focus as i32, (focus >> 32) as i32];
                for index in lower..=upper {
                    let mut value: i32 = 0;
                    SafeArrayGetElement(array, &index, (&mut value as *mut i32).cast())
                        .map_err(|e| e.to_string())?;
                    result.push(value);
                }
                Ok(result)
            })();
            let _ = SafeArrayDestroy(array);
            let identity = identity?;
            Ok(InputTarget {
                window: window.0 as isize,
                process_id,
                control: Some(identity),
                password,
            })
        }
    }

    /// Read only the focused control; unavailable text is a normal degradation.
    pub fn text(&self, expected: &InputTarget) -> Result<Option<String>, String> {
        if expected.password {
            return Ok(None);
        }
        if self.target()? != *expected {
            return Err("输入焦点已变化".into());
        }
        // SAFETY: Reads bounded text from the non-password focused UIA element on the owning COM thread.
        unsafe {
            let element = self
                .automation
                .GetFocusedElement()
                .map_err(|e| e.to_string())?;
            if element
                .CurrentIsPassword()
                .map_err(|e| e.to_string())?
                .as_bool()
            {
                return Ok(None);
            }
            let pattern: IUIAutomationTextPattern =
                match element.GetCurrentPatternAs(UIA_TextPatternId) {
                    Ok(pattern) => pattern,
                    Err(_) => return Ok(None),
                };
            let text = pattern.GetSelection().and_then(|ranges| {
                if ranges.Length()? < 1 {
                    return Ok(None);
                }
                let range = ranges.GetElement(0)?;
                range.MoveEndpointByUnit(
                    TextPatternRangeEndpoint_Start,
                    TextUnit_Character,
                    -256,
                )?;
                range.MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Character, 256)?;
                Ok(Some(range.GetText(1024)?))
            });
            let result = text.ok().flatten().map(|text| text.display().to_string());
            if self.target()? != *expected {
                return Err("读取上下文期间焦点已变化".into());
            }
            Ok(result)
        }
    }
}

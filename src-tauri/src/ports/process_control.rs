//! Native process adapter. Unit tests exercise injected ProcessControl fakes only.
use super::dto::PortListenerDto;
use super::kill::{Identity, ProcessControl};
pub(super) struct NativeControl;

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ffi::c_void;
    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
        fn GetProcessTimes(
            handle: Handle,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
        fn QueryFullProcessImageNameW(
            handle: Handle,
            flags: u32,
            name: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn IsProcessCritical(handle: Handle, critical: *mut i32) -> i32;
        fn TerminateProcess(handle: Handle, code: u32) -> i32;
        fn WaitForSingleObject(handle: Handle, milliseconds: u32) -> u32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(Handle, isize) -> i32,
            param: isize,
        ) -> i32;
        fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
        fn PostMessageW(window: Handle, message: u32, wparam: usize, lparam: isize) -> i32;
    }
    pub(in crate::ports) struct ProcessHandle(Handle);
    impl Drop for ProcessHandle {
        fn drop(&mut self) {
            // SAFETY: `self.0` is an owned process handle closed exactly once on drop.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
    fn error(label: &str) -> String {
        format!("{label}：{}", std::io::Error::last_os_error())
    }
    struct Closing {
        pid: u32,
        process: Handle,
        sent: usize,
    }
    unsafe extern "system" fn close_window(window: Handle, param: isize) -> i32 {
        let ctx = &mut *(param as *mut Closing);
        // Keep the validated process object alive and require it to remain running.
        if WaitForSingleObject(ctx.process, 0) != 258 {
            return 0;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        if pid == ctx.pid && WaitForSingleObject(ctx.process, 0) == 258 {
            // WM_CLOSE is a best-effort window request, not handle-based termination.
            let mut current_owner = 0;
            GetWindowThreadProcessId(window, &mut current_owner);
            if current_owner == ctx.pid && PostMessageW(window, 0x0010, 0, 0) != 0 {
                ctx.sent += 1;
            }
        }
        1
    }
    impl ProcessControl for NativeControl {
        type Handle = ProcessHandle;
        fn open(&mut self, pid: u32, force: bool) -> Result<ProcessHandle, String> {
            let handle =
                // SAFETY: `OpenProcess` takes scalar flags/PID and non-null handles are wrapped in an owning guard.
                unsafe { OpenProcess(0x1000 | 0x00100000 | if force { 1 } else { 0 }, 0, pid) };
            if handle.is_null() {
                Err(error("无法打开进程，操作已阻止"))
            } else {
                Ok(ProcessHandle(handle))
            }
        }
        fn identity(&mut self, handle: &ProcessHandle) -> Result<Identity, String> {
            let mut creation = FileTime::default();
            let mut exit = FileTime::default();
            let mut kernel = FileTime::default();
            let mut user = FileTime::default();
            let mut name = vec![0u16; 32768];
            let mut len = name.len() as u32;
            let mut critical = 0;
            // SAFETY: `handle.0` is a valid open process handle; output buffers match the declared sizes.
            unsafe {
                if WaitForSingleObject(handle.0, 0) != 258 {
                    return Err("进程已退出或状态不可读取".into());
                }
                if GetProcessTimes(handle.0, &mut creation, &mut exit, &mut kernel, &mut user) == 0
                    || QueryFullProcessImageNameW(handle.0, 0, name.as_mut_ptr(), &mut len) == 0
                    || IsProcessCritical(handle.0, &mut critical) == 0
                {
                    return Err(error("无法验证进程身份"));
                }
            }
            Ok(Identity {
                started: ((creation.high as u64) << 32) | creation.low as u64,
                path: String::from_utf16_lossy(&name[..len as usize]),
                critical: critical != 0,
            })
        }
        fn listeners(&mut self) -> Result<Vec<PortListenerDto>, String> {
            super::super::scan::list_listeners()
        }
        fn end(&mut self, handle: &ProcessHandle, pid: u32, force: bool) -> Result<(), String> {
            // SAFETY: `handle.0` is a valid open process handle; `closing` outlives the synchronous `EnumWindows` call.
            unsafe {
                if force {
                    if TerminateProcess(handle.0, 1) == 0 {
                        return Err(error("结束进程失败"));
                    }
                } else {
                    let mut closing = Closing {
                        pid,
                        process: handle.0,
                        sent: 0,
                    };
                    EnumWindows(close_window, &mut closing as *mut Closing as isize);
                    if closing.sent == 0 {
                        return Err(
                            "该进程没有可关闭窗口；请先在所属终端停止，或重新预览并选择强制结束"
                                .into(),
                        );
                    }
                }
                if WaitForSingleObject(handle.0, 3000) != 0 {
                    return Err("已发送退出请求，但尚未确认退出；请刷新状态，勿重复提交".into());
                }
            }
            Ok(())
        }
    }
}

#[cfg(not(windows))]
impl ProcessControl for NativeControl {
    type Handle = ();
    fn open(&mut self, _: u32, _: bool) -> Result<(), String> {
        Err("仅支持 Windows".into())
    }
    fn identity(&mut self, _: &()) -> Result<Identity, String> {
        Err("仅支持 Windows".into())
    }
    fn listeners(&mut self) -> Result<Vec<PortListenerDto>, String> {
        Err("仅支持 Windows".into())
    }
    fn end(&mut self, _: &(), _: u32, _: bool) -> Result<(), String> {
        Err("仅支持 Windows".into())
    }
}

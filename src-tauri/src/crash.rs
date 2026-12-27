//! Local crash evidence: a readable Rust panic log plus a Windows minidump for
//! fatal unhandled exceptions. Nothing is uploaded; the directory stays under
//! the user configuration path.

use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::OnceLock;

static CRASH_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn crash_dir() -> PathBuf {
    CRASH_DIR
        .get()
        .cloned()
        .unwrap_or_else(|| crate::paths::config_dir().join("crashes"))
}

#[tauri::command]
pub fn crash_report_dir() -> String {
    crash_dir().to_string_lossy().into_owned()
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

fn write_report(kind: &str, text: &str) {
    let dir = crash_dir();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join(format!("{kind}-{}.txt", stamp()));
    if let Ok(mut file) = File::create(path) {
        let _ = file.write_all(text.as_bytes());
        let _ = file.flush();
    }
}

pub fn install() {
    let dir = crate::paths::config_dir().join("crashes");
    let _ = fs::create_dir_all(&dir);
    let _ = CRASH_DIR.set(dir);

    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|value| format!("{}:{}:{}", value.file(), value.line(), value.column()))
            .unwrap_or_else(|| "unknown location".into());
        let text = format!(
            "lml-tool panic\ntime: {}\nlocation: {location}\npayload: {}\n\nbacktrace:\n{}\n",
            chrono::Local::now().to_rfc3339(),
            info.payload()
                .downcast_ref::<&str>()
                .copied()
                .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
                .unwrap_or("non-string panic payload"),
            std::backtrace::Backtrace::force_capture(),
        );
        write_report("panic", &text);
        previous(info);
    }));

    #[cfg(windows)]
    // SAFETY: `unhandled_exception_filter` is a valid extern "system" callback with static lifetime.
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::SetUnhandledExceptionFilter;
        let _ = SetUnhandledExceptionFilter(Some(unhandled_exception_filter));
    }
}

#[cfg(windows)]
unsafe extern "system" fn unhandled_exception_filter(
    exception: *const windows::Win32::System::Diagnostics::Debug::EXCEPTION_POINTERS,
) -> i32 {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Diagnostics::Debug::{
        MiniDumpWithDataSegs, MiniDumpWithHandleData, MiniDumpWithThreadInfo, MiniDumpWriteDump,
        EXCEPTION_CONTINUE_SEARCH, MINIDUMP_EXCEPTION_INFORMATION, MINIDUMP_TYPE,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId,
    };

    let dir = crash_dir();
    let _ = fs::create_dir_all(&dir);
    if let Ok(file) = File::create(dir.join(format!("fatal-{}.dmp", stamp()))) {
        let info = MINIDUMP_EXCEPTION_INFORMATION {
            ThreadId: GetCurrentThreadId(),
            ExceptionPointers: exception as *mut _,
            ClientPointers: false.into(),
        };
        let kind = MINIDUMP_TYPE(
            MiniDumpWithDataSegs.0 | MiniDumpWithHandleData.0 | MiniDumpWithThreadInfo.0,
        );
        let _ = MiniDumpWriteDump(
            GetCurrentProcess(),
            GetCurrentProcessId(),
            HANDLE(file.as_raw_handle() as _),
            kind,
            Some(&info),
            None,
            None,
        );
    }
    write_report(
        "fatal",
        &format!(
            "lml-tool fatal exception\ntime: {}\nA minidump was written beside this file when available.\n",
            chrono::Local::now().to_rfc3339()
        ),
    );
    EXCEPTION_CONTINUE_SEARCH
}

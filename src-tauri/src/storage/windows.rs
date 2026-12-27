//! Small Windows filesystem primitives. Junctions keep legacy paths usable by
//! Rust, SQLite, the CLI, and ordinary file APIs without resolving .lnk files.
use std::{fs::File, path::Path};

#[cfg(windows)]
pub fn junction(link: &Path, target: &Path) -> Result<(), String> {
    use std::{
        ffi::c_void,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    };
    #[link(name = "kernel32")]
    extern "system" {
        fn DeviceIoControl(
            handle: *mut c_void,
            code: u32,
            input: *const c_void,
            input_size: u32,
            output: *mut c_void,
            output_size: u32,
            returned: *mut u32,
            overlapped: *mut c_void,
        ) -> i32;
    }
    let target = target.canonicalize().map_err(|e| e.to_string())?;
    let text = target.to_string_lossy();
    let print = text.strip_prefix(r"\\?\").unwrap_or(&text);
    if print.as_bytes().get(1) != Some(&b':') || print.contains('\0') {
        return Err("目录联接只支持本机磁盘路径".into());
    }
    let substitute: Vec<u16> = format!(r"\??\{print}").encode_utf16().collect();
    let printed: Vec<u16> = print.encode_utf16().collect();
    let data_len = 8 + (substitute.len() + printed.len() + 2) * 2;
    if data_len + 8 > 16 * 1024 {
        return Err("目录联接路径过长".into());
    }
    let mut buffer = Vec::with_capacity(data_len + 8);
    buffer.extend_from_slice(&0xA0000003u32.to_le_bytes()); // IO_REPARSE_TAG_MOUNT_POINT
    for value in [
        data_len as u16,
        0,
        0,
        (substitute.len() * 2) as u16,
        ((substitute.len() + 1) * 2) as u16,
        (printed.len() * 2) as u16,
    ] {
        buffer.extend_from_slice(&value.to_le_bytes());
    }
    for value in substitute.into_iter().chain([0]).chain(printed).chain([0]) {
        buffer.extend_from_slice(&value.to_le_bytes());
    }
    std::fs::create_dir(link).map_err(|e| format!("无法创建兼容目录：{e}"))?;
    let result = (|| {
        let file = std::fs::OpenOptions::new()
            .write(true)
            .custom_flags(0x00200000 | 0x02000000) // OPEN_REPARSE_POINT | BACKUP_SEMANTICS
            .open(link)
            .map_err(|e| e.to_string())?;
        let mut returned = 0;
        // SAFETY: live directory handle; the buffer contains a bounded, complete
        // REPARSE_DATA_BUFFER MountPoint record. All pointer lifetimes cover the call.
        if unsafe {
            DeviceIoControl(
                file.as_raw_handle(),
                0x000900A4,
                buffer.as_ptr().cast(),
                buffer.len() as u32,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            )
        } == 0
        {
            return Err(format!(
                "创建目录联接失败：{}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir(link);
    }
    result
}

#[cfg(not(windows))]
pub fn junction(_link: &Path, _target: &Path) -> Result<(), String> {
    Err("存储迁移仅支持 Windows".into())
}

pub fn lock_file(path: &Path, exclusive: bool) -> Result<File, String> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(if exclusive { 0 } else { 3 });
    }
    #[cfg(not(windows))]
    let _ = exclusive;
    options
        .open(path)
        .map_err(|e| {
            format!(
                "无法占用存储锁（{}）：{e}\n若为「拒绝访问」，多半是安全软件拦截了它对用户目录的写入，或当前账户没有该目录的权限；若为「另一个程序正在使用」，请先退出其它 lml-tool 实例。",
                path.display()
            )
        })
}

#[cfg(windows)]
pub fn available_bytes(path: &Path) -> Result<u64, String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            path: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut available = 0;
    // SAFETY: null-terminated path and a live output pointer, unused outputs are null.
    if unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(format!(
            "无法读取目标磁盘剩余空间：{}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(available)
}

#[cfg(not(windows))]
pub fn available_bytes(_path: &Path) -> Result<u64, String> {
    Err("仅支持 Windows".into())
}

pub fn show_startup_error(message: &str) {
    crate::logging::error("storage", message);
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                window: *mut std::ffi::c_void,
                text: *const u16,
                title: *const u16,
                kind: u32,
            ) -> i32;
        }
        let text: Vec<u16> = message.encode_utf16().chain([0]).collect();
        let title: Vec<u16> = "lml-tool 存储".encode_utf16().chain([0]).collect();
        // SAFETY: both strings are terminated and remain live; no owner window exists yet.
        unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10);
        }
    }
}

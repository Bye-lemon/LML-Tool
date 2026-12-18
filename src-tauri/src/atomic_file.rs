//! Publish a complete same-directory temporary file; failures preserve the destination.
use std::{
    fs::{File, OpenOptions},
    io::Write,
    path::Path,
};

pub(crate) fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    write_with(path, |file| file.write_all(bytes))
}
fn write_with(
    path: &Path,
    content: impl FnOnce(&mut File) -> std::io::Result<()>,
) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let temp = parent.join(format!(".lml-{:032x}.tmp", rand::random::<u128>()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    struct Pending(std::path::PathBuf);
    impl Drop for Pending {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _pending = Pending(temp.clone());
    content(&mut file)
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("写入临时文件失败，原文件未替换：{e}"))?;
    drop(file);
    publish(&temp, path).map_err(|e| format!("文件替换失败，原文件未替换：{e}"))
}
#[cfg(windows)]
fn publish(temp: &Path, target: &Path) -> Result<(), windows::core::Error> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{
            MoveFileExW, ReplaceFileW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
            REPLACE_FILE_FLAGS,
        },
    };
    let from: Vec<_> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<_> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: both buffers are NUL-terminated and stay alive for the call. Files share a volume.
    unsafe {
        if target.exists() {
            let replaced = ReplaceFileW(
                PCWSTR(to.as_ptr()),
                PCWSTR(from.as_ptr()),
                PCWSTR::null(),
                REPLACE_FILE_FLAGS(0),
                None,
                None,
            );
            // 某些受管目录会拒绝 ReplaceFileW（ERROR_ACCESS_DENIED），
            // 但 MoveFileExW 的同卷替换仍可用；失败时不会截断目标文件。
            if replaced.is_ok() {
                return Ok(());
            }
            MoveFileExW(
                PCWSTR(from.as_ptr()),
                PCWSTR(to.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        } else {
            MoveFileExW(
                PCWSTR(from.as_ptr()),
                PCWSTR(to.as_ptr()),
                MOVEFILE_WRITE_THROUGH,
            )
        }
    }
}
#[cfg(not(windows))]
fn publish(temp: &Path, target: &Path) -> std::io::Result<()> {
    std::fs::rename(temp, target)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn new_replace_and_failed_partial_write_preserve_previous_bytes() {
        let root = std::env::temp_dir().join(format!("lml-atomic-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("保存.bin");
        write(&path, b"original").unwrap();
        assert!(write_with(&path, |file| {
            file.write_all(b"partial")?;
            Err(std::io::Error::other("injected failure"))
        })
        .is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        write(&path, b"complete").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"complete");
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn locked_destination_is_not_truncated() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = std::env::temp_dir().join(format!("lml-locked-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("file");
        write(&path, b"original").unwrap();
        let lock = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        assert!(write(&path, b"replacement").is_err());
        drop(lock);
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}

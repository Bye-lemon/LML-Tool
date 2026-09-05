use crate::code_stats::{scan, ScanOptions, ScanReport};
use std::sync::atomic::{AtomicBool, Ordering};

static SCANNING: AtomicBool = AtomicBool::new(false);
struct ScanGuard;
impl Drop for ScanGuard {
    fn drop(&mut self) {
        SCANNING.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn scan_code_stats(options: ScanOptions) -> Result<ScanReport, String> {
    if SCANNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("已有代码量统计正在运行，请等待完成后重试".into());
    }
    let guard = ScanGuard;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        scan(options)
    })
    .await
    .map_err(|e| format!("代码统计任务失败：{e}"))?
}

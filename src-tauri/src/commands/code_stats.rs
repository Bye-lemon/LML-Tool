use crate::code_stats::{scan_with_control, ScanControl, ScanOptions, ScanProgress, ScanReport};
use crate::task_manager::{manager, task_cancel, TaskError, TaskKind};
use std::sync::{Arc, Mutex};

struct ActiveScan {
    id: String,
    control: Arc<ScanControl>,
    task_id: Option<u64>,
}
#[derive(Default)]
struct ScanRegistry(Mutex<Option<ActiveScan>>);
static SCANS: ScanRegistry = ScanRegistry(Mutex::new(None));

struct ScanGuard<'a> {
    registry: &'a ScanRegistry,
    id: String,
    control: Arc<ScanControl>,
}
impl Drop for ScanGuard<'_> {
    fn drop(&mut self) {
        let mut active = self.registry.0.lock().unwrap_or_else(|e| e.into_inner());
        if active.as_ref().is_some_and(|scan| scan.id == self.id) {
            *active = None;
        }
    }
}
impl ScanRegistry {
    fn begin(&self, id: String) -> Result<ScanGuard<'_>, TaskError> {
        if id.is_empty()
            || id.len() > 128
            || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return Err(TaskError::invalid_input("统计任务标识无效"));
        }
        let mut active = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_some() {
            return Err(TaskError::busy(
                "已有代码量统计正在运行，请等待完成或取消后重试",
            ));
        }
        let control = Arc::new(ScanControl::default());
        *active = Some(ActiveScan {
            id: id.clone(),
            control: Arc::clone(&control),
            task_id: None,
        });
        Ok(ScanGuard {
            registry: self,
            id,
            control,
        })
    }
    fn progress(&self, id: &str) -> Option<ScanProgress> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .filter(|scan| scan.id == id)
            .map(|scan| scan.control.progress())
    }
    fn cancel(&self, id: &str) -> bool {
        let active = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(scan) = active.as_ref().filter(|scan| scan.id == id) {
            scan.control.cancel();
            let task_id = scan.task_id;
            drop(active);
            if let Some(task_id) = task_id {
                let _ = task_cancel(task_id);
            }
            true
        } else {
            false
        }
    }
    fn link_task(&self, id: &str, task_id: u64) {
        let mut active = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(scan) = active.as_mut().filter(|scan| scan.id == id) {
            scan.task_id = Some(task_id);
        }
    }
}

#[tauri::command]
pub async fn scan_code_stats(
    options: ScanOptions,
    job_id: Option<String>,
) -> Result<ScanReport, TaskError> {
    let id = job_id.unwrap_or_else(|| format!("{:032x}", rand::random::<u128>()));
    crate::code_stats::validate_options(&options).map_err(TaskError::invalid_input)?;
    let guard = SCANS.begin(id.clone())?;
    let task = manager()?.submit_with_cancellation(
        TaskKind::CodeStats,
        guard.control.cancellation_flag(),
        move |context| {
            let guard = guard;
            context.checkpoint()?;
            // Existing ScanControl handles file-boundary cancellation; par_bridge
            // now shares the task manager's bounded Rayon pool.
            scan_with_control(options, &guard.control).map_err(TaskError::failed)
        },
    )?;
    SCANS.link_task(&id, task.id);
    task.result().await
}

#[tauri::command]
pub fn get_code_stats_progress(job_id: String) -> Option<ScanProgress> {
    SCANS.progress(&job_id)
}

#[tauri::command]
pub fn cancel_code_stats(job_id: String) -> bool {
    SCANS.cancel(&job_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_overlap_and_scopes_cancel_to_matching_job() {
        let registry = ScanRegistry::default();
        let first = registry.begin("first".into()).unwrap();
        assert!(registry.begin("second".into()).is_err());
        assert!(!registry.cancel("second"));
        assert!(!registry.progress("first").unwrap().cancel_requested);
        assert!(registry.cancel("first"));
        assert!(registry.progress("first").unwrap().cancel_requested);
        drop(first);
        assert!(registry.progress("first").is_none());
        assert!(registry.begin("second".into()).is_ok());
    }
    #[test]
    fn guard_releases_registry_on_failure_or_panic() {
        let registry = ScanRegistry::default();
        let _ = std::panic::catch_unwind(|| {
            let _guard = registry.begin("failed".into()).unwrap();
            panic!("injected worker failure");
        });
        assert!(registry.begin("retry".into()).is_ok());
    }
}

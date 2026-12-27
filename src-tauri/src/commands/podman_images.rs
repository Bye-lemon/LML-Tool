//! Direct public Registry downloads. No native container client or service dependency.
use crate::error::AppError;
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{ipc::Channel, State};
use tauri_plugin_dialog::DialogExt;

#[path = "registry_images.rs"]
mod registry_images;

type ActiveJob = Option<(String, Arc<AtomicBool>)>;

#[derive(Default)]
pub struct PodmanActiveJob(Arc<Mutex<ActiveJob>>);

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodmanOutput {
    pub digest: Option<String>,
    pub phase: Option<String>,
    pub stream: String,
    pub text: String,
    pub completed_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodmanResult {
    pub exit_code: Option<i32>,
    pub cancelled: bool,
    pub error: Option<String>,
    pub path: Option<String>,
}
fn reserve(active: &Mutex<ActiveJob>, id: &str) -> Result<Arc<AtomicBool>, AppError> {
    if id.is_empty() || id.len() > 128 {
        return Err(AppError::InvalidInput("无效任务 ID".into()));
    }
    let mut job = active
        .lock()
        .map_err(|_| AppError::Internal("任务锁失败".into()))?;
    if job.is_some() {
        return Err(AppError::Conflict("已有镜像下载任务运行中".into()));
    }
    let flag = Arc::new(AtomicBool::new(false));
    *job = Some((id.into(), flag.clone()));
    Ok(flag)
}
struct Release {
    active: std::sync::Arc<Mutex<ActiveJob>>,
}
impl Drop for Release {
    fn drop(&mut self) {
        if let Ok(mut job) = self.active.lock() {
            *job = None;
        }
    }
}
#[tauri::command]
pub fn cancel_podman_operation(
    state: State<'_, PodmanActiveJob>,
    id: String,
) -> Result<bool, AppError> {
    let job = state
        .0
        .lock()
        .map_err(|_| AppError::Internal("任务锁失败".into()))?;
    if let Some((_, cancel)) = job.as_ref().filter(|(current, _)| current == &id) {
        cancel.store(true, Ordering::Release);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub async fn download_registry_image(
    app: tauri::AppHandle,
    state: State<'_, PodmanActiveJob>,
    id: String,
    image: String,
    platform: String,
    output: Channel<PodmanOutput>,
) -> Result<Option<PodmanResult>, AppError> {
    let reference = registry_images::parse_reference(&image).map_err(AppError::InvalidInput)?;
    let cancel = reserve(&state.0, &id)?;
    let release = Release {
        active: state.0.clone(),
    };
    // 先登记再弹对话框：挑路径的这段时间面板上也看得见这一行。取消钩子等路径
    // 定了再挂，所以等待期间不给按钮；放弃选择时句柄一丢，行自动撤掉。
    let activity = Arc::new(crate::activity::begin_transfer("容器镜像下载", None));
    activity.detail("等待选择保存位置");
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name("image-oci.tar")
        .add_filter("OCI 镜像归档", &["tar"])
        .save_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(file) = rx
        .await
        .map_err(|_| AppError::Internal("保存对话框失败".into()))?
    else {
        return Ok(None);
    };
    let target = file
        .into_path()
        .map_err(|_| AppError::InvalidInput("仅支持本地文件路径".into()))?;
    // The activity row mirrors the same flag `cancel_podman_operation` sets.
    let flag = cancel.clone();
    let hook: Arc<dyn Fn() + Send + Sync> = Arc::new(move || flag.store(true, Ordering::Release));
    activity.arm(Some(hook));
    activity.detail(format!("{image} · {platform}"));
    let report = activity.clone();
    let verdict = cancel.clone();
    let joined = crate::blocking::run(move || {
        let _release = release;
        // File writes stay on a blocking worker; HTTP remains asynchronous/cancellable.
        let result = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                Duration::from_secs(7200),
                registry_images::download(
                    reference,
                    &platform,
                    target,
                    cancel.clone(),
                    output,
                    Some(report.as_ref()),
                ),
            )
            .await
            .map_err(|_| "镜像下载超过 2 小时限制，未发布归档".to_owned())?
        });
        Some(match result {
            Ok(path) => PodmanResult {
                exit_code: None,
                cancelled: false,
                error: None,
                path: Some(path),
            },
            Err(error) => PodmanResult {
                exit_code: None,
                cancelled: cancel.load(Ordering::Acquire),
                error: Some(error),
                path: None,
            },
        })
    })
    .await
    .map_err(AppError::Internal);
    let outcome = joined;
    if let Ok(activity) = Arc::try_unwrap(activity) {
        activity.finish(match &outcome {
            Ok(_) => Ok(()),
            Err(_) if verdict.load(Ordering::Acquire) => {
                Err(crate::task_manager::TaskError::cancelled())
            }
            Err(error) => Err(error.clone().into_task_error()),
        });
    }
    outcome
}

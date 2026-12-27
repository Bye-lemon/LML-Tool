//! Confirmed deletion is scoped to one task. Staging allows rollback before the
//! manifest commit; a small journal finishes cleanup/rollback after a restart.
use super::{valid_id, validate_manifest, with_queue, write_json, Queue, Task};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct DeleteFile {
    pub path: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct ImageDeletePlan {
    pub id: String,
    pub result_path: Option<String>,
    pub remove_history: bool,
    pub image_count: usize,
    pub files: Vec<DeleteFile>,
    pub revision: String,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct ImageDeleteOutcome {
    pub task: Option<Task>,
    pub warning: Option<String>,
}

fn regular_metadata(path: &Path, directory: bool) -> Result<Option<std::fs::Metadata>, String> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("删除路径不能包含重解析点".into());
        }
    }
    if metadata.file_type().is_symlink()
        || (directory && !metadata.is_dir())
        || (!directory && !metadata.is_file())
    {
        return Err("删除路径包含异常文件类型".into());
    }
    Ok(Some(metadata))
}

fn root(directory: &Path) -> Result<PathBuf, String> {
    regular_metadata(directory, true)?.ok_or("历史目录不存在")?;
    directory.canonicalize().map_err(|error| error.to_string())
}

fn owned_path(root: &Path, id: &str, path: &Path) -> Result<(), String> {
    let task_dir = root.join(id);
    let manifest = root.join(format!("{id}.json"));
    // Lexical checks come before any filesystem mutation; only flat task files
    // and this task's manifest are ever eligible. Never follow manifest paths.
    if path != manifest && path.parent() != Some(task_dir.as_path()) {
        return Err("删除路径不属于该历史任务".into());
    }
    if path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("删除路径不能包含父目录跳转".into());
    }
    regular_metadata(&task_dir, true)?;
    regular_metadata(path, false)?;
    Ok(())
}

fn plan(q: &Queue, id: &str, result_path: Option<String>) -> Result<ImageDeletePlan, String> {
    valid_id(id)?;
    let task = q
        .tasks
        .iter()
        .find(|task| task.id == id)
        .ok_or("历史不存在")?;
    if matches!(
        task.state,
        super::ImageGenTaskState::Queued | super::ImageGenTaskState::Running
    ) {
        return Err("请先取消排队或等待任务结束，再删除历史".into());
    }
    if let Some(path) = &result_path {
        if !task.results.iter().any(|result| &result.path == path) {
            return Err("该结果已删除或不属于此历史".into());
        }
    }
    let root = root(&q.directory)?;
    let task_dir = root.join(id);
    regular_metadata(&task_dir, true)?;
    let remove_history = result_path.is_none() || task.results.len() == 1;
    let mut files = Vec::new();
    let mut add = |path: PathBuf| -> Result<(), String> {
        owned_path(&root, id, &path)?;
        if let Some(metadata) = regular_metadata(&path, false)? {
            files.push(DeleteFile {
                path: path.to_string_lossy().into_owned(),
                bytes: metadata.len(),
            });
        }
        Ok(())
    };
    if remove_history {
        if task_dir.exists() {
            for entry in std::fs::read_dir(&task_dir).map_err(|error| error.to_string())? {
                add(entry.map_err(|error| error.to_string())?.path())?;
            }
        }
    } else if let Some(path) = &result_path {
        // Resolve only the parent, so an already-missing image can be removed
        // from history without following a result-file symlink.
        let path = Path::new(path);
        let parent = path
            .parent()
            .ok_or("结果路径无效")?
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if parent != task_dir {
            return Err("结果路径不属于该历史任务".into());
        }
        add(parent.join(path.file_name().ok_or("结果路径无效")?))?;
    }
    files.sort_by(|left, right| left.path.cmp(&right.path));
    // Move the manifest LAST: its atomic rename commits whole-task deletion.
    if remove_history {
        let manifest = root.join(format!("{id}.json"));
        owned_path(&root, id, &manifest)?;
        let metadata = regular_metadata(&manifest, false)?.ok_or("历史记录文件不存在")?;
        files.push(DeleteFile {
            path: manifest.to_string_lossy().into_owned(),
            bytes: metadata.len(),
        });
    }
    Ok(ImageDeletePlan {
        id: id.into(),
        result_path,
        remove_history,
        image_count: if remove_history {
            task.results.len()
        } else {
            1
        },
        files,
        revision: format!(
            "{:x}",
            crate::hash::hexd(Sha256::digest(
                serde_json::to_vec(task).map_err(|error| error.to_string())?
            ))
        ),
    })
}

fn staging(root: &Path, id: &str) -> (PathBuf, PathBuf) {
    (
        root.join(format!(".delete-{id}")),
        root.join(format!(".delete-{id}.journal")),
    )
}

fn staged_path(stage: &Path, root: &Path, original: &Path) -> Result<PathBuf, String> {
    if original.parent() == Some(root) {
        Ok(stage.join("manifest.json"))
    } else {
        let name = original
            .file_name()
            .ok_or("删除文件名无效")?
            .to_str()
            .ok_or("删除文件名无效")?;
        Ok(stage.join(format!("data-{name}")))
    }
}

fn finish(root: &Path, plan: &ImageDeletePlan) -> Result<(), String> {
    valid_id(&plan.id)?;
    let (stage, journal) = staging(root, &plan.id);
    regular_metadata(&stage, true)?;
    let manifest = root.join(format!("{}.json", plan.id));
    owned_path(root, &plan.id, &manifest)?;
    let committed = if plan.remove_history {
        !manifest.exists()
    } else {
        let task: Task =
            serde_json::from_slice(&std::fs::read(&manifest).map_err(|error| error.to_string())?)
                .map_err(|error| error.to_string())?;
        validate_manifest(&task)?;
        !task
            .results
            .iter()
            .any(|result| Some(&result.path) == plan.result_path.as_ref())
    };
    for file in &plan.files {
        let original = Path::new(&file.path);
        owned_path(root, &plan.id, original)?;
        let staged = staged_path(&stage, root, original)?;
        if regular_metadata(&staged, false)?.is_none() {
            continue;
        }
        if committed {
            std::fs::remove_file(&staged).map_err(|error| error.to_string())?;
        } else {
            if original.exists() {
                return Err("删除回滚时发现同名文件，已停止以避免覆盖".into());
            }
            std::fs::rename(&staged, original).map_err(|error| error.to_string())?;
        }
    }
    if stage.exists() {
        std::fs::remove_dir(&stage).map_err(|error| error.to_string())?;
    }
    if committed && plan.remove_history {
        let task_dir = root.join(&plan.id);
        if task_dir.exists() {
            std::fs::remove_dir(&task_dir).map_err(|error| error.to_string())?;
        }
    }
    std::fs::remove_file(&journal).map_err(|error| error.to_string())
}

pub(super) fn recover(directory: &Path) -> Result<(), String> {
    let root = root(directory)?;
    for entry in std::fs::read_dir(&root).map_err(|error| error.to_string())? {
        let path = entry.map_err(|error| error.to_string())?.path();
        if path.extension().and_then(|value| value.to_str()) != Some("journal") {
            continue;
        }
        let metadata = regular_metadata(&path, false)?.ok_or("删除日志不存在")?;
        if metadata.len() > 2 * 1024 * 1024 {
            return Err("删除日志超过读取上限".into());
        }
        let plan: ImageDeletePlan =
            serde_json::from_slice(&std::fs::read(&path).map_err(|error| error.to_string())?)
                .map_err(|_| "删除日志损坏".to_string())?;
        if staging(&root, &plan.id).1 != path {
            return Err("删除日志与任务不匹配".into());
        }
        finish(&root, &plan)?;
    }
    Ok(())
}

fn delete(q: &mut Queue, expected: ImageDeletePlan) -> Result<ImageDeleteOutcome, String> {
    let current = plan(q, &expected.id, expected.result_path.clone())?;
    if current != expected {
        return Err("历史或文件已变化，请重新确认删除范围".into());
    }
    let root = root(&q.directory)?;
    let (stage, journal) = staging(&root, &expected.id);
    if stage.exists() || journal.exists() {
        return Err("该任务有待完成的文件清理，请重启后重试".into());
    }
    let mut next = q
        .tasks
        .iter()
        .find(|task| task.id == expected.id)
        .cloned()
        .ok_or("历史不存在")?;
    let removed_paths: Vec<String> = next
        .results
        .iter()
        .filter(|result| {
            expected.remove_history || Some(&result.path) == expected.result_path.as_ref()
        })
        .map(|result| result.path.clone())
        .collect();
    next.results
        .retain(|result| Some(&result.path) != expected.result_path.as_ref());
    write_json(&journal, &expected)?;
    let transaction = (|| -> Result<(), String> {
        std::fs::create_dir(&stage).map_err(|error| error.to_string())?;
        for file in &expected.files {
            let original = Path::new(&file.path);
            owned_path(&root, &expected.id, original)?;
            std::fs::rename(original, staged_path(&stage, &root, original)?)
                .map_err(|error| error.to_string())?;
        }
        if expected.remove_history {
            q.tasks.retain(|task| task.id != expected.id);
        } else {
            q.update(next.clone())?;
        }
        Ok(())
    })();
    if let Err(error) = transaction {
        return match finish(&root, &expected) {
            Ok(()) => Err(format!("删除未完成，历史已保留：{error}")),
            Err(rollback) => Err(format!(
                "删除未完成：{error}；请重启应用恢复文件：{rollback}"
            )),
        };
    }
    let cleanup = finish(&root, &expected);
    let gallery_cleanup = super::gallery::forget(&q.directory, &removed_paths);
    let warning = cleanup.and(gallery_cleanup).err().map(|error| {
        format!("历史已更新，部分本地文件尚未清理；关闭占用文件的程序后重启应用：{error}")
    });
    Ok(ImageDeleteOutcome {
        task: if expected.remove_history {
            None
        } else {
            Some(next)
        },
        warning,
    })
}

#[tauri::command]
pub async fn plan_image_gen_deletion(
    id: String,
    result_path: Option<String>,
) -> Result<ImageDeletePlan, crate::error::AppError> {
    plan_image_gen_deletion_cmd_inner(id, result_path)
        .await
        .map_err(crate::error::AppError::Conflict)
}
async fn plan_image_gen_deletion_cmd_inner(
    id: String,
    result_path: Option<String>,
) -> Result<ImageDeletePlan, String> {
    crate::blocking::run(move || with_queue(|queue| plan(queue, &id, result_path))).await?
}

#[tauri::command]
pub async fn delete_image_gen_history(
    expected: ImageDeletePlan,
) -> Result<ImageDeleteOutcome, crate::error::AppError> {
    delete_image_gen_history_cmd_inner(expected)
        .await
        .map_err(crate::error::AppError::Conflict)
}
async fn delete_image_gen_history_cmd_inner(
    expected: ImageDeletePlan,
) -> Result<ImageDeleteOutcome, String> {
    crate::blocking::run(move || with_queue(|queue| delete(queue, expected))).await?
}

#[cfg(test)]
mod tests {
    use super::super::{Request, ResultFile};
    use super::*;
    use crate::image_gen::ImageGenRequest;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "lml-image-delete-{}-{}-{}",
                std::process::id(),
                super::super::now(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn queue(&self) -> Queue {
            let mut q = Queue::load(self.0.clone()).unwrap();
            let dir = self.0.join("task-0001");
            std::fs::create_dir(&dir).unwrap();
            std::fs::write(dir.join("input-0.png"), b"input").unwrap();
            let results = (0..2)
                .map(|i| {
                    let path = dir.join(format!("{i}.png"));
                    std::fs::write(&path, b"result").unwrap();
                    ResultFile {
                        path: path.to_string_lossy().into_owned(),
                        output_format: "png".into(),
                        revised_prompt: None,
                    }
                })
                .collect();
            q.update(Task {
                id: "task-0001".into(),
                request: Request::Generate(ImageGenRequest {
                    service_id: "service".into(),
                    model: None,
                    prompt: "test prompt".into(),
                    quality: "auto".into(),
                    aspect_ratio: "auto".into(),
                    count: 2,
                    reference_image_paths: Some(vec![dir
                        .join("input-0.png")
                        .to_string_lossy()
                        .into_owned()]),
                    background: None,
                    output_format: None,
                }),
                state: super::super::ImageGenTaskState::Succeeded,
                created_at: 1,
                started_at: Some(1),
                finished_at: Some(2),
                error: None,
                results,
                retry_of: None,
            })
            .unwrap();
            q
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn dry_run_changes_nothing_and_last_image_removes_history() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let first = q.tasks[0].results[0].path.clone();
        let preview = plan(&q, "task-0001", Some(first.clone())).unwrap();
        assert!(!preview.remove_history);
        assert_eq!(preview.files.len(), 1);
        assert!(Path::new(&first).exists());
        assert_eq!(
            Queue::load(fixture.0.clone()).unwrap().tasks[0]
                .results
                .len(),
            2
        );
        let outcome = delete(&mut q, preview).unwrap();
        assert!(outcome.warning.is_none());
        assert_eq!(outcome.task.unwrap().results.len(), 1);
        assert!(!Path::new(&first).exists());
        assert!(fixture.0.join("task-0001/input-0.png").exists());
        let mut q = Queue::load(fixture.0.clone()).unwrap();
        assert_eq!(q.tasks[0].results.len(), 1);
        let last = q.tasks[0].results[0].path.clone();
        let preview = plan(&q, "task-0001", Some(last)).unwrap();
        assert!(preview.remove_history);
        assert_eq!(preview.files.len(), 3);
        assert!(delete(&mut q, preview).unwrap().task.is_none());
        assert!(Queue::load(fixture.0.clone()).unwrap().tasks.is_empty());
        assert!(!fixture.0.join("task-0001").exists());
    }

    #[test]
    fn whole_deletion_leaves_other_tasks_and_external_files_alone() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let mut other = q.tasks[0].clone();
        other.id = "task-0002".into();
        other.state = super::super::ImageGenTaskState::Failed;
        other.results.clear();
        q.update(other).unwrap();
        std::fs::write(fixture.0.join("external.png"), b"external").unwrap();
        let preview = plan(&q, "task-0001", None).unwrap();
        assert_eq!(preview.image_count, 2);
        delete(&mut q, preview).unwrap();
        assert_eq!(q.tasks.len(), 1);
        assert!(fixture.0.join("external.png").exists());
        assert!(fixture.0.join("task-0002.json").exists());
        // Failed/cancelled jobs without images are still explicitly deletable.
        let preview = plan(&q, "task-0002", None).unwrap();
        delete(&mut q, preview).unwrap();
        assert!(q.tasks.is_empty());
    }

    #[test]
    fn active_tasks_foreign_paths_and_stale_confirmations_are_rejected() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        for state in [
            super::super::ImageGenTaskState::Queued,
            super::super::ImageGenTaskState::Running,
        ] {
            q.tasks[0].state = state;
            assert!(plan(&q, "task-0001", None).is_err());
        }
        q.tasks[0].state = super::super::ImageGenTaskState::Succeeded;
        assert!(plan(&q, "../task-0001", None).is_err());
        assert!(plan(&q, "task-0001", Some("foreign.png".into())).is_err());
        let preview = plan(&q, "task-0001", None).unwrap();
        std::fs::write(fixture.0.join("task-0001/extra.png"), b"new").unwrap();
        assert!(delete(&mut q, preview).unwrap_err().contains("已变化"));
        assert!(fixture.0.join("task-0001/0.png").exists());
        q.tasks[0].results[0].path = fixture
            .0
            .join("external.png")
            .to_string_lossy()
            .into_owned();
        assert!(plan(&q, "task-0001", Some(q.tasks[0].results[0].path.clone())).is_err());
    }

    #[test]
    fn an_already_missing_result_can_be_removed_from_manifest() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let first = q.tasks[0].results[0].path.clone();
        std::fs::remove_file(&first).unwrap();
        let preview = plan(&q, "task-0001", Some(first)).unwrap();
        assert!(preview.files.is_empty());
        delete(&mut q, preview).unwrap();
        assert_eq!(
            Queue::load(fixture.0.clone()).unwrap().tasks[0]
                .results
                .len(),
            1
        );
    }

    #[test]
    #[cfg(windows)]
    fn locked_manifest_rolls_back_the_staged_image() {
        use std::os::windows::fs::OpenOptionsExt;
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let first = q.tasks[0].results[0].path.clone();
        let preview = plan(&q, "task-0001", Some(first.clone())).unwrap();
        // Permit reads for recovery, but deny deletion/replacement of the manifest.
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(fixture.0.join("task-0001.json"))
            .unwrap();
        assert!(delete(&mut q, preview).unwrap_err().contains("历史已保留"));
        assert!(Path::new(&first).exists());
        assert_eq!(q.tasks[0].results.len(), 2);
        drop(lock);
        assert_eq!(
            Queue::load(fixture.0.clone()).unwrap().tasks[0]
                .results
                .len(),
            2
        );
    }

    #[test]
    fn nested_directories_are_rejected_before_any_file_is_moved() {
        let fixture = Fixture::new();
        let q = fixture.queue();
        std::fs::create_dir(fixture.0.join("task-0001/nested")).unwrap();
        assert!(plan(&q, "task-0001", None).is_err());
        assert!(fixture.0.join("task-0001/0.png").exists());
        assert!(fixture.0.join("task-0001.json").exists());
    }

    fn simulate_staging(q: &Queue, preview: &ImageDeletePlan, move_manifest: bool) {
        let root = root(&q.directory).unwrap();
        let (stage, journal) = staging(&root, &preview.id);
        write_json(&journal, preview).unwrap();
        std::fs::create_dir(&stage).unwrap();
        for file in &preview.files {
            let original = Path::new(&file.path);
            if original.parent() == Some(root.as_path()) && !move_manifest {
                continue;
            }
            std::fs::rename(original, staged_path(&stage, &root, original).unwrap()).unwrap();
        }
    }

    #[test]
    fn restart_rolls_back_uncommitted_deletion() {
        let fixture = Fixture::new();
        let q = fixture.queue();
        let preview = plan(&q, "task-0001", None).unwrap();
        simulate_staging(&q, &preview, false);
        let restored = Queue::load(fixture.0.clone()).unwrap();
        assert_eq!(restored.tasks[0].results.len(), 2);
        assert!(fixture.0.join("task-0001/0.png").exists());
        assert!(fixture.0.join("task-0001/input-0.png").exists());
    }

    #[test]
    fn restart_finishes_committed_whole_and_single_image_deletion() {
        let fixture = Fixture::new();
        let mut q = fixture.queue();
        let preview = plan(&q, "task-0001", Some(q.tasks[0].results[0].path.clone())).unwrap();
        simulate_staging(&q, &preview, false);
        let mut next = q.tasks[0].clone();
        next.results.remove(0);
        q.update(next).unwrap();
        let q = Queue::load(fixture.0.clone()).unwrap();
        assert_eq!(q.tasks[0].results.len(), 1);
        assert!(!fixture.0.join("task-0001/0.png").exists());
        let preview = plan(&q, "task-0001", None).unwrap();
        simulate_staging(&q, &preview, true);
        assert!(Queue::load(fixture.0.clone()).unwrap().tasks.is_empty());
        assert!(!fixture.0.join("task-0001").exists());
    }
}

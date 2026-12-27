//! Execution journal only; reusable mode definitions remain in config.toml.
use super::{Scene, SceneResult, StepResult};
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SceneRunState {
    Running,
    Succeeded,
    Failed,
    Interrupted,
}

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
pub struct SceneRun {
    pub scene_id: String,
    pub name: String,
    pub state: SceneRunState,
    pub started_at_ms: u64,
    pub finished_at_ms: Option<u64>,
    pub steps: Vec<StepResult>,
    pub warning: Option<String>,
}
fn path() -> std::path::PathBuf {
    crate::paths::config_dir().join("environment-scene-run.json")
}
fn cache() -> &'static Mutex<Result<Option<SceneRun>, String>> {
    static CACHE: OnceLock<Mutex<Result<Option<SceneRun>, String>>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new((|| {
            let path = path();
            let metadata = match std::fs::metadata(&path) {
                Ok(metadata) => metadata,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(e) => return Err(format!("读取模式执行记录失败：{e}")),
            };
            if metadata.len() > 256 * 1024 {
                return Err("模式执行记录超过读取上限".into());
            }
            let mut run: SceneRun =
                serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
                    .map_err(|e| format!("模式执行记录无效：{e}"))?;
            if run.state == SceneRunState::Running {
                run.state = SceneRunState::Interrupted;
                run.warning = Some("上次切换未记录完成结果，请核对实际环境后再切换".into());
            }
            Ok(Some(run))
        })())
    })
}
pub fn get() -> Result<Option<SceneRun>, String> {
    cache().lock().map_err(|_| "模式执行记录不可用")?.clone()
}
fn persist(run: SceneRun) -> Result<(), String> {
    let bytes = serde_json::to_vec(&run).map_err(|e| e.to_string())?;
    *cache().lock().map_err(|_| "模式执行记录不可用")? = Ok(Some(run));
    crate::toolchain::workbench::sources::atomic_write(&path(), &bytes)
}
pub fn begin(scene: &Scene) -> Result<(), String> {
    let result = persist(SceneRun {
        scene_id: scene.id.clone(),
        name: scene.name.clone(),
        state: SceneRunState::Running,
        started_at_ms: crate::toolchain::workbench::now_ms(),
        finished_at_ms: None,
        steps: vec![],
        warning: None,
    });
    if let Err(error) = &result {
        if let Ok(mut state) = cache().lock() {
            if let Ok(Some(run)) = state.as_mut() {
                run.state = SceneRunState::Failed;
                run.finished_at_ms = Some(crate::toolchain::workbench::now_ms());
                run.warning = Some(format!("执行记录写入失败，未执行变更：{error}"));
            }
        }
    }
    result
}
pub fn finish(result: &SceneResult) -> Result<(), String> {
    let Some(mut run) = get()? else {
        return Err("模式执行记录缺失".into());
    };
    run.state = if result.success {
        SceneRunState::Succeeded
    } else {
        SceneRunState::Failed
    };
    run.finished_at_ms = Some(crate::toolchain::workbench::now_ms());
    run.steps = result.steps.clone();
    run.warning = result.warning.clone();
    persist(run)
}

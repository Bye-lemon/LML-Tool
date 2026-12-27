use crate::environment_scenes::{Scene, SceneResult, Scenes};
use crate::error::AppError;

#[tauri::command]
pub async fn list_environment_scenes() -> Result<Scenes, AppError> {
    crate::blocking::run(crate::environment_scenes::load)
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::Io)
}
#[tauri::command]
pub async fn save_environment_scene(scene: Scene) -> Result<(), AppError> {
    crate::blocking::run(move || crate::environment_scenes::save(scene))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::InvalidInput)
}
#[tauri::command]
pub async fn delete_environment_scene(id: String) -> Result<(), AppError> {
    crate::blocking::run(move || crate::environment_scenes::remove(&id))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::Io)
}
#[cfg(windows)]
#[tauri::command]
pub async fn preview_environment_scene(
    scene: Scene,
) -> Result<crate::environment_scenes::native::ScenePreview, AppError> {
    crate::blocking::run(move || crate::environment_scenes::native::preview(scene))
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::InvalidInput)
}
#[tauri::command]
pub async fn apply_environment_scene(
    token: String,
    remember: Option<bool>,
) -> Result<SceneResult, AppError> {
    #[cfg(windows)]
    return crate::blocking::run(move || {
        crate::environment_scenes::native::apply(token, remember.unwrap_or(false))
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Conflict);
    #[cfg(not(windows))]
    Err(AppError::Internal("仅支持 Windows".into()))
}

#[tauri::command]
pub fn get_environment_scene_run(
) -> Result<Option<crate::environment_scenes::state::SceneRun>, AppError> {
    crate::environment_scenes::state::get().map_err(AppError::Internal)
}

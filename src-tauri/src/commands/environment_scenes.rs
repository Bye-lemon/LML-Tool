use crate::environment_scenes::{Scene, SceneResult, Scenes};

#[tauri::command]
pub async fn list_environment_scenes() -> Result<Scenes, String> {
    tauri::async_runtime::spawn_blocking(crate::environment_scenes::load)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn save_environment_scene(scene: Scene) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::environment_scenes::save(scene))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn delete_environment_scene(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::environment_scenes::remove(&id))
        .await
        .map_err(|e| e.to_string())?
}
#[cfg(windows)]
#[tauri::command]
pub async fn preview_environment_scene(
    scene: Scene,
) -> Result<crate::environment_scenes::native::ScenePreview, String> {
    tauri::async_runtime::spawn_blocking(move || crate::environment_scenes::native::preview(scene))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn apply_environment_scene(
    token: String,
    remember: Option<bool>,
) -> Result<SceneResult, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || {
        crate::environment_scenes::native::apply(token, remember.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    Err("仅支持 Windows".into())
}

#[tauri::command]
pub fn get_environment_scene_run(
) -> Result<Option<crate::environment_scenes::state::SceneRun>, String> {
    crate::environment_scenes::state::get()
}

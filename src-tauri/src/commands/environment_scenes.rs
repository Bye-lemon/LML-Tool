use crate::environment_scenes::{Scene, SceneResult, Scenes};

#[tauri::command]
pub async fn list_environment_scenes() -> Result<Scenes, String> {
    crate::blocking::run(crate::environment_scenes::load).await?
}
#[tauri::command]
pub async fn save_environment_scene(scene: Scene) -> Result<(), String> {
    crate::blocking::run(move || crate::environment_scenes::save(scene)).await?
}
#[tauri::command]
pub async fn delete_environment_scene(id: String) -> Result<(), String> {
    crate::blocking::run(move || crate::environment_scenes::remove(&id)).await?
}
#[cfg(windows)]
#[tauri::command]
pub async fn preview_environment_scene(
    scene: Scene,
) -> Result<crate::environment_scenes::native::ScenePreview, String> {
    crate::blocking::run(move || crate::environment_scenes::native::preview(scene)).await?
}
#[tauri::command]
pub async fn apply_environment_scene(
    token: String,
    remember: Option<bool>,
) -> Result<SceneResult, String> {
    #[cfg(windows)]
    return crate::blocking::run(move || {
        crate::environment_scenes::native::apply(token, remember.unwrap_or(false))
    })
    .await?;
    #[cfg(not(windows))]
    Err("仅支持 Windows".into())
}

#[tauri::command]
pub fn get_environment_scene_run(
) -> Result<Option<crate::environment_scenes::state::SceneRun>, String> {
    crate::environment_scenes::state::get()
}

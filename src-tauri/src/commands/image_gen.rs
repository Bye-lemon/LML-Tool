use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::image_gen;
use crate::unified_config;

#[tauri::command]
pub fn get_image_gen_services() -> Result<image_gen::ImageGenServicesResponse, String> {
    image_gen::list_services()
}

#[tauri::command]
pub fn save_image_gen_settings(cfg: image_gen::ImageGenSettings) -> Result<(), String> {
    let res = image_gen::save_settings(&cfg);
    match &res {
        Ok(()) => audit_command_ok(
            "save_image_gen_settings",
            json!({ "path": unified_config::config_path() }),
        ),
        Err(err) => audit_command_err(
            "save_image_gen_settings",
            json!({ "path": unified_config::config_path() }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub async fn generate_gpt_images(
    req: image_gen::ImageGenRequest,
) -> Result<Vec<image_gen::GeneratedImage>, String> {
    let res = image_gen::generate_images(&req).await;
    match &res {
        Ok(images) => audit_command_ok(
            "generate_gpt_images",
            json!({
                "service_id": req.service_id,
                "count": images.len(),
            }),
        ),
        Err(err) => audit_command_err(
            "generate_gpt_images",
            json!({ "service_id": req.service_id }),
            err,
        ),
    }
    res
}

#[tauri::command]
pub async fn edit_gpt_images(
    req: image_gen::ImageEditRequest,
) -> Result<Vec<image_gen::GeneratedImage>, String> {
    let res = image_gen::edit_images(&req).await;
    match &res {
        Ok(images) => audit_command_ok(
            "edit_gpt_images",
            json!({
                "service_id": req.service_id,
                "source_count": req.image_paths.len(),
                "result_count": images.len(),
            }),
        ),
        Err(err) => audit_command_err(
            "edit_gpt_images",
            json!({ "service_id": req.service_id }),
            err,
        ),
    }
    res
}

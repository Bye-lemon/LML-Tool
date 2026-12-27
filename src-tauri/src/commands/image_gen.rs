use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::image_gen;
use crate::unified_config;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::io::Write;

/// Materialize an internal image resource for providers requiring file-path inputs.
/// The caller supplies pixels encoded as PNG, never a destination path.
#[tauri::command]
pub fn stage_visual_image(input: String) -> Result<String, crate::error::AppError> {
    stage_visual_image_cmd_inner(input).map_err(crate::error::AppError::Network)
}
fn stage_visual_image_cmd_inner(input: String) -> Result<String, String> {
    if input.len() > 90 * 1024 * 1024 {
        return Err("共享图片编码超过 64 MB 限制".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
        .decode(input)
        .map_err(|_| "共享图片编码无效".to_string())?;
    stage_shared_image(&bytes)
}

#[tauri::command]
pub async fn stage_visual_image_binary(
    request: tauri::ipc::Request<'_>,
) -> Result<String, crate::error::AppError> {
    stage_visual_image_binary_cmd_inner(request)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn stage_visual_image_binary_cmd_inner(
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) if bytes.len() <= 64 * 1024 * 1024 => bytes.clone(),
        _ => return Err("共享图片须为不超过 64 MB 的 PNG 数据".into()),
    };
    crate::blocking::run(move || stage_shared_image(&bytes)).await?
}

fn stage_shared_image(bytes: &[u8]) -> Result<String, String> {
    validate_shared_png(bytes)?;
    let digest = format!("{:x}", crate::hash::hexd(Sha256::digest(bytes)));
    let directory = crate::paths::app_cache_dir().join("visual-resources");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!("{digest}.png"));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
    {
        Ok(mut file) => {
            if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                drop(file);
                // Roll back only the new cache file created by this call.
                let _ = std::fs::remove_file(&path);
                return Err(error.to_string());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let existing = std::fs::read(&path).map_err(|error| error.to_string())?;
            if existing != bytes {
                return Err("共享图片缓存不完整，请重新生成资源".into());
            }
        }
        Err(error) => return Err(error.to_string()),
    }
    Ok(path.to_string_lossy().to_string())
}

fn validate_shared_png(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 33
        || bytes.len() > 64 * 1024 * 1024
        || &bytes[..8] != b"\x89PNG\r\n\x1a\n"
        || &bytes[12..16] != b"IHDR"
    {
        return Err("共享资源必须是有效 PNG 图片（最大 64 MB）".into());
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().map_err(|_| "PNG 宽度无效")?);
    let height = u32::from_be_bytes(bytes[20..24].try_into().map_err(|_| "PNG 高度无效")?);
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 64 * 1024 * 1024 {
        return Err("共享图片尺寸超出处理限制".into());
    }
    image::load_from_memory(bytes).map_err(|_| "共享 PNG 图片无法解码".to_string())?;
    Ok(())
}

#[cfg(test)]
mod visual_resource_tests {
    use super::*;
    #[test]
    fn accepts_rgba_png_with_transparency() {
        let bytes = include_bytes!("../../../tests/data/visual-pipeline.png");
        assert!(validate_shared_png(bytes).is_ok());
        let mut truncated = bytes.to_vec();
        truncated.truncate(40);
        assert!(validate_shared_png(&truncated).is_err());
    }
    #[test]
    fn rejects_invalid_and_oversized_png_before_decode() {
        assert!(validate_shared_png(b"not a png").is_err());
        let mut bytes = vec![0; 33];
        bytes[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        bytes[12..16].copy_from_slice(b"IHDR");
        bytes[16..20].copy_from_slice(&u32::MAX.to_be_bytes());
        bytes[20..24].copy_from_slice(&100_u32.to_be_bytes());
        assert!(validate_shared_png(&bytes).unwrap_err().contains("尺寸"));
    }
}

#[tauri::command]
pub fn get_image_gen_services(
) -> Result<image_gen::ImageGenServicesResponse, crate::error::AppError> {
    get_image_gen_services_cmd_inner().map_err(crate::error::AppError::Network)
}
fn get_image_gen_services_cmd_inner() -> Result<image_gen::ImageGenServicesResponse, String> {
    image_gen::list_services()
}

#[tauri::command]
pub fn save_image_gen_settings(
    cfg: image_gen::ImageGenSettings,
) -> Result<(), crate::error::AppError> {
    save_image_gen_settings_cmd_inner(cfg).map_err(crate::error::AppError::Network)
}
fn save_image_gen_settings_cmd_inner(cfg: image_gen::ImageGenSettings) -> Result<(), String> {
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
) -> Result<Vec<image_gen::GeneratedImage>, crate::error::AppError> {
    generate_gpt_images_cmd_inner(req)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn generate_gpt_images_cmd_inner(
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
) -> Result<Vec<image_gen::GeneratedImage>, crate::error::AppError> {
    edit_gpt_images_cmd_inner(req)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn edit_gpt_images_cmd_inner(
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

#[path = "image_gen_queue.rs"]
mod queue;
pub use queue::*;

use std::path::PathBuf;

use serde_json::json;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::app_state::PdfPickAllowlist;
use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::NavGroupDto;
use crate::general_settings::load_general_settings;

use crate::webstack_mirror;

#[tauri::command]
pub fn load_nav_config() -> Result<Vec<NavGroupDto>, crate::error::AppError> {
    load_nav_config_cmd_inner().map_err(crate::error::AppError::Io)
}
fn load_nav_config_cmd_inner() -> Result<Vec<NavGroupDto>, String> {
    crate::nav_config::load_nav_config()
}

#[tauri::command]
pub fn load_webstack_mirror_cache(
) -> Result<webstack_mirror::WebstackMirrorPayloadDto, crate::error::AppError> {
    load_webstack_mirror_cache_cmd_inner().map_err(crate::error::AppError::Io)
}
fn load_webstack_mirror_cache_cmd_inner(
) -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    webstack_mirror::load_webstack_mirror_cache()
}

#[tauri::command]
pub async fn sync_webstack_mirror(
) -> Result<webstack_mirror::WebstackMirrorPayloadDto, crate::error::AppError> {
    sync_webstack_mirror_cmd_inner()
        .await
        .map_err(crate::error::AppError::Network)
}
async fn sync_webstack_mirror_cmd_inner(
) -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    let url = load_general_settings().webstack_mirror_url.clone();
    let result = webstack_mirror::sync_webstack_mirror_from_url(&url).await;
    crate::webstack_scheduler::settings_changed();
    result
}

#[tauri::command]
pub async fn cache_webstack_logo(url: String) -> Result<String, crate::error::AppError> {
    cache_webstack_logo_cmd_inner(url)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn cache_webstack_logo_cmd_inner(url: String) -> Result<String, String> {
    webstack_mirror::cache_webstack_logo_url(&url).await
}

#[tauri::command]
pub fn open_url(app: tauri::AppHandle, url: String) -> Result<(), crate::error::AppError> {
    open_url_cmd_inner(app, url).map_err(crate::error::AppError::InvalidInput)
}
fn open_url_cmd_inner(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = crate::external_links::normalize_external_url(&url)?;
    let origin = reqwest::Url::parse(&url)
        .map_err(|_| "链接格式无效")?
        .origin()
        .ascii_serialization();
    let res = app
        .opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string());
    match &res {
        Ok(()) => audit_command_ok("open_url", json!({ "origin": origin })),
        Err(_) => audit_command_err(
            "open_url",
            json!({ "origin": origin }),
            "系统浏览器无法打开链接",
        ),
    }
    res
}

#[tauri::command]
pub fn sync_pdf_read_allowlist(
    path: String,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<(), crate::error::AppError> {
    sync_pdf_read_allowlist_cmd_inner(path, allow).map_err(crate::error::AppError::Io)
}
fn sync_pdf_read_allowlist_cmd_inner(
    path: String,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<(), String> {
    let requested = PathBuf::from(path.trim());
    let c = requested
        .canonicalize()
        .map_err(|_| "路径无效或不可访问".to_string())?;
    if !c.is_file() {
        return Err("路径不是文件".to_string());
    }
    let ext = c
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "pdf" {
        return Err("仅支持 .pdf 文件".to_string());
    }
    let g = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    if g.as_ref() != Some(&c) {
        return Err("请通过原生文件选择器或系统文件关联打开此 PDF".into());
    }
    Ok(())
}

/// Called only for trusted OS launch arguments, never exposed as an IPC command.
pub fn grant_startup_pdf(path: &str, allow: &PdfPickAllowlist) -> Result<(), String> {
    let canonical = PathBuf::from(path)
        .canonicalize()
        .map_err(|_| "PDF 路径不可访问")?;
    if !canonical.is_file()
        || !canonical
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Err("仅支持 PDF 文件".into());
    }
    *allow.canonical_path.lock().map_err(|_| "内部锁错误")? = Some(canonical);
    Ok(())
}

#[tauri::command]
pub async fn read_pdf_binary(
    path: String,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<tauri::ipc::Response, crate::error::AppError> {
    read_pdf_binary_cmd_inner(path, allow)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn read_pdf_binary_cmd_inner(
    path: String,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<tauri::ipc::Response, String> {
    let allow = crate::app_state::FilePickAllowlist {
        canonical_path: allow.canonical_path.clone(),
    };
    crate::blocking::run(move || crate::commands::file_base64::read_binary(&path, &allow))
        .await?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn pick_pdf_file(
    app: tauri::AppHandle,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<Option<String>, crate::error::AppError> {
    pick_pdf_file_cmd_inner(app, allow)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn pick_pdf_file_cmd_inner(
    app: tauri::AppHandle,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let allow_inner = allow.canonical_path.clone();
    app.dialog()
        .file()
        .add_filter("PDF", &["pdf"])
        .pick_file(move |file| {
            let path = file.map(|p| p.to_string());
            if let Some(ref s) = path {
                if let Ok(canon) = PathBuf::from(s).canonicalize() {
                    if let Ok(mut g) = allow_inner.lock() {
                        *g = Some(canon);
                    }
                }
            }
            let _ = tx.send(path);
        });
    rx.await.map_err(|_| "对话框返回失败".to_string())
}

#[cfg(test)]
mod pdf_authorization_tests {
    use super::*;
    #[test]
    fn requires_native_grant_and_rejects_oversized_pdf() {
        let path =
            std::env::temp_dir().join(format!("lml-pdf-{:032x}.pdf", rand::random::<u128>()));
        std::fs::write(&path, b"%PDF-1.7").unwrap();
        let allow = PdfPickAllowlist::default();
        let path_string = path.to_string_lossy();
        assert!(crate::commands::file_base64::read_binary(
            &path_string,
            &crate::app_state::FilePickAllowlist {
                canonical_path: allow.canonical_path.clone()
            }
        )
        .is_err());
        grant_startup_pdf(&path_string, &allow).unwrap();
        assert_eq!(
            crate::commands::file_base64::read_binary(
                &path_string,
                &crate::app_state::FilePickAllowlist {
                    canonical_path: allow.canonical_path.clone()
                }
            )
            .unwrap(),
            b"%PDF-1.7"
        );
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(64 * 1024 * 1024 + 1)
            .unwrap();
        assert!(crate::commands::file_base64::read_binary(
            &path_string,
            &crate::app_state::FilePickAllowlist {
                canonical_path: allow.canonical_path.clone()
            }
        )
        .unwrap_err()
        .contains("文件过大"));
        std::fs::remove_file(path).unwrap();
    }
}

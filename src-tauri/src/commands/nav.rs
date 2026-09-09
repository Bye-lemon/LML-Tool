use std::path::PathBuf;

use serde::Deserialize;
use serde_json::json;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::app_state::PdfPickAllowlist;
use crate::audit::{audit_command_err, audit_command_ok};
use crate::dto::{NavGroupDto, NavLinkDto};
use crate::general_settings::load_general_settings;
use crate::paths::nav_config_path;
use crate::webstack_mirror;

#[derive(Debug, Deserialize)]
struct NavConfigRoot {
    nav: Option<NavConfigSection>,
}

#[derive(Debug, Deserialize)]
struct NavConfigSection {
    groups: Option<Vec<NavGroupDto>>,
}

fn default_nav_groups() -> Vec<NavGroupDto> {
    vec![NavGroupDto {
        name: "常用".to_string(),
        links: vec![
            NavLinkDto {
                label: "Google".to_string(),
                url: "https://www.google.com".to_string(),
            },
            NavLinkDto {
                label: "GitHub".to_string(),
                url: "https://github.com".to_string(),
            },
            NavLinkDto {
                label: "Wikipedia".to_string(),
                url: "https://zh.wikipedia.org".to_string(),
            },
        ],
    }]
}

#[tauri::command]
pub fn load_nav_config() -> Result<Vec<NavGroupDto>, String> {
    let path = nav_config_path();
    if !path.exists() {
        return Ok(default_nav_groups());
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let raw: NavConfigRoot = toml::from_str(&s).map_err(|e| e.to_string())?;
    Ok(raw
        .nav
        .and_then(|n| n.groups)
        .filter(|g| !g.is_empty())
        .unwrap_or_else(default_nav_groups))
}

#[tauri::command]
pub fn load_webstack_mirror_cache() -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    webstack_mirror::load_webstack_mirror_cache()
}

#[tauri::command]
pub async fn sync_webstack_mirror() -> Result<webstack_mirror::WebstackMirrorPayloadDto, String> {
    let url = load_general_settings().webstack_mirror_url.clone();
    webstack_mirror::sync_webstack_mirror_from_url(&url).await
}

#[tauri::command]
pub async fn cache_webstack_logo(url: String) -> Result<String, String> {
    webstack_mirror::cache_webstack_logo_url(&url).await
}

#[tauri::command]
pub fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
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
pub async fn read_file_as_base64(
    path: String,
    allow: tauri::State<'_, PdfPickAllowlist>,
) -> Result<String, String> {
    let allow = allow.inner().clone();
    tauri::async_runtime::spawn_blocking(move || read_allowed_pdf_base64(&path, &allow))
        .await
        .map_err(|e| e.to_string())?
}

fn read_allowed_pdf_base64(path: &str, allow: &PdfPickAllowlist) -> Result<String, String> {
    const MAX_BYTES: u64 = 64 * 1024 * 1024;
    let requested = PathBuf::from(path.trim());
    let requested_canon = requested
        .canonicalize()
        .map_err(|_| "路径无效或不可访问".to_string())?;
    if !requested_canon.is_file() {
        return Err("路径不是文件".to_string());
    }
    let allowed = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    let expect = allowed
        .as_ref()
        .ok_or_else(|| "请先在应用内通过「选择 PDF」选定文件后再读取".to_string())?;
    if *expect != requested_canon {
        return Err("只能读取最近一次通过本应用选中的 PDF 文件".to_string());
    }
    let len = std::fs::metadata(&requested_canon)
        .map_err(|e| e.to_string())?
        .len();
    if len > MAX_BYTES {
        return Err(format!("文件过大（超过 {} MB）", MAX_BYTES / 1024 / 1024));
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(&requested_canon)
        .map_err(|e| e.to_string())?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("文件在读取时超过 64 MB 限制".into());
    }
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

#[tauri::command]
pub async fn pick_pdf_file(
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
        assert!(read_allowed_pdf_base64(&path_string, &allow).is_err());
        grant_startup_pdf(&path_string, &allow).unwrap();
        assert_eq!(
            read_allowed_pdf_base64(&path_string, &allow).unwrap(),
            "JVBERi0xLjc="
        );
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(64 * 1024 * 1024 + 1)
            .unwrap();
        assert!(read_allowed_pdf_base64(&path_string, &allow)
            .unwrap_err()
            .contains("文件过大"));
        std::fs::remove_file(path).unwrap();
    }
}

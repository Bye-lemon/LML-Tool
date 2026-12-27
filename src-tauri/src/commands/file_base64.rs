use std::path::{Path, PathBuf};

use base64::Engine;
use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

use crate::app_state::{FilePickAllowlist, FileSaveAllowlist};

const MAX_BYTES: u64 = 64 * 1024 * 1024;

fn guess_mime_from_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" | "svgz" => "image/svg+xml",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "json" => "application/json",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

fn extension_from_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/x-icon" => "ico",
        "image/bmp" => "bmp",
        "application/pdf" => "pdf",
        "text/plain" => "txt",
        "text/html" => "html",
        "text/css" => "css",
        "text/javascript" => "js",
        "application/json" => "json",
        "application/xml" => "xml",
        "application/zip" => "zip",
        "application/gzip" => "gz",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "audio/mpeg" => "mp3",
        "audio/wav" => "wav",
        "font/woff" => "woff",
        "font/woff2" => "woff2",
        "font/ttf" => "ttf",
        "font/otf" => "otf",
        _ => "bin",
    }
}

fn split_base64_payload(input: &str) -> Result<(Option<String>, String), String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Base64 内容为空".to_string());
    }
    if trimmed.starts_with("data:") {
        let rest = trimmed.strip_prefix("data:").unwrap_or(trimmed);
        let (mime_part, payload) = rest
            .split_once(";base64,")
            .ok_or_else(|| "Data URI 格式无效，应为 data:<mime>;base64,<payload>".to_string())?;
        let mime = mime_part.trim();
        let mime_opt = if mime.is_empty() {
            None
        } else {
            Some(mime.to_string())
        };
        let payload = payload.chars().filter(|c| !c.is_whitespace()).collect();
        return Ok((mime_opt, payload));
    }
    let payload = trimmed.chars().filter(|c| !c.is_whitespace()).collect();
    Ok((None, payload))
}

fn decode_base64_bytes(payload: &str) -> Result<Vec<u8>, String> {
    if payload.is_empty() {
        return Err("Base64 内容为空".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT
        .decode(payload.as_bytes())
        .map_err(|e| format!("Base64 解码失败：{e}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!(
            "解码后文件过大（超过 {} MB）",
            MAX_BYTES / 1024 / 1024
        ));
    }
    Ok(bytes)
}

fn read_allowed_file(path: &str, allow: &FilePickAllowlist) -> Result<PathBuf, String> {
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
        .ok_or_else(|| "请先在应用内选择文件后再读取".to_string())?;
    if *expect != requested_canon {
        return Err("只能读取最近一次通过本应用选中的文件".to_string());
    }
    let len = std::fs::metadata(&requested_canon)
        .map_err(|e| e.to_string())?
        .len();
    if len > MAX_BYTES {
        return Err(format!("文件过大（超过 {} MB）", MAX_BYTES / 1024 / 1024));
    }
    Ok(requested_canon)
}

pub(super) fn read_binary(path: &str, allow: &FilePickAllowlist) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let target = read_allowed_file(path, allow)?;
    let file = std::fs::File::open(target).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("文件过大（超过 64 MB）".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_binary_file(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<tauri::ipc::Response, crate::error::AppError> {
    read_binary_file_cmd_inner(path, allow)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn read_binary_file_cmd_inner(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<tauri::ipc::Response, String> {
    let allow = allow.inner().clone();
    crate::blocking::run(move || read_binary(&path, &allow))
        .await?
        .map(tauri::ipc::Response::new)
}

fn binary_target(header: &str) -> Result<String, String> {
    if header.len() > 32768 || !header.len().is_multiple_of(2) {
        return Err("保存路径无效".into());
    }
    let bytes = header
        .as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            let value = std::str::from_utf8(pair).map_err(|_| "保存路径无效")?;
            u8::from_str_radix(value, 16).map_err(|_| "保存路径无效")
        })
        .collect::<Result<Vec<_>, _>>()?;
    String::from_utf8(bytes).map_err(|_| "保存路径无效".into())
}

fn write_binary(
    path: &str,
    bytes: &[u8],
    allow: &FileSaveAllowlist,
) -> Result<Base64DecodeWriteResult, String> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("文件过大（超过 64 MB）".into());
    }
    let target = write_allowed_path(path, allow)?;
    crate::atomic_file::write(&target, bytes)?;
    Ok(Base64DecodeWriteResult {
        path: target.to_string_lossy().into_owned(),
        size_bytes: bytes.len() as u64,
    })
}

#[tauri::command]
pub async fn write_binary_file(
    request: tauri::ipc::Request<'_>,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, crate::error::AppError> {
    write_binary_file_cmd_inner(request, allow)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn write_binary_file_cmd_inner(
    request: tauri::ipc::Request<'_>,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, String> {
    let path = binary_target(
        request
            .headers()
            .get("x-lml-path")
            .and_then(|value| value.to_str().ok())
            .ok_or("保存路径缺失")?,
    )?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) if bytes.len() as u64 <= MAX_BYTES => bytes.clone(),
        _ => return Err("须提供不超过 64 MB 的二进制数据".into()),
    };
    let allow = allow.inner().clone();
    crate::blocking::run(move || write_binary(&path, &bytes, &allow)).await?
}

fn normalize_save_path(path: &Path) -> Result<PathBuf, String> {
    if path.as_os_str().is_empty() {
        return Err("保存路径无效".to_string());
    }
    if path.is_file() {
        return path
            .canonicalize()
            .map_err(|_| "路径无效或不可访问".to_string());
    }
    let Some(file_name) = path.file_name() else {
        return Err("保存路径无效".to_string());
    };
    let Some(parent) = path.parent() else {
        return Ok(path.to_path_buf());
    };
    if parent.as_os_str().is_empty() {
        return Ok(path.to_path_buf());
    }
    let canon_parent = parent
        .canonicalize()
        .map_err(|_| "目标目录无效或不可访问".to_string())?;
    Ok(canon_parent.join(file_name))
}

fn write_allowed_path(path: &str, allow: &FileSaveAllowlist) -> Result<PathBuf, String> {
    let requested = normalize_save_path(Path::new(path.trim()))?;
    let allowed = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    let expect = allowed
        .as_ref()
        .ok_or_else(|| "请先在应用内选择保存位置后再写入".to_string())?;
    if *expect != requested {
        return Err("只能写入最近一次通过本应用选择的保存路径".to_string());
    }
    Ok(requested)
}

fn register_save_path(path: &str, allow: &FileSaveAllowlist) -> Result<(), String> {
    let normalized = normalize_save_path(Path::new(path.trim()))?;
    let mut g = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    *g = Some(normalized);
    Ok(())
}

#[tauri::command]
pub fn sync_file_save_allowlist(
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<(), crate::error::AppError> {
    sync_file_save_allowlist_cmd_inner(path, allow).map_err(crate::error::AppError::Io)
}
fn sync_file_save_allowlist_cmd_inner(
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<(), String> {
    register_save_path(&path, &allow)
}

#[tauri::command]
pub fn sync_file_read_allowlist(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<(), crate::error::AppError> {
    sync_file_read_allowlist_cmd_inner(path, allow).map_err(crate::error::AppError::Io)
}
fn sync_file_read_allowlist_cmd_inner(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<(), String> {
    let requested = PathBuf::from(path.trim());
    let c = requested
        .canonicalize()
        .map_err(|_| "路径无效或不可访问".to_string())?;
    if !c.is_file() {
        return Err("路径不是文件".to_string());
    }
    let mut g = allow
        .canonical_path
        .lock()
        .map_err(|_| "内部锁错误".to_string())?;
    *g = Some(c);
    Ok(())
}

#[tauri::command]
pub fn encode_file_as_base64(
    path: String,
    with_mime: bool,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<String, crate::error::AppError> {
    encode_file_as_base64_cmd_inner(path, with_mime, allow).map_err(crate::error::AppError::Io)
}
fn encode_file_as_base64_cmd_inner(
    path: String,
    with_mime: bool,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<String, String> {
    let canon = read_allowed_file(&path, &allow)?;
    let bytes = std::fs::read(&canon).map_err(|e| e.to_string())?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    if with_mime {
        let mime = guess_mime_from_path(&canon);
        Ok(format!("data:{mime};base64,{encoded}"))
    } else {
        Ok(encoded)
    }
}

#[tauri::command]
pub fn read_file_as_text(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<String, crate::error::AppError> {
    read_file_as_text_cmd_inner(path, allow).map_err(crate::error::AppError::Io)
}
fn read_file_as_text_cmd_inner(
    path: String,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<String, String> {
    let canon = read_allowed_file(&path, &allow)?;
    let bytes = std::fs::read(&canon).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub async fn pick_file_for_base64(
    app: tauri::AppHandle,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<Option<String>, crate::error::AppError> {
    pick_file_for_base64_cmd_inner(app, allow)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn pick_file_for_base64_cmd_inner(
    app: tauri::AppHandle,
    allow: tauri::State<'_, FilePickAllowlist>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let allow_inner = allow.canonical_path.clone();
    app.dialog().file().pick_file(move |file| {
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

#[derive(Debug, Serialize, specta::Type)]
pub struct Base64DecodePreview {
    pub mime: Option<String>,
    pub extension: String,
    pub size_bytes: u64,
    pub suggested_filename: String,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct Base64DecodeWriteResult {
    pub path: String,
    pub size_bytes: u64,
}

#[tauri::command]
pub fn inspect_base64_payload(
    input: String,
) -> Result<Base64DecodePreview, crate::error::AppError> {
    inspect_base64_payload_cmd_inner(input).map_err(crate::error::AppError::InvalidInput)
}
fn inspect_base64_payload_cmd_inner(input: String) -> Result<Base64DecodePreview, String> {
    let (mime, payload) = split_base64_payload(&input)?;
    let bytes = decode_base64_bytes(&payload)?;
    let ext = mime.as_deref().map(extension_from_mime).unwrap_or("bin");
    let suggested_filename = format!("decoded.{ext}");
    Ok(Base64DecodePreview {
        mime,
        extension: ext.to_string(),
        size_bytes: bytes.len() as u64,
        suggested_filename,
    })
}

#[tauri::command]
pub fn write_base64_to_file(
    input: String,
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, crate::error::AppError> {
    write_base64_to_file_cmd_inner(input, path, allow).map_err(crate::error::AppError::Io)
}
fn write_base64_to_file_cmd_inner(
    input: String,
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, String> {
    let (_, payload) = split_base64_payload(&input)?;
    let bytes = decode_base64_bytes(&payload)?;
    let target = write_allowed_path(&path, &allow)?;
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
        }
    }
    crate::atomic_file::write(&target, &bytes)?;
    Ok(Base64DecodeWriteResult {
        path: target.to_string_lossy().into_owned(),
        size_bytes: bytes.len() as u64,
    })
}

#[tauri::command]
pub async fn pick_save_file_for_decode(
    app: tauri::AppHandle,
    suggested_name: Option<String>,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Option<String>, crate::error::AppError> {
    pick_save_file_for_decode_cmd_inner(app, suggested_name, allow)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn pick_save_file_for_decode_cmd_inner(
    app: tauri::AppHandle,
    suggested_name: Option<String>,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let allow_inner = allow.canonical_path.clone();
    let mut builder = app.dialog().file();
    if let Some(name) = suggested_name.filter(|s| !s.trim().is_empty()) {
        builder = builder.set_file_name(name.trim());
    }
    builder.save_file(move |file| {
        let path = file.map(|p| p.to_string());
        if let Some(ref s) = path {
            let allow_ref = FileSaveAllowlist {
                canonical_path: allow_inner.clone(),
            };
            let _ = register_save_path(s, &allow_ref);
        }
        let _ = tx.send(path);
    });
    rx.await.map_err(|_| "对话框返回失败".to_string())
}

#[tauri::command]
pub fn write_text_to_file(
    content: String,
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, crate::error::AppError> {
    write_text_to_file_cmd_inner(content, path, allow).map_err(crate::error::AppError::Io)
}
fn write_text_to_file_cmd_inner(
    content: String,
    path: String,
    allow: tauri::State<'_, FileSaveAllowlist>,
) -> Result<Base64DecodeWriteResult, String> {
    if content.len() as u64 > MAX_BYTES {
        return Err(format!("文本过大（超过 {} MB）", MAX_BYTES / 1024 / 1024));
    }
    let target = write_allowed_path(&path, &allow)?;
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
        }
    }
    crate::atomic_file::write(&target, content.as_bytes())?;
    Ok(Base64DecodeWriteResult {
        path: target.to_string_lossy().into_owned(),
        size_bytes: content.len() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Arc, Mutex};

    #[test]
    fn binary_roundtrip_preserves_bytes_and_requires_authorization() {
        let (allow, dir) = temp_save_allowlist();
        let target = dir.join("中文.bin");
        let path = target.to_str().unwrap();
        assert!(write_binary(path, &[0, 255, 42], &allow).is_err());
        register_save_path(path, &allow).unwrap();
        assert_eq!(
            write_binary(path, &[0, 255, 42], &allow)
                .unwrap()
                .size_bytes,
            3
        );
        let read = FilePickAllowlist::default();
        assert!(read_binary(path, &read).is_err());
        *read.canonical_path.lock().unwrap() = Some(target.canonicalize().unwrap());
        assert_eq!(read_binary(path, &read).unwrap(), vec![0, 255, 42]);
        let header: String = path.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(binary_target(&header).unwrap(), path);
        assert!(binary_target("zz").is_err());
        assert!(binary_target("a").is_err());
        assert!(binary_target("ff").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn binary_read_rejects_oversized_files() {
        let (_, dir) = temp_save_allowlist();
        let target = dir.join("large.bin");
        std::fs::File::create(&target)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        let allow = FilePickAllowlist::default();
        *allow.canonical_path.lock().unwrap() = Some(target.canonicalize().unwrap());
        assert!(read_binary(target.to_str().unwrap(), &allow)
            .unwrap_err()
            .contains("文件过大"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn temp_save_allowlist() -> (FileSaveAllowlist, PathBuf) {
        let dir = std::env::temp_dir().join(format!("lml-tool-test-{}", uuid_simple()));
        fs::create_dir_all(&dir).unwrap();
        let allow = FileSaveAllowlist {
            canonical_path: Arc::new(Mutex::new(None)),
        };
        (allow, dir)
    }

    fn uuid_simple() -> u64 {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos() as u64
    }

    #[test]
    fn write_rejects_unregistered_path() {
        let (allow, dir) = temp_save_allowlist();
        let target = dir.join("out.bin");
        let err = write_allowed_path(target.to_str().unwrap(), &allow).unwrap_err();
        assert!(err.contains("选择保存位置"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn write_allows_registered_path() {
        let (allow, dir) = temp_save_allowlist();
        let target = dir.join("out.bin");
        register_save_path(target.to_str().unwrap(), &allow).unwrap();
        let resolved = write_allowed_path(target.to_str().unwrap(), &allow).unwrap();
        assert_eq!(resolved, normalize_save_path(&target).unwrap());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn write_rejects_mismatched_path() {
        let (allow, dir) = temp_save_allowlist();
        let allowed = dir.join("allowed.bin");
        let other = dir.join("other.bin");
        register_save_path(allowed.to_str().unwrap(), &allow).unwrap();
        let err = write_allowed_path(other.to_str().unwrap(), &allow).unwrap_err();
        assert!(err.contains("只能写入"));
        let _ = fs::remove_dir_all(dir);
    }
}

//! Curated, versioned icon catalogues. Package code is never executed.
mod dto;
pub use dto::*;
mod images;
pub use images::*;
mod clipboard;
mod logos;
pub use logos::*;

use crate::activity::{begin_transfer, TransferHandle};
use crate::task_manager::TaskError;
use base64::{engine::general_purpose::STANDARD, Engine};
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256, Sha512};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::Duration,
};
use tauri::ipc::Channel;
use tauri_plugin_dialog::DialogExt;

const IDS: [&str; 4] = ["fluent", "tabler", "lucide", "heroicons"];
const MAX_CATALOG: usize = 48 * 1024 * 1024;
const MAX_EXPORT: usize = 64 * 1024 * 1024;
/// 面板进度里打包占的份额，剩下的留给写盘。整包一次写盘中间没有检查点，
/// 进度先冲到 100% 再写文件，会让人以为卡在最后一步。
const ARCHIVE_SHARE: f64 = 0.9;
/// 写盘阶段推进的进度跨度；sync_all 成功后才补到 100%。
const WRITE_SPAN: f64 = 0.09;
const WRITE_CHUNK: usize = 1024 * 1024;
const LICENSE_PROVENANCE: &str = include_str!("../../resources/material-licenses/provenance.json");
type Jobs = HashMap<String, Arc<AtomicBool>>;
#[derive(Clone)]
pub struct MaterialsState {
    jobs: Arc<Mutex<Jobs>>,
    catalogs: Arc<Mutex<HashMap<String, Arc<Catalog>>>>,
    locks: Arc<HashMap<&'static str, tokio::sync::Mutex<()>>>,
}
impl Default for MaterialsState {
    fn default() -> Self {
        Self {
            jobs: Arc::new(Mutex::new(HashMap::new())),
            catalogs: Arc::new(Mutex::new(HashMap::new())),
            locks: Arc::new(
                IDS.into_iter()
                    .map(|id| (id, tokio::sync::Mutex::new(())))
                    .collect(),
            ),
        }
    }
}
fn root() -> PathBuf {
    crate::paths::config_dir().join("materials/catalogs")
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", crate::hash::hexd(Sha256::digest(bytes)))
}
fn check(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Acquire) {
        Err("任务已取消".into())
    } else {
        Ok(())
    }
}
async fn cancelled(cancel: &AtomicBool) {
    while !cancel.load(Ordering::Acquire) {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}
struct Job {
    id: String,
    jobs: Arc<Mutex<Jobs>>,
}
impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(mut jobs) = self.jobs.lock() {
            jobs.remove(&self.id);
        }
    }
}
fn reserve(state: &MaterialsState, id: &str) -> Result<(Job, Arc<AtomicBool>), String> {
    if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("无效任务编号".into());
    }
    let mut all = state.jobs.lock().map_err(|_| "任务锁失败")?;
    if all.contains_key(id) || all.len() >= 16 {
        return Err("素材任务正在运行，请稍后重试".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    all.insert(id.into(), cancel.clone());
    Ok((
        Job {
            id: id.into(),
            jobs: state.jobs.clone(),
        },
        cancel,
    ))
}
#[tauri::command]
pub fn materials_cancel(
    state: tauri::State<'_, MaterialsState>,
    id: String,
) -> Result<bool, crate::error::AppError> {
    materials_cancel_cmd_inner(&state, id).map_err(crate::error::AppError::Internal)
}
fn materials_cancel_cmd_inner(state: &MaterialsState, id: String) -> Result<bool, String> {
    let all = state.jobs.lock().map_err(|_| "任务锁失败")?;
    if let Some(cancel) = all.get(&id) {
        cancel.store(true, Ordering::Release);
        return Ok(true);
    }
    Ok(false)
}
/// The activity cancel closure sets exactly the flag `materials_cancel` sets.
fn cancel_hook(cancel: &Arc<AtomicBool>) -> Option<Arc<dyn Fn() + Send + Sync>> {
    let flag = cancel.clone();
    Some(Arc::new(move || flag.store(true, Ordering::Release)))
}
/// Close an activity row with the same verdict the command returns.
fn finish_transfer(activity: TransferHandle, error: Option<&String>, cancel: &AtomicBool) {
    activity.finish(match error {
        None => Ok(()),
        Some(_) if cancel.load(Ordering::Acquire) => Err(TaskError::cancelled()),
        Some(error) => Err(TaskError::failed(error.as_str())),
    });
}
/// Same as `finish_transfer` for handles cloned into a blocking worker.
fn finish_shared(activity: Arc<TransferHandle>, error: Option<&String>, cancel: &AtomicBool) {
    let Ok(activity) = Arc::try_unwrap(activity) else {
        return;
    };
    finish_transfer(activity, error, cancel);
}

fn definition(id: &str) -> Result<MaterialCollection, String> {
    let (name, license, source, license_url) = match id {
        "fluent" => (
            "Fluent System Icons",
            "MIT",
            "https://github.com/microsoft/fluentui-system-icons",
            "https://github.com/microsoft/fluentui-system-icons/blob/main/LICENSE",
        ),
        "tabler" => (
            "Tabler Icons",
            "MIT",
            "https://github.com/tabler/tabler-icons",
            "https://github.com/tabler/tabler-icons/blob/main/LICENSE",
        ),
        "lucide" => (
            "Lucide",
            "ISC + Feather MIT",
            "https://github.com/lucide-icons/lucide",
            "https://lucide.dev/license",
        ),
        "heroicons" => (
            "Heroicons",
            "MIT",
            "https://github.com/tailwindlabs/heroicons",
            "https://github.com/tailwindlabs/heroicons/blob/master/LICENSE",
        ),
        _ => return Err("不支持的素材来源".into()),
    };
    Ok(MaterialCollection {
        id: id.into(),
        name: name.into(),
        license: license.into(),
        source_url: source.into(),
        license_url: license_url.into(),
        version: None,
        count: 0,
        cached_at: None,
        error: None,
    })
}
fn license(id: &str) -> Result<&'static str, String> {
    match id {
        "fluent" => Ok(include_str!("../../resources/material-licenses/fluent.txt")),
        "tabler" => Ok(include_str!("../../resources/material-licenses/tabler.txt")),
        "lucide" => Ok(include_str!("../../resources/material-licenses/lucide.txt")),
        "heroicons" => Ok(include_str!(
            "../../resources/material-licenses/heroicons.txt"
        )),
        _ => Err("不支持的素材来源".into()),
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    collection: String,
    version: String,
    revision: String,
    cached_at: String,
    integrity: String,
    data: Value,
    #[serde(skip)]
    search_index: OnceLock<Vec<IconSearchEntry>>,
}
#[derive(Clone)]
struct IconSearchEntry {
    name: String,
    style: String,
    /// Iconify 的别名（旧名或同义名）。命中时返回父图标，不额外生成卡片。
    aliases: Vec<String>,
}
impl Catalog {
    fn search_index(&self) -> &[IconSearchEntry] {
        self.search_index.get_or_init(|| {
            let Some(icons) = self.data["icons"].as_object() else {
                return Vec::new();
            };
            let mut entries = Vec::with_capacity(icons.len());
            let mut position: HashMap<&str, usize> = HashMap::with_capacity(icons.len());
            for name in icons.keys() {
                let Ok(item) = self.item(name) else {
                    continue;
                };
                position.insert(name.as_str(), entries.len());
                entries.push(IconSearchEntry {
                    name: name.clone(),
                    style: item.style,
                    aliases: Vec::new(),
                });
            }
            // 别名指向父图标；父图标被过滤（隐藏、品牌、SVG 非法）时别名一起丢弃。
            if let Some(aliases) = self.data["aliases"].as_object() {
                for (alias, value) in aliases {
                    let Some(parent) = value["parent"].as_str() else {
                        continue;
                    };
                    let Some(index) = position.get(parent).copied() else {
                        continue;
                    };
                    entries[index].aliases.push(alias.clone());
                }
            }
            entries
        })
    }
    fn validate(&self) -> Result<(), String> {
        definition(&self.collection)?;
        if self.data["prefix"] != self.collection
            || self.data["icons"].as_object().is_none()
            || digest(&serde_json::to_vec(&self.data).map_err(|e| e.to_string())?) != self.revision
        {
            return Err("图标缓存校验失败，请更新图标库".into());
        }
        Ok(())
    }
    fn info(&self) -> Result<MaterialCollection, String> {
        let mut info = definition(&self.collection)?;
        info.version = Some(self.version.clone());
        info.cached_at = Some(self.cached_at.clone());
        info.count = self.data["icons"]
            .as_object()
            .map_or(0, |icons| icons.len() as u32);
        Ok(info)
    }
    fn item(&self, name: &str) -> Result<MaterialItem, String> {
        if !safe_name(name) || is_brand(name) {
            return Err("素材名称无效或属于品牌标识".into());
        }
        let icon = &self.data["icons"][name];
        if icon.is_null() || icon["hidden"].as_bool() == Some(true) {
            return Err("素材不存在或已隐藏".into());
        }
        let body = icon["body"].as_str().ok_or("素材缺少 SVG 内容")?;
        let width = icon["width"]
            .as_u64()
            .or(self.data["width"].as_u64())
            .unwrap_or(24) as u32;
        let height = icon["height"]
            .as_u64()
            .or(self.data["height"].as_u64())
            .unwrap_or(24) as u32;
        if width == 0 || height == 0 || width > 2048 || height > 2048 {
            return Err("SVG 画布范围无效".into());
        }
        let rotate = icon["rotate"].as_i64().unwrap_or(0).rem_euclid(4);
        let flip_x = if icon["hFlip"].as_bool() == Some(true) {
            -1
        } else {
            1
        };
        let flip_y = if icon["vFlip"].as_bool() == Some(true) {
            -1
        } else {
            1
        };
        let body = if rotate != 0 || flip_x != 1 || flip_y != 1 {
            format!("<g transform=\"translate({} {}) rotate({}) scale({flip_x} {flip_y}) translate(-{} -{})\">{body}</g>", width as f64/2., height as f64/2., rotate*90, width as f64/2., height as f64/2.)
        } else {
            body.to_owned()
        };
        let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\">{body}</svg>");
        validate_svg(&svg)?;
        let style = if name.ends_with("-filled") || name.ends_with("-solid") {
            "filled"
        } else {
            "outline"
        };
        Ok(MaterialItem {
            asset: MaterialRef {
                collection: self.collection.clone(),
                revision: self.revision.clone(),
                name: name.into(),
            },
            version: self.version.clone(),
            svg,
            width,
            height,
            style: style.into(),
            license: definition(&self.collection)?.license,
            source_url: format!(
                "https://icon-sets.iconify.design/{}/{}/",
                self.collection, name
            ),
        })
    }
}
fn safe_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() < 160
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn is_brand(name: &str) -> bool {
    name.starts_with("brand-")
        || [
            "github",
            "gitlab",
            "facebook",
            "twitter",
            "twitch",
            "youtube",
            "linkedin",
            "instagram",
            "figma",
            "dribbble",
            "codesandbox",
            "codepen",
            "slack",
            "trello",
            "framer",
            "chrome",
            "microsoft",
            "google",
            "apple",
            "amazon",
            "android",
            "windows",
            "xbox",
            "edge",
            "skype",
            "teams",
            "onedrive",
            "sharepoint",
            "powerpoint",
            "excel",
            "outlook",
            "onenote",
        ]
        .iter()
        .any(|brand| name == *brand || name.starts_with(&format!("{brand}-")))
}
fn read_catalog(path: &Path) -> Result<Arc<Catalog>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let length = file.metadata().map_err(|e| e.to_string())?.len();
    if length > MAX_CATALOG as u64 {
        return Err("缓存文件过大".into());
    }
    // Parsing a raw File performs tiny reads. Read bounded bytes in bulk first.
    let mut bytes = Vec::with_capacity(length as usize);
    file.take(MAX_CATALOG as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_CATALOG {
        return Err("缓存文件过大".into());
    }
    let catalog: Catalog = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    catalog.validate()?;
    Ok(Arc::new(catalog))
}
fn cached(state: &MaterialsState, id: &str) -> Result<Option<Arc<Catalog>>, String> {
    if let Some(catalog) = state
        .catalogs
        .lock()
        .map_err(|_| "缓存锁失败")?
        .get(id)
        .cloned()
    {
        return Ok(Some(catalog));
    }
    let directory = root().join(id);
    if !directory.exists() {
        return Ok(None);
    }
    let mut paths: Vec<_> = std::fs::read_dir(directory)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().is_some_and(|e| e == "json"))
        .collect();
    if paths.is_empty() {
        return Ok(None);
    }
    paths.sort_by_key(|entry| {
        std::cmp::Reverse(entry.metadata().ok().and_then(|m| m.modified().ok()))
    });
    for entry in paths {
        if let Ok(catalog) = read_catalog(&entry.path()) {
            if catalog.collection == id {
                state
                    .catalogs
                    .lock()
                    .map_err(|_| "缓存锁失败")?
                    .insert(id.into(), catalog.clone());
                return Ok(Some(catalog));
            }
        }
    }
    Err("图标缓存损坏，请联网更新图标库".into())
}
fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("无法新建文件（已有文件不会覆盖）：{e}"))?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = std::fs::remove_file(path);
        return Err(error.to_string());
    }
    Ok(())
}
/// 归档写盘：整包一次 write_all 中途没有检查点，所以按块写，每块之间看一次取消。
/// 失败或取消都删掉半成品，保证「要么完整文件，要么没有」；进度在 sync 成功后才到 100%。
fn write_archive(
    path: &Path,
    bytes: &[u8],
    cancel: &AtomicBool,
    activity: Option<&TransferHandle>,
) -> Result<(), String> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("无法新建文件（已有文件不会覆盖）：{e}"))?;
    let total = bytes.len().max(1);
    let mut written = 0usize;
    let mut failure = None;
    for chunk in bytes.chunks(WRITE_CHUNK) {
        if let Err(error) = check(cancel) {
            failure = Some(error);
            break;
        }
        if let Err(error) = file.write_all(chunk) {
            failure = Some(error.to_string());
            break;
        }
        written += chunk.len();
        if let Some(activity) = activity {
            activity.progress(Some(
                ARCHIVE_SHARE + WRITE_SPAN * written as f64 / total as f64,
            ));
        }
    }
    let result = match failure {
        Some(error) => Err(error),
        None => file.sync_all().map_err(|e| e.to_string()),
    };
    drop(file);
    if let Err(error) = result {
        let _ = std::fs::remove_file(path);
        return Err(error);
    }
    if let Some(activity) = activity {
        activity.progress(Some(1.0));
    }
    Ok(())
}
async fn http(
    client: &reqwest::Client,
    url: &str,
    limit: usize,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, String> {
    tokio::select! {
        _ = cancelled(cancel) => Err("任务已取消".into()),
        result = async { let response = client.get(url).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?; crate::bounded_http::read_limited(response, limit).await } => result,
    }
}
fn unpack(bytes: &[u8]) -> Result<(Value, Value), String> {
    let decoder = flate2::read::GzDecoder::new(bytes).take(MAX_CATALOG as u64);
    let mut archive = tar::Archive::new(decoder);
    let mut data = None;
    let mut info = None;
    for entry in archive.entries().map_err(|e| e.to_string())? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let path = entry
            .path()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into_owned();
        if path != "package/icons.json" && path != "package/info.json" {
            continue;
        }
        if !entry.header().entry_type().is_file() || entry.size() > MAX_CATALOG as u64 {
            return Err("图标包内容无效".into());
        }
        let mut content = Vec::new();
        entry.read_to_end(&mut content).map_err(|e| e.to_string())?;
        let value = serde_json::from_slice(&content).map_err(|e| e.to_string())?;
        if path.ends_with("icons.json") {
            if data.replace(value).is_some() {
                return Err("图标包含重复数据".into());
            }
        } else if info.replace(value).is_some() {
            return Err("图标包含重复元数据".into());
        }
    }
    Ok((
        data.ok_or("图标包缺少数据")?,
        info.ok_or("图标包缺少许可元数据")?,
    ))
}
async fn fetch_catalog(id: &str, cancel: &AtomicBool) -> Result<Arc<Catalog>, String> {
    let client = super::network_proxy::builder_for(&super::network_proxy::get_network_proxy()?)?
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(45))
        .user_agent("lml-tool-materials/1")
        .build()
        .map_err(|e| e.to_string())?;
    let metadata: Value = serde_json::from_slice(
        &http(
            &client,
            &format!("https://registry.npmjs.org/@iconify-json%2F{id}/latest"),
            1024 * 1024,
            cancel,
        )
        .await?,
    )
    .map_err(|e| e.to_string())?;
    let version = metadata["version"].as_str().ok_or("图标库缺少版本")?;
    if version.len() > 40
        || version.split('.').count() != 3
        || !version
            .split('.')
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err("图标库版本无效".into());
    }
    let expected_license = if id == "lucide" { "ISC" } else { "MIT" };
    if metadata["name"] != format!("@iconify-json/{id}") || metadata["license"] != expected_license
    {
        return Err("图标库许可发生变化，已暂停接入".into());
    }
    let url = format!("https://registry.npmjs.org/@iconify-json/{id}/-/{id}-{version}.tgz");
    if metadata["dist"]["tarball"] != url {
        return Err("图标包下载地址不匹配".into());
    }
    let bytes = http(&client, &url, 16 * 1024 * 1024, cancel).await?;
    let integrity = format!("sha512-{}", STANDARD.encode(Sha512::digest(&bytes)));
    if metadata["dist"]["integrity"] != integrity {
        return Err("图标包完整性校验失败".into());
    }
    let (data, info) = unpack(&bytes)?;
    if info["license"]["spdx"] != expected_license || info["palette"] == true {
        return Err("图标库许可或配色与已批准范围不匹配".into());
    }
    let catalog = Arc::new(Catalog {
        collection: id.into(),
        version: version.into(),
        revision: digest(&serde_json::to_vec(&data).map_err(|e| e.to_string())?),
        cached_at: chrono::Utc::now().to_rfc3339(),
        integrity,
        data,
        search_index: OnceLock::new(),
    });
    catalog.validate()?;
    check(cancel)?;
    Ok(catalog)
}
async fn download_catalog(
    state: &MaterialsState,
    id: &str,
    cancel: &AtomicBool,
) -> Result<Arc<Catalog>, String> {
    let catalog = fetch_catalog(id, cancel).await?;
    let directory = root().join(id);
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    persist_catalog(&directory, &catalog)?;
    state
        .catalogs
        .lock()
        .map_err(|_| "缓存锁失败")?
        .insert(id.into(), catalog.clone());
    Ok(catalog)
}
fn persist_catalog(directory: &Path, catalog: &Catalog) -> Result<(), String> {
    let path = directory.join(format!("{}.json", catalog.revision));
    if path.exists() {
        if read_catalog(&path).is_ok_and(|existing| {
            existing.collection == catalog.collection && existing.revision == catalog.revision
        }) {
            return Ok(());
        }
        // A new immutable snapshot repairs the cache without replacing existing files.
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        return write_new(
            &directory.join(format!("{}-{nonce}.json", catalog.revision)),
            &serde_json::to_vec(catalog).map_err(|e| e.to_string())?,
        );
    }
    write_new(
        &path,
        &serde_json::to_vec(catalog).map_err(|e| e.to_string())?,
    )
}
fn read_revision(directory: &Path, asset: &MaterialRef) -> Result<Arc<Catalog>, String> {
    let canonical = directory.join(format!("{}.json", asset.revision));
    let candidates = std::iter::once(canonical).chain(
        std::fs::read_dir(directory)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == "json")
                    && path.file_stem().is_some_and(|name| {
                        name.to_string_lossy()
                            .starts_with(&format!("{}-", asset.revision))
                    })
            }),
    );
    for path in candidates {
        if let Ok(catalog) = read_catalog(&path) {
            if catalog.collection == asset.collection && catalog.revision == asset.revision {
                return Ok(catalog);
            }
        }
    }
    Err("素材缓存缺失或损坏，请联网更新图标库".into())
}
fn notify(
    output: &Channel<MaterialProgress>,
    key: &str,
    status: &str,
    completed: u32,
    total: u32,
    error: Option<String>,
) {
    let _ = output.send(MaterialProgress {
        key: key.into(),
        status: status.into(),
        completed,
        total,
        error,
    });
}
async fn load(
    state: MaterialsState,
    id: &'static str,
    offline: bool,
    refresh: bool,
    cancel: Arc<AtomicBool>,
    output: Channel<MaterialProgress>,
) -> (Option<Arc<Catalog>>, MaterialCollection) {
    let mut status = definition(id).expect("curated source");
    let lock = tokio::select! { _ = cancelled(&cancel) => return (None, status), lock = state.locks[id].lock() => lock };
    let cached_state = state.clone();
    let (previous, cache_error) = match crate::blocking::run(move || cached(&cached_state, id))
        .await
        .and_then(|result| result)
    {
        Ok(previous) => (previous, None),
        Err(error) => (None, Some(error)),
    };
    if !refresh {
        if let Some(catalog) = previous.clone() {
            status = catalog.info().unwrap_or(status);
            notify(&output, id, "cached", 1, 1, None);
            drop(lock);
            return (Some(catalog), status);
        }
    }
    if offline {
        status.error =
            Some(cache_error.unwrap_or_else(|| "尚未缓存，请联网搜索或更新图标库".into()));
        notify(&output, id, "unavailable", 0, 1, status.error.clone());
        return (None, status);
    }
    notify(&output, id, "downloading", 0, 1, None);
    match download_catalog(&state, id, &cancel).await {
        Ok(catalog) => {
            status = catalog.info().unwrap_or(status);
            notify(&output, id, "ready", 1, 1, None);
            (Some(catalog), status)
        }
        Err(error) => {
            if let Some(ref catalog) = previous {
                status = catalog.info().unwrap_or(status);
            }
            status.error = Some(error.clone());
            notify(
                &output,
                id,
                if previous.is_some() {
                    "cached"
                } else {
                    "failed"
                },
                0,
                1,
                Some(error),
            );
            (previous, status)
        }
    }
}

const WORDS: &[(&str, &[&str])] = &[
    ("文件夹", &["folder", "directory"]),
    ("购物车", &["shopping-cart", "cart"]),
    ("服务器", &["server", "database"]),
    ("数据库", &["database"]),
    ("放大镜", &["search", "zoom"]),
    ("搜索", &["search", "find", "magnifying-glass"]),
    ("查找", &["search", "find"]),
    ("设置", &["settings", "gear", "cog"]),
    ("下载", &["download", "arrow-down-tray"]),
    ("上传", &["upload", "arrow-up-tray"]),
    ("用户", &["user", "person"]),
    ("账号", &["user", "account"]),
    ("首页", &["home", "house"]),
    ("文件", &["file", "document"]),
    ("文档", &["file", "document"]),
    ("图片", &["image", "photo", "picture"]),
    ("邮件", &["mail", "envelope"]),
    ("通知", &["bell", "notification", "alert"]),
    ("安全", &["shield", "lock"]),
    ("锁", &["lock"]),
    ("删除", &["trash", "delete"]),
    ("编辑", &["edit", "pencil"]),
    ("保存", &["save", "floppy"]),
    ("分享", &["share"]),
    ("图表", &["chart", "graph"]),
    ("云", &["cloud"]),
    ("时间", &["clock", "time"]),
    ("日历", &["calendar"]),
    ("电话", &["phone"]),
    ("播放", &["play"]),
    ("暂停", &["pause"]),
    ("关闭", &["close", "x-mark"]),
    ("添加", &["add", "plus"]),
    ("刷新", &["refresh", "arrow-path"]),
    ("返回", &["arrow-left", "back"]),
    ("链接", &["link"]),
    ("网络", &["network", "wifi"]),
    ("音量", &["volume", "speaker"]),
    ("收藏", &["star", "heart"]),
];
fn expand(query: &str) -> Vec<Vec<String>> {
    let lower = query.trim().to_lowercase();
    let mut rest = lower.as_str();
    let mut groups = Vec::new();
    while !rest.is_empty() {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        if let Some((word, synonyms)) = WORDS.iter().find(|(word, _)| rest.starts_with(word)) {
            groups.push(synonyms.iter().map(|s| s.to_string()).collect());
            rest = &rest[word.len()..];
        } else {
            let end = rest
                .char_indices()
                .skip(1)
                .find(|(i, c)| {
                    c.is_whitespace() || WORDS.iter().any(|(word, _)| rest[*i..].starts_with(word))
                })
                .map_or(rest.len(), |(i, _)| i);
            groups.push(vec![rest[..end].to_owned()]);
            rest = &rest[end..];
        }
    }
    groups
}
fn score(name: &str, groups: &[Vec<String>]) -> Option<u32> {
    let mut total = 0;
    for group in groups {
        let best = group
            .iter()
            .filter_map(|term| {
                if name == term {
                    Some(100)
                } else if name.starts_with(term) {
                    Some(80)
                } else if name.contains(term) {
                    Some(40)
                } else {
                    None
                }
            })
            .max()?;
        total += best;
    }
    Some(total)
}
/// 名称与别名一起计分，取较高者：别名命中不改变返回的图标，只扩大可搜到的措辞。
fn score_entry(entry: &IconSearchEntry, groups: &[Vec<String>]) -> Option<u32> {
    let mut best = score(&entry.name, groups);
    for alias in &entry.aliases {
        if let Some(value) = score(alias, groups) {
            best = Some(best.map_or(value, |current| current.max(value)));
        }
    }
    best
}
fn search_catalogs(
    request: &MaterialSearchRequest,
    catalogs: &[Arc<Catalog>],
    statuses: Vec<MaterialCollection>,
) -> Result<MaterialSearchResult, String> {
    let groups = expand(&request.query);
    let mut candidates = Vec::new();
    for catalog in catalogs {
        for entry in catalog.search_index() {
            if request.style == "all" || entry.style == request.style {
                if let Some(score) = score_entry(entry, &groups) {
                    candidates.push((score, catalog, entry));
                }
            }
        }
    }
    candidates.sort_by(|(a, x, i), (b, y, j)| {
        b.cmp(a)
            .then_with(|| x.collection.cmp(&y.collection))
            .then_with(|| i.name.cmp(&j.name))
    });
    let total = candidates.len() as u32;
    Ok(MaterialSearchResult {
        items: candidates
            .into_iter()
            .skip(request.offset as usize)
            .take(request.limit as usize)
            .map(|(_, catalog, entry)| catalog.item(&entry.name))
            .collect::<Result<_, _>>()?,
        total,
        offset: request.offset,
        expanded_queries: groups.into_iter().flatten().collect(),
        collections: statuses,
    })
}
#[tauri::command]
pub async fn materials_search(
    state: tauri::State<'_, MaterialsState>,
    id: String,
    request: MaterialSearchRequest,
    output: Channel<MaterialProgress>,
) -> Result<MaterialSearchResult, crate::error::AppError> {
    materials_search_cmd_inner(state.inner().clone(), id, request, output)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn materials_search_cmd_inner(
    state: MaterialsState,
    id: String,
    request: MaterialSearchRequest,
    output: Channel<MaterialProgress>,
) -> Result<MaterialSearchResult, String> {
    if request.query.len() > 512
        || request.query.chars().count() > 128
        || !(1..=96).contains(&request.limit)
        || request.offset > 100000
        || !["all", "outline", "filled"].contains(&request.style.as_str())
    {
        return Err("搜索条件无效".into());
    }
    if request.collection != "all" {
        definition(&request.collection)?;
    }
    let (_job, cancel) = reserve(&state, &id)?;
    let activity = begin_transfer("素材搜索", cancel_hook(&cancel));
    activity.detail(if request.collection == "all" {
        format!("全部图标库 · {}", request.query.trim())
    } else {
        format!("{} · {}", request.collection, request.query.trim())
    });
    let outcome = search_materials(state, request, output, cancel.clone(), &activity).await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn search_materials(
    state: MaterialsState,
    request: MaterialSearchRequest,
    output: Channel<MaterialProgress>,
    cancel: Arc<AtomicBool>,
    activity: &TransferHandle,
) -> Result<MaterialSearchResult, String> {
    let total = IDS
        .iter()
        .filter(|source| request.collection == "all" || request.collection == **source)
        .count()
        .max(1);
    let mut tasks = tokio::task::JoinSet::new();
    for source in IDS {
        if request.collection == "all" || request.collection == source {
            tasks.spawn(load(
                state.clone(),
                source,
                request.offline,
                request.refresh,
                cancel.clone(),
                output.clone(),
            ));
        }
    }
    let mut catalogs = Vec::new();
    let mut statuses = Vec::new();
    let mut done = 0_usize;
    while let Some(result) = tasks.join_next().await {
        let (catalog, status) = result.map_err(|e| e.to_string())?;
        if let Some(catalog) = catalog {
            catalogs.push(catalog);
        }
        statuses.push(status);
        done += 1;
        activity.progress(Some(done as f64 / total as f64));
    }
    check(&cancel)?;
    statuses.sort_by(|a, b| a.id.cmp(&b.id));
    crate::blocking::run(move || {
        check(&cancel)?;
        let result = search_catalogs(&request, &catalogs, statuses);
        check(&cancel)?;
        result
    })
    .await?
}

fn validate_svg(svg: &str) -> Result<(), String> {
    if svg.len() > 128 * 1024 {
        return Err("单个 SVG 过大".into());
    }
    let mut reader = Reader::from_str(svg);
    let mut count = 0;
    loop {
        match reader.read_event().map_err(|_| "SVG 格式无效")? {
            Event::Start(ref element) | Event::Empty(ref element) => {
                count += 1;
                if count > 2048 {
                    return Err("SVG 元素过多".into());
                }
                let name = element.name();
                let tag = name.as_ref();
                if ![
                    "svg",
                    "path",
                    "g",
                    "rect",
                    "circle",
                    "ellipse",
                    "line",
                    "polyline",
                    "polygon",
                    "defs",
                    "clipPath",
                    "mask",
                    "linearGradient",
                    "radialGradient",
                    "stop",
                ]
                .contains(&tag)
                {
                    return Err(format!("不支持的 SVG 元素：{tag}"));
                }
                for attribute in element.attributes() {
                    let attribute = attribute.map_err(|_| "SVG 属性无效")?;
                    let key = attribute.key.as_ref();
                    if ![
                        "xmlns",
                        "width",
                        "height",
                        "viewBox",
                        "fill",
                        "fill-rule",
                        "fill-opacity",
                        "stroke",
                        "stroke-width",
                        "stroke-linecap",
                        "stroke-linejoin",
                        "stroke-miterlimit",
                        "stroke-dasharray",
                        "stroke-dashoffset",
                        "stroke-opacity",
                        "opacity",
                        "d",
                        "transform",
                        "x",
                        "y",
                        "x1",
                        "y1",
                        "x2",
                        "y2",
                        "cx",
                        "cy",
                        "r",
                        "rx",
                        "ry",
                        "points",
                        "id",
                        "clip-path",
                        "clip-rule",
                        "mask",
                        "offset",
                        "stop-color",
                        "stop-opacity",
                        "gradientUnits",
                        "gradientTransform",
                        "fx",
                        "fy",
                    ]
                    .contains(&key)
                    {
                        return Err(format!("不支持的 SVG 属性：{key}"));
                    }
                    let value = attribute
                        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                        .map_err(|_| "SVG 属性编码无效")?;
                    if key == "xmlns" && value != "http://www.w3.org/2000/svg" {
                        return Err("SVG 命名空间无效".into());
                    }
                    if key != "xmlns"
                        && (value.contains(['\\', ';', '<', '>'])
                            || value.contains("://")
                            || value.to_lowercase().contains("data:")
                            || value.to_lowercase().contains("url")
                                && !(value.starts_with("url(#")
                                    && value.ends_with(')')
                                    && value[5..value.len() - 1].bytes().all(|b| {
                                        b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
                                    })))
                    {
                        return Err("SVG 包含外部引用或不支持的属性值".into());
                    }
                }
            }
            Event::DocType(_) | Event::PI(_) | Event::CData(_) => {
                return Err("SVG 含不支持的声明".into())
            }
            Event::Text(text) if !text.as_ref().trim().is_empty() => {
                return Err("图标含不支持的文本".into())
            }
            Event::GeneralRef(reference)
                if !crate::xml::reference_text(&reference)?.trim().is_empty() =>
            {
                return Err("图标含不支持的文本".into())
            }
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(())
}
fn validate_export(request: &MaterialExportRequest) -> Result<(), String> {
    if request.items.is_empty()
        || request.items.len() > 200
        || !["svg", "png"].contains(&request.format.as_str())
        || !(16..=1024).contains(&request.size)
        || request.color.len() != 7
        || !request.color.starts_with('#')
        || !request.color[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("导出参数无效：最多 200 项，尺寸 16–1024 px，颜色使用十六进制格式".into());
    }
    let mut keys = HashSet::new();
    for asset in &request.items {
        definition(&asset.collection)?;
        if !safe_name(&asset.name)
            || asset.revision.len() != 64
            || !asset.revision.bytes().all(|b| b.is_ascii_hexdigit())
            || !keys.insert((&asset.collection, &asset.revision, &asset.name))
        {
            return Err("素材标识无效或重复".into());
        }
    }
    Ok(())
}
fn export_svg(item: &MaterialItem, size: u32, color: &str) -> Result<String, String> {
    let height = ((size as f64 * item.height as f64 / item.width as f64).round() as u32).max(1);
    export_svg_dimensions(item, size, height, color)
}
fn export_svg_dimensions(
    item: &MaterialItem,
    width: u32,
    height: u32,
    color: &str,
) -> Result<String, String> {
    let body = item
        .svg
        .split_once('>')
        .ok_or("SVG 内容无效")?
        .1
        .strip_suffix("</svg>")
        .ok_or("SVG 内容无效")?;
    let source = definition(&item.asset.collection)?;
    let notice = format!(
        "{}\n{}\n{}",
        item.source_url,
        source.license_url,
        license(&item.asset.collection)?
    )
    .replace('&', "&amp;")
    .replace('<', "&lt;")
    .replace('>', "&gt;");
    Ok(format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {} {}\" color=\"{color}\"><metadata>{notice}</metadata>{}</svg>", item.width, item.height, body.replace("currentColor", color)))
}
fn validate_png_copy(asset: &MaterialRef, long_edge: u32, color: &str) -> Result<(), String> {
    if ![512, 1024, 2048, 4096].contains(&long_edge) {
        return Err("PNG 复制长边仅支持 512、1024、2048 或 4096 px".into());
    }
    validate_export(&MaterialExportRequest {
        items: vec![asset.clone()],
        format: "png".into(),
        size: 24,
        color: color.into(),
    })
}
fn copy_png_bytes(
    item: &MaterialItem,
    long_edge: u32,
    color: &str,
) -> Result<clipboard::CopyImage, String> {
    validate_png_copy(&item.asset, long_edge, color)?;
    let scale = f64::from(long_edge) / f64::from(item.width.max(item.height));
    let width = (f64::from(item.width) * scale).round().max(1.0) as u32;
    let height = (f64::from(item.height) * scale).round().max(1.0) as u32;
    // Rasterize vector paths at the requested resolution; never enlarge a small bitmap.
    let svg = export_svg_dimensions(item, width, height, color)?;
    clipboard::render_copy(&svg, &icon_notice(item)?)
}
fn resolve(
    asset: &MaterialRef,
    catalogs: &mut HashMap<String, Arc<Catalog>>,
) -> Result<MaterialItem, String> {
    let key = format!("{}:{}", asset.collection, asset.revision);
    if !catalogs.contains_key(&key) {
        let catalog = read_revision(&root().join(&asset.collection), asset)?;
        catalogs.insert(key.clone(), catalog);
    }
    catalogs[&key].item(&asset.name)
}
fn archive(
    request: &MaterialExportRequest,
    cancel: &AtomicBool,
    output: &Channel<MaterialProgress>,
    activity: Option<&TransferHandle>,
) -> Result<Vec<u8>, String> {
    archive_with_catalogs(request, cancel, output, activity, &mut HashMap::new())
}
fn archive_with_catalogs(
    request: &MaterialExportRequest,
    cancel: &AtomicBool,
    output: &Channel<MaterialProgress>,
    activity: Option<&TransferHandle>,
    catalogs: &mut HashMap<String, Arc<Catalog>>,
) -> Result<Vec<u8>, String> {
    validate_export(request)?;
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut notices = BTreeMap::new();
    let mut manifest = Vec::new();
    let mut bytes_total = 0;
    for (index, asset) in request.items.iter().enumerate() {
        check(cancel)?;
        let key = format!("{}:{}:{}", asset.collection, asset.revision, asset.name);
        notify(
            output,
            &key,
            "exporting",
            index as u32,
            request.items.len() as u32,
            None,
        );
        if let Some(activity) = activity {
            let fraction = index as f64 / request.items.len() as f64;
            activity.progress(Some(ARCHIVE_SHARE * fraction));
        }
        let item = resolve(asset, catalogs)?;
        let svg = export_svg(&item, request.size, &request.color)?;
        let bytes = if request.format == "svg" {
            svg.into_bytes()
        } else {
            clipboard::render_png(&svg, &icon_notice(&item)?)?
        };
        bytes_total += bytes.len();
        if bytes_total > MAX_EXPORT {
            return Err("导出内容超过 64 MiB，请减少选择数量或尺寸".into());
        }
        let filename = format!(
            "icons/{}-{}-{}.{}",
            asset.collection,
            asset.name,
            &asset.revision[..8],
            request.format
        );
        zip.start_file(&filename, options)
            .map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
        let catalog = &catalogs[&format!("{}:{}", asset.collection, asset.revision)];
        manifest.push(json!({"file":filename, "asset":asset, "packageVersion":item.version, "packageUrl":format!("https://registry.npmjs.org/@iconify-json/{}/-/{0}-{}.tgz",asset.collection,item.version), "packageIntegrity":catalog.integrity, "sourceUrl":item.source_url, "license":item.license, "licenseSha256":digest(license(&asset.collection)?.as_bytes()), "sha256":digest(&bytes), "modifications":{"size":request.size,"color":request.color,"format":request.format}}));
        notices.insert(asset.collection.clone(), definition(&asset.collection)?);
        notify(
            output,
            &key,
            "prepared",
            (index + 1) as u32,
            request.items.len() as u32,
            None,
        );
        if let Some(activity) = activity {
            let fraction = (index + 1) as f64 / request.items.len() as f64;
            activity.progress(Some(ARCHIVE_SHARE * fraction));
        }
    }
    let mut text = String::new();
    for (id, source) in notices {
        zip.start_file(format!("LICENSES/{id}.txt"), options)
            .map_err(|e| e.to_string())?;
        zip.write_all(license(&id)?.as_bytes())
            .map_err(|e| e.to_string())?;
        text.push_str(&format!(
            "{}\n{}\n{}\n完整许可见 LICENSES/{}.txt\n\n",
            source.name, source.source_url, source.license_url, id
        ));
    }
    for (name, bytes) in [("THIRD_PARTY_NOTICES.txt", text.into_bytes()), ("LICENSES/provenance.json", LICENSE_PROVENANCE.as_bytes().to_vec()), ("asset-manifest.json", serde_json::to_vec_pretty(&json!({"schemaVersion":1,"exportedAt":chrono::Utc::now().to_rfc3339(),"items":manifest})).map_err(|e| e.to_string())?)] { zip.start_file(name, options).map_err(|e| e.to_string())?; zip.write_all(&bytes).map_err(|e| e.to_string())?; }
    check(cancel)?;
    Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
}
#[tauri::command]
pub async fn materials_export(
    app: tauri::AppHandle,
    state: tauri::State<'_, MaterialsState>,
    id: String,
    request: MaterialExportRequest,
    output: Channel<MaterialProgress>,
) -> Result<Option<MaterialExportResult>, crate::error::AppError> {
    materials_export_cmd_inner(app, state.inner(), id, request, output)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn materials_export_cmd_inner(
    app: tauri::AppHandle,
    state: &MaterialsState,
    id: String,
    request: MaterialExportRequest,
    output: Channel<MaterialProgress>,
) -> Result<Option<MaterialExportResult>, String> {
    validate_export(&request)?;
    let (job, cancel) = reserve(state, &id)?;
    // 先登记这一行再弹保存对话框：用户挑路径的这段时间如果一行都没有，面板就
    // 看不出有个导出排在前面。取消钩子等路径定了再挂（arm），所以等待期间不给按钮。
    let activity = Arc::new(begin_transfer("素材导出", None));
    activity.detail("等待选择保存位置");
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(format!(
            "materials-{}.zip",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        ))
        .add_filter("素材与许可归档", &["zip"])
        .save_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(file) = rx.await.map_err(|_| "保存对话框失败")? else {
        // 放弃选择：句柄一丢，这一行自动从面板撤掉。
        return Ok(None);
    };
    let target = file.into_path().map_err(|_| "仅支持本地文件路径")?;
    activity.arm(cancel_hook(&cancel));
    activity.detail(format!(
        "导出 {} 项 · {}",
        request.items.len(),
        request.format.to_uppercase()
    ));
    let outcome = export_materials(
        job,
        request,
        output,
        cancel.clone(),
        target,
        activity.clone(),
    )
    .await;
    finish_shared(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn export_materials(
    job: Job,
    request: MaterialExportRequest,
    output: Channel<MaterialProgress>,
    cancel: Arc<AtomicBool>,
    target: PathBuf,
    activity: Arc<TransferHandle>,
) -> Result<Option<MaterialExportResult>, String> {
    let report = activity;
    crate::blocking::run(move || {
        let _job = job;
        let bytes = archive(&request, &cancel, &output, Some(report.as_ref()))?;
        check(&cancel)?;
        write_archive(&target, &bytes, &cancel, Some(report.as_ref()))?;
        for asset in &request.items {
            notify(
                &output,
                &format!("{}:{}:{}", asset.collection, asset.revision, asset.name),
                "completed",
                1,
                1,
                None,
            );
        }
        Ok(Some(MaterialExportResult {
            path: target.to_string_lossy().into_owned(),
            files: request.items.len() as u32,
        }))
    })
    .await?
}
#[tauri::command]
pub async fn materials_copy_svg(
    asset: MaterialRef,
    size: u32,
    color: String,
) -> Result<String, crate::error::AppError> {
    materials_copy_svg_cmd_inner(asset, size, color)
        .await
        .map_err(crate::error::AppError::InvalidInput)
}
async fn materials_copy_svg_cmd_inner(
    asset: MaterialRef,
    size: u32,
    color: String,
) -> Result<String, String> {
    validate_export(&MaterialExportRequest {
        items: vec![asset.clone()],
        format: "svg".into(),
        size,
        color: color.clone(),
    })?;
    crate::blocking::run(move || {
        let item = resolve(&asset, &mut HashMap::new())?;
        export_svg(&item, size, &color)
    })
    .await?
}

/// 手绘索引的输入格式：每个可检索图标一行，五段用制表符分隔。
/// 段序为名称、风格、宽、高、SVG 原文；前端按第一段作 id、最后一段建索引。
fn sketch_pack(catalog: &Catalog) -> Result<Vec<u8>, String> {
    let icons = catalog.data["icons"]
        .as_object()
        .ok_or("图标库缺少图标数据")?;
    let mut out = String::with_capacity(icons.len() * 360);
    let mut kept = 0usize;
    for name in icons.keys() {
        // 与搜索同一套过滤：隐藏、品牌、名称不合法与 SVG 校验失败的一律不进索引。
        let Ok(item) = catalog.item(name) else {
            continue;
        };
        out.push_str(name);
        out.push('\t');
        out.push_str(&item.style);
        out.push('\t');
        out.push_str(&item.width.to_string());
        out.push('\t');
        out.push_str(&item.height.to_string());
        out.push('\t');
        out.push_str(&item.svg);
        out.push('\n');
        kept += 1;
    }
    if kept == 0 {
        return Err("图标库没有可用于手绘索引的图标".into());
    }
    Ok(out.into_bytes())
}

/// 把已缓存的图标库导出成手绘索引的输入包。不联网，未缓存时明确报错。
#[tauri::command]
pub async fn materials_sketch_pack(
    state: tauri::State<'_, MaterialsState>,
    collection: String,
) -> Result<tauri::ipc::Response, crate::error::AppError> {
    materials_sketch_pack_cmd_inner(state.inner(), collection)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn materials_sketch_pack_cmd_inner(
    state: &MaterialsState,
    collection: String,
) -> Result<tauri::ipc::Response, String> {
    definition(&collection)?;
    let catalog = {
        let cached_in_memory = state
            .catalogs
            .lock()
            .map_err(|_| "缓存锁失败")?
            .get(&collection)
            .cloned();
        match cached_in_memory {
            Some(catalog) => catalog,
            None => cached(state, &collection)?.ok_or("图标库尚未缓存，请先联网更新图标库")?,
        }
    };
    let bytes = crate::blocking::run(move || sketch_pack(&catalog)).await??;
    Ok(tauri::ipc::Response::new(bytes))
}

fn catalog_for(state: &MaterialsState, collection: &str) -> Result<Arc<Catalog>, String> {
    if let Some(catalog) = state
        .catalogs
        .lock()
        .map_err(|_| "缓存锁失败")?
        .get(collection)
        .cloned()
    {
        return Ok(catalog);
    }
    cached(state, collection)?.ok_or_else(|| format!("图标库 {collection} 尚未缓存"))
}

/// 按引用取回完整图标：手绘与相似结果先拿到 id，再补齐 SVG、许可与来源。
/// 手绘结果来自内存索引，只有集合与名称，所以这里按集合取当前缓存，不用 revision 定位文件。
#[tauri::command]
pub async fn materials_resolve(
    state: tauri::State<'_, MaterialsState>,
    items: Vec<MaterialRef>,
) -> Result<Vec<MaterialItem>, crate::error::AppError> {
    materials_resolve_cmd_inner(state.inner().clone(), items)
        .await
        .map_err(crate::error::AppError::NotFound)
}
async fn materials_resolve_cmd_inner(
    state: MaterialsState,
    items: Vec<MaterialRef>,
) -> Result<Vec<MaterialItem>, String> {
    if items.is_empty() || items.len() > 512 {
        return Err("图标数量无效".into());
    }
    crate::blocking::run(move || {
        let mut catalogs: HashMap<String, Arc<Catalog>> = HashMap::new();
        let mut out = Vec::with_capacity(items.len());
        for asset in &items {
            definition(&asset.collection)?;
            let catalog = match catalogs.get(&asset.collection).cloned() {
                Some(catalog) => catalog,
                None => {
                    let catalog = catalog_for(&state, &asset.collection)?;
                    catalogs.insert(asset.collection.clone(), catalog.clone());
                    catalog
                }
            };
            out.push(catalog.item(&asset.name)?);
        }
        Ok(out)
    })
    .await?
}

fn icon_notice(item: &MaterialItem) -> Result<String, String> {
    Ok(format!(
        "{}\n{}\n{}",
        item.source_url,
        definition(&item.asset.collection)?.license_url,
        license(&item.asset.collection)?
    ))
}

#[tauri::command]
pub async fn materials_copy_png(
    window: tauri::WebviewWindow,
    asset: MaterialRef,
    long_edge: u32,
    color: String,
) -> Result<(), crate::error::AppError> {
    materials_copy_png_cmd_inner(window, asset, long_edge, color)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn materials_copy_png_cmd_inner(
    window: tauri::WebviewWindow,
    asset: MaterialRef,
    long_edge: u32,
    color: String,
) -> Result<(), String> {
    validate_png_copy(&asset, long_edge, &color)?;
    #[cfg(windows)]
    {
        let owner = window
            .hwnd()
            .map_err(|e| format!("无法取得窗口句柄：{e}"))?
            .0 as usize;
        crate::blocking::run(move || {
            let item = resolve(&asset, &mut HashMap::new())?;
            let image = copy_png_bytes(&item, long_edge, &color)?;
            clipboard::write_png(owner, &image)
        })
        .await?
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("PNG 复制仅支持 Windows 桌面应用".into())
    }
}

#[cfg(test)]
mod tests;

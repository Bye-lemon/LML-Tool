//! Brand logos are separate from commercially reusable generic icons.
use super::{
    begin_transfer, cancel_hook, check, clipboard, digest, finish_transfer, reserve, write_new,
    Job, MaterialExportResult, MaterialLogo, MaterialLogoPrepared, MaterialLogoRef,
    MaterialLogoSearchRequest, MaterialLogoSearchResult, MaterialLogoSource, MaterialProgress,
    MaterialsState,
};
use crate::activity::TransferHandle;
use base64::{engine::general_purpose::STANDARD, Engine};
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Digest;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::ipc::Channel;
use tauri_plugin_dialog::DialogExt;

const SOURCES: [&str; 3] = ["svgl", "svg-logos", "lobehub"];
const MAX_JSON: usize = 8 * 1024 * 1024;
const MAX_SVG: usize = 512 * 1024;
const RIGHTS: &str = "Logo 的商标和版权属于各品牌。库的代码许可不授予品牌使用权；使用前请核对品牌规范，不得暗示官方认可。";
#[derive(Clone)]
pub struct LogoCatalogState {
    catalogs: Arc<Mutex<HashMap<String, Arc<Catalog>>>>,
    locks: Arc<HashMap<&'static str, tokio::sync::Mutex<()>>>,
}
impl Default for LogoCatalogState {
    fn default() -> Self {
        Self {
            catalogs: Arc::new(Mutex::new(HashMap::new())),
            locks: Arc::new(
                SOURCES
                    .into_iter()
                    .map(|s| (s, tokio::sync::Mutex::new(())))
                    .collect(),
            ),
        }
    }
}
static NONCE: AtomicU64 = AtomicU64::new(0);
fn nonce() -> String {
    format!(
        "{}-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default(),
        NONCE.fetch_add(1, Ordering::Relaxed)
    )
}
fn root() -> PathBuf {
    crate::paths::config_dir().join("materials/logos")
}
fn hash_valid(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn definition(id: &str) -> Result<MaterialLogoSource, String> {
    let (name, url, license, license_url) = match id {
        "svgl" => (
            "Svgl",
            "https://svgl.app",
            "MIT",
            "https://github.com/pheralb/svgl/blob/main/LICENSE",
        ),
        "svg-logos" => (
            "SVG Logos",
            "https://svglogos.dev",
            "CC0-1.0",
            "https://github.com/gilbarbara/logos/blob/master/LICENSE.txt",
        ),
        "lobehub" => (
            "LobeHub Icons",
            "https://icons.lobehub.com",
            "MIT",
            "https://github.com/lobehub/lobe-icons/blob/master/LICENSE",
        ),
        _ => return Err("不支持的 Logo 来源".into()),
    };
    Ok(MaterialLogoSource {
        id: id.into(),
        name: name.into(),
        url: url.into(),
        license: license.into(),
        license_url: license_url.into(),
        count: 0,
        excluded_count: 0,
        cached_at: None,
        error: None,
    })
}
fn safe_file(value: &str) -> bool {
    value.len() <= 180
        && value.ends_with(".svg")
        && !value.starts_with('.')
        && !value.contains("..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}
fn safe_version(value: &str) -> bool {
    !value.is_empty()
        && value.len() < 50
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
        && value.bytes().next().is_some_and(|b| b.is_ascii_digit())
}
fn url(value: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(value).map_err(|_| "Logo 地址无效")?;
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
        || u.fragment().is_some()
    {
        return Err("Logo 地址必须是无凭据的 HTTPS 地址".into());
    }
    Ok(u)
}
fn asset_url(source: &str, value: &str) -> Result<reqwest::Url, String> {
    let u = url(value)?;
    if u.query().is_some() {
        return Err("Logo 文件地址不允许参数".into());
    }
    let p = u.path();
    let valid = match source {
        "svgl" => {
            u.host_str() == Some("svgl.app")
                && p.strip_prefix('/').is_some_and(|p| {
                    safe_file(p) || p.strip_prefix("library/").is_some_and(safe_file)
                })
        }
        "svg-logos" => {
            u.host_str() == Some("raw.githubusercontent.com")
                && p.strip_prefix("/gilbarbara/logos/master/logos/")
                    .is_some_and(safe_file)
        }
        "lobehub" => {
            u.host_str() == Some("unpkg.com")
                && p.strip_prefix("/@lobehub/icons-static-svg@")
                    .is_some_and(|p| {
                        let parts: Vec<_> = p.split('/').collect();
                        parts.len() == 3
                            && safe_version(parts[0])
                            && matches!(parts[1], "light" | "dark" | "icons")
                            && safe_file(parts[2])
                    })
        }
        _ => false,
    };
    if !valid {
        return Err(format!("Logo 文件不属于所选来源的官方资源：{value}"));
    }
    Ok(u)
}
fn link(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|s| url(s).is_ok())
        .map(str::to_string)
}
async fn fetch(value: &str, limit: usize, cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    let future = async {
        let u = url(value)?;
        if !matches!(
            u.host_str(),
            Some(
                "api.svgl.app"
                    | "svgl.app"
                    | "raw.githubusercontent.com"
                    | "registry.npmjs.org"
                    | "unpkg.com"
            )
        ) {
            return Err("非官方资源地址".into());
        }
        let addresses = crate::bounded_http::resolve_public_addresses(&u).await?;
        let builder = super::super::network_proxy::builder_for(
            &super::super::network_proxy::get_network_proxy()?,
        )?;
        let client = crate::bounded_http::pin_host(builder, &u, &addresses)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(35))
            .user_agent("lml-tool-logo-materials/1")
            .build()
            .map_err(|e| e.to_string())?;
        let response = client
            .get(u)
            .header(reqwest::header::ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(|e| format!("来源连接失败：{e}"))?
            .error_for_status()
            .map_err(|e| format!("来源响应失败：{e}"))?;
        crate::bounded_http::read_limited(response, limit).await
    };
    tokio::select! { _ = super::cancelled(cancel) => Err("任务已取消".into()), result = future => result }
}
fn json(bytes: &[u8]) -> Result<Value, String> {
    serde_json::from_slice(bytes).map_err(|e| format!("Logo 目录格式无效：{e}"))
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    source: String,
    revision: String,
    cached_at: String,
    license_text: String,
    excluded_count: u32,
    items: Vec<MaterialLogo>,
}
impl Catalog {
    fn content_digest(&self) -> Result<String, String> {
        let mut items = self.items.clone();
        for item in &mut items {
            item.asset.revision.clear();
        }
        Ok(digest(
            &serde_json::to_vec(&(
                self.source.clone(),
                self.license_text.clone(),
                self.excluded_count,
                items,
            ))
            .map_err(|e| e.to_string())?,
        ))
    }
    fn validate(&self) -> Result<(), String> {
        definition(&self.source)?;
        if self.items.is_empty()
            || self.items.len() > 30_000
            || self.license_text.len() < 50
            || self.license_text.len() > 64 * 1024
            || self.content_digest()? != self.revision
        {
            return Err("Logo 目录缓存校验失败，请更新来源".into());
        }
        let mut ids = HashSet::new();
        for item in &self.items {
            asset_url(&self.source, &item.preview_url)?;
            if item.asset.source != self.source
                || item.asset.revision != self.revision
                || item.asset.id != digest(item.preview_url.as_bytes())
                || item.asset.content_hash.is_some()
                || !ids.insert(&item.asset.id)
                || item.name.is_empty()
                || item.name.len() > 256
                || item.variant.len() > 256
                || !matches!(item.theme.as_str(), "any" | "light" | "dark")
                || item.brand_url.as_ref().is_some_and(|s| url(s).is_err())
                || item
                    .guidelines_url
                    .as_ref()
                    .is_some_and(|s| url(s).is_err())
            {
                return Err("Logo 目录记录无效".into());
            }
        }
        Ok(())
    }
    fn info(&self) -> Result<MaterialLogoSource, String> {
        let mut info = definition(&self.source)?;
        info.count = self.items.len() as u32;
        info.excluded_count = self.excluded_count;
        info.cached_at = Some(self.cached_at.clone());
        Ok(info)
    }
}
fn item(
    source: &str,
    name: &str,
    variant: &str,
    theme: &str,
    preview: &str,
    (brand, guidelines, integrity): (Option<String>, Option<String>, Option<String>),
) -> Result<MaterialLogo, String> {
    asset_url(source, preview)?;
    Ok(MaterialLogo {
        asset: MaterialLogoRef {
            source: source.into(),
            revision: String::new(),
            id: digest(preview.as_bytes()),
            content_hash: None,
        },
        name: name.into(),
        variant: variant.into(),
        theme: theme.into(),
        preview_url: preview.into(),
        brand_url: brand,
        guidelines_url: guidelines,
        integrity,
    })
}
fn normalize(source: &str, data: &Value, version: &str) -> Result<Vec<MaterialLogo>, String> {
    let mut out = Vec::new();
    if source == "lobehub" {
        if !safe_version(version)
            || data["version"].as_str() != Some(version)
            || data["package"] != "@lobehub/icons-static-svg"
        {
            return Err("LobeHub 静态包版本不匹配".into());
        }
        for entry in data["files"].as_array().ok_or("静态包目录缺少文件列表")? {
            let p = entry["path"].as_str().unwrap_or_default();
            let parts: Vec<_> = p.trim_start_matches('/').split('/').collect();
            if parts.len() != 2
                || !matches!(parts[0], "light" | "dark" | "icons")
                || !safe_file(parts[1])
            {
                continue;
            }
            let stem = parts[1].trim_end_matches(".svg");
            let name = stem
                .strip_suffix("-text-color")
                .or_else(|| stem.strip_suffix("-color"))
                .or_else(|| stem.strip_suffix("-text"))
                .unwrap_or(stem);
            let integrity = entry["integrity"]
                .as_str()
                .filter(|s| s.starts_with("sha256-"))
                .ok_or("静态包缺少 SHA256 校验")?;
            out.push(item(
                source,
                name,
                parts[1],
                if parts[0] == "icons" { "any" } else { parts[0] },
                &format!(
                    "https://unpkg.com/@lobehub/icons-static-svg@{version}/{}/{}",
                    parts[0], parts[1]
                ),
                (None, None, Some(integrity.into())),
            )?);
        }
    } else {
        for entry in data.as_array().ok_or("Logo 目录必须是列表")? {
            let name = entry[if source == "svgl" { "title" } else { "name" }]
                .as_str()
                .ok_or("Logo 缺少名称")?;
            let brand = link(&entry["url"]);
            if source == "svgl" {
                for field in ["route", "wordmark"] {
                    let label = if field == "route" { "图形" } else { "文字" };
                    if let Some(route) = entry[field].as_str() {
                        if asset_url(source, route).is_err() {
                            continue;
                        }
                        out.push(item(
                            source,
                            name,
                            label,
                            "any",
                            route,
                            (brand.clone(), link(&entry["brandUrl"]), None),
                        )?);
                    } else if let Some(routes) = entry[field].as_object() {
                        for theme in ["light", "dark"] {
                            if let Some(route) = routes.get(theme).and_then(Value::as_str) {
                                if asset_url(source, route).is_err() {
                                    continue;
                                }
                                out.push(item(
                                    source,
                                    name,
                                    label,
                                    theme,
                                    route,
                                    (brand.clone(), link(&entry["brandUrl"]), None),
                                )?);
                            }
                        }
                    }
                }
            } else if source == "svg-logos" {
                for file in entry["files"].as_array().ok_or("Logo 缺少文件列表")? {
                    let filename = file.as_str().ok_or("Logo 文件名无效")?;
                    if !safe_file(filename) {
                        return Err("Logo 文件名无效".into());
                    }
                    out.push(item(source, name, filename, "any", &format!("https://raw.githubusercontent.com/gilbarbara/logos/master/logos/{filename}"), (brand.clone(), None, None))?);
                }
            } else {
                return Err("未知 Logo 来源".into());
            }
        }
    }
    let mut ids = HashSet::new();
    out.retain(|i| ids.insert(i.asset.id.clone()));
    out.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then(a.variant.cmp(&b.variant))
            .then(a.theme.cmp(&b.theme))
    });
    Ok(out)
}
async fn download_catalog(source: &str, cancel: &AtomicBool) -> Result<Catalog, String> {
    let (data_url, license_text, version) = match source {
        "svgl" => (
            "https://api.svgl.app".to_string(),
            include_str!("../../../resources/material-licenses/logo-svgl.txt"),
            String::new(),
        ),
        "svg-logos" => (
            "https://raw.githubusercontent.com/gilbarbara/logos/master/logos.json".to_string(),
            include_str!("../../../resources/material-licenses/logo-svg-logos.txt"),
            String::new(),
        ),
        "lobehub" => {
            let package = json(
                &fetch(
                    "https://registry.npmjs.org/@lobehub%2ficons-static-svg/latest",
                    MAX_JSON,
                    cancel,
                )
                .await?,
            )?;
            let version = package["version"]
                .as_str()
                .filter(|s| safe_version(s))
                .ok_or("LobeHub 包版本无效")?
                .to_string();
            if package["name"] != "@lobehub/icons-static-svg" || package["license"] != "MIT" {
                return Err("LobeHub 包身份或许可不匹配".into());
            }
            (
                format!("https://unpkg.com/@lobehub/icons-static-svg@{version}/?meta"),
                include_str!("../../../resources/material-licenses/logo-lobehub.txt"),
                version,
            )
        }
        _ => return Err("不支持的 Logo 来源".into()),
    };
    let data = json(&fetch(&data_url, MAX_JSON, cancel).await?)?;
    let mut catalog = Catalog {
        source: source.into(),
        revision: String::new(),
        cached_at: chrono::Utc::now().to_rfc3339(),
        license_text: license_text.into(),
        excluded_count: 0,
        items: normalize(source, &data, &version)?,
    };
    if source == "svgl" {
        let expected: usize = data
            .as_array()
            .ok_or("Logo 目录必须是列表")?
            .iter()
            .map(|entry| {
                ["route", "wordmark"]
                    .into_iter()
                    .map(|field| {
                        if entry[field].is_string() {
                            1
                        } else {
                            ["light", "dark"]
                                .into_iter()
                                .filter(|theme| entry[field][*theme].is_string())
                                .count()
                        }
                    })
                    .sum::<usize>()
            })
            .sum();
        catalog.excluded_count = expected.saturating_sub(catalog.items.len()) as u32;
    }
    catalog.revision = catalog.content_digest()?;
    for item in &mut catalog.items {
        item.asset.revision = catalog.revision.clone();
    }
    catalog.validate()?;
    Ok(catalog)
}
fn load_catalog(
    base: &Path,
    source: &str,
    revision: Option<&str>,
) -> Result<Option<Arc<Catalog>>, String> {
    definition(source)?;
    if revision.is_some_and(|s| !hash_valid(s)) {
        return Err("Logo 目录版本无效".into());
    }
    let directory = base.join(source).join("catalogs");
    let files = match std::fs::read_dir(directory) {
        Ok(files) => files,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut candidates: Vec<_> = files
        .filter_map(Result::ok)
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    candidates.sort();
    candidates.reverse();
    for path in candidates {
        if revision.is_some_and(|r| {
            !path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .contains(r)
        }) {
            continue;
        }
        let Ok(metadata) = std::fs::metadata(&path) else {
            continue;
        };
        if metadata.len() > MAX_JSON as u64 {
            continue;
        }
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        let Ok(catalog) = serde_json::from_slice::<Catalog>(&bytes) else {
            continue;
        };
        if catalog.source == source
            && revision.is_none_or(|r| catalog.revision == r)
            && catalog.validate().is_ok()
        {
            return Ok(Some(Arc::new(catalog)));
        }
    }
    Ok(None)
}
fn save_catalog(base: &Path, catalog: &Catalog) -> Result<(), String> {
    let directory = base.join(&catalog.source).join("catalogs");
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let name = format!(
        "{}-{}-{}.json",
        chrono::Utc::now().format("%Y%m%d%H%M%S%f"),
        catalog.revision,
        nonce()
    );
    write_new(
        &directory.join(name),
        &serde_json::to_vec(catalog).map_err(|e| e.to_string())?,
    )
}
async fn catalog(
    state: &LogoCatalogState,
    source: &str,
    refresh: bool,
    cancel: &AtomicBool,
) -> Result<(Arc<Catalog>, Option<String>), String> {
    let _guard = tokio::select! { _ = super::cancelled(cancel) => return Err("任务已取消".into()), guard = state.locks.get(source).ok_or("未知来源")?.lock() => guard };
    let old = state
        .catalogs
        .lock()
        .map_err(|_| "Logo 缓存锁失败")?
        .get(source)
        .cloned();
    let old = if old.is_some() {
        old
    } else {
        load_catalog(&root(), source, None)?
    };
    if !refresh {
        if let Some(c) = old.as_ref() {
            return Ok((c.clone(), None));
        }
    }
    match download_catalog(source, cancel).await {
        Ok(c) => {
            check(cancel)?;
            save_catalog(&root(), &c)?;
            let c = Arc::new(c);
            state
                .catalogs
                .lock()
                .map_err(|_| "Logo 缓存锁失败")?
                .insert(source.into(), c.clone());
            Ok((c, None))
        }
        Err(e) => {
            check(cancel)?;
            old.map(|c| (c, Some(format!("更新失败，使用已有目录：{e}"))))
                .ok_or(e)
        }
    }
}
#[tauri::command]
pub async fn materials_logos_search(
    materials: tauri::State<'_, MaterialsState>,
    state: tauri::State<'_, LogoCatalogState>,
    id: String,
    request: MaterialLogoSearchRequest,
    output: Channel<MaterialProgress>,
) -> Result<MaterialLogoSearchResult, crate::error::AppError> {
    materials_logos_search_cmd_inner(
        materials.inner(),
        state.inner().clone(),
        id,
        request,
        output,
    )
    .await
    .map_err(crate::error::AppError::Network)
}
async fn materials_logos_search_cmd_inner(
    materials: &MaterialsState,
    state: LogoCatalogState,
    id: String,
    request: MaterialLogoSearchRequest,
    output: Channel<MaterialProgress>,
) -> Result<MaterialLogoSearchResult, String> {
    if request.query.len() > 512
        || request.limit == 0
        || request.limit > 96
        || !matches!(request.theme.as_str(), "all" | "light" | "dark")
    {
        return Err("Logo 搜索条件无效".into());
    }
    if request.source != "all" {
        definition(&request.source)?;
    }
    let (_job, cancel) = reserve(materials, &id)?;
    let activity = begin_transfer("Logo 素材", cancel_hook(&cancel));
    activity.detail(format!("搜索 {}", request.query.trim()));
    let outcome = search_logos(state, request, output, cancel.clone(), &activity).await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn search_logos(
    state: LogoCatalogState,
    request: MaterialLogoSearchRequest,
    output: Channel<MaterialProgress>,
    cancel: Arc<AtomicBool>,
    activity: &TransferHandle,
) -> Result<MaterialLogoSearchResult, String> {
    let sources_total = if request.source == "all" { 3 } else { 1 };
    let sources_done = AtomicU64::new(0);
    // Each source reports its own outcome; an unavailable source does not hide others.
    let read_source = |source: &'static str| {
        let state = &state;
        let request = &request;
        let cancel = &cancel;
        let output = &output;
        let sources_done = &sources_done;
        async move {
            if request.source != "all" && request.source != source {
                return Ok(None);
            }
            check(cancel)?;
            let _ = output.send(MaterialProgress {
                key: source.into(),
                status: "downloading".into(),
                completed: 0,
                total: 1,
                error: None,
            });
            let outcome = catalog(state, source, request.refresh, cancel).await;
            let mut info = definition(source)?;
            let mut available = Vec::new();
            match outcome {
                Ok((c, error)) => {
                    info = c.info()?;
                    info.error = error;
                    available = c.items.clone();
                }
                Err(e) => {
                    check(cancel)?;
                    info.error = Some(e);
                }
            }
            let _ = output.send(MaterialProgress {
                key: source.into(),
                status: if info.error.is_some() {
                    "failed"
                } else {
                    "ready"
                }
                .into(),
                completed: 1,
                total: 1,
                error: info.error.clone(),
            });
            let finished = sources_done.fetch_add(1, Ordering::Relaxed) + 1;
            activity.progress(Some(finished as f64 / sources_total as f64));
            Ok::<_, String>(Some((info, available)))
        }
    };
    let (svgl, svg_logos, lobehub) = tokio::join!(
        read_source("svgl"),
        read_source("svg-logos"),
        read_source("lobehub")
    );
    let mut sources = Vec::new();
    let mut items = Vec::new();
    for source in [svgl, svg_logos, lobehub] {
        if let Some((info, available)) = source? {
            sources.push(info);
            items.extend(available);
        }
    }
    let query = request.query.trim().to_lowercase();
    let terms: Vec<_> = query.split_whitespace().collect();
    items.retain(|i| {
        (request.theme == "all" || i.theme == "any" || i.theme == request.theme)
            && terms.iter().all(|q| {
                format!("{} {}", i.name, i.variant)
                    .to_lowercase()
                    .contains(q)
            })
    });
    items.sort_by(|a, b| {
        (a.name.to_lowercase() != query)
            .cmp(&(b.name.to_lowercase() != query))
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then(a.asset.source.cmp(&b.asset.source))
            .then(a.variant.cmp(&b.variant))
            .then(a.theme.cmp(&b.theme))
    });
    let total = items.len() as u32;
    Ok(MaterialLogoSearchResult {
        items: items
            .into_iter()
            .skip(request.offset as usize)
            .take(request.limit as usize)
            .collect(),
        total,
        offset: request.offset,
        sources,
    })
}
fn style_safe(value: &str) -> Result<(), String> {
    let lower = value.to_ascii_lowercase();
    if lower.contains('@')
        || lower.contains('\\')
        || lower.contains("://")
        || lower.contains("javascript:")
        || lower.contains("data:")
        || lower.contains("expression")
        || lower.contains("behavior")
    {
        return Err("Logo 样式包含外部引用".into());
    }
    let mut rest = lower.as_str();
    while let Some(pos) = rest.find("url(") {
        rest = &rest[pos + 4..];
        let end = rest.find(')').ok_or("Logo 样式地址无效")?;
        let address = rest[..end].trim().trim_matches(['\'', '"']);
        if !address.starts_with('#')
            || address.len() < 2
            || !address[1..]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-.:".contains(&b))
        {
            return Err("Logo 仅允许文件内部引用".into());
        }
        rest = &rest[end + 1..];
    }
    Ok(())
}
fn normalize_svg(raw: &str) -> Result<(String, f32, f32), String> {
    if raw.len() > MAX_SVG {
        return Err("Logo SVG 超过 512 KiB".into());
    }
    let mut reader = Reader::from_str(raw);
    let mut count = 0;
    let mut in_style = false;
    let mut style_text = String::new();
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            event @ (Event::Start(_) | Event::Empty(_)) => {
                if in_style {
                    return Err("Logo SVG 样式含元素子节点".into());
                }
                let empty = matches!(event, Event::Empty(_));
                let e = match event {
                    Event::Start(e) | Event::Empty(e) => e,
                    _ => unreachable!(),
                };
                count += 1;
                if count > 8192 {
                    return Err("Logo SVG 结构过于复杂".into());
                }
                let name = e.name().as_ref().to_string();
                if !matches!(
                    name.as_str(),
                    "svg"
                        | "g"
                        | "defs"
                        | "path"
                        | "rect"
                        | "circle"
                        | "ellipse"
                        | "polygon"
                        | "polyline"
                        | "line"
                        | "linearGradient"
                        | "radialGradient"
                        | "stop"
                        | "clipPath"
                        | "mask"
                        | "use"
                        | "symbol"
                        | "title"
                        | "desc"
                        | "metadata"
                        | "style"
                        | "filter"
                        | "feGaussianBlur"
                        | "feColorMatrix"
                        | "feBlend"
                        | "feComposite"
                        | "feOffset"
                        | "feFlood"
                        | "feMerge"
                        | "feMergeNode"
                        | "feComponentTransfer"
                        | "feFuncR"
                        | "feFuncG"
                        | "feFuncB"
                        | "feFuncA"
                ) {
                    return Err(format!("Logo SVG 含不支持的元素：{name}"));
                }
                in_style = name == "style" && !empty;
                if in_style {
                    style_text.clear();
                }
                for attr in e.attributes() {
                    let attr = attr.map_err(|e| e.to_string())?;
                    let key = attr.key.as_ref().to_ascii_lowercase();
                    let value = attr
                        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                        .map_err(|e| e.to_string())?;
                    if key.starts_with("on") || key == "xml:base" {
                        return Err("Logo SVG 含活动内容".into());
                    }
                    if (key == "href" || key == "xlink:href") && !value.starts_with('#') {
                        return Err("Logo SVG 含外部引用".into());
                    }
                    if !key.starts_with("xmlns") {
                        style_safe(&value)?;
                    }
                }
            }
            Event::Text(e) if in_style => style_text.push_str(e.as_ref()),
            Event::GeneralRef(e) if in_style => {
                style_text.push_str(&crate::xml::reference_text(&e)?)
            }
            Event::CData(e) if in_style => style_text.push_str(e.as_ref()),
            Event::End(_) => {
                if in_style {
                    style_safe(&style_text)?;
                }
                in_style = false;
            }
            Event::DocType(_) | Event::PI(_) => return Err("Logo SVG 含文档实体或处理指令".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    let tree = clipboard::parse_svg(raw).map_err(|e| format!("Logo SVG 无法解析：{e}"))?;
    let size = tree.size();
    if size.width() > 16_384.0 || size.height() > 16_384.0 || tree.root().children().is_empty() {
        return Err("Logo SVG 画布或内容无效".into());
    }
    Ok((
        tree.to_string(&resvg::usvg::WriteOptions::default()),
        size.width(),
        size.height(),
    ))
}
fn resolve(base: &Path, asset: &MaterialLogoRef) -> Result<(Arc<Catalog>, MaterialLogo), String> {
    definition(&asset.source)?;
    if !hash_valid(&asset.id)
        || !hash_valid(&asset.revision)
        || asset.content_hash.as_ref().is_some_and(|s| !hash_valid(s))
    {
        return Err("Logo 引用无效".into());
    }
    let catalog = load_catalog(base, &asset.source, Some(&asset.revision))?
        .ok_or("Logo 目录版本已不可用，请重新搜索")?;
    let item = catalog
        .items
        .iter()
        .find(|i| i.asset.id == asset.id)
        .cloned()
        .ok_or("Logo 不在已确认的来源目录中")?;
    Ok((catalog, item))
}
fn asset_path(base: &Path, asset: &MaterialLogoRef, hash: &str) -> PathBuf {
    base.join(&asset.source)
        .join("assets")
        .join(&asset.revision)
        .join(format!("{}-{hash}.svg", asset.id))
}
fn verify_raw(raw: &[u8], integrity: Option<&str>) -> Result<(), String> {
    if raw.len() > MAX_SVG {
        return Err("Logo 文件过大".into());
    }
    if let Some(sri) = integrity {
        let actual = format!("sha256-{}", STANDARD.encode(sha2::Sha256::digest(raw)));
        if actual != sri {
            return Err("Logo 文件完整性校验失败".into());
        }
    }
    Ok(())
}
fn cached_svg(base: &Path, asset: &MaterialLogoRef, item: &MaterialLogo) -> Result<String, String> {
    let hash = asset
        .content_hash
        .as_ref()
        .ok_or("请等待 Logo 预览加载完成")?;
    let path = asset_path(base, asset, hash);
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_SVG as u64 {
        return Err("Logo 缓存过大".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Logo 文件缓存不可用：{e}"))?;
    verify_raw(&bytes, item.integrity.as_deref())?;
    if digest(&bytes) != *hash {
        return Err("Logo 文件缓存校验失败，请重新加载预览".into());
    }
    String::from_utf8(bytes).map_err(|_| "Logo SVG 编码无效".into())
}
fn notice(catalog: &Catalog, item: &MaterialLogo) -> Result<String, String> {
    let source = definition(&catalog.source)?;
    Ok(format!("{} · {} · {}\n原始文件：{}\n品牌：{}\n品牌规范：{}\n目录版本：{}\n库代码许可：{}\n{}\n{}\n\n{}", item.name, item.variant, item.theme, item.preview_url, item.brand_url.as_deref().unwrap_or("来源未提供"), item.guidelines_url.as_deref().unwrap_or("来源未提供"), catalog.revision, source.license, source.license_url, RIGHTS, catalog.license_text))
}
fn escape(value: &str) -> String {
    quick_xml::escape::escape(value).into_owned()
}
fn annotated(
    raw: &str,
    notice: &str,
    long_edge: Option<u32>,
) -> Result<(String, f32, f32), String> {
    let (svg, w, h) = normalize_svg(raw)?;
    let (width, height) = match long_edge {
        Some(size) if [128, 256, 512, 1024, 2048].contains(&size) => {
            let scale = size as f32 / w.max(h);
            ((w * scale).round().max(1.0), (h * scale).round().max(1.0))
        }
        Some(_) => return Err("Logo PNG 尺寸无效".into()),
        None => (w, h),
    };
    Ok((format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {w} {h}\"><metadata>{}</metadata>{svg}</svg>", escape(notice)), w, h))
}
#[tauri::command]
pub async fn materials_logos_prepare(
    materials: tauri::State<'_, MaterialsState>,
    id: String,
    asset: MaterialLogoRef,
) -> Result<MaterialLogoPrepared, crate::error::AppError> {
    materials_logos_prepare_cmd_inner(&materials, id, asset)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn materials_logos_prepare_cmd_inner(
    materials: &MaterialsState,
    id: String,
    asset: MaterialLogoRef,
) -> Result<MaterialLogoPrepared, String> {
    let (_job, cancel) = reserve(materials, &id)?;
    let activity = begin_transfer("Logo 素材", cancel_hook(&cancel));
    activity.detail(format!("{} · {}", asset.source, asset.id));
    // One SVG transfer with no byte progress channel: report state only.
    activity.progress(None);
    let outcome = prepare_logo(asset, cancel.clone()).await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn prepare_logo(
    asset: MaterialLogoRef,
    cancel: Arc<AtomicBool>,
) -> Result<MaterialLogoPrepared, String> {
    let (catalog, item) = resolve(&root(), &asset)?;
    let mut selected = asset.clone();
    // Reuse a verified file from this immutable catalogue snapshot when available.
    if selected.content_hash.is_none() {
        let directory = root()
            .join(&asset.source)
            .join("assets")
            .join(&asset.revision);
        if let Ok(files) = std::fs::read_dir(directory) {
            for file in files.filter_map(Result::ok) {
                let filename = file.file_name().to_string_lossy().into_owned();
                if let Some(hash) = filename
                    .strip_prefix(&format!("{}-", asset.id))
                    .and_then(|s| s.strip_suffix(".svg"))
                    .filter(|s| hash_valid(s))
                {
                    selected.content_hash = Some(hash.into());
                    if cached_svg(&root(), &selected, &item).is_ok() {
                        break;
                    }
                    selected.content_hash = None;
                }
            }
        }
    }
    let raw = if selected.content_hash.is_some() {
        cached_svg(&root(), &selected, &item)?
    } else {
        let bytes = fetch(
            asset_url(&item.asset.source, &item.preview_url)?.as_str(),
            MAX_SVG,
            &cancel,
        )
        .await?;
        verify_raw(&bytes, item.integrity.as_deref())?;
        let raw = String::from_utf8(bytes.clone()).map_err(|_| "Logo SVG 编码无效")?;
        normalize_svg(&raw)?;
        check(&cancel)?;
        let hash = digest(&bytes);
        let target = asset_path(&root(), &asset, &hash);
        std::fs::create_dir_all(target.parent().ok_or("Logo 缓存路径无效")?)
            .map_err(|e| e.to_string())?;
        if !target.exists() {
            write_new(&target, &bytes)?;
        }
        selected.content_hash = Some(hash);
        cached_svg(&root(), &selected, &item)?
    };
    check(&cancel)?;
    let (svg, width, height) = annotated(&raw, &notice(&catalog, &item)?, None)?;
    Ok(MaterialLogoPrepared {
        asset: selected,
        svg,
        width,
        height,
    })
}
fn export_bytes(
    base: &Path,
    asset: &MaterialLogoRef,
    format: &str,
    size: u32,
) -> Result<Vec<u8>, String> {
    let (catalog, item) = resolve(base, asset)?;
    let raw = cached_svg(base, asset, &item)?;
    let notice = notice(&catalog, &item)?;
    let (svg, _, _) = annotated(
        &raw,
        &notice,
        if format == "png" { Some(size) } else { None },
    )?;
    match format {
        "svg" => Ok(svg.into_bytes()),
        "png" => clipboard::render_png(&svg, &notice),
        _ => Err("Logo 仅支持 SVG 或 PNG".into()),
    }
}
#[cfg(windows)]
fn copy_image(
    base: &Path,
    asset: &MaterialLogoRef,
    size: u32,
) -> Result<clipboard::CopyImage, String> {
    let (catalog, item) = resolve(base, asset)?;
    let raw = cached_svg(base, asset, &item)?;
    let notice = notice(&catalog, &item)?;
    let (svg, _, _) = annotated(&raw, &notice, Some(size))?;
    clipboard::render_copy(&svg, &notice)
}
#[tauri::command]
pub async fn materials_logos_download(
    app: tauri::AppHandle,
    materials: tauri::State<'_, MaterialsState>,
    id: String,
    asset: MaterialLogoRef,
    format: String,
    size: u32,
) -> Result<Option<MaterialExportResult>, crate::error::AppError> {
    materials_logos_download_cmd_inner(app, &materials, id, asset, format, size)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn materials_logos_download_cmd_inner(
    app: tauri::AppHandle,
    materials: &MaterialsState,
    id: String,
    asset: MaterialLogoRef,
    format: String,
    size: u32,
) -> Result<Option<MaterialExportResult>, String> {
    if !matches!(format.as_str(), "svg" | "png") {
        return Err("Logo 下载格式无效".into());
    }
    let (job, cancel) = reserve(materials, &id)?;
    let (_, item) = resolve(&root(), &asset)?;
    cached_svg(&root(), &asset, &item)?;
    let filename: String = item
        .name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(60)
        .collect();
    let filename = if filename.is_empty() {
        "logo".into()
    } else {
        filename
    };
    // 先登记再弹对话框：挑路径的这段时间面板上也看得见这一行。取消钩子等路径
    // 定了再挂，所以等待期间不给按钮；放弃选择时句柄一丢，行自动撤掉。
    let activity = begin_transfer("Logo 素材", None);
    activity.detail("等待选择保存位置");
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(format!("{filename}-{}.{}", asset.source, format))
        .add_filter("Logo", &[format.as_str()])
        .save_file(move |file| {
            let _ = tx.send(file);
        });
    let Some(file) = rx.await.map_err(|_| "保存对话框失败")? else {
        return Ok(None);
    };
    let target = file.into_path().map_err(|_| "仅支持本地文件路径")?;
    activity.arm(cancel_hook(&cancel));
    activity.detail(format!("{} · {}", asset.id, format.to_uppercase()));
    // Exporting a cached SVG has no measurable transfer progress.
    activity.progress(None);
    let outcome = download_logo(job, asset, format, size, target, cancel.clone()).await;
    finish_transfer(activity, outcome.as_ref().err(), &cancel);
    outcome
}
async fn download_logo(
    job: Job,
    asset: MaterialLogoRef,
    format: String,
    size: u32,
    target: PathBuf,
    cancel: Arc<AtomicBool>,
) -> Result<Option<MaterialExportResult>, String> {
    crate::blocking::run(move || {
        let _job = job;
        check(&cancel)?;
        let bytes = export_bytes(&root(), &asset, &format, size)?;
        check(&cancel)?;
        write_new(&target, &bytes)?;
        Ok(Some(MaterialExportResult {
            path: target.to_string_lossy().into_owned(),
            files: 1,
        }))
    })
    .await?
}
#[tauri::command]
pub async fn materials_logos_copy_png(
    window: tauri::WebviewWindow,
    asset: MaterialLogoRef,
    size: u32,
) -> Result<(), crate::error::AppError> {
    materials_logos_copy_png_cmd_inner(window, asset, size)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn materials_logos_copy_png_cmd_inner(
    window: tauri::WebviewWindow,
    asset: MaterialLogoRef,
    size: u32,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
        crate::blocking::run(move || {
            let image = copy_image(&root(), &asset, size)?;
            clipboard::write_png(owner, &image)
        })
        .await?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, asset, size);
        Err("Logo 图片复制仅支持 Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><defs><linearGradient id="a"><stop stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs><path fill="url(#a)" d="M10 10H70V30H10Z"/></svg>"##;
    fn catalog_fixture() -> Catalog {
        let mut c = Catalog { source: "svgl".into(), revision: String::new(), cached_at: "2026-09-30".into(), license_text: format!("MIT License\n{}", "Copyright fixture\n".repeat(8)), excluded_count: 0, items: normalize("svgl", &serde_json::json!([{ "title":"Test", "route":"https://svgl.app/test.svg", "url":"https://example.com" }]), "").unwrap() };
        c.revision = c.content_digest().unwrap();
        for i in &mut c.items {
            i.asset.revision = c.revision.clone();
        }
        c
    }
    #[test]
    fn svgl_preserves_mark_wordmark_and_theme_variants() {
        let items = normalize("svgl", &serde_json::json!([{ "title":"OpenAI", "route":{"light":"https://svgl.app/openai-light.svg", "dark":"https://svgl.app/openai-dark.svg"}, "wordmark":"https://svgl.app/openai-wordmark.svg", "brandUrl":"https://openai.com/brand", "url":"javascript:alert(1)" }]), "").unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items.iter().filter(|i| i.variant == "文字").count(), 1);
        assert!(items
            .iter()
            .all(|i| i.brand_url.is_none() && i.guidelines_url.is_some()));
    }
    #[test]
    fn svg_logos_uses_only_catalogue_filenames() {
        let items = normalize(
            "svg-logos",
            &serde_json::json!([{ "name":"GitHub", "files":["github.svg","github-icon.svg"] }]),
            "",
        )
        .unwrap();
        assert_eq!(items.len(), 2);
        assert!(asset_url("svg-logos", &items[0].preview_url).is_ok());
        assert!(normalize(
            "svg-logos",
            &serde_json::json!([{ "name":"X", "files":["../bad.svg"] }]),
            ""
        )
        .is_err());
    }
    #[test]
    fn lobe_package_pins_version_theme_and_integrity() {
        let data = serde_json::json!({"package":"@lobehub/icons-static-svg", "version":"1.2.3", "files":[{"path":"/light/openai-text-color.svg","integrity":"sha256-test"},{"path":"/dark/openai.svg","integrity":"sha256-test"},{"path":"/index.js"}]});
        let items = normalize("lobehub", &data, "1.2.3").unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].name, "openai");
        assert!(items.iter().all(|i| i.preview_url.contains("@1.2.3/")));
        assert!(normalize("lobehub", &data, "1.2.4").is_err());
    }
    #[test]
    fn asset_urls_reject_untrusted_hosts_credentials_and_traversal() {
        for u in [
            "https://svgl.app.evil.test/a.svg",
            "http://svgl.app/a.svg",
            "https://user@svgl.app/a.svg",
            "https://svgl.app:444/a.svg",
            "https://svgl.app/a.svg?redirect=x",
            "https://svgl.app/a.png",
        ] {
            assert!(asset_url("svgl", u).is_err(), "{u}");
        }
        assert!(asset_url(
            "lobehub",
            "https://unpkg.com/@lobehub/icons-static-svg@latest/light/openai.svg"
        )
        .is_err());
    }
    #[test]
    fn svg_keeps_static_css_gradients_and_rejects_active_or_external_content() {
        assert!(normalize_svg(SVG).is_ok());
        let styled = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><style>.a { fill: #e33; }</style><path class="a" d="M0 0H20V20Z"/></svg>"##;
        assert!(normalize_svg(styled).unwrap().0.contains("#ee3333"));
        for body in [
            "<script>alert(1)</script>",
            "<foreignObject/>",
            "<image href='https://example.com/a.png'/>",
            "<use href='https://example.com/a.svg#x'/>",
            "<rect width='20' height='20' onclick='go()'/>",
            "<style>@import 'https://example.com';</style>",
            "<style>@import 'https://example.com';<g/></style>",
            "<style>.a { fill: u&#114;l(https://example.com/a); }</style>",
            "<style>.a { fill: u<![CDATA[r]]>l(https://example.com/a); }</style>",
            "<path fill='url(https://example.com)' d='M0 0H20V20Z'/>",
            "<text>Hello</text>",
        ] {
            assert!(
                normalize_svg(&format!(
                    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'>{body}</svg>"
                ))
                .is_err(),
                "{body}"
            );
        }
        assert!(normalize_svg("<!DOCTYPE svg [<!ENTITY x 'hi'>]><svg/>").is_err());
    }
    #[test]
    fn png_keeps_aspect_ratio_transparency_color_and_full_notice() {
        let (svg, w, h) = annotated(SVG, "Source & MIT <notice>", Some(256)).unwrap();
        assert_eq!((w, h), (80.0, 40.0));
        let png = clipboard::render_png(&svg, "Full license fixture").unwrap();
        let image = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(image.dimensions(), (256, 128));
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        assert!(image.get_pixel(64, 64)[0] > image.get_pixel(64, 64)[2]);
        assert!(png.windows(20).any(|s| s == b"Full license fixture"));
        assert!(svg.contains("Source &amp; MIT &lt;notice&gt;"));
        assert!(annotated(SVG, "notice", Some(9999)).is_err());
    }
    #[test]
    fn catalogue_hash_detects_tampering_and_reference_scope() {
        let mut c = catalog_fixture();
        c.validate().unwrap();
        c.items[0].name = "Changed".into();
        assert!(c.validate().is_err());
        assert!(hash_valid(&"a".repeat(64)));
        assert!(!hash_valid("../../bad"));
    }
    #[test]
    fn cached_file_is_frozen_verified_and_export_does_not_overwrite() {
        let base = std::env::temp_dir().join(format!("lml-logo-unit-{}", nonce()));
        let c = catalog_fixture();
        save_catalog(&base, &c).unwrap();
        let mut asset = c.items[0].asset.clone();
        asset.content_hash = Some(digest(SVG.as_bytes()));
        let path = asset_path(&base, &asset, asset.content_hash.as_ref().unwrap());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        write_new(&path, SVG.as_bytes()).unwrap();
        let svg = String::from_utf8(export_bytes(&base, &asset, "svg", 256).unwrap()).unwrap();
        assert!(svg.contains(RIGHTS));
        assert!(svg.contains(&c.license_text));
        assert!(write_new(&path, b"changed").is_err());
        assert_eq!(cached_svg(&base, &asset, &c.items[0]).unwrap(), SVG);
        std::fs::write(&path, b"corrupt").unwrap();
        assert!(export_bytes(&base, &asset, "svg", 256).is_err());
        // Only this test's uniquely created directory is removed.
        std::fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn integrity_failure_never_yields_an_exportable_svg() {
        assert!(verify_raw(SVG.as_bytes(), Some("sha256-invalid")).is_err());
        let sri = format!(
            "sha256-{}",
            STANDARD.encode(sha2::Sha256::digest(SVG.as_bytes()))
        );
        verify_raw(SVG.as_bytes(), Some(&sri)).unwrap();
    }
    #[tokio::test]
    #[ignore = "requires live public sources; does not write cache or clipboard"]
    async fn live_logo_sources() {
        let cancel = AtomicBool::new(false);
        let mut failures = Vec::new();
        for source in SOURCES {
            let outcome = async {
                let c = download_catalog(source, &cancel).await?;
                let i = c
                    .items
                    .iter()
                    .find(|i| {
                        i.name.to_lowercase().contains("github")
                            || i.name.to_lowercase() == "openai"
                    })
                    .unwrap_or(&c.items[0]);
                let bytes = fetch(&i.preview_url, MAX_SVG, &cancel).await?;
                verify_raw(&bytes, i.integrity.as_deref())?;
                let raw = String::from_utf8(bytes).map_err(|e| e.to_string())?;
                let (svg, _, _) = annotated(&raw, &notice(&c, i)?, Some(256))?;
                clipboard::render_png(&svg, &notice(&c, i)?)?;
                Ok::<_, String>(c.items.len())
            }
            .await;
            match outcome {
                Ok(n) => eprintln!("{source}: {n} variants; SVG + PNG verified"),
                Err(e) => {
                    eprintln!("{source}: {e}");
                    failures.push(format!("{source}: {e}"));
                }
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }
}

//! Microsoft Store catalog / FE3 resolver and optional rg-adguard link resolver.
#[path = "store_adguard.rs"]
mod adguard;
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{Duration as ChronoDuration, Utc};
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    sync::Mutex,
};

const FE3: &str = "https://fe3cr.delivery.mp.microsoft.com/ClientWebService/client.asmx";
static FAVORITES_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Default)]
struct Xml {
    name: String,
    attrs: HashMap<String, String>,
    text: String,
    children: Vec<Xml>,
}
impl Xml {
    fn descendants<'a>(&'a self, name: &str, out: &mut Vec<&'a Xml>) {
        if self.name == name {
            out.push(self);
        }
        for child in &self.children {
            child.descendants(name, out);
        }
    }
    fn all(&self, name: &str) -> Vec<&Xml> {
        let mut out = vec![];
        self.descendants(name, &mut out);
        out
    }
    fn value(&self, name: &str) -> String {
        self.all(name)
            .first()
            .map(|x| x.text.clone())
            .unwrap_or_default()
    }
    fn attr(&self, name: &str) -> String {
        self.attrs.get(name).cloned().unwrap_or_default()
    }
}
fn xml(body: &str) -> Result<Xml, String> {
    let mut reader = Reader::from_str(body);
    let mut stack = vec![Xml::default()];
    loop {
        match reader
            .read_event()
            .map_err(|e| format!("微软 XML 响应无效：{e}"))?
        {
            event @ (Event::Start(_) | Event::Empty(_)) => {
                let empty = matches!(event, Event::Empty(_));
                let e = match event {
                    Event::Start(e) | Event::Empty(e) => e,
                    _ => unreachable!(),
                };
                let mut node = Xml {
                    name: e.local_name().as_ref().to_string(),
                    ..Default::default()
                };
                for a in e.attributes() {
                    let a = a.map_err(|e| e.to_string())?;
                    node.attrs.insert(
                        a.key.local_name().as_ref().to_string(),
                        a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                            .map_err(|e| e.to_string())?
                            .into_owned(),
                    );
                }
                if stack.len() > 128 {
                    return Err("XML 嵌套超过限制".into());
                }
                if empty {
                    stack.last_mut().unwrap().children.push(node);
                } else {
                    stack.push(node);
                }
            }
            Event::End(_) => {
                if stack.len() < 2 {
                    return Err("XML 结构无效".into());
                }
                let n = stack.pop().unwrap();
                stack.last_mut().unwrap().children.push(n);
            }
            Event::Text(e) => stack.last_mut().unwrap().text.push_str(e.as_ref()),
            Event::GeneralRef(e) => stack
                .last_mut()
                .unwrap()
                .text
                .push_str(&crate::xml::reference_text(&e)?),
            Event::CData(e) => stack.last_mut().unwrap().text.push_str(e.as_ref()),
            Event::DocType(_) => return Err("不支持 XML DTD".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    if stack.len() != 1 {
        return Err("XML 响应不完整".into());
    }
    Ok(stack.pop().unwrap())
}
pub(super) fn product_id(input: &str) -> Result<String, String> {
    let input = input.trim();
    let id = if input.contains("://") {
        let url = reqwest::Url::parse(input).map_err(|_| "商店 URL 无效")?;
        if !matches!(
            url.host_str(),
            Some("www.microsoft.com" | "apps.microsoft.com" | "microsoft.com")
        ) || url.scheme() != "https"
        {
            return Err("请输入微软商店 HTTPS 链接或 Product ID".into());
        }
        url.path_segments()
            .and_then(|mut parts| parts.rfind(|p| !p.is_empty()))
            .unwrap_or_default()
            .to_owned()
    } else {
        input.to_owned()
    };
    if id.len() != 12 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("Product ID 必须为 12 位字母或数字".into());
    }
    Ok(id.to_ascii_uppercase())
}
fn architecture(value: &str) -> Result<(), String> {
    if matches!(value, "x64" | "arm64" | "x86" | "arm") {
        Ok(())
    } else {
        Err("不支持的架构".into())
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StorePackage {
    pub identity: String,
    pub version: String,
    pub architecture: String,
    pub filename: String,
    pub bytes: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha1: Option<String>,
    pub update_id: String,
    pub revision: String,
    pub digest: String,
    pub url: Option<String>,
    pub expires_at: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoreProduct {
    pub product_id: String,
    pub title: String,
    pub checked_at: String,
    pub packages: Vec<StorePackage>,
}
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoreFavorite {
    pub product_id: String,
    pub title: String,
    pub architecture: String,
    pub baseline: Option<String>,
    pub latest: Option<String>,
    pub checked_at: Option<String>,
    pub error: Option<String>,
}
fn version(value: &str) -> Option<[u32; 4]> {
    let parts: Vec<_> = value
        .split('.')
        .map(str::parse)
        .collect::<Result<_, _>>()
        .ok()?;
    parts.try_into().ok()
}
fn latest(product: &StoreProduct, arch: &str) -> Option<String> {
    product
        .packages
        .iter()
        .filter(|p| p.architecture == arch || p.architecture == "neutral")
        .max_by_key(|p| version(&p.version))
        .map(|p| p.version.clone())
}
fn client() -> Result<reqwest::Client, String> {
    crate::http_client::shared().cloned()
}
async fn response(response: reqwest::Response, stage: &str) -> Result<String, String> {
    if !response.status().is_success() {
        return Err(format!("{stage}返回 HTTP {}", response.status()));
    }
    let bytes = crate::bounded_http::read_limited(response, 8 * 1024 * 1024).await?;
    String::from_utf8(bytes).map_err(|_| format!("{stage}响应不是 UTF-8"))
}
fn envelope(template: &str) -> String {
    let now = Utc::now();
    template.replace("{{created}}", &now.to_rfc3339()).replace(
        "{{expires}}",
        &(now + ChronoDuration::minutes(5)).to_rfc3339(),
    )
}
async fn soap(client: &reqwest::Client, body: String, secured: bool) -> Result<Xml, String> {
    let endpoint = if secured {
        format!("{FE3}/secured")
    } else {
        FE3.into()
    };
    let r = client
        .post(endpoint)
        .header("Content-Type", "application/soap+xml; charset=utf-8")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("FE3 分发服务不可达：{e:?}"))?;
    let root = xml(&response(r, "FE3").await?)?;
    if !root.all("Fault").is_empty() {
        return Err(format!("FE3 SOAP 错误：{}", root.value("Text")));
    }
    Ok(root)
}
fn parse_packages(sync: &Xml) -> Result<Vec<StorePackage>, String> {
    // FE3 splits identity and extended metadata across separate fragments, linked by ID.
    let mut identities = HashMap::new();
    let mut files = vec![];
    for update in sync.all("Update").into_iter().chain(sync.all("UpdateInfo")) {
        let id = update.value("ID");
        for fragment in update.all("Xml") {
            let root = xml(&format!("<root>{}</root>", fragment.text))?;
            if let Some(identity) = root.all("UpdateIdentity").first() {
                identities.insert(
                    id.clone(),
                    (identity.attr("UpdateID"), identity.attr("RevisionNumber")),
                );
            }
            for file in root.all("File") {
                files.push((
                    id.clone(),
                    file.attrs.clone(),
                    file.value("AdditionalDigest"),
                ));
            }
        }
    }
    let mut packages = BTreeMap::new();
    for (id, attrs, sha) in files {
        let identity = attrs
            .get("InstallerSpecificIdentifier")
            .cloned()
            .unwrap_or_default();
        let parts: Vec<_> = identity.split('_').collect();
        if parts.len() < 4 || version(parts[1]).is_none() {
            continue;
        }
        let filename = attrs.get("FileName").cloned().unwrap_or_default();
        if ![".msix", ".appx", ".msixbundle", ".appxbundle"]
            .iter()
            .any(|ext| filename.ends_with(ext))
        {
            continue;
        }
        let (update_id, revision) = identities.get(&id).ok_or("FE3 文件缺少对应的更新标识")?;
        let package = StorePackage {
            identity: identity.clone(),
            version: parts[1].into(),
            architecture: parts[2].into(),
            filename: format!(
                "{identity}.{}",
                filename.rsplit('.').next().unwrap_or("msix")
            ),
            bytes: attrs.get("Size").and_then(|s| s.parse().ok()).unwrap_or(0),
            sha256: STANDARD
                .decode(sha)
                .map(|b| b.iter().map(|v| format!("{v:02x}")).collect())
                .unwrap_or_default(),
            update_id: update_id.clone(),
            sha1: None,
            revision: revision.clone(),
            digest: attrs.get("Digest").cloned().unwrap_or_default(),
            url: None,
            expires_at: None,
        };
        packages.insert(identity, package);
    }
    if packages.is_empty() {
        return Err(
            "Retail 查询没有返回可下载的 MSIX/AppX 包；可能是传统安装器或当前条件不适用".into(),
        );
    }
    Ok(packages.into_values().collect())
}
async fn query(input: &str, arch: &str, links: bool) -> Result<StoreProduct, String> {
    architecture(arch)?;
    let id = product_id(input)?;
    let client = client()?;
    let endpoint = format!("https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/{id}?market=US&locale=en-us&deviceFamily=Windows.Desktop");
    let r = client
        .get(endpoint)
        .send()
        .await
        .map_err(|e| format!("商店商品目录不可达：{e:?}"))?;
    let catalog: serde_json::Value =
        serde_json::from_str(&response(r, "商品目录").await?).map_err(|e| e.to_string())?;
    let payload = &catalog["Payload"];
    let fulfillment = payload["Skus"]
        .as_array()
        .and_then(|skus| skus.iter().find(|sku| sku["SkuType"] == "full"))
        .and_then(|sku| sku["FulfillmentData"].as_str())
        .ok_or("商品不提供 Store 打包分发信息")?;
    let data: serde_json::Value = serde_json::from_str(fulfillment).map_err(|e| e.to_string())?;
    let family = data["PackageFamilyName"].as_str().ok_or("商品缺少包身份")?;
    let package_name = family.split('_').next().ok_or("商品包身份无效")?;
    let category = data["WuCategoryId"]
        .as_str()
        .ok_or("商品缺少 WuCategoryId")?;
    if category.len() != 36 || !category.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("商品分发标识无效".into());
    }
    let cookie = soap(
        &client,
        envelope(include_str!("store_protocol/cookie.xml")),
        false,
    )
    .await?;
    let encrypted = cookie.value("EncryptedData");
    if encrypted.is_empty() {
        return Err("FE3 没有返回查询 Cookie".into());
    }
    let sync = soap(
        &client,
        envelope(include_str!("store_protocol/sync.xml"))
            .replace("{{cookie}}", &quick_xml::escape::escape(&encrypted))
            .replace("{{category}}", category),
        false,
    )
    .await?;
    let mut product = StoreProduct {
        product_id: id,
        title: payload["Title"].as_str().unwrap_or("未命名软件").into(),
        checked_at: Utc::now().to_rfc3339(),
        packages: parse_packages(&sync)?,
    };
    product.packages.retain(|p| {
        p.identity.split('_').next() == Some(package_name)
            && (p.architecture == arch || p.architecture == "neutral")
    });
    let newest = latest(&product, arch).ok_or("所选架构没有适用的包")?;
    product.packages.retain(|p| p.version == newest);
    if links {
        for p in &mut product.packages {
            let body = envelope(include_str!("store_protocol/files.xml"))
                .replace("{{update}}", &p.update_id)
                .replace("{{revision}}", &p.revision);
            let files = soap(&client, body, true).await?;
            let location = files
                .all("FileLocation")
                .into_iter()
                .find(|n| n.value("FileDigest") == p.digest)
                .ok_or("FE3 没有返回与文件摘要匹配的下载地址")?;
            let url = location.value("Url");
            let parsed = reqwest::Url::parse(&url).map_err(|_| "微软返回的下载地址无效")?;
            if !matches!(parsed.scheme(), "http" | "https")
                || !parsed
                    .host_str()
                    .is_some_and(|h| h.ends_with(".delivery.mp.microsoft.com"))
            {
                return Err("下载地址不属于微软分发服务".into());
            }
            p.expires_at = parsed
                .query_pairs()
                .find(|(k, _)| k == "P1")
                .and_then(|(_, v)| v.parse::<i64>().ok())
                .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
                .map(|t| t.to_rfc3339());
            p.url = Some(url);
        }
    }
    Ok(product)
}
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GithubFavorite {
    pub owner: String,
    pub repo: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default)]
    pub include_prerelease: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest_published_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnifiedFavoritesFile {
    version: u32,
    #[serde(default)]
    store: Vec<StoreFavorite>,
    #[serde(default)]
    github: Vec<GithubFavorite>,
}

impl Default for UnifiedFavoritesFile {
    fn default() -> Self {
        Self {
            version: 2,
            store: Vec::new(),
            github: Vec::new(),
        }
    }
}

fn parse_unified_favorites(bytes: &[u8]) -> Result<UnifiedFavoritesFile, String> {
    let value: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|e| format!("收藏文件无效：{e}"))?;
    match value {
        serde_json::Value::Array(_) => {
            let store: Vec<StoreFavorite> =
                serde_json::from_value(value).map_err(|e| format!("收藏文件无效：{e}"))?;
            Ok(UnifiedFavoritesFile {
                version: 2,
                store,
                github: Vec::new(),
            })
        }
        serde_json::Value::Object(_) => {
            let mut file: UnifiedFavoritesFile =
                serde_json::from_value(value).map_err(|e| format!("收藏文件无效：{e}"))?;
            file.version = 2;
            Ok(file)
        }
        _ => Err("收藏文件无效：根节点必须为数组或对象".into()),
    }
}

fn load_unified_favorites() -> Result<UnifiedFavoritesFile, String> {
    let path = crate::paths::config_dir().join("store-favorites.json");
    match std::fs::read(path) {
        Ok(bytes) => parse_unified_favorites(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(UnifiedFavoritesFile::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn mutate_unified<T>(
    change: impl FnOnce(&mut UnifiedFavoritesFile) -> Result<T, String>,
) -> Result<T, String> {
    let _lock = FAVORITES_LOCK.lock().map_err(|_| "收藏文件锁不可用")?;
    let mut file = load_unified_favorites()?;
    let output = change(&mut file)?;
    file.version = 2;
    crate::toolchain::workbench::sources::atomic_write(
        &crate::paths::config_dir().join("store-favorites.json"),
        &serde_json::to_vec_pretty(&file).map_err(|e| e.to_string())?,
    )?;
    Ok(output)
}

fn favorites() -> Result<Vec<StoreFavorite>, String> {
    Ok(load_unified_favorites()?.store)
}

fn mutate(
    change: impl FnOnce(&mut Vec<StoreFavorite>) -> Result<(), String>,
) -> Result<Vec<StoreFavorite>, String> {
    mutate_unified(|file| {
        change(&mut file.store)?;
        Ok(file.store.clone())
    })
}

fn github_key_matches(favorite: &GithubFavorite, owner: &str, repo: &str) -> bool {
    favorite.owner.eq_ignore_ascii_case(owner) && favorite.repo.eq_ignore_ascii_case(repo)
}

fn apply_github_check(
    favorite: &mut GithubFavorite,
    result: Result<(Option<super::gh_proxy::GhProxyRelease>, String), String>,
) {
    match result {
        Ok((release, checked_at)) => {
            if let Some(release) = release {
                favorite.latest = Some(release.tag_name.clone());
                favorite.latest_name = Some(release.name);
                favorite.latest_published_at = if release.published_at.is_empty() {
                    None
                } else {
                    Some(release.published_at)
                };
                if favorite.baseline.is_none() {
                    favorite.baseline = Some(release.tag_name);
                }
            } else {
                favorite.latest = None;
                favorite.latest_name = None;
                favorite.latest_published_at = None;
            }
            favorite.checked_at = Some(checked_at);
            favorite.error = None;
        }
        Err(error) => favorite.error = Some(error),
    }
}

fn normalize_note(note: Option<String>) -> Option<String> {
    note.map(|s| s.trim().chars().take(120).collect::<String>())
        .filter(|s| !s.is_empty())
}

#[tauri::command]
pub fn github_favorites() -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorites_cmd_inner().map_err(crate::error::AppError::Network)
}
fn github_favorites_cmd_inner() -> Result<Vec<GithubFavorite>, String> {
    let _lock = FAVORITES_LOCK.lock().map_err(|_| "收藏文件锁不可用")?;
    Ok(load_unified_favorites()?.github)
}

#[tauri::command]
pub async fn github_favorite_add(
    owner: String,
    repo: String,
    note: Option<String>,
    include_prerelease: Option<bool>,
) -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorite_add_cmd_inner(owner, repo, note, include_prerelease)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn github_favorite_add_cmd_inner(
    owner: String,
    repo: String,
    note: Option<String>,
    include_prerelease: Option<bool>,
) -> Result<Vec<GithubFavorite>, String> {
    let (owner, repo) = super::gh_proxy::validate_github_repo_pair(&owner, &repo)?;
    let include_prerelease = include_prerelease.unwrap_or(false);
    let note = normalize_note(note);
    let result = super::gh_proxy::fetch_latest_release(&owner, &repo, include_prerelease).await;
    mutate_unified(|file| {
        if !file
            .github
            .iter()
            .any(|item| github_key_matches(item, &owner, &repo))
        {
            if file.github.len() >= 200 {
                return Err("最多收藏 200 个 GitHub 仓库".into());
            }
            let mut favorite = GithubFavorite {
                owner,
                repo,
                note,
                include_prerelease,
                baseline: None,
                latest: None,
                latest_name: None,
                latest_published_at: None,
                checked_at: None,
                error: None,
            };
            apply_github_check(&mut favorite, result);
            file.github.push(favorite);
        }
        Ok(file.github.clone())
    })
}

#[tauri::command]
pub async fn github_favorite_check(
    owner: String,
    repo: String,
) -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorite_check_cmd_inner(owner, repo)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn github_favorite_check_cmd_inner(
    owner: String,
    repo: String,
) -> Result<Vec<GithubFavorite>, String> {
    let (owner, repo) = super::gh_proxy::validate_github_repo_pair(&owner, &repo)?;
    let include_prerelease = {
        let _lock = FAVORITES_LOCK.lock().map_err(|_| "收藏文件锁不可用")?;
        load_unified_favorites()?
            .github
            .iter()
            .find(|item| github_key_matches(item, &owner, &repo))
            .map(|item| item.include_prerelease)
            .ok_or("该仓库已不在收藏中")?
    };
    let result = super::gh_proxy::fetch_latest_release(&owner, &repo, include_prerelease).await;
    mutate_unified(|file| {
        let favorite = file
            .github
            .iter_mut()
            .find(|item| github_key_matches(item, &owner, &repo))
            .ok_or("该仓库已不在收藏中")?;
        apply_github_check(favorite, result);
        Ok(file.github.clone())
    })
}

fn apply_github_meta_update(
    favorite: &mut GithubFavorite,
    note: Option<String>,
    include_prerelease: bool,
) {
    favorite.note = normalize_note(note);
    favorite.include_prerelease = include_prerelease;
}

#[tauri::command]
pub fn github_favorite_update(
    owner: String,
    repo: String,
    note: Option<String>,
    include_prerelease: bool,
) -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorite_update_cmd_inner(owner, repo, note, include_prerelease)
        .map_err(crate::error::AppError::Network)
}
fn github_favorite_update_cmd_inner(
    owner: String,
    repo: String,
    note: Option<String>,
    include_prerelease: bool,
) -> Result<Vec<GithubFavorite>, String> {
    let (owner, repo) = super::gh_proxy::validate_github_repo_pair(&owner, &repo)?;
    mutate_unified(|file| {
        let favorite = file
            .github
            .iter_mut()
            .find(|item| github_key_matches(item, &owner, &repo))
            .ok_or("收藏不存在")?;
        apply_github_meta_update(favorite, note, include_prerelease);
        Ok(file.github.clone())
    })
}

#[tauri::command]
pub fn github_favorite_ack(
    owner: String,
    repo: String,
    expected_tag: String,
) -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorite_ack_cmd_inner(owner, repo, expected_tag)
        .map_err(crate::error::AppError::Network)
}
fn github_favorite_ack_cmd_inner(
    owner: String,
    repo: String,
    expected_tag: String,
) -> Result<Vec<GithubFavorite>, String> {
    let (owner, repo) = super::gh_proxy::validate_github_repo_pair(&owner, &repo)?;
    mutate_unified(|file| {
        let favorite = file
            .github
            .iter_mut()
            .find(|item| github_key_matches(item, &owner, &repo))
            .ok_or("收藏不存在")?;
        if favorite.error.is_some() || favorite.latest.as_deref() != Some(expected_tag.as_str()) {
            return Err("检查结果已变化，请重新检查后确认".into());
        }
        favorite.baseline = favorite.latest.clone();
        Ok(file.github.clone())
    })
}

#[tauri::command]
pub fn github_favorite_remove(
    owner: String,
    repo: String,
) -> Result<Vec<GithubFavorite>, crate::error::AppError> {
    github_favorite_remove_cmd_inner(owner, repo).map_err(crate::error::AppError::Network)
}
fn github_favorite_remove_cmd_inner(
    owner: String,
    repo: String,
) -> Result<Vec<GithubFavorite>, String> {
    let (owner, repo) = super::gh_proxy::validate_github_repo_pair(&owner, &repo)?;
    mutate_unified(|file| {
        file.github
            .retain(|item| !github_key_matches(item, &owner, &repo));
        Ok(file.github.clone())
    })
}
#[tauri::command]
pub async fn store_query(
    input: String,
    architecture: String,
    channel: Option<String>,
) -> Result<StoreProduct, crate::error::AppError> {
    store_query_cmd_inner(input, architecture, channel)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn store_query_cmd_inner(
    input: String,
    architecture: String,
    channel: Option<String>,
) -> Result<StoreProduct, String> {
    match channel.as_deref().unwrap_or("official") {
        "official" => query(&input, &architecture, true).await,
        "rg-adguard" => adguard::query(&input, &architecture).await,
        _ => Err("不支持的商店查询渠道".into()),
    }
}
#[tauri::command]
pub fn store_favorites() -> Result<Vec<StoreFavorite>, crate::error::AppError> {
    store_favorites_cmd_inner().map_err(crate::error::AppError::Network)
}
fn store_favorites_cmd_inner() -> Result<Vec<StoreFavorite>, String> {
    let _lock = FAVORITES_LOCK.lock().map_err(|_| "收藏文件锁不可用")?;
    favorites()
}
#[tauri::command]
pub async fn store_favorite_add(
    input: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, crate::error::AppError> {
    store_favorite_add_cmd_inner(input, architecture)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn store_favorite_add_cmd_inner(
    input: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, String> {
    let id = product_id(&input)?;
    self::architecture(&architecture)?;
    let result = query(&id, &architecture, false).await;
    mutate(|all| {
        if !all
            .iter()
            .any(|f| f.product_id == id && f.architecture == architecture)
        {
            if all.len() >= 200 {
                return Err("最多收藏 200 个软件与架构组合".into());
            }
            let mut favorite = StoreFavorite {
                product_id: id.clone(),
                title: id,
                architecture,
                baseline: None,
                latest: None,
                checked_at: None,
                error: None,
            };
            apply_check(&mut favorite, result);
            all.push(favorite);
        }
        Ok(())
    })
}
fn apply_check(favorite: &mut StoreFavorite, result: Result<StoreProduct, String>) {
    match result {
        Ok(product) => {
            favorite.latest = latest(&product, &favorite.architecture);
            if favorite.baseline.is_none() {
                favorite.baseline = favorite.latest.clone();
            }
            favorite.title = product.title;
            favorite.checked_at = Some(product.checked_at);
            favorite.error = None;
        }
        Err(error) => favorite.error = Some(error),
    }
}
#[tauri::command]
pub async fn store_favorite_check(
    product_id: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, crate::error::AppError> {
    store_favorite_check_cmd_inner(product_id, architecture)
        .await
        .map_err(crate::error::AppError::Network)
}
async fn store_favorite_check_cmd_inner(
    product_id: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, String> {
    let id = self::product_id(&product_id)?;
    self::architecture(&architecture)?;
    let result = query(&id, &architecture, false).await;
    mutate(|all| {
        let favorite = all
            .iter_mut()
            .find(|f| f.product_id == id && f.architecture == architecture)
            .ok_or("该软件已不在收藏中")?;
        apply_check(favorite, result);
        Ok(())
    })
}
#[tauri::command]
pub fn store_favorite_ack(
    product_id: String,
    architecture: String,
    expected_version: String,
) -> Result<Vec<StoreFavorite>, crate::error::AppError> {
    store_favorite_ack_cmd_inner(product_id, architecture, expected_version)
        .map_err(crate::error::AppError::Network)
}
fn store_favorite_ack_cmd_inner(
    product_id: String,
    architecture: String,
    expected_version: String,
) -> Result<Vec<StoreFavorite>, String> {
    mutate(|all| {
        let favorite = all
            .iter_mut()
            .find(|f| f.product_id == product_id && f.architecture == architecture)
            .ok_or("收藏不存在")?;
        if favorite.error.is_some() || favorite.latest.as_deref() != Some(&expected_version) {
            return Err("检查结果已变化，请重新检查后确认".into());
        }
        favorite.baseline = favorite.latest.clone();
        Ok(())
    })
}
#[tauri::command]
pub fn store_favorite_remove(
    product_id: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, crate::error::AppError> {
    store_favorite_remove_cmd_inner(product_id, architecture)
        .map_err(crate::error::AppError::Network)
}
fn store_favorite_remove_cmd_inner(
    product_id: String,
    architecture: String,
) -> Result<Vec<StoreFavorite>, String> {
    mutate(|all| {
        all.retain(|f| f.product_id != product_id || f.architecture != architecture);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn xml_entities_preserve_text_and_reject_unknown_names() {
        assert_eq!(
            xml("<root>A &amp; B &#x1F600; &#32;</root>")
                .unwrap()
                .value("root"),
            "A & B 😀  "
        );
        assert!(xml("<root>&unknown;</root>").is_err());
    }
    #[test]
    fn ids_and_version_order() {
        assert_eq!(
            product_id("https://www.microsoft.com/store/productId/9plm9xgg6vks").unwrap(),
            "9PLM9XGG6VKS"
        );
        assert_eq!(
            product_id("https://apps.microsoft.com/detail/9PLM9XGG6VKS?hl=en-us").unwrap(),
            "9PLM9XGG6VKS"
        );
        assert!(product_id("https://example.com/9PLM9XGG6VKS").is_err());
        assert!(version("1.10.0.0") > version("1.9.0.0"));
    }
    #[test]
    fn joins_fragments_by_id_not_order() {
        let root = xml(r#"<Updates><Update><ID>2</ID><Xml>&lt;Files&gt;&lt;File InstallerSpecificIdentifier="App_1.10.0.0_x64__publisher" FileName="guid.msix" Size="4" Digest="abc" /&gt;&lt;/Files&gt;</Xml></Update><Update><ID>2</ID><Xml>&lt;UpdateIdentity UpdateID="uid" RevisionNumber="7" /&gt;</Xml></Update></Updates>"#).unwrap();
        let packages = parse_packages(&root).unwrap();
        assert_eq!(packages[0].update_id, "uid");
        assert_eq!(packages[0].revision, "7");
        assert_eq!(packages[0].filename, "App_1.10.0.0_x64__publisher.msix");
    }
    #[test]
    fn parses_real_split_metadata_and_keeps_baseline_on_failure() {
        let packages =
            parse_packages(&xml(include_str!("store_protocol/sample-sync.xml")).unwrap()).unwrap();
        assert_eq!(packages.len(), 2);
        assert!(packages
            .iter()
            .all(|p| p.sha256.len() == 64 && !p.update_id.is_empty()));
        let mut f = StoreFavorite {
            product_id: "9PLM9XGG6VKS".into(),
            title: "test".into(),
            architecture: "x64".into(),
            baseline: Some("1.0.0.0".into()),
            latest: None,
            checked_at: None,
            error: None,
        };
        let product = StoreProduct {
            product_id: f.product_id.clone(),
            title: "ChatGPT".into(),
            checked_at: "2026-09-30T00:00:00Z".into(),
            packages,
        };
        apply_check(&mut f, Ok(product.clone()));
        assert_eq!(f.baseline.as_deref(), Some("1.0.0.0"));
        let latest = f.latest.clone();
        let checked = f.checked_at.clone();
        apply_check(&mut f, Err("offline".into()));
        assert_eq!(f.latest, latest);
        assert_eq!(f.checked_at, checked);
        assert_eq!(f.error.as_deref(), Some("offline"));
        f.baseline = None;
        apply_check(&mut f, Ok(product));
        assert_eq!(f.baseline, f.latest);
        assert!(f.error.is_none());
    }
    #[test]
    fn parses_legacy_array_and_v2_unified_favorites_and_keeps_github_baseline_on_error() {
        let legacy = serde_json::json!([{
            "productId": "9PLM9XGG6VKS",
            "title": "ChatGPT",
            "architecture": "x64",
            "baseline": "1.0.0.0",
            "latest": "1.0.0.0",
            "checkedAt": null,
            "error": null
        }]);
        let parsed = parse_unified_favorites(&serde_json::to_vec(&legacy).unwrap()).unwrap();
        assert_eq!(parsed.version, 2);
        assert_eq!(parsed.store.len(), 1);
        assert!(parsed.github.is_empty());

        let v2 = UnifiedFavoritesFile {
            version: 2,
            store: parsed.store,
            github: vec![GithubFavorite {
                owner: "acme".into(),
                repo: "demo".into(),
                note: Some("工具".into()),
                include_prerelease: false,
                baseline: Some("v1.0.0".into()),
                latest: Some("v1.0.0".into()),
                latest_name: Some("Demo v1".into()),
                latest_published_at: None,
                checked_at: Some("2026-10-01T00:00:00Z".into()),
                error: None,
            }],
        };
        let reparsed = parse_unified_favorites(&serde_json::to_vec(&v2).unwrap()).unwrap();
        assert_eq!(reparsed.store.len(), 1);
        assert_eq!(reparsed.github.len(), 1);
        let mut g = reparsed.github[0].clone();
        let release = super::super::gh_proxy::GhProxyRelease {
            id: 2,
            tag_name: "v1.1.0".into(),
            name: "Demo v1.1".into(),
            prerelease: false,
            published_at: "2026-10-02T00:00:00Z".into(),
            body: String::new(),
            assets: vec![],
        };
        apply_github_check(&mut g, Ok((Some(release), "2026-10-03T00:00:00Z".into())));
        assert_eq!(g.baseline.as_deref(), Some("v1.0.0"));
        assert_eq!(g.latest.as_deref(), Some("v1.1.0"));
        assert_eq!(g.error, None);
        apply_github_check(&mut g, Err("rate limited".into()));
        assert_eq!(g.latest.as_deref(), Some("v1.1.0"));
        assert_eq!(g.checked_at.as_deref(), Some("2026-10-03T00:00:00Z"));
        assert_eq!(g.error.as_deref(), Some("rate limited"));

        apply_github_meta_update(&mut g, Some("  常用 CLI  ".into()), true);
        assert_eq!(g.note.as_deref(), Some("常用 CLI"));
        assert!(g.include_prerelease);
        apply_github_meta_update(&mut g, Some("   ".into()), false);
        assert_eq!(g.note, None);
        assert!(!g.include_prerelease);
    }
    #[tokio::test]
    #[ignore = "real Microsoft endpoints; run explicitly"]
    async fn live_codex_links() {
        let product = query("9PLM9XGG6VKS", "x64", true).await.unwrap();
        assert!(!product.packages.is_empty());
        for package in product.packages {
            let response = client()
                .unwrap()
                .get(package.url.unwrap())
                .header("Range", "bytes=0-3")
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), reqwest::StatusCode::PARTIAL_CONTENT);
            let bytes = crate::bounded_http::read_limited(response, 4)
                .await
                .unwrap();
            assert_eq!(bytes, b"PK\x03\x04");
        }
    }
}

//! Public Registry V2 -> verified, single-platform OCI archive. No container daemon.
use super::PodmanOutput;
use reqwest::{header, Response, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{File, OpenOptions},
    future::Future,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::ipc::Channel;

const OCI_MANIFEST: &str = "application/vnd.oci.image.manifest.v1+json";
const OCI_INDEX: &str = "application/vnd.oci.image.index.v1+json";
const DOCKER_MANIFEST: &str = "application/vnd.docker.distribution.manifest.v2+json";
const DOCKER_INDEX: &str = "application/vnd.docker.distribution.manifest.list.v2+json";
const ACCEPT: &str = "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json";
const MAX_METADATA: usize = 4 * 1024 * 1024;
const MAX_CONFIG: usize = 16 * 1024 * 1024;
const MAX_BLOB: u64 = (1u64 << 33) - 1; // Largest portable USTAR octal size.
const MAX_TOTAL: u64 = 64 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Reference {
    pub registry: String,
    pub repository: String,
    pub reference: String,
    pub display: String,
}
pub(super) fn parse_reference(input: &str) -> Result<Reference, String> {
    let input = input.trim();
    if input.is_empty()
        || input.len() > 512
        || input.contains("://")
        || input.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(
            "请输入镜像名、repository:tag 或 registry/repository@sha256:digest；不要包含协议"
                .into(),
        );
    }
    let (name, reference) = if let Some((name, digest)) = input.split_once('@') {
        check_digest(digest)?;
        (name, digest.to_owned())
    } else if let Some((name, tag)) = input.rsplit_once(':').filter(|(_, tag)| !tag.contains('/')) {
        if tag.is_empty()
            || tag.len() > 128
            || !tag
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
            || tag.starts_with(['.', '-'])
        {
            return Err("镜像标签无效".into());
        }
        (name, tag.into())
    } else {
        (input, "latest".into())
    };
    let (registry, repository) = match name.split_once('/') {
        Some((host, repository))
            if host.contains('.') || host.contains(':') || host == "localhost" =>
        {
            (host.to_owned(), repository.to_owned())
        }
        _ => (
            "docker.io".into(),
            if name.contains('/') {
                name.into()
            } else {
                format!("library/{name}")
            },
        ),
    };
    if repository.is_empty()
        || repository.len() > 255
        || repository.split('/').any(|part| {
            part.is_empty()
                || part.starts_with(['.', '-', '_'])
                || part.ends_with(['.', '-', '_'])
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
        })
    {
        return Err("repository 必须为小写路径，不能包含空段、相对路径或 URL 参数".into());
    }
    if registry.len() > 253
        || registry.starts_with('-')
        || !registry
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-:".contains(&b))
    {
        return Err("Registry 主机名无效".into());
    }
    let url =
        Url::parse(&format!("https://{registry}")).map_err(|_| "Registry 主机名或端口无效")?;
    if url.host_str().is_none() || url.port() == Some(0) {
        return Err("Registry 主机名或端口无效".into());
    }
    if url.host_str().is_some_and(|host| {
        host.split('.').any(|label| {
            label.is_empty() || label.len() > 63 || label.starts_with('-') || label.ends_with('-')
        })
    }) {
        return Err("Registry 主机名包含无效的域名段".into());
    }
    let registry = registry.to_ascii_lowercase();
    let registry = if matches!(
        registry.as_str(),
        "docker.io" | "index.docker.io" | "registry-1.docker.io"
    ) {
        "registry-1.docker.io".into()
    } else {
        registry
    };
    let repository = if registry == "registry-1.docker.io" && !repository.contains('/') {
        format!("library/{repository}")
    } else {
        repository
    };
    let visible_registry = if registry == "registry-1.docker.io" {
        "docker.io"
    } else {
        &registry
    };
    let separator = if reference.starts_with("sha256:") {
        '@'
    } else {
        ':'
    };
    Ok(Reference {
        display: format!("{visible_registry}/{repository}{separator}{reference}"),
        registry,
        repository,
        reference,
    })
}
fn check_digest(value: &str) -> Result<&str, String> {
    let encoded = value
        .strip_prefix("sha256:")
        .ok_or("仅支持 SHA-256 镜像摘要")?;
    if encoded.len() != 64
        || !encoded
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("SHA-256 摘要必须为 64 位小写十六进制".into());
    }
    Ok(encoded)
}
fn digest(bytes: &[u8]) -> String {
    format!("sha256:{:x}", crate::hash::hexd(Sha256::digest(bytes)))
}
fn verify(bytes: &[u8], expected: &str) -> Result<(), String> {
    check_digest(expected)?;
    if digest(bytes) != expected {
        Err("SHA-256 校验失败，未发布归档".into())
    } else {
        Ok(())
    }
}
fn checkpoint(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Acquire) {
        Err("任务已取消，未发布归档".into())
    } else {
        Ok(())
    }
}
async fn checked<F: Future>(future: F, cancel: &AtomicBool) -> Result<F::Output, String> {
    checkpoint(cancel)?;
    tokio::select! {
        biased;
        _ = async { loop { if cancel.load(Ordering::Acquire) { break; } tokio::time::sleep(Duration::from_millis(50)).await; } } => Err("任务已取消，未发布归档".into()),
        value = future => Ok(value),
    }
}
fn progress(
    output: &Channel<PodmanOutput>,
    activity: Option<&crate::activity::TransferHandle>,
    text: impl Into<String>,
    completed: Option<u64>,
    total: Option<u64>,
) {
    if let (Some(activity), Some(completed), Some(total)) = (activity, completed, total) {
        if total > 0 {
            activity.progress(Some(completed.min(total) as f64 / total as f64));
        }
    }
    let _ = output.send(PodmanOutput {
        digest: None,
        phase: None,
        stream: if completed.is_some() {
            "progress"
        } else {
            "status"
        }
        .into(),
        text: text.into(),
        completed_bytes: completed,
        total_bytes: total,
    });
}

fn layer_progress(
    output: &Channel<PodmanOutput>,
    digest: &str,
    size: u64,
    total: u64,
    phase: &str,
) {
    let _ = output.send(PodmanOutput {
        stream: "progress".into(),
        text: String::new(),
        digest: Some(digest.into()),
        phase: Some(phase.into()),
        completed_bytes: Some(size),
        total_bytes: Some(total),
    });
}

/// Challenge values are quoted-string aware: commas may occur inside scope values.
fn bearer_challenge(value: &str) -> Result<HashMap<String, String>, String> {
    let (scheme, rest) = value
        .split_once(' ')
        .ok_or("Registry 未提供可用 Bearer 鉴权")?;
    if !scheme.eq_ignore_ascii_case("bearer") || rest.len() > 16_384 {
        return Err("仅支持公开镜像的匿名 Bearer 鉴权".into());
    }
    let mut fields = HashMap::new();
    let mut current = String::new();
    let mut quoted = false;
    let mut escaped = false;
    let mut parts = Vec::new();
    for c in rest.chars() {
        if escaped {
            current.push(c);
            escaped = false;
            continue;
        }
        if quoted && c == '\\' {
            escaped = true;
            continue;
        }
        if c == '"' {
            quoted = !quoted;
            current.push(c);
        } else if c == ',' && !quoted {
            parts.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    if quoted || escaped {
        return Err("Registry Bearer challenge 引号不完整".into());
    }
    parts.push(current);
    for part in parts {
        let (key, value) = part
            .trim()
            .split_once('=')
            .ok_or("Registry Bearer challenge 无效")?;
        let value = value.trim();
        let value = if value.starts_with('"') && value.ends_with('"') && value.len() >= 2 {
            &value[1..value.len() - 1]
        } else {
            value
        };
        if fields
            .insert(key.trim().to_ascii_lowercase(), value.to_owned())
            .is_some()
        {
            return Err("Registry Bearer challenge 字段重复".into());
        }
    }
    if !fields.contains_key("realm") {
        return Err("Registry Bearer challenge 缺少 realm".into());
    }
    Ok(fields)
}

struct RegistryClient {
    proxy_settings: crate::commands::network_proxy::NetworkProxySettings,
    base: Url,
    repository: String,
    token: Option<String>,
    cancel: Arc<AtomicBool>,
    #[cfg(test)]
    allow_http: bool,
}
impl RegistryClient {
    fn validate_url(&self, url: &Url) -> Result<(), String> {
        let secure = url.scheme() == "https";
        #[cfg(test)]
        let secure = secure
            || (self.allow_http && url.scheme() == "http" && url.host_str() == Some("127.0.0.1"));
        if !secure
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return Err("Registry、鉴权和重定向必须使用无凭据的 HTTPS 地址".into());
        }
        Ok(())
    }
    async fn send(
        &self,
        mut url: Url,
        accept: Option<&str>,
        token: Option<&str>,
    ) -> Result<Response, String> {
        for redirect in 0..=5 {
            self.validate_url(&url)?;
            #[cfg(test)]
            let addresses = if self.allow_http && url.host_str() == Some("127.0.0.1") {
                Vec::new()
            } else {
                crate::bounded_http::resolve_public_addresses(&url).await?
            };
            #[cfg(not(test))]
            let addresses = crate::bounded_http::resolve_public_addresses(&url).await?;

            let mut builder = crate::commands::network_proxy::builder_for(&self.proxy_settings)?
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(90));
            if !addresses.is_empty() {
                builder = crate::bounded_http::pin_host(builder, &url, &addresses);
            }
            let client = builder.build().map_err(|_| "无法建立下载客户端")?;
            let mut req = client
                .get(url.clone())
                .header(header::ACCEPT_ENCODING, "identity");
            if let Some(accept) = accept {
                req = req.header(header::ACCEPT, accept);
            }
            // Anonymous bearer is scoped to the registry origin, never sent to CDNs/realm.
            if url.origin() == self.base.origin() {
                if let Some(token) = token {
                    req = req.bearer_auth(token);
                }
            }
            let response = checked(req.send(), &self.cancel)
                .await?
                .map_err(|_| "Registry 请求失败或连接超时")?;
            if !response.status().is_redirection() {
                return Ok(response);
            }
            if redirect == 5 {
                return Err("Registry 重定向超过 5 次".into());
            }
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or("Registry 重定向缺少有效目标")?;
            if location.len() > 32768 {
                return Err("Registry 重定向地址过长".into());
            }
            url = url.join(location).map_err(|_| "Registry 重定向地址无效")?;
        }
        unreachable!()
    }
    async fn get(
        &mut self,
        kind: &str,
        reference: &str,
        accept: Option<&str>,
    ) -> Result<Response, String> {
        let url = self
            .base
            .join(&format!("/v2/{}/{kind}/{reference}", self.repository))
            .map_err(|_| "Registry 路径无效")?;
        let mut response = self
            .send(url.clone(), accept, self.token.as_deref())
            .await?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            // Never trust a CDN to choose a bearer authority for the registry.
            if response.url().origin() != self.base.origin() {
                return Err("下载重定向目标要求鉴权，首版不支持".into());
            }
            let challenge = response
                .headers()
                .get(header::WWW_AUTHENTICATE)
                .and_then(|value| value.to_str().ok())
                .ok_or("此镜像需要登录；首版仅支持公开镜像")?;
            let fields = bearer_challenge(challenge)?;
            let mut realm = Url::parse(&fields["realm"]).map_err(|_| "鉴权 realm 地址无效")?;
            self.validate_url(&realm)?;
            if realm.query().is_some() {
                return Err("不支持带预设查询参数的鉴权 realm".into());
            }
            {
                let mut query = realm.query_pairs_mut();
                if let Some(service) = fields.get("service") {
                    query.append_pair("service", service);
                }
                query.append_pair("scope", &format!("repository:{}:pull", self.repository));
            }
            let auth = self.send(realm, Some("application/json"), None).await?;
            if !auth.status().is_success() {
                return Err(format!(
                    "匿名鉴权失败 HTTP {}；此镜像可能需要登录",
                    auth.status().as_u16()
                ));
            }
            let value: Value =
                serde_json::from_slice(&bounded(auth, 1024 * 1024, &self.cancel).await?)
                    .map_err(|_| "鉴权响应不是有效 JSON")?;
            let token = value
                .get("token")
                .or_else(|| value.get("access_token"))
                .and_then(Value::as_str)
                .filter(|value| {
                    !value.is_empty()
                        && value.len() <= 16384
                        && !value.chars().any(char::is_control)
                })
                .ok_or("匿名鉴权未返回有效 token")?;
            self.token = Some(token.to_owned());
            response = self.send(url, accept, self.token.as_deref()).await?;
        }
        match response.status().as_u16() {
            200 => Ok(response),
            401 | 403 => {
                Err("镜像访问被拒绝；首版仅支持公开镜像，不读取 Docker/Podman 登录凭据".into())
            }
            404 => Err("镜像、版本或平台资源不存在（HTTP 404）".into()),
            429 => Err("Registry 匿名访问限流（HTTP 429），请稍后重试".into()),
            status => Err(format!("Registry 返回 HTTP {status}")),
        }
    }
    async fn manifest(
        &mut self,
        reference: &str,
        expected: Option<&Descriptor>,
    ) -> Result<(Value, String), String> {
        let response = self.get("manifests", reference, Some(ACCEPT)).await?;
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(|value| value.split(';').next().unwrap_or("").trim().to_owned());
        let header_digest = response
            .headers()
            .get("docker-content-digest")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let bytes = bounded(response, MAX_METADATA, &self.cancel).await?;
        if reference.starts_with("sha256:") {
            verify(&bytes, reference)?;
        }
        if let Some(expected) = expected {
            verify(&bytes, &expected.digest)?;
            if bytes.len() as u64 != expected.size {
                return Err("平台 manifest 大小与 descriptor 不一致".into());
            }
        }
        if let Some(expected) = header_digest {
            verify(&bytes, &expected)?;
        }
        let mut value: Value =
            serde_json::from_slice(&bytes).map_err(|_| "镜像 manifest 不是有效 JSON")?;
        if value.get("schemaVersion").and_then(Value::as_u64) != Some(2) {
            return Err("仅支持 OCI 或 Docker Schema 2 镜像".into());
        }
        // mediaType is SHOULD in OCI JSON; HTTP or a verified parent descriptor can supply it.
        if value.get("mediaType").is_none() {
            let media_type = expected
                .map(|entry| entry.media_type.as_str())
                .or(content_type.as_deref())
                .ok_or("manifest 未提供可识别的媒体类型")?;
            value["mediaType"] = Value::String(media_type.into());
        }
        Ok((value, digest(&bytes)))
    }
}
async fn bounded(
    mut response: Response,
    limit: usize,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err("Registry 元数据超过大小限制".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = checked(response.chunk(), cancel)
        .await?
        .map_err(|_| "Registry 响应读取失败或超时")?
    {
        if bytes.len() + chunk.len() > limit {
            return Err("Registry 元数据超过大小限制".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Descriptor {
    media_type: String,
    digest: String,
    size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    platform: Option<Platform>,
}
#[derive(Clone, Deserialize, Serialize, Debug, PartialEq)]
struct Platform {
    os: String,
    architecture: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    variant: Option<String>,
}
fn platform(value: &str) -> Result<Platform, String> {
    match value {
        "linux/amd64" => Ok(Platform {
            os: "linux".into(),
            architecture: "amd64".into(),
            variant: None,
        }),
        "linux/arm64" => Ok(Platform {
            os: "linux".into(),
            architecture: "arm64".into(),
            variant: None,
        }),
        "linux/arm/v7" => Ok(Platform {
            os: "linux".into(),
            architecture: "arm".into(),
            variant: Some("v7".into()),
        }),
        _ => Err("不支持的平台".into()),
    }
}
fn matches_platform(actual: &Platform, requested: &Platform) -> bool {
    actual.os == requested.os
        && actual.architecture == requested.architecture
        && match requested.variant.as_deref() {
            Some(variant) => actual.variant.as_deref() == Some(variant),
            None if requested.architecture == "arm64" => {
                matches!(actual.variant.as_deref(), None | Some("") | Some("v8"))
            }
            None if requested.architecture == "amd64" => {
                matches!(actual.variant.as_deref(), None | Some("") | Some("v1"))
            }
            None => actual.variant.as_deref().is_none_or(str::is_empty),
        }
}
fn descriptor(value: &Value) -> Result<Descriptor, String> {
    let descriptor: Descriptor = serde_json::from_value(value.clone())
        .map_err(|_| "镜像 descriptor 缺少类型、大小或摘要")?;
    check_digest(&descriptor.digest)?;
    if descriptor.size > MAX_BLOB {
        return Err("单个镜像 blob 超过 8 GiB USTAR 上限".into());
    }
    if value
        .get("urls")
        .is_some_and(|urls| urls.as_array().is_some_and(|urls| !urls.is_empty()))
    {
        return Err("首版不支持外部 URL/foreign 镜像层".into());
    }
    Ok(descriptor)
}
fn layer_type(value: &str) -> Result<&'static str, String> {
    match value {
        "application/vnd.oci.image.layer.v1.tar"
        | "application/vnd.docker.image.rootfs.diff.tar" => {
            Ok("application/vnd.oci.image.layer.v1.tar")
        }
        "application/vnd.oci.image.layer.v1.tar+gzip"
        | "application/vnd.docker.image.rootfs.diff.tar.gzip" => {
            Ok("application/vnd.oci.image.layer.v1.tar+gzip")
        }
        "application/vnd.oci.image.layer.v1.tar+zstd" => {
            Ok("application/vnd.oci.image.layer.v1.tar+zstd")
        }
        _ => Err("镜像层格式不支持（仅 tar/gzip/zstd，排除 foreign/encrypted 层）".into()),
    }
}

struct Archive {
    file: Option<File>,
    partial: PathBuf,
    target: PathBuf,
}
impl Archive {
    fn new(target: &Path) -> Result<Self, String> {
        if target.exists() {
            return Err("目标已存在；请另选文件名，不覆盖已有文件".into());
        }
        let parent = target
            .parent()
            .ok_or("目标缺少父目录")?
            .canonicalize()
            .map_err(|_| "无法访问目标目录")?;
        let target = parent.join(target.file_name().ok_or("目标文件名无效")?);
        let partial = parent.join(format!(
            ".lml-registry-{:032x}.partial",
            rand::random::<u128>()
        ));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&partial)
            .map_err(|_| "无法在目标目录创建暂存归档")?;
        // Fail before network transfer on volumes that cannot publish without clobbering.
        let probe = partial.with_extension("link-probe");
        if std::fs::hard_link(&partial, &probe).is_err() {
            drop(file);
            let _ = std::fs::remove_file(&partial);
            return Err(
                "目标卷不支持硬链接或目录权限不足；请使用 NTFS 目标目录，尚未下载镜像".into(),
            );
        }
        if std::fs::remove_file(&probe).is_err() {
            drop(file);
            let _ = std::fs::remove_file(&partial);
            return Err("目标目录无法清理发布探测文件，尚未下载镜像".into());
        }
        Ok(Self {
            file: Some(file),
            partial,
            target,
        })
    }
    fn file(&mut self) -> &mut File {
        self.file.as_mut().expect("archive is open until publish")
    }
    fn bytes(&mut self, name: &str, bytes: &[u8]) -> Result<(), String> {
        tar_header(self.file(), name, bytes.len() as u64).map_err(|_| "归档头写入失败")?;
        self.file()
            .write_all(bytes)
            .map_err(|_| "归档写入失败，请检查剩余空间")?;
        tar_padding(self.file(), bytes.len() as u64).map_err(|_| "归档写入失败".to_owned())
    }
    fn publish(mut self, cancel: &AtomicBool) -> Result<String, String> {
        checkpoint(cancel)?;
        self.file()
            .write_all(&[0u8; 1024])
            .map_err(|_| "归档尾写入失败")?;
        self.file().sync_all().map_err(|_| "归档落盘失败")?;
        drop(self.file.take());
        checkpoint(cancel)?;
        std::fs::hard_link(&self.partial, &self.target)
            .map_err(|_| "无法发布归档：目标已存在或目标卷不支持硬链接；已有文件未覆盖")?;
        Ok(self.target.to_string_lossy().into())
    }
}
impl Drop for Archive {
    fn drop(&mut self) {
        drop(self.file.take());
        let _ = std::fs::remove_file(&self.partial);
    }
}
fn tar_header(writer: &mut impl Write, name: &str, size: u64) -> io::Result<()> {
    if name.len() > 100 || size > MAX_BLOB || name.starts_with('/') || name.contains("..") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "invalid fixed archive entry",
        ));
    }
    let mut header = [0u8; 512];
    header[..name.len()].copy_from_slice(name.as_bytes());
    for (start, width, value) in [
        (100, 8, 0o644u64),
        (108, 8, 0),
        (116, 8, 0),
        (124, 12, size),
        (136, 12, 0),
    ] {
        let encoded = format!("{value:0width$o}\0", width = width - 1);
        header[start..start + width].copy_from_slice(encoded.as_bytes());
    }
    header[148..156].fill(b' ');
    header[156] = b'0';
    header[257..263].copy_from_slice(b"ustar\0");
    header[263..265].copy_from_slice(b"00");
    let checksum: u64 = header.iter().map(|byte| *byte as u64).sum();
    header[148..156].copy_from_slice(format!("{checksum:06o}\0 ").as_bytes());
    writer.write_all(&header)
}
fn tar_padding(writer: &mut impl Write, size: u64) -> io::Result<()> {
    let padding = ((512 - size % 512) % 512) as usize;
    writer.write_all(&[0u8; 512][..padding])
}

pub(super) async fn download(
    reference: Reference,
    requested: &str,
    target: PathBuf,
    cancel: Arc<AtomicBool>,
    output: Channel<PodmanOutput>,
    activity: Option<&crate::activity::TransferHandle>,
) -> Result<String, String> {
    let proxy_settings = crate::commands::network_proxy::get_network_proxy()?;
    let base =
        Url::parse(&format!("https://{}", reference.registry)).map_err(|_| "Registry 地址无效")?;
    let mut registry = RegistryClient {
        proxy_settings,
        base,
        repository: reference.repository.clone(),
        token: None,
        cancel: cancel.clone(),
        #[cfg(test)]
        allow_http: false,
    };
    download_with(
        &mut registry,
        reference,
        requested,
        target,
        &output,
        activity,
    )
    .await
}
async fn select_manifest(
    registry: &mut RegistryClient,
    reference: &str,
    wanted: &Platform,
) -> Result<(Value, String, Vec<u8>), String> {
    let mut pending = vec![(reference.to_owned(), None::<Descriptor>, 0usize, false)];
    let mut visited = HashSet::new();
    while let Some((reference, expected, depth, declared_platform)) = pending.pop() {
        if !visited.insert(reference.clone()) {
            continue;
        }
        if visited.len() > 32 {
            return Err("平台检索超过 32 个 manifest 上限".into());
        }
        let (manifest, source_digest) = registry.manifest(&reference, expected.as_ref()).await?;
        let media = manifest
            .get("mediaType")
            .and_then(Value::as_str)
            .ok_or("manifest 缺少媒体类型")?;
        if matches!(media, OCI_MANIFEST | DOCKER_MANIFEST) {
            let config = descriptor(manifest.get("config").ok_or("manifest 缺少 config")?)?;
            if !matches!(
                config.media_type.as_str(),
                "application/vnd.oci.image.config.v1+json"
                    | "application/vnd.docker.container.image.v1+json"
            ) || config.size > MAX_CONFIG as u64
            {
                return Err("镜像 config 类型不支持或超过 16 MiB".into());
            }
            let response = registry.get("blobs", &config.digest, None).await?;
            let bytes = bounded(response, MAX_CONFIG, &registry.cancel).await?;
            verify(&bytes, &config.digest)?;
            if bytes.len() as u64 != config.size {
                return Err("镜像 config 大小校验失败".into());
            }
            let actual: Platform =
                serde_json::from_slice(&bytes).map_err(|_| "镜像 config 缺少操作系统或架构")?;
            let matching = actual.os == wanted.os
                && actual.architecture == wanted.architecture
                && (matches_platform(&actual, wanted)
                    || (declared_platform && actual.variant.is_none()));
            if matching {
                return Ok((manifest, source_digest, bytes));
            }
            if declared_platform {
                return Err("镜像 config 与索引声明的平台不一致".into());
            }
            continue;
        }
        if !matches!(media, OCI_INDEX | DOCKER_INDEX) || depth >= 3 {
            return Err("镜像索引格式不支持或嵌套超过 3 层".into());
        }
        let entries = manifest
            .get("manifests")
            .and_then(Value::as_array)
            .ok_or("索引缺少 manifests")?;
        if entries.len() > 256 {
            return Err("镜像索引超过 256 个平台项".into());
        }
        // Reverse push preserves index order. No-platform nested indexes are valid OCI.
        for value in entries.iter().rev() {
            let entry = descriptor(value)?;
            if !matches!(
                entry.media_type.as_str(),
                OCI_MANIFEST | DOCKER_MANIFEST | OCI_INDEX | DOCKER_INDEX
            ) {
                continue;
            }
            if entry
                .platform
                .as_ref()
                .is_some_and(|actual| !matches_platform(actual, wanted))
            {
                continue;
            }
            if entry.size > MAX_METADATA as u64 {
                return Err("平台 manifest 超过 4 MiB".into());
            }
            let declared = declared_platform || entry.platform.is_some();
            pending.push((entry.digest.clone(), Some(entry), depth + 1, declared));
        }
    }
    Err("镜像没有所选平台，未下载其他平台的镜像层".into())
}
async fn download_with(
    registry: &mut RegistryClient,
    reference: Reference,
    requested: &str,
    target: PathBuf,
    output: &Channel<PodmanOutput>,
    activity: Option<&crate::activity::TransferHandle>,
) -> Result<String, String> {
    let wanted = platform(requested)?;
    let cancel = registry.cancel.clone();
    checkpoint(&cancel)?;
    // Reserve a private output file before contacting the registry. RAII removes it on every failure.
    let mut archive = Archive::new(&target)?;
    progress(
        output,
        activity,
        format!("解析公开镜像 {} · {requested}\n", reference.display),
        None,
        None,
    );
    let (manifest, source_digest, config_bytes) =
        select_manifest(registry, &reference.reference, &wanted).await?;
    let mut config = descriptor(manifest.get("config").ok_or("manifest 缺少 config")?)?;
    if !matches!(
        config.media_type.as_str(),
        "application/vnd.oci.image.config.v1+json"
            | "application/vnd.docker.container.image.v1+json"
    ) || config.size > MAX_CONFIG as u64
    {
        return Err("镜像 config 类型不支持或超过 16 MiB".into());
    }
    config.media_type = "application/vnd.oci.image.config.v1+json".into();
    config.platform = None;
    let layer_values = manifest
        .get("layers")
        .and_then(Value::as_array)
        .ok_or("manifest 缺少 layers")?;
    if layer_values.len() > 256 {
        return Err("镜像超过 256 层上限".into());
    }
    let layers: Vec<Descriptor> = layer_values
        .iter()
        .map(|value| {
            let mut value = descriptor(value)?;
            value.media_type = layer_type(&value.media_type)?.into();
            value.platform = None;
            Ok(value)
        })
        .collect::<Result<_, String>>()?;
    let mut sizes = HashMap::new();
    for entry in std::iter::once(&config).chain(layers.iter()) {
        if let Some(previous) = sizes.insert(entry.digest.clone(), entry.size) {
            if previous != entry.size {
                return Err("相同 blob 摘要声明了不同大小".into());
            }
        }
    }
    let total: u64 = sizes.values().sum();
    if total > MAX_TOTAL {
        return Err("镜像下载大小超过 64 GiB 上限".into());
    }
    progress(
        output,
        activity,
        format!("源 manifest 已验证：{source_digest}\n"),
        None,
        None,
    );
    let config_value: Value =
        serde_json::from_slice(&config_bytes).map_err(|_| "镜像 config JSON 无效")?;
    let diff_ids = config_value
        .pointer("/rootfs/diff_ids")
        .and_then(Value::as_array)
        .ok_or("镜像 config 缺少 rootfs.diff_ids")?;
    if diff_ids.len() != layers.len()
        || diff_ids
            .iter()
            .any(|id| id.as_str().is_none_or(|id| check_digest(id).is_err()))
    {
        return Err("镜像 config 的 rootfs 层清单无效".into());
    }
    let oci_manifest = serde_json::to_vec(
        &json!({"schemaVersion":2,"mediaType":OCI_MANIFEST,"config":config,"layers":layers}),
    )
    .map_err(|_| "OCI manifest 编码失败")?;
    let oci_digest = digest(&oci_manifest);
    let index = serde_json::to_vec(&json!({"schemaVersion":2,"mediaType":OCI_INDEX,"manifests":[{"mediaType":OCI_MANIFEST,"digest":oci_digest,"size":oci_manifest.len(),"platform":wanted,"annotations":{"org.opencontainers.image.ref.name":reference.display,"io.lml-tool.source.digest":source_digest}}]})).map_err(|_| "OCI index 编码失败")?;
    archive.bytes("oci-layout", b"{\"imageLayoutVersion\":\"1.0.0\"}")?;
    archive.bytes("index.json", &index)?;
    archive.bytes(
        &format!("blobs/sha256/{}", check_digest(&oci_digest)?),
        &oci_manifest,
    )?;
    archive.bytes(
        &format!("blobs/sha256/{}", check_digest(&config.digest)?),
        &config_bytes,
    )?;
    layer_progress(
        output,
        &config.digest,
        config.size,
        config.size,
        "completed",
    );
    for layer in &layers {
        layer_progress(output, &layer.digest, 0, layer.size, "waiting");
    }
    let mut seen = HashSet::from([config.digest.clone()]);
    let mut completed = config.size;
    progress(
        output,
        activity,
        "配置已验证，正在下载镜像层",
        Some(completed),
        Some(total),
    );
    let mut last_progress = Instant::now();
    for (index, layer) in layers.iter().enumerate() {
        if !seen.insert(layer.digest.clone()) {
            continue;
        }
        checkpoint(&cancel)?;
        layer_progress(output, &layer.digest, 0, layer.size, "downloading");
        let mut response = registry.get("blobs", &layer.digest, None).await?;
        if response
            .content_length()
            .is_some_and(|size| size != layer.size)
        {
            return Err("镜像层 Content-Length 与 manifest 不一致".into());
        }
        tar_header(
            archive.file(),
            &format!("blobs/sha256/{}", check_digest(&layer.digest)?),
            layer.size,
        )
        .map_err(|_| "归档层头写入失败")?;
        let mut size = 0u64;
        let mut hash = Sha256::new();
        while let Some(chunk) = checked(response.chunk(), &cancel)
            .await?
            .map_err(|_| "镜像层读取失败或超时")?
        {
            size += chunk.len() as u64;
            if size > layer.size {
                return Err("镜像层实际大小超过 manifest 声明".into());
            }
            hash.update(&chunk);
            archive
                .file()
                .write_all(&chunk)
                .map_err(|_| "镜像归档写入失败，请检查目标磁盘空间")?;
            completed += chunk.len() as u64;
            if last_progress.elapsed() >= Duration::from_millis(100) {
                layer_progress(output, &layer.digest, size, layer.size, "downloading");
                progress(
                    output,
                    activity,
                    format!("下载镜像层 {}/{}", index + 1, layers.len()),
                    Some(completed),
                    Some(total),
                );
                last_progress = Instant::now();
            }
        }
        if size != layer.size
            || format!("sha256:{:x}", crate::hash::hexd(hash.finalize())) != layer.digest
        {
            return Err("镜像层大小或 SHA-256 校验失败，未发布归档".into());
        }
        tar_padding(archive.file(), size).map_err(|_| "归档层填充写入失败")?;
        layer_progress(output, &layer.digest, size, layer.size, "completed");
        progress(
            output,
            activity,
            format!("镜像层 {}/{} 已验证", index + 1, layers.len()),
            Some(completed),
            Some(total),
        );
    }
    checkpoint(&cancel)?;
    progress(
        output,
        activity,
        "全部 blob 已验证，正在完成 OCI archive",
        Some(total),
        Some(total),
    );
    let path = archive.publish(&cancel)?;
    progress(
        output,
        activity,
        format!("OCI archive 已保存，manifest {oci_digest}\n"),
        None,
        None,
    );
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn references_platforms_and_challenges_are_unambiguous() {
        assert_eq!(
            parse_reference("alpine").unwrap().display,
            "docker.io/library/alpine:latest"
        );
        assert_eq!(
            parse_reference("docker.io/alpine:3.20").unwrap().repository,
            "library/alpine"
        );
        assert_eq!(
            parse_reference("registry.example:5000/team/image:v1")
                .unwrap()
                .registry,
            "registry.example:5000"
        );
        for bad in [
            "../alpine",
            "docker://alpine",
            "https://registry.example/a",
            "x/y?scope=push",
            "A/B",
            "x/y:bad;tag",
            "registry.example:0/a",
            "x@y",
        ] {
            assert!(parse_reference(bad).is_err(), "{bad}");
        }
        let parsed = bearer_challenge("Bearer realm=\"https://auth.example/token\",service=\"registry.example\",scope=\"repository:a:pull,push\"").unwrap();
        assert_eq!(parsed["scope"], "repository:a:pull,push");
        assert!(bearer_challenge("Basic realm=\"private\"").is_err());
        assert!(bearer_challenge("Bearer realm=\"a\",realm=\"b\"").is_err());
        let mut actual = platform("linux/amd64").unwrap();
        actual.variant = Some("v1".into());
        assert!(matches_platform(&actual, &platform("linux/amd64").unwrap()));
        actual.variant = Some("v3".into());
        assert!(!matches_platform(
            &actual,
            &platform("linux/amd64").unwrap()
        ));
    }

    #[derive(Clone)]
    struct FixtureResponse {
        status: u16,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
        delay: Duration,
    }
    fn response(body: Vec<u8>, media: &str) -> FixtureResponse {
        FixtureResponse {
            status: 200,
            headers: vec![("Content-Type".into(), media.into())],
            body,
            delay: Duration::ZERO,
        }
    }
    struct Server {
        base: Url,
        requests: Arc<Mutex<Vec<String>>>,
        task: tokio::task::JoinHandle<()>,
    }
    impl Drop for Server {
        fn drop(&mut self) {
            self.task.abort();
        }
    }
    async fn server(routes: HashMap<String, FixtureResponse>, auth: bool) -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let token_realm = base.join("/token").unwrap().to_string();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let captured = requests.clone();
        let task = tokio::spawn(async move {
            let mut clients = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => {
                        let Ok((mut socket, _)) = accepted else { break; };
                        let routes = routes.clone(); let captured = captured.clone(); let realm = token_realm.clone();
                        clients.spawn(async move {
                            let mut bytes = Vec::new(); let mut buffer = [0u8; 1024];
                            while !bytes.windows(4).any(|part| part == b"\r\n\r\n") {
                                let n = socket.read(&mut buffer).await.unwrap(); if n == 0 { return; } bytes.extend_from_slice(&buffer[..n]); assert!(bytes.len() < 65536);
                            }
                            let request = String::from_utf8(bytes).unwrap();
                            captured.lock().unwrap().push(request.clone());
                            let path = request.lines().next().unwrap().split_whitespace().nth(1).unwrap();
                            let reply = if path.starts_with("/token?") {
                                let url = Url::parse(&format!("http://127.0.0.1{path}")).unwrap();
                                let query: HashMap<_, _> = url.query_pairs().into_owned().collect();
                                assert_eq!(query.get("scope").map(String::as_str), Some("repository:library/test:pull"));
                                assert!(!request.to_ascii_lowercase().contains("authorization:"));
                                response(br#"{"token":"fixture-token"}"#.to_vec(), "application/json")
                            } else if auth && !request.to_ascii_lowercase().contains("authorization: bearer fixture-token") {
                                FixtureResponse { status: 401, headers: vec![("WWW-Authenticate".into(), format!("Bearer realm=\"{realm}\",service=\"fixture\",scope=\"repository:library/test:pull,push\""))], body: vec![], delay: Duration::ZERO }
                            } else { routes.get(path).cloned().unwrap_or(FixtureResponse { status: 404, headers: vec![], body: vec![], delay: Duration::ZERO }) };
                            let mut headers = format!("HTTP/1.1 {} fixture\r\nContent-Length: {}\r\nConnection: close\r\n", reply.status, reply.body.len());
                            for (key, value) in reply.headers { headers.push_str(&format!("{key}: {value}\r\n")); } headers.push_str("\r\n");
                            if socket.write_all(headers.as_bytes()).await.is_err() { return; }
                            tokio::time::sleep(reply.delay).await;
                            for fragment in reply.body.chunks(37) { if socket.write_all(fragment).await.is_err() { return; } tokio::task::yield_now().await; }
                        });
                    },
                    result = clients.join_next(), if !clients.is_empty() => { if let Some(result) = result { result.unwrap(); } }
                }
            }
        });
        Server {
            base,
            requests,
            task,
        }
    }
    fn registry(server: &Server, cancel: Arc<AtomicBool>) -> RegistryClient {
        RegistryClient {
            proxy_settings: crate::commands::network_proxy::NetworkProxySettings {
                mode: crate::commands::network_proxy::ProxyMode::Direct,
                address: String::new(),
            },
            base: server.base.clone(),
            repository: "library/test".into(),
            token: None,
            cancel,
            allow_http: true,
        }
    }
    struct Fixture {
        routes: HashMap<String, FixtureResponse>,
        layer: Vec<u8>,
        layer_digest: String,
    }
    fn fixture(nested: bool, docker: bool) -> Fixture {
        let mut layer = Vec::new();
        tar_header(&mut layer, "hello.txt", 5).unwrap();
        layer.extend_from_slice(b"hello");
        tar_padding(&mut layer, 5).unwrap();
        layer.extend_from_slice(&[0; 1024]);
        let layer_digest = digest(&layer);
        let config = serde_json::to_vec(&json!({"architecture":"amd64","os":"linux","variant":"v1","config":{},"rootfs":{"type":"layers","diff_ids":[layer_digest]}})).unwrap();
        let config_digest = digest(&config);
        let media = if docker {
            DOCKER_MANIFEST
        } else {
            OCI_MANIFEST
        };
        let mut manifest = json!({"schemaVersion":2,"config":{"mediaType": if docker { "application/vnd.docker.container.image.v1+json" } else { "application/vnd.oci.image.config.v1+json" },"digest":config_digest,"size":config.len()},"layers":[{"mediaType":if docker {"application/vnd.docker.image.rootfs.diff.tar"} else {"application/vnd.oci.image.layer.v1.tar"},"digest":layer_digest,"size":layer.len()}]});
        // OCI mediaType is deliberately absent in JSON; parent descriptor/HTTP supplies it.
        if docker {
            manifest["mediaType"] = json!(DOCKER_MANIFEST);
        }
        let manifest = serde_json::to_vec(&manifest).unwrap();
        let manifest_digest = digest(&manifest);
        let index = serde_json::to_vec(&json!({"schemaVersion":2,"mediaType":OCI_INDEX,"manifests":[{"mediaType":media,"digest":format!("sha256:{}", "b".repeat(64)),"size":99,"platform":{"os":"linux","architecture":"arm64"}},{"mediaType":media,"digest":manifest_digest,"size":manifest.len(),"platform":{"os":"linux","architecture":"amd64","variant":"v1"}}]})).unwrap();
        let mut routes = HashMap::new();
        routes.insert(
            format!("/v2/library/test/manifests/{manifest_digest}"),
            response(manifest, media),
        );
        routes.insert(
            format!("/v2/library/test/blobs/{config_digest}"),
            response(config, "application/octet-stream"),
        );
        routes.insert(
            format!("/v2/library/test/blobs/{layer_digest}"),
            response(layer.clone(), "application/octet-stream"),
        );
        let root = if nested {
            let index_digest = digest(&index);
            let index_size = index.len();
            routes.insert(
                format!("/v2/library/test/manifests/{index_digest}"),
                response(index, OCI_INDEX),
            );
            serde_json::to_vec(&json!({"schemaVersion":2,"manifests":[{"mediaType":OCI_INDEX,"digest":index_digest,"size":index_size}]})).unwrap()
        } else {
            index
        };
        let mut root_response = response(root.clone(), OCI_INDEX);
        root_response
            .headers
            .push(("Docker-Content-Digest".into(), digest(&root)));
        routes.insert("/v2/library/test/manifests/latest".into(), root_response);
        Fixture {
            routes,
            layer,
            layer_digest,
        }
    }
    fn temp_directory() -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("lml-registry-test-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&directory).unwrap();
        directory
    }
    fn read_tar(bytes: &[u8]) -> HashMap<String, Vec<u8>> {
        let mut offset = 0;
        let mut entries = HashMap::new();
        while offset + 512 <= bytes.len() {
            let header = &bytes[offset..offset + 512];
            if header.iter().all(|byte| *byte == 0) {
                assert_eq!(bytes.len() - offset, 1024);
                break;
            }
            assert_eq!(&header[257..263], b"ustar\0");
            let name = std::str::from_utf8(&header[..100])
                .unwrap()
                .trim_end_matches('\0')
                .to_owned();
            let size = u64::from_str_radix(
                std::str::from_utf8(&header[124..136])
                    .unwrap()
                    .trim_end_matches('\0'),
                8,
            )
            .unwrap() as usize;
            let checksum =
                u64::from_str_radix(std::str::from_utf8(&header[148..154]).unwrap(), 8).unwrap();
            let computed: u64 = header
                .iter()
                .enumerate()
                .map(|(index, byte)| {
                    if (148..156).contains(&index) {
                        b' ' as u64
                    } else {
                        *byte as u64
                    }
                })
                .sum();
            assert_eq!(checksum, computed);
            let start = offset + 512;
            let end = start + size;
            assert!(end <= bytes.len());
            assert!(entries.insert(name, bytes[start..end].to_vec()).is_none());
            offset = start + size.div_ceil(512) * 512;
        }
        entries
    }
    #[tokio::test]
    async fn anonymous_bearer_nested_platform_and_verified_oci_archive_end_to_end() {
        let fixture = fixture(true, false);
        let server = server(fixture.routes, true).await;
        let cancel = Arc::new(AtomicBool::new(false));
        let mut client = registry(&server, cancel);
        let directory = temp_directory();
        let target = directory.join("image.tar");
        let progress_log = Arc::new(Mutex::new(Vec::new()));
        let progress_capture = progress_log.clone();
        let output = Channel::<PodmanOutput>::new(move |message| {
            progress_capture
                .lock()
                .unwrap()
                .push(format!("{message:?}"));
            Ok(())
        });
        let result = download_with(
            &mut client,
            parse_reference("test").unwrap(),
            "linux/amd64",
            target.clone(),
            &output,
            None,
        )
        .await;
        assert!(result.is_ok(), "{result:?}");
        assert!(!progress_log.lock().unwrap().is_empty());
        let entries = read_tar(&std::fs::read(&target).unwrap());
        assert_eq!(entries.len(), 5);
        let index: Value = serde_json::from_slice(&entries["index.json"]).unwrap();
        let manifest_path = format!(
            "blobs/sha256/{}",
            check_digest(index["manifests"][0]["digest"].as_str().unwrap()).unwrap()
        );
        let manifest: Value = serde_json::from_slice(&entries[&manifest_path]).unwrap();
        assert_eq!(manifest["mediaType"], OCI_MANIFEST);
        for (name, bytes) in &entries {
            if let Some(hash) = name.strip_prefix("blobs/sha256/") {
                verify(bytes, &format!("sha256:{hash}")).unwrap();
            }
        }
        assert_eq!(
            entries[&format!(
                "blobs/sha256/{}",
                check_digest(&fixture.layer_digest).unwrap()
            )],
            fixture.layer
        );
        let requests = server.requests.lock().unwrap();
        assert!(requests
            .iter()
            .any(|request| request.starts_with("GET /token?")));
        assert!(!requests
            .iter()
            .any(|request| request.contains(&"b".repeat(64))));
        drop(requests);
        assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 1);
        std::fs::remove_file(target).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
    #[tokio::test]
    async fn docker_schema2_is_converted_and_cdn_does_not_receive_registry_token() {
        let mut fixture = fixture(false, true);
        let cdn = server(
            HashMap::from([(
                "/payload".into(),
                response(fixture.layer.clone(), "application/octet-stream"),
            )]),
            false,
        )
        .await;
        fixture.routes.insert(
            format!("/v2/library/test/blobs/{}", fixture.layer_digest),
            FixtureResponse {
                status: 307,
                headers: vec![(
                    "Location".into(),
                    cdn.base.join("/payload").unwrap().to_string(),
                )],
                body: vec![],
                delay: Duration::ZERO,
            },
        );
        let server = server(fixture.routes, true).await;
        let mut client = registry(&server, Arc::new(AtomicBool::new(false)));
        let directory = temp_directory();
        let target = directory.join("converted.tar");
        download_with(
            &mut client,
            parse_reference("test").unwrap(),
            "linux/amd64",
            target.clone(),
            &Channel::new(|_| Ok(())),
            None,
        )
        .await
        .unwrap();
        let entries = read_tar(&std::fs::read(&target).unwrap());
        let index: Value = serde_json::from_slice(&entries["index.json"]).unwrap();
        let path = format!(
            "blobs/sha256/{}",
            check_digest(index["manifests"][0]["digest"].as_str().unwrap()).unwrap()
        );
        let manifest: Value = serde_json::from_slice(&entries[&path]).unwrap();
        assert_eq!(
            manifest["config"]["mediaType"],
            "application/vnd.oci.image.config.v1+json"
        );
        assert_eq!(
            manifest["layers"][0]["mediaType"],
            "application/vnd.oci.image.layer.v1.tar"
        );
        assert!(cdn
            .requests
            .lock()
            .unwrap()
            .iter()
            .all(|request| !request.to_ascii_lowercase().contains("authorization:")));
        std::fs::remove_file(target).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
    #[tokio::test]
    async fn corrupt_layer_and_cancelled_transfer_never_publish_and_clean_partial() {
        for cancelled in [false, true] {
            let mut fixture = fixture(false, false);
            let mut layer = response(fixture.layer.clone(), "application/octet-stream");
            if cancelled {
                layer.delay = Duration::from_secs(3);
            } else {
                layer.body[0] ^= 1;
            }
            fixture.routes.insert(
                format!("/v2/library/test/blobs/{}", fixture.layer_digest),
                layer,
            );
            let server = server(fixture.routes, false).await;
            let signal = Arc::new(AtomicBool::new(false));
            let mut client = registry(&server, signal.clone());
            if cancelled {
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    signal.store(true, Ordering::Release);
                });
            }
            let directory = temp_directory();
            let target = directory.join("not-published.tar");
            let result = tokio::time::timeout(
                Duration::from_secs(2),
                download_with(
                    &mut client,
                    parse_reference("test").unwrap(),
                    "linux/amd64",
                    target.clone(),
                    &Channel::new(|_| Ok(())),
                    None,
                ),
            )
            .await
            .unwrap();
            let error = result.unwrap_err();
            assert!(
                if cancelled {
                    error.contains("取消")
                } else {
                    error.contains("SHA-256")
                },
                "{error}"
            );
            assert!(!target.exists());
            assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 0);
            std::fs::remove_dir(directory).unwrap();
        }
    }
    #[test]
    fn archive_rejects_existing_target_and_publication_race() {
        let directory = temp_directory();
        let target = directory.join("existing.tar");
        std::fs::write(&target, b"original").unwrap();
        assert!(Archive::new(&target).is_err());
        std::fs::remove_file(&target).unwrap();
        let mut archive = Archive::new(&target).unwrap();
        archive.bytes("oci-layout", b"{}").unwrap();
        std::fs::write(&target, b"concurrent file").unwrap();
        assert!(archive.publish(&AtomicBool::new(false)).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"concurrent file");
        assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 1);
        std::fs::remove_file(target).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
}

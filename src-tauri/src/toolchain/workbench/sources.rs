use super::dto::*;
use super::inventory::{base_dir, probe, resolve};
use super::{now_ms, redact, token};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const LIMIT: u64 = 1024 * 1024;
const TTL: Duration = Duration::from_secs(300);

struct SourceSpec {
    id: &'static str,
    label: &'static str,
    ecosystem: &'static str,
    env: &'static str,
    default: &'static str,
}
const SOURCES: &[SourceSpec] = &[
    SourceSpec {
        id: "npm",
        label: "npm Registry",
        ecosystem: "javascript",
        env: "NPM_CONFIG_REGISTRY",
        default: "https://registry.npmjs.org/",
    },
    SourceSpec {
        id: "bun",
        label: "Bun Registry",
        ecosystem: "javascript",
        env: "BUN_CONFIG_REGISTRY",
        default: "https://registry.npmjs.org/",
    },
    SourceSpec {
        id: "pip",
        label: "pip 包索引",
        ecosystem: "python",
        env: "PIP_INDEX_URL",
        default: "https://pypi.org/simple/",
    },
    SourceSpec {
        id: "uv",
        label: "uv 默认索引",
        ecosystem: "python",
        env: "UV_DEFAULT_INDEX",
        default: "https://pypi.org/simple/",
    },
    SourceSpec {
        id: "rustup",
        label: "Rust 工具链下载",
        ecosystem: "rust",
        env: "RUSTUP_DIST_SERVER",
        default: "https://static.rust-lang.org",
    },
    SourceSpec {
        id: "cargo",
        label: "Cargo crates.io 索引",
        ecosystem: "rust",
        env: "CARGO_REGISTRIES_CRATES_IO_INDEX",
        default: "sparse+https://index.crates.io/",
    },
    SourceSpec {
        id: "go",
        label: "Go 模块代理",
        ecosystem: "go",
        env: "GOPROXY",
        default: "https://proxy.golang.org,direct",
    },
];

fn source(id: &str) -> Result<&'static SourceSpec, String> {
    SOURCES
        .iter()
        .find(|s| s.id == id)
        .ok_or_else(|| "不支持的软件源".into())
}
pub(crate) fn scene_env_name(id: &str) -> Result<&'static str, String> {
    Ok(source(id)?.env)
}
fn user_file(id: &str) -> Result<PathBuf, String> {
    let home = base_dir();
    let appdata = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join("AppData/Roaming"));
    Ok(match id {
        "npm" => std::env::var_os("NPM_CONFIG_USERCONFIG")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".npmrc")),
        "bun" => home.join(".bunfig.toml"),
        "pip" => appdata.join("pip/pip.ini"),
        "uv" => appdata.join("uv/uv.toml"),
        "cargo" => std::env::var_os("CARGO_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".cargo"))
            .join("config.toml"),
        _ => return Err("该源使用用户环境变量配置".into()),
    })
}
fn read_file(path: &Path) -> Result<Option<String>, String> {
    match std::fs::metadata(path) {
        Ok(metadata) if metadata.len() > LIMIT => {
            Err(format!("配置文件超过 1 MiB：{}", path.display()))
        }
        Ok(_) => std::fs::read_to_string(path)
            .map(Some)
            .map_err(|e| format!("无法读取 {}：{e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法检查 {}：{e}", path.display())),
    }
}

fn ini_value(body: &str, section: &str, key: &str) -> Option<String> {
    let mut current = "";
    let mut value = None;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            current = &trimmed[1..trimmed.len() - 1];
            continue;
        }
        if current.eq_ignore_ascii_case(section) {
            if let Some((name, content)) = trimmed.split_once('=') {
                if name.trim().eq_ignore_ascii_case(key) {
                    value = Some(content.trim().to_string());
                }
            }
        }
    }
    value
}

fn configured_value(id: &str, body: &str) -> Result<Option<String>, String> {
    if id == "npm" {
        return Ok(ini_value(body, "", "registry"));
    }
    if id == "pip" {
        return Ok(ini_value(body, "global", "index-url"));
    }
    let value: toml::Value = toml::from_str(body).map_err(|e| format!("TOML 解析失败：{e}"))?;
    Ok(configured_toml_value(id, &value))
}

fn configured_toml_value(id: &str, value: &toml::Value) -> Option<String> {
    let selected = match id {
        "bun" => value
            .get("install")
            .and_then(|v| v.get("registry"))
            .and_then(|v| v.as_str().or_else(|| v.get("url").and_then(|v| v.as_str()))),
        "uv" => value
            .get("index")
            .and_then(|v| v.as_array())
            .and_then(|indexes| {
                indexes
                    .iter()
                    .find(|v| v.get("default").and_then(|v| v.as_bool()) == Some(true))
            })
            .and_then(|v| v.get("url"))
            .and_then(|v| v.as_str())
            .or_else(|| value.get("index-url").and_then(|v| v.as_str())),
        "cargo" => {
            let sources = value.get("source");
            let replacement = sources
                .and_then(|s| s.get("crates-io"))
                .and_then(|s| s.get("replace-with"))
                .and_then(|v| v.as_str());
            replacement
                .and_then(|name| sources.and_then(|s| s.get(name)))
                .and_then(|s| s.get("registry"))
                .and_then(|v| v.as_str())
                .or_else(|| {
                    value
                        .get("registries")
                        .and_then(|v| v.get("crates-io"))
                        .and_then(|v| v.get("index"))
                        .and_then(|v| v.as_str())
                })
        }
        _ => None,
    };
    selected.map(str::to_string)
}

fn configured_file_value(id: &str, path: &Path, body: &str) -> Result<Option<String>, String> {
    if id == "uv"
        && path
            .file_name()
            .is_some_and(|name| name == "pyproject.toml")
    {
        let root: toml::Value = toml::from_str(body).map_err(|e| format!("TOML 解析失败：{e}"))?;
        Ok(root
            .get("tool")
            .and_then(|tool| tool.get("uv"))
            .and_then(|uv| configured_toml_value(id, uv)))
    } else {
        configured_value(id, body)
    }
}

fn process_env(name: &str) -> Option<String> {
    std::env::vars()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value)
        .filter(|v| !v.trim().is_empty())
}

pub fn scan(project: Option<String>) -> Result<Vec<WorkbenchSource>, String> {
    let directory = match project.filter(|p| !p.trim().is_empty()) {
        Some(path) => {
            let path = PathBuf::from(path);
            if !path.is_absolute() || !path.is_dir() {
                return Err("项目目录必须是可访问的绝对路径".into());
            }
            path
        }
        None => base_dir(),
    };
    Ok(SOURCES.iter().map(|s| scan_one(s, &directory)).collect())
}

fn scan_one(s: &SourceSpec, directory: &Path) -> WorkbenchSource {
    let mut layers = Vec::new();
    let mut errors = Vec::new();
    let current = process_env(s.env).or_else(|| {
        if s.id == "uv" {
            process_env("UV_INDEX_URL")
        } else {
            None
        }
    });
    if let Some(value) = &current {
        layers.push(WorkbenchFact {
            tool_id: s.id.into(),
            label: format!("应用进程 {}", s.env),
            value: redact(value),
            status: "observed".into(),
        });
    }
    if let Some(value) = crate::env::read_user_env(s.env) {
        layers.push(WorkbenchFact {
            tool_id: s.id.into(),
            label: format!("Windows 用户 {}（未合并进当前进程）", s.env),
            value: redact(&value),
            status: "persisted".into(),
        });
    }
    let mut file_value = None;
    let project_files: &[&str] = match s.id {
        "npm" => &[".npmrc"],
        "bun" => &["bunfig.toml"],
        "uv" => &["uv.toml", "pyproject.toml"],
        "cargo" => &[".cargo/config.toml", ".cargo/config"],
        _ => &[],
    };
    let mut paths: Vec<_> = project_files
        .iter()
        .map(|file| directory.join(file))
        .collect();
    if let Ok(path) = user_file(s.id) {
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    for path in paths {
        match read_file(&path).and_then(|body| {
            body.map(|body| configured_file_value(s.id, &path, &body))
                .transpose()
                .map(Option::flatten)
        }) {
            Ok(Some(value)) => {
                if file_value.is_none() {
                    file_value = Some((value.clone(), path.display().to_string()));
                }
                layers.push(WorkbenchFact {
                    tool_id: s.id.into(),
                    label: path.display().to_string(),
                    value: redact(&value),
                    status: "observed".into(),
                });
            }
            Ok(None) => {}
            Err(error) => errors.push(error),
        }
    }
    let (mut value, mut origin) = current
        .map(|v| (Some(v), format!("应用进程 {}", s.env)))
        .or_else(|| file_value.map(|(v, path)| (Some(v), path)))
        .unwrap_or((Some(s.default.into()), "默认地址（尚未由工具验证）".into()));
    let mut status = "inferred";
    if s.id == "npm" {
        if let Ok(program) = resolve("npm") {
            match probe(&program, &["config", "get", "registry"], directory) {
                Ok(output) if output.starts_with("http") => {
                    value = Some(output);
                    origin = format!("npm config get registry；目录 {}", directory.display());
                    status = "verified";
                }
                Ok(_) => errors.push("npm 没有返回可识别的 Registry 地址".into()),
                Err(error) => errors.push(error),
            }
        }
    }
    if s.id == "go" {
        if let Ok(program) = resolve("go") {
            match probe(&program, &["env", "GOPROXY"], directory) {
                Ok(output) => {
                    value = Some(output);
                    origin = "go env GOPROXY（禁用工具链自动下载）".into();
                    status = "verified";
                }
                Err(error) => errors.push(error),
            }
        }
    }
    if s.id == "rustup" {
        status = "observed";
    }
    if !errors.is_empty() {
        status = "unknown";
        layers.extend(errors.into_iter().map(|error| WorkbenchFact {
            tool_id: s.id.into(),
            label: "检测未完成".into(),
            value: redact(&error),
            status: "unknown".into(),
        }));
    }
    let value = value.map(|v| redact(&v));
    let test_url = value.as_deref().and_then(|v| {
        let first = v
            .split([',', '|'])
            .next()?
            .strip_prefix("sparse+")
            .unwrap_or(v.split([',', '|']).next()?);
        let base = validated_url(first).ok()?;
        let suffix = match s.id {
            "npm" | "bun" => "-/ping",
            "rustup" => "dist/channel-rust-stable.toml.sha256",
            "cargo" => "config.json",
            _ => "",
        };
        Some(format!(
            "{}{separator}{suffix}",
            base.trim_end_matches('/'),
            separator = if suffix.is_empty() { "" } else { "/" }
        ))
    });
    WorkbenchSource {
        id: s.id.into(),
        label: s.label.into(),
        ecosystem: s.ecosystem.into(),
        value,
        origin,
        status: status.into(),
        layers,
        test_url,
    }
}

pub fn validated_url(value: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(value).map_err(|_| "请输入完整 HTTP(S) 地址")?;
    if !["https", "http"].contains(&url.scheme())
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || value.len() > 2048
    {
        return Err("仅允许不含用户名、密码、查询参数和片段的 HTTP(S) 地址".into());
    }
    Ok(url.to_string())
}

pub async fn test_download(value: String) -> Result<WorkbenchDownloadTest, String> {
    let url = validated_url(value.trim())?;
    let started = Instant::now();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(&url)
        .header(reqwest::header::RANGE, "bytes=0-1023")
        .send()
        .await;
    let (status, http_status, detail) = match response {
        Ok(mut response) => {
            let code = response.status();
            if code.is_success() {
                match response.chunk().await {
                    Ok(chunk) => ("reachable", Some(code.as_u16()), format!("已收到响应头与首段数据（{} 字节），随后停止读取。仅证明该地址可访问，不代表完整包下载或安装成功。", chunk.map(|c| c.len()).unwrap_or(0))),
                    Err(error) => ("body_error", Some(code.as_u16()), format!("响应头可达，但读取数据失败：{}", error.without_url())),
                }
            } else if code.is_redirection() {
                (
                    "redirect",
                    Some(code.as_u16()),
                    "服务返回重定向；未自动访问其他地址，请检查实际下载目标。".into(),
                )
            } else if code.as_u16() == 401 || code.as_u16() == 403 {
                (
                    "auth_error",
                    Some(code.as_u16()),
                    "服务拒绝访问；请检查鉴权或访问策略。测试不会发送包管理器的凭据。".into(),
                )
            } else {
                (
                    "http_error",
                    Some(code.as_u16()),
                    format!("HTTP {}；请核对资源路径。", code.as_u16()),
                )
            }
        }
        Err(error) => {
            let status = if error.is_timeout() {
                "timeout"
            } else if error.is_connect() {
                "connection_error"
            } else {
                "request_error"
            };
            (
                status,
                None,
                format!(
                    "{}。连接错误可能来自 DNS、代理或 TLS；当前证据不足以进一步区分。",
                    error.without_url()
                ),
            )
        }
    };
    Ok(WorkbenchDownloadTest {
        url,
        checked_at_ms: now_ms(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        status: status.into(),
        http_status,
        detail: format!(
            "{detail} 测试使用应用 HTTP 客户端的代理环境，不加载包管理器专用代理配置。"
        ),
    })
}

fn upsert_ini(body: &str, section: &str, key: &str, value: &str) -> String {
    let newline = if body.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = body.lines().map(str::to_string).collect();
    let mut current = String::new();
    let mut matched = false;
    let mut section_start = if section.is_empty() { Some(0) } else { None };
    for (index, line) in lines.iter_mut().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            current = trimmed[1..trimmed.len() - 1].into();
            if current.eq_ignore_ascii_case(section) {
                section_start = Some(index + 1);
            }
        } else if current.eq_ignore_ascii_case(section)
            && !trimmed.starts_with(['#', ';'])
            && trimmed
                .split_once('=')
                .is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(key))
        {
            *line = format!("{key}={value}");
            matched = true;
        }
    }
    if !matched {
        if let Some(index) = section_start {
            lines.insert(index, format!("{key}={value}"));
        } else {
            lines.extend([format!("[{section}]"), format!("{key}={value}")]);
        }
    }
    format!("{}{newline}", lines.join(newline))
}

fn rewrite(id: &str, old: &str, value: &str) -> Result<String, String> {
    if id == "npm" {
        return Ok(upsert_ini(old, "", "registry", value));
    }
    if id == "pip" {
        return Ok(upsert_ini(old, "global", "index-url", value));
    }
    let mut doc: toml_edit::DocumentMut = old
        .parse()
        .map_err(|e| format!("配置 TOML 无效，未修改：{e}"))?;
    match id {
        "bun" => {
            if doc
                .get("install")
                .and_then(|v| v.get("registry"))
                .is_some_and(|v| v.is_table() || v.is_inline_table())
            {
                return Err(
                    "Bun Registry 包含独立鉴权配置，请在配置文件中手动修改 URL，避免丢失凭据"
                        .into(),
                );
            }
            doc["install"]["registry"] = toml_edit::value(value);
        }
        "uv" => {
            let mut indexes = doc
                .get("index")
                .and_then(|v| v.as_array_of_tables())
                .cloned()
                .unwrap_or_default();
            if doc.get("index").is_some() && doc["index"].as_array_of_tables().is_none() {
                return Err("uv index 使用非标准数组表格式，请手动编辑".into());
            }
            if indexes
                .iter()
                .filter(|index| index.get("default").and_then(|v| v.as_bool()) == Some(true))
                .count()
                > 1
            {
                return Err("uv 存在多个默认索引，请先修正配置，不自动选择或合并".into());
            }
            let mut found = false;
            for index in indexes.iter_mut() {
                if index.get("default").and_then(|v| v.as_bool()) == Some(true) {
                    index["url"] = toml_edit::value(value);
                    found = true;
                }
            }
            if !found {
                let mut index = toml_edit::Table::new();
                index["name"] = toml_edit::value("lml-default");
                index["url"] = toml_edit::value(value);
                index["default"] = toml_edit::value(true);
                if indexes
                    .iter()
                    .any(|v| v.get("name").and_then(|v| v.as_str()) == Some("lml-default"))
                {
                    return Err("已有 lml-default 索引但不是默认索引，请先检查其用途".into());
                }
                indexes.push(index);
            }
            doc.remove("index-url");
            doc["index"] = toml_edit::Item::ArrayOfTables(indexes);
        }
        "cargo" => {
            if doc
                .get("source")
                .and_then(|v| v.get("crates-io"))
                .and_then(|v| v.get("replace-with"))
                .and_then(|v| v.as_str())
                .is_some_and(|name| name != "lml-workbench")
            {
                return Err(
                    "crates.io 已替换到其他源；请先查看现有替换关系，不自动覆盖企业或离线源".into(),
                );
            }
            if value == "sparse+https://index.crates.io/" {
                if let Some(item) = doc
                    .get_mut("source")
                    .and_then(|v| v.get_mut("crates-io"))
                    .and_then(|v| v.as_table_like_mut())
                {
                    item.remove("replace-with");
                }
                if let Some(item) = doc
                    .get_mut("registries")
                    .and_then(|v| v.get_mut("crates-io"))
                    .and_then(|v| v.as_table_like_mut())
                {
                    item.insert("index", toml_edit::value(value));
                }
            } else {
                doc["source"]["crates-io"]["replace-with"] = toml_edit::value("lml-workbench");
                doc["source"]["lml-workbench"]["registry"] = toml_edit::value(value);
            }
        }
        _ => return Err("该软件源不支持文件修改".into()),
    }
    Ok(doc.to_string())
}

#[derive(Clone, Serialize, Deserialize)]
struct Backup {
    public: WorkbenchConfigBackup,
    scope: String,
    before: Option<String>,
    after: Option<String>,
}
struct Pending {
    public: WorkbenchConfigPlan,
    backup: Backup,
    created: Instant,
    restore_id: Option<String>,
}
fn plans() -> &'static Mutex<HashMap<String, Pending>> {
    static PLANS: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PLANS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn backup_dir() -> PathBuf {
    crate::paths::config_dir().join("development-backups")
}
fn target(id: &str, scope: &str) -> Result<String, String> {
    let spec = source(id)?;
    match scope {
        "env" => Ok(spec.env.into()),
        "file" => {
            let path = user_file(id)?;
            if !path.is_absolute() {
                return Err("用户配置路径不是绝对路径，拒绝写入".into());
            }
            Ok(path.display().to_string())
        }
        _ => Err("请选择文件或用户环境变量中的一层".into()),
    }
}
fn current(target: &str, scope: &str) -> Result<Option<String>, String> {
    if scope == "env" {
        Ok(crate::env::read_user_env(target))
    } else {
        read_file(Path::new(target))
    }
}

pub(crate) fn validate_source_value(id: &str, value: &str) -> Result<String, String> {
    source(id)?;
    let value = value.trim();
    if value.len() > 8192 || value.chars().any(char::is_control) {
        return Err("软件源地址过长或包含控制字符".into());
    }
    let clean = if id == "go" {
        let parts: Vec<_> = value.split(',').map(str::trim).collect();
        if parts.is_empty() || parts.len() > 4 {
            return Err("Go 代理最多包含四个逗号分隔地址或 direct/off".into());
        }
        for part in &parts {
            if !["direct", "off"].contains(part) {
                validated_url(part)?;
            }
        }
        parts.join(",")
    } else if id == "cargo" && value.starts_with("sparse+") {
        format!("sparse+{}", validated_url(&value[7..])?)
    } else {
        validated_url(value.trim())?
    };
    Ok(clean)
}

pub fn preview_config(
    id: String,
    scope: String,
    value: String,
) -> Result<WorkbenchConfigPlan, String> {
    let spec = source(&id)?;
    let clean = validate_source_value(&id, &value)?;
    let destination = target(&id, &scope)?;
    let before = current(&destination, &scope)?;
    let after = if scope == "env" {
        clean.clone()
    } else {
        rewrite(&id, before.as_deref().unwrap_or(""), &clean)?
    };
    let mut impact = vec![format!("仅修改{}：{destination}", if scope == "env" { "Windows 用户环境变量 HKCU" } else { "用户配置文件" }), "执行前备份原值；文件备份可能包含原配置中的凭据，保存在本机 .lml-tool/development-backups。".into()];
    if scope == "env" {
        impact.push("仅写入持久化用户环境；已打开终端和当前应用进程不会同步更新。新进程仍可能继承父进程的旧环境。".into());
    } else {
        impact.push(format!(
            "不会修改项目文件或 {}。更高优先级配置仍可能覆盖本次修改。",
            spec.env
        ));
    }
    let before_display = if scope == "env" {
        before.as_deref().map(redact)
    } else {
        configured_value(&id, before.as_deref().unwrap_or(""))
            .ok()
            .flatten()
            .map(|v| redact(&v))
    }
    .unwrap_or_else(|| "未设置".into());
    let public = WorkbenchConfigPlan {
        token: token(),
        source: id.clone(),
        target: destination.clone(),
        before: before_display,
        after: redact(&clean),
        impact,
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    };
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: id,
            target: destination,
            created_at_ms: now_ms(),
            restored: false,
        },
        scope,
        before,
        after: Some(after),
    };
    store_plan(Pending {
        public: public.clone(),
        backup,
        created: Instant::now(),
        restore_id: None,
    })?;
    Ok(public)
}
fn store_plan(pending: Pending) -> Result<(), String> {
    let mut plans = plans().lock().map_err(|_| "配置预览状态不可用")?;
    plans.retain(|_, plan| plan.created.elapsed() < TTL);
    if plans.len() >= 32 {
        return Err("配置预览过多，请稍后重试".into());
    }
    plans.insert(pending.public.token.clone(), pending);
    Ok(())
}
fn backup_path(id: &str) -> Result<PathBuf, String> {
    if id.len() != 32 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的备份 ID".into());
    }
    Ok(backup_dir().join(format!("{id}.json")))
}
fn read_backup(id: &str) -> Result<Backup, String> {
    let path = backup_path(id)?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * LIMIT {
        return Err("备份文件超过读取上限".into());
    }
    let body = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&body).map_err(|e| format!("备份无效：{e}"))
}
pub(crate) fn atomic_write(path: &Path, body: &[u8]) -> Result<(), String> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("目标是符号链接，请手动编辑其真实目标，未替换链接".into());
    }
    let temp = path.with_file_name(format!(".lml-{}.tmp", token()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| e.to_string())?;
        file.write_all(body)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        drop(file);
        std::fs::rename(&temp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result
}
fn write_value(backup: &Backup) -> Result<(), String> {
    if backup.scope == "env" {
        crate::env::set_persisted_user_env(&backup.public.target, backup.after.as_deref())
    } else {
        let path = Path::new(&backup.public.target);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        // Restoring a previously absent file leaves an empty file, avoiding deletion.
        atomic_write(path, backup.after.as_deref().unwrap_or("").as_bytes())
    }
}
fn persist_change(backup: &Backup, backup_file: &Path) -> Result<(), String> {
    if current(&backup.public.target, &backup.scope)? != backup.before {
        return Err("配置在预览后发生变化，已取消写入，请重新预览".into());
    }
    atomic_write(
        backup_file,
        &serde_json::to_vec_pretty(backup).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("备份失败，未修改配置：{e}"))?;
    // Recheck after disk I/O to avoid overwriting edits made during backup.
    if current(&backup.public.target, &backup.scope)? != backup.before {
        return Err("备份过程中配置发生变化，未写入，请重新预览".into());
    }
    write_value(backup)?;
    let expected = if backup.scope == "file" && backup.after.is_none() {
        Some(String::new())
    } else {
        backup.after.clone()
    };
    if current(&backup.public.target, &backup.scope)? != expected {
        return Err("写入后的值与计划不一致，请检查配置；原值已有备份".into());
    }
    Ok(())
}
pub fn apply_config(plan_token: String) -> Result<String, String> {
    let _system = crate::environment_scenes::SYSTEM_WRITE_LOCK
        .try_lock()
        .map_err(|_| "已有系统变更正在运行")?;
    // Hold one lock across compare/backup/write to serialize workbench changes.
    let mut plans = plans().lock().map_err(|_| "配置预览状态不可用")?;
    let pending = plans
        .remove(&plan_token)
        .ok_or("预览不存在或已执行，请重新预览")?;
    if pending.created.elapsed() >= TTL {
        return Err("配置预览已过期，请重新预览".into());
    }
    let backup = &pending.backup;
    if target(&backup.public.source, &backup.scope)? != backup.public.target {
        return Err("配置路径已变化，请重新预览".into());
    }
    persist_change(backup, &backup_path(&backup.public.id)?)?;
    if let Some(id) = pending.restore_id {
        let mut original = read_backup(&id)?;
        original.public.restored = true;
        atomic_write(
            &backup_path(&id)?,
            &serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?,
        )?;
    }
    Ok("配置已写入并回读确认，原值已有本机备份。是否被项目或进程配置覆盖，请重新扫描来源；下载可用性需单独测试。".into())
}

/// Scene file changes share the source editor's exact rewrite, backup and CAS.
/// Environment-layer selections are merged into the scene's native env step.
pub(crate) struct SceneSource {
    pub preview: WorkbenchConfigPlan,
    backup: Backup,
}
pub(crate) fn prepare_scene_file(id: &str, value: &str) -> Result<SceneSource, String> {
    let preview = preview_config(id.into(), "file".into(), value.into())?;
    let pending = plans()
        .lock()
        .map_err(|_| "软件源预览不可用")?
        .remove(&preview.token)
        .ok_or("软件源预览丢失")?;
    Ok(SceneSource {
        preview,
        backup: pending.backup,
    })
}
pub(crate) fn verify_scene_file(prepared: &SceneSource) -> Result<(), String> {
    if target(&prepared.backup.public.source, "file")? != prepared.backup.public.target
        || current(&prepared.backup.public.target, "file")? != prepared.backup.before
    {
        return Err("软件源文件或路径已变化，请重新预览".into());
    }
    Ok(())
}
pub(crate) fn apply_scene_file(prepared: &SceneSource) -> Result<String, String> {
    let _plans = plans().lock().map_err(|_| "软件源写入不可用")?;
    verify_scene_file(prepared)?;
    persist_change(&prepared.backup, &backup_path(&prepared.backup.public.id)?)?;
    Ok("软件源已写入并读回确认，原文件已有本机备份".into())
}
pub(crate) fn restore_scene_file(prepared: &SceneSource) -> Result<(), String> {
    let _plans = plans().lock().map_err(|_| "软件源恢复不可用")?;
    let actual = current(&prepared.backup.public.target, "file")?;
    if actual == prepared.backup.before {
        return Ok(());
    }
    if actual != prepared.backup.after {
        return Err("软件源文件出现后续修改，保留文件并停止覆盖；原值仍在备份中".into());
    }
    let mut restore = prepared.backup.clone();
    restore.public.id = token();
    restore.public.created_at_ms = now_ms();
    restore.before = actual;
    restore.after = prepared.backup.before.clone();
    persist_change(&restore, &backup_path(&restore.public.id)?)?;
    let mut original = read_backup(&prepared.backup.public.id)?;
    original.public.restored = true;
    atomic_write(
        &backup_path(&original.public.id)?,
        &serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?,
    )
}
pub fn backups() -> Result<Vec<WorkbenchConfigBackup>, String> {
    let mut result = Vec::new();
    let entries = match std::fs::read_dir(backup_dir()) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(result),
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries.filter_map(Result::ok).take(500) {
        if let Some(id) = entry.path().file_stem().and_then(|n| n.to_str()) {
            if let Ok(backup) = read_backup(id) {
                result.push(backup.public);
            }
        }
    }
    result.sort_by_key(|backup| std::cmp::Reverse(backup.created_at_ms));
    result.truncate(50);
    Ok(result)
}
pub fn preview_restore(id: String) -> Result<WorkbenchConfigPlan, String> {
    let original = read_backup(&id)?;
    if original.public.restored {
        return Err("此备份已经恢复".into());
    }
    if target(&original.public.source, &original.scope)? != original.public.target {
        return Err("当前配置路径与备份不一致，拒绝恢复".into());
    }
    if current(&original.public.target, &original.scope)? != original.after {
        return Err("备份之后配置已被修改，拒绝覆盖；请手动合并原值".into());
    }
    let display = |content: &Option<String>| {
        if original.scope == "env" {
            content.clone()
        } else {
            content.as_deref().and_then(|body| {
                configured_value(&original.public.source, body)
                    .ok()
                    .flatten()
            })
        }
        .map(|value| redact(&value))
        .unwrap_or_else(|| "未设置".into())
    };
    let public = WorkbenchConfigPlan {
        token: token(),
        source: original.public.source.clone(),
        target: original.public.target.clone(),
        before: display(&original.after),
        after: display(&original.before),
        impact: vec![
            format!("恢复 {}；不会覆盖后续修改。", original.public.target),
            "原文件不存在时恢复为空文件；新备份记录本次恢复前的内容。".into(),
        ],
        expires_at_ms: now_ms() + TTL.as_millis() as u64,
    };
    let restored_value = if original.scope == "file" {
        Some(original.before.unwrap_or_default())
    } else {
        original.before
    };
    let backup = Backup {
        public: WorkbenchConfigBackup {
            id: token(),
            source: original.public.source,
            target: original.public.target,
            created_at_ms: now_ms(),
            restored: false,
        },
        scope: original.scope,
        before: original.after,
        after: restored_value,
    };
    store_plan(Pending {
        public: public.clone(),
        backup,
        created: Instant::now(),
        restore_id: Some(id),
    })?;
    Ok(public)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uv_pyproject_reads_nested_tables_without_inline_toml_reparse() {
        let path = Path::new("pyproject.toml");
        for body in [
            "[tool.uv]\nindex-url = 'https://example.com/simple'",
            "[[tool.uv.index]]\nurl = 'https://ignored.example/simple'\n[[tool.uv.index]]\nurl = 'https://example.com/simple'\ndefault = true",
        ] {
            assert_eq!(configured_file_value("uv", path, body).unwrap().as_deref(), Some("https://example.com/simple"));
        }
        assert_eq!(
            configured_file_value("uv", path, "[project]\nname = 'demo'").unwrap(),
            None
        );
        assert!(configured_file_value("uv", path, "[tool.uv").is_err());
        assert_eq!(
            configured_file_value(
                "uv",
                Path::new("uv.toml"),
                "index-url = 'https://example.com/simple'"
            )
            .unwrap()
            .as_deref(),
            Some("https://example.com/simple")
        );
    }
    #[test]
    fn file_change_backs_up_exact_content_and_refuses_concurrent_edits() {
        let directory = std::env::temp_dir().join(format!("lml-workbench-config-{}", token()));
        std::fs::create_dir_all(&directory).unwrap();
        let target = directory.join(".npmrc");
        let backup_file = directory.join("backup.json");
        let original = "# keep\nregistry=https://old.example/\n//host/:_authToken=private\n";
        std::fs::write(&target, original).unwrap();
        let backup = Backup {
            public: WorkbenchConfigBackup {
                id: token(),
                source: "npm".into(),
                target: target.display().to_string(),
                created_at_ms: 1,
                restored: false,
            },
            scope: "file".into(),
            before: Some(original.into()),
            after: Some(rewrite("npm", original, "https://new.example/").unwrap()),
        };
        persist_change(&backup, &backup_file).unwrap();
        let stored: Backup = serde_json::from_slice(&std::fs::read(&backup_file).unwrap()).unwrap();
        assert_eq!(stored.before.as_deref(), Some(original));
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            backup.after.clone().unwrap()
        );
        std::fs::write(&target, "registry=https://user-edit.example/\n").unwrap();
        assert!(persist_change(&backup, &backup_file)
            .unwrap_err()
            .contains("变化"));
        assert!(std::fs::read_to_string(&target)
            .unwrap()
            .contains("user-edit"));
        std::fs::remove_file(&target).unwrap();
        std::fs::remove_file(&backup_file).unwrap();
        std::fs::remove_dir(&directory).unwrap();
    }
    #[test]
    fn backup_failure_keeps_configuration_unchanged() {
        let directory = std::env::temp_dir().join(format!("lml-workbench-backup-{}", token()));
        std::fs::create_dir_all(&directory).unwrap();
        let target = directory.join("config");
        std::fs::write(&target, "before").unwrap();
        let backup = Backup {
            public: WorkbenchConfigBackup {
                id: token(),
                source: "npm".into(),
                target: target.display().to_string(),
                created_at_ms: 1,
                restored: false,
            },
            scope: "file".into(),
            before: Some("before".into()),
            after: Some("after".into()),
        };
        assert!(persist_change(&backup, &target.join("impossible.json"))
            .unwrap_err()
            .contains("备份失败"));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "before");
        std::fs::remove_file(&target).unwrap();
        std::fs::remove_dir(&directory).unwrap();
    }
    #[test]
    fn ini_rewrite_preserves_other_sections_and_handles_spaces_and_duplicates() {
        let body =
            "; token stays\r\n[global]\r\nindex-url = old\r\n[install]\r\nindex-url = private\r\n";
        let new = rewrite("pip", body, "https://pypi.org/simple/").unwrap();
        assert!(new.contains("[install]\r\nindex-url = private"));
        assert_eq!(
            configured_value("pip", &new).unwrap().as_deref(),
            Some("https://pypi.org/simple/")
        );
        let npm = rewrite(
            "npm",
            "registry = one\nregistry=two\n//host/:_authToken=secret\n",
            "https://registry.npmjs.org/",
        )
        .unwrap();
        assert!(npm.contains("_authToken=secret"));
        assert!(!npm.contains("two"));
    }
    #[test]
    fn toml_modifications_preserve_comments_and_reject_external_cargo_replacements() {
        let updated = rewrite(
            "bun",
            "# keep\n[install]\ncache = true\n",
            "https://registry.npmjs.org/",
        )
        .unwrap();
        assert!(updated.contains("# keep"));
        assert!(updated.contains("cache = true"));
        assert!(rewrite(
            "cargo",
            "[source.crates-io]\nreplace-with = 'corporate'\n",
            "sparse+https://mirror.example/"
        )
        .is_err());
        assert!(rewrite(
            "bun",
            "[install]\nregistry = { url='https://private', token='secret' }",
            "https://public.example/"
        )
        .is_err());
        let uv = rewrite(
            "uv",
            "# keep\n[[index]]\nname='private'\nurl='https://private'\n",
            "https://pypi.org/simple/",
        )
        .unwrap();
        assert!(uv.contains("private"));
        assert_eq!(
            configured_value("uv", &uv).unwrap().as_deref(),
            Some("https://pypi.org/simple/")
        );
    }
    #[test]
    fn network_targets_cannot_carry_credentials_or_non_http_schemes() {
        for value in [
            "file:///C:/Windows",
            "https://user:secret@example.com",
            "https://example.com/?token=secret",
            "https://example.com/#secret",
        ] {
            assert!(validated_url(value).is_err());
        }
        assert!(validated_url("https://registry.npmjs.org/-/ping").is_ok());
        assert!(backup_path("../../other").is_err());
        assert!(apply_config("fabricated-plan".into()).is_err());
    }
}

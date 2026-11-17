//! 按 sources.json 契约从上游仓库把 Skill 拉进 `vendor/<name>`。
//!
//! 只认 `https://host/owner/repo`、`git@host:owner/repo.git` 与 `owner/repo` 三种写法，
//! 统一成 `https://host/owner/repo`（与既有条目一致，不带 `.git`）。克隆走
//! `git clone --depth 1 --single-branch --no-tags`，120 秒超时；复制先落
//! `vendor/<name>.partial-<随机>` 再整目录改名，登记表写入失败就删掉已复制的目录。
//! 其它条目的字段原样保留；本条目的 `skm_sha256` 若有也原样带过——该算法未核实，
//! 这里从不生成新值。

use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Local;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::repo;

/// 克隆与版本读取共用的一次 git 调用上限。
const GIT_TIMEOUT: Duration = Duration::from_secs(120);
/// 与 repo 校验同口径：单个技能目录不超过 10 MB。
const MAX_SKILL_BYTES: u64 = 10 * 1024 * 1024;
const DEFAULT_LICENSE: &str = "见上游仓库";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddUpstreamRequest {
    /// 仓库地址：`https://github.com/owner/repo`、`git@github.com:owner/repo.git` 或 `owner/repo`。
    pub url: String,
    /// 仓库内子路径，`.` 或空表示仓库根。
    pub path: Option<String>,
    /// 技能名；省略时取子路径末段（根路径取仓库名）。
    pub name: Option<String>,
    /// 许可说明；省略时写「见上游仓库」。
    pub license: Option<String>,
    /// 分支、标签或提交；省略时用默认分支 HEAD。
    pub reference: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddUpstreamReport {
    pub name: String,
    pub url: String,
    pub path: String,
    pub upstream_ref: String,
    pub files: u32,
    pub bytes: u64,
}

pub(crate) fn add_upstream(
    root: &Path,
    req: &AddUpstreamRequest,
) -> Result<AddUpstreamReport, String> {
    let url = normalize_url(&req.url)?;
    import_clone(root, req, &url)
}

/// 本条导入要写进两本登记表的信息。字段多了会被 clippy 判 too_many_arguments，因此成组传入。
struct Registration<'a> {
    name: &'a str,
    url: &'a str,
    path: &'a str,
    license: Option<&'a str>,
    upstream_ref: &'a str,
    files: u32,
    bytes: u64,
}

/// 克隆后待复制的技能目录。
struct Skill {
    files: Vec<(String, PathBuf)>,
    bytes: u64,
}

/// `source` 是 clone 用的地址：正常路径是归一化后的 https 地址，测试传本地仓库。
fn import_clone(
    root: &Path,
    req: &AddUpstreamRequest,
    source: &str,
) -> Result<AddUpstreamReport, String> {
    let path = normalize_path(req.path.as_deref())?;
    let repository =
        repository_name(source).ok_or_else(|| format!("无法解析仓库地址：{source}"))?;
    let name = derive_name(req.name.as_deref(), &path, &repository)?;
    if !root.is_dir() {
        return Err(format!("技能仓库不存在：{}", root.display()));
    }
    if let Some(class) = conflict(root, &name) {
        return Err(format!("仓库已存在同名技能：{class}/{name}"));
    }

    let clone = Scratch::create("lml-upstream-clone")?;
    clone_repo(source, req.reference.as_deref(), clone.path())?;
    let upstream_ref = head_ref(clone.path())?;
    let skill = checked_skill(clone.path(), &path, &name)?;
    let destination = copy_skill(&skill, &root.join("vendor"), &name)?;

    let files = skill.files.len() as u32;
    let registration = Registration {
        name: &name,
        url: source,
        path: &path,
        license: req.license.as_deref(),
        upstream_ref: &upstream_ref,
        files,
        bytes: skill.bytes,
    };
    if let Err(error) = register(root, &registration) {
        let _ = std::fs::remove_dir_all(&destination);
        return Err(format!("{error}；已删除已复制的 vendor/{name}"));
    }

    Ok(AddUpstreamReport {
        name,
        url: source.to_string(),
        path,
        upstream_ref,
        files,
        bytes: skill.bytes,
    })
}

/// 临时目录守卫：无论成败都清掉克隆下来的仓库。
struct Scratch(PathBuf);

impl Scratch {
    fn create(prefix: &str) -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!(
            "{prefix}-{}-{:032x}",
            std::process::id(),
            rand::random::<u128>()
        ));
        std::fs::create_dir_all(&path).map_err(|error| format!("无法创建临时目录：{error}"))?;
        Ok(Self(path))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// 三种写法归一成 `https://<host>/<owner>/<repo>`。带凭据的地址直接拒绝：
/// 这个字符串会原样写进 sources.json，不应把 token 带进仓库。
fn normalize_url(input: &str) -> Result<String, String> {
    let input = input.trim();
    if input.is_empty() {
        return Err("仓库地址为空".to_string());
    }
    if input.chars().any(char::is_whitespace) {
        return Err(format!("仓库地址不能含空白：{input}"));
    }
    let (host, rest) = if let Some(rest) = input.strip_prefix("git@") {
        rest.split_once(':')
            .ok_or_else(|| format!("无法识别的仓库地址：{input}"))?
    } else if let Some(rest) = strip_scheme(input) {
        rest.split_once('/')
            .ok_or_else(|| format!("无法识别的仓库地址：{input}"))?
    } else if input.matches('/').count() == 1 {
        ("github.com", input)
    } else {
        return Err(format!("无法识别的仓库地址：{input}"));
    };
    if !valid_host(host) {
        return Err(format!("无法识别的仓库地址：{input}"));
    }

    let rest = rest.trim_end_matches('/');
    let mut segments = rest.split('/');
    let owner = segments.next().unwrap_or_default();
    let mut repository = segments.next().unwrap_or_default();
    if owner.is_empty() || repository.is_empty() || segments.next().is_some() {
        return Err(format!("仓库地址应形如 owner/repo：{input}"));
    }
    repository = repository.strip_suffix(".git").unwrap_or(repository);
    if !valid_segment(owner) || !valid_segment(repository) {
        return Err(format!("仓库地址应形如 owner/repo：{input}"));
    }
    Ok(format!("https://{host}/{owner}/{repository}"))
}

fn strip_scheme(input: &str) -> Option<&str> {
    ["https://", "http://"].into_iter().find_map(|scheme| {
        input
            .get(..scheme.len())
            .filter(|head| head.eq_ignore_ascii_case(scheme))
            .map(|_| &input[scheme.len()..])
    })
}

fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.chars().any(|value| value.is_ascii_alphanumeric())
        && host
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || matches!(value, '.' | '-' | '_' | ':'))
}

fn valid_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && segment
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || matches!(value, '.' | '-' | '_'))
}

/// 子路径归一成仓库内相对路径：去首尾斜杠、反斜杠转正斜杠、`.` 归成 `.`；
/// 绝对路径（含盘符、UNC）与任何 `..` 组件一律拒绝。
fn normalize_path(input: Option<&str>) -> Result<String, String> {
    let raw = input.map(str::trim).unwrap_or("");
    if raw.is_empty() {
        return Ok(".".to_string());
    }
    let unified = raw.replace('\\', "/");
    let drive = unified.len() >= 2
        && unified.as_bytes()[1] == b':'
        && unified.as_bytes()[0].is_ascii_alphabetic();
    if raw.starts_with('/') || raw.starts_with('\\') || drive {
        return Err(format!("子路径必须是仓库内相对路径：{raw}"));
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in unified.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(format!("子路径不能含 ..：{raw}")),
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        return Ok(".".to_string());
    }
    Ok(parts.join("/"))
}

/// 仓库名取地址末段（本地路径同样适用），去掉 `.git` 后缀。
fn repository_name(source: &str) -> Option<String> {
    let tail = source
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()?;
    let tail = tail.strip_suffix(".git").unwrap_or(tail);
    (!tail.is_empty() && tail != "." && tail != "..").then(|| tail.to_string())
}

fn derive_name(requested: Option<&str>, path: &str, repository: &str) -> Result<String, String> {
    let name = match requested.map(str::trim).filter(|value| !value.is_empty()) {
        Some(name) => name.to_string(),
        None if path == "." => repository.to_string(),
        None => path.rsplit('/').next().unwrap_or(repository).to_string(),
    };
    if !valid_name(&name) {
        return Err(format!(
            "技能名不合规：{name}（须匹配 ^[a-z0-9][a-z0-9-]*$）"
        ));
    }
    Ok(name)
}

/// 与 `repo` 的目录名校验同口径：小写字母或数字开头，其余为小写字母、数字或连字符。
fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|value| value.is_ascii_lowercase() || value.is_ascii_digit() || value == '-')
}

/// 三档里已有同名目录即冲突，返回命中的档位。
fn conflict(root: &Path, name: &str) -> Option<&'static str> {
    repo::CLASSES
        .iter()
        .copied()
        .find(|class| std::fs::symlink_metadata(root.join(class).join(name)).is_ok())
}

fn clone_repo(source: &str, reference: Option<&str>, destination: &Path) -> Result<(), String> {
    let mut command = crate::process::hidden_command("git");
    command
        .arg("clone")
        .arg("--depth")
        .arg("1")
        .arg("--single-branch")
        .arg("--no-tags");
    if let Some(reference) = reference.map(str::trim).filter(|value| !value.is_empty()) {
        command.arg("--branch").arg(reference);
    }
    command.arg("--").arg(source).arg(destination);
    let output = crate::process::run(&mut command, GIT_TIMEOUT)
        .map_err(|error| format!("克隆失败：{error}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(format!("克隆失败：{}", stderr_summary(&output.stderr)))
}

fn head_ref(directory: &Path) -> Result<String, String> {
    let mut command = crate::process::hidden_command("git");
    command
        .arg("-C")
        .arg(directory)
        .arg("rev-parse")
        .arg("HEAD");
    let output = crate::process::run(&mut command, GIT_TIMEOUT)
        .map_err(|error| format!("读取上游版本失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "读取上游版本失败：{}",
            stderr_summary(&output.stderr)
        ));
    }
    let sha = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if sha.is_empty() {
        return Err("读取上游版本失败：rev-parse 无输出".to_string());
    }
    Ok(sha)
}

/// stderr 只保留末尾四行非空内容，够定位又不至于把整段提示塞进界面。
fn stderr_summary(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.is_empty() {
        return "无输出".to_string();
    }
    let start = lines.len().saturating_sub(4);
    lines[start..].join("；")
}

/// 子路径必须在克隆目录内、是目录、含 SKILL.md；frontmatter 的 name 与技能名一致、
/// description 非空。canonicalize 之后比前缀，链接指到仓库外同样被拦。
fn checked_skill(clone: &Path, path: &str, name: &str) -> Result<Skill, String> {
    let clone_root = clone
        .canonicalize()
        .map_err(|error| format!("无法打开克隆目录：{error}"))?;
    let directory = clone
        .join(path)
        .canonicalize()
        .map_err(|error| format!("子路径不存在：{path}（{error}）"))?;
    if !within(&clone_root, &directory) {
        return Err(format!("子路径逃出仓库：{path}"));
    }
    if !directory.is_dir() {
        return Err(format!("子路径不是目录：{path}"));
    }
    let skill_file = directory.join("SKILL.md");
    if !skill_file.is_file() {
        return Err(format!("子路径缺少 SKILL.md：{path}"));
    }
    let text = std::fs::read_to_string(&skill_file)
        .map_err(|error| format!("无法读取 SKILL.md：{error}"))?;
    let Some(frontmatter) = repo::parse_frontmatter(&text) else {
        return Err(format!("上游 SKILL.md 缺 frontmatter：{path}"));
    };
    match frontmatter.name.as_deref() {
        None => return Err("上游 SKILL.md frontmatter 缺 name".to_string()),
        Some(found) if found != name => {
            return Err(format!(
                "frontmatter name 与技能名不一致：{name} -> {found}"
            ))
        }
        Some(_) => {}
    }
    if frontmatter.description.is_none() {
        return Err("上游 SKILL.md frontmatter 缺 description".to_string());
    }

    let files = repo::file_list(&directory);
    if files.is_empty() {
        return Err(format!("上游技能目录没有文件：{path}"));
    }
    let bytes = files
        .iter()
        .filter_map(|(_, file)| std::fs::metadata(file).ok())
        .map(|meta| meta.len())
        .sum::<u64>();
    if bytes > MAX_SKILL_BYTES {
        return Err(format!(
            "技能目录超过 10 MB：{:.1} MB",
            bytes as f64 / (1024.0 * 1024.0)
        ));
    }
    Ok(Skill { files, bytes })
}

/// 同一个卷内比前缀：统一去掉 `\\?\\` 与尾部分隔符，大小写不敏感。
fn within(root: &Path, path: &Path) -> bool {
    fn flat(path: &Path) -> String {
        let text = path.to_string_lossy().into_owned();
        let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
        text.trim_end_matches(['\\', '/']).to_lowercase()
    }
    let root = flat(root);
    let path = flat(path);
    path == root || path.starts_with(&format!("{root}\\")) || path.starts_with(&format!("{root}/"))
}

/// 先写 `vendor/<name>.partial-<随机>`，整目录改名到位；失败不留半成品。
fn copy_skill(skill: &Skill, vendor: &Path, name: &str) -> Result<PathBuf, String> {
    std::fs::create_dir_all(vendor).map_err(|error| format!("无法创建 vendor 目录：{error}"))?;
    let staging = vendor.join(format!("{name}.partial-{:032x}", rand::random::<u128>()));
    let outcome = (|| -> Result<(), String> {
        for (relative, file) in &skill.files {
            let target = staging.join(relative);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("无法创建目录 {relative}：{error}"))?;
            }
            std::fs::copy(file, &target)
                .map_err(|error| format!("复制 {relative} 失败：{error}"))?;
        }
        if !staging.join("SKILL.md").is_file() {
            return Err("复制后缺少 SKILL.md".to_string());
        }
        Ok(())
    })();
    if let Err(error) = outcome {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }

    let destination = vendor.join(name);
    if std::fs::symlink_metadata(&destination).is_ok() {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("vendor/{name} 已存在，未覆盖"));
    }
    if let Err(error) = std::fs::rename(&staging, &destination) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("无法移动到位：{error}"));
    }
    Ok(destination)
}

/// 写两本登记表。lock.json 先写、sources.json 后写：中途失败时把 lock.json 还原，
/// 于是不会留下「有源无目录」的孤儿条目（缺目录的 lock 条目不构成校验问题）。
fn register(root: &Path, registration: &Registration<'_>) -> Result<(), String> {
    let lock_path = root.join("lock.json");
    let sources_path = root.join("sources.json");
    let (mut lock, lock_before) = load_registry(&lock_path)?;
    let (mut sources, _) = load_registry(&sources_path)?;

    let license = registration
        .license
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(DEFAULT_LICENSE);
    let entry = json!({
        "owner": "registry",
        "class": "vendor",
        "upstream": { "url": registration.url, "path": registration.path },
        "license": license,
    });
    let mut locked = serde_json::Map::new();
    if let Some(previous) = lock.get(registration.name).and_then(Value::as_object) {
        if let Some(sha) = previous.get("skm_sha256") {
            locked.insert("skm_sha256".to_string(), sha.clone());
        }
    }
    locked.insert("class".to_string(), Value::from("vendor"));
    locked.insert("files".to_string(), Value::from(registration.files));
    locked.insert("bytes".to_string(), Value::from(registration.bytes));
    locked.insert(
        "migrated_at".to_string(),
        Value::from(Local::now().format("%Y-%m-%d").to_string()),
    );
    locked.insert(
        "upstream_ref".to_string(),
        Value::from(registration.upstream_ref),
    );

    insert_entry(&mut lock, registration.name, Value::Object(locked))?;
    insert_entry(&mut sources, registration.name, entry)?;

    let lock_text = serialize(&lock)?;
    let sources_text = serialize(&sources)?;
    crate::atomic_file::write(&lock_path, lock_text.as_bytes())
        .map_err(|error| format!("写入 lock.json 失败：{error}"))?;
    if let Err(error) = crate::atomic_file::write(&sources_path, sources_text.as_bytes()) {
        restore(&lock_path, lock_before.as_deref());
        return Err(format!("写入 sources.json 失败：{error}；lock.json 已回滚"));
    }
    Ok(())
}

/// 文件缺失按空对象；读不出、解析失败或不是对象时返回错误，不覆盖原文件。
fn load_registry(path: &Path) -> Result<(Value, Option<String>), String> {
    match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(value) if value.is_object() => Ok((value, Some(text))),
            Ok(_) => Err(format!("{} 内容不是 JSON 对象，未改动", label(path))),
            Err(error) => Err(format!("{} 解析失败：{error}，未改动", label(path))),
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok((Value::Object(serde_json::Map::new()), None))
        }
        Err(error) => Err(format!("无法读取 {}：{error}", label(path))),
    }
}

fn label(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn insert_entry(value: &mut Value, name: &str, entry: Value) -> Result<(), String> {
    let entries = value
        .as_object_mut()
        .ok_or_else(|| "登记表内容不是 JSON 对象，未改动".to_string())?;
    entries.insert(name.to_string(), entry);
    Ok(())
}

fn serialize(value: &Value) -> Result<String, String> {
    let mut text = serde_json::to_string_pretty(value)
        .map_err(|error| format!("无法序列化登记表：{error}"))?;
    text.push('\n');
    Ok(text)
}

/// 尽力恢复写入前的样子：原来有文件就写回去，原来没有就删掉。
fn restore(path: &Path, before: Option<&str>) {
    match before {
        Some(text) => {
            let _ = crate::atomic_file::write(path, text.as_bytes());
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::temp_dir;

    fn front(name: &str) -> String {
        format!("---\nname: {name}\ndescription: 上游说明\n---\n\n正文\n")
    }

    /// 测试用 git 调用：固定提交身份并关闭签名，不依赖本机 git 配置。
    fn git(directory: &Path, args: &[&str]) {
        let output = crate::process::hidden_command("git")
            .arg("-C")
            .arg(directory)
            .args([
                "-c",
                "user.name=lml",
                "-c",
                "user.email=lml@example.com",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .expect("需要本机 git");
        assert!(
            output.status.success(),
            "git {args:?} 失败：{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn new_repo(base: &Path) -> PathBuf {
        let repo = base.join("upstream");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        repo
    }

    fn commit(repo: &Path) {
        git(repo, &["add", "-A"]);
        git(repo, &["commit", "-q", "-m", "fixture"]);
    }

    fn write_skill(directory: &Path, text: &str) {
        std::fs::create_dir_all(directory).unwrap();
        std::fs::write(directory.join("SKILL.md"), text).unwrap();
    }

    fn head(repo: &Path) -> String {
        let output = crate::process::hidden_command("git")
            .arg("-C")
            .arg(repo)
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn registry(base: &Path) -> PathBuf {
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn request_url(url: &str, path: Option<&str>, name: Option<&str>) -> AddUpstreamRequest {
        AddUpstreamRequest {
            url: url.to_string(),
            path: path.map(str::to_string),
            name: name.map(str::to_string),
            license: None,
            reference: None,
        }
    }

    fn request(source: &Path, path: Option<&str>, name: Option<&str>) -> AddUpstreamRequest {
        request_url(&source.to_string_lossy(), path, name)
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn normalize_url_accepts_known_forms() {
        assert_eq!(
            normalize_url("https://github.com/owner/repo").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url("https://github.com/owner/repo.git").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url(" https://github.com/owner/repo/ ").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url("http://github.com/owner/repo").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url("HTTPS://gitlab.com/owner/repo").unwrap(),
            "https://gitlab.com/owner/repo"
        );
        assert_eq!(
            normalize_url("git@github.com:owner/repo.git").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url("owner/repo").unwrap(),
            "https://github.com/owner/repo"
        );
        assert_eq!(
            normalize_url("owner/repo.git").unwrap(),
            "https://github.com/owner/repo"
        );
    }

    #[test]
    fn normalize_url_rejects_unusable_input() {
        for input in [
            "",
            "   ",
            "owner/repo extra",
            "github.com/owner/repo",
            "/abs/owner/repo",
            r"C:\repos\owner\repo",
            "D:/repos/owner/repo",
            "https://github.com/owner",
            "https://github.com/",
            "https://github.com/owner/repo/tree/main",
            "ftp://github.com/owner/repo",
            "git://github.com/owner/repo",
            "ssh://git@github.com/owner/repo",
            "https://user:token@github.com/owner/repo",
        ] {
            assert!(
                normalize_url(input).is_err(),
                "应拒绝：{input} => {:?}",
                normalize_url(input)
            );
        }
    }

    #[test]
    fn normalize_path_strips_slashes_and_rejects_escapes() {
        assert_eq!(normalize_path(None).unwrap(), ".");
        assert_eq!(normalize_path(Some("   ")).unwrap(), ".");
        assert_eq!(normalize_path(Some(".")).unwrap(), ".");
        assert_eq!(normalize_path(Some("./")).unwrap(), ".");
        assert_eq!(normalize_path(Some("./skills/a")).unwrap(), "skills/a");
        assert_eq!(normalize_path(Some("skills//a/")).unwrap(), "skills/a");
        assert_eq!(normalize_path(Some(r"skills\a")).unwrap(), "skills/a");
        assert_eq!(
            normalize_path(Some("/skills/a")).unwrap_err(),
            "子路径必须是仓库内相对路径：/skills/a"
        );
        assert_eq!(
            normalize_path(Some(r"\skills\a")).unwrap_err(),
            r"子路径必须是仓库内相对路径：\skills\a"
        );
        assert_eq!(
            normalize_path(Some(r"C:\repo")).unwrap_err(),
            r"子路径必须是仓库内相对路径：C:\repo"
        );
        assert_eq!(
            normalize_path(Some("../a")).unwrap_err(),
            "子路径不能含 ..：../a"
        );
        assert_eq!(
            normalize_path(Some("a/../b")).unwrap_err(),
            "子路径不能含 ..：a/../b"
        );
        assert_eq!(
            normalize_path(Some("a/../../b")).unwrap_err(),
            "子路径不能含 ..：a/../../b"
        );
    }

    #[test]
    fn derive_name_prefers_request_then_path_then_repository() {
        assert_eq!(
            derive_name(Some("chosen"), "skills/alpha", "repo").unwrap(),
            "chosen"
        );
        assert_eq!(
            derive_name(Some("  "), "skills/alpha", "repo").unwrap(),
            "alpha"
        );
        assert_eq!(derive_name(None, "skills/alpha", "repo").unwrap(), "alpha");
        assert_eq!(
            derive_name(None, ".", "My-Repo").unwrap_err(),
            "技能名不合规：My-Repo（须匹配 ^[a-z0-9][a-z0-9-]*$）"
        );
        assert_eq!(
            derive_name(None, "skills/Alpha", "repo").unwrap_err(),
            "技能名不合规：Alpha（须匹配 ^[a-z0-9][a-z0-9-]*$）"
        );
        assert_eq!(
            derive_name(None, "skills/a_b", "repo").unwrap_err(),
            "技能名不合规：a_b（须匹配 ^[a-z0-9][a-z0-9-]*$）"
        );
    }

    #[test]
    fn valid_name_matches_registry_pattern() {
        for name in ["alpha", "a", "0", "a-b-c", "skill-2"] {
            assert!(valid_name(name), "{name}");
        }
        for name in ["", "-a", "A", "a_b", "a b", "a.b", "á"] {
            assert!(!valid_name(name), "{name}");
        }
    }

    #[test]
    fn within_rejects_siblings_and_parents() {
        let base = temp_dir("upstream-within");
        let root = base.join("repo");
        std::fs::create_dir_all(root.join("skills")).unwrap();
        std::fs::create_dir_all(base.join("repo-sibling")).unwrap();
        let root = root.canonicalize().unwrap();
        assert!(within(&root, &root));
        assert!(within(&root, &root.join("skills")));
        assert!(!within(
            &root,
            &base.join("repo-sibling").canonicalize().unwrap()
        ));
        assert!(!within(&root, &base.canonicalize().unwrap()));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_copies_skill_and_writes_sources_and_lock() {
        let base = temp_dir("upstream-import");
        let repo = new_repo(&base);
        let directory = repo.join("skills").join("alpha");
        write_skill(&directory, &front("alpha"));
        std::fs::create_dir_all(directory.join("scripts")).unwrap();
        std::fs::write(directory.join("scripts").join("run.md"), "步骤\n").unwrap();
        commit(&repo);
        let root = registry(&base);

        let request = request(&repo, Some("skills/alpha"), None);
        let report = import_clone(&root, &request, &request.url).unwrap();

        assert_eq!(report.name, "alpha");
        assert_eq!(report.path, "skills/alpha");
        assert_eq!(report.files, 2);
        assert!(report.bytes > 0);
        assert_eq!(
            report.upstream_ref,
            head(&repo),
            "upstream_ref 取克隆后的 HEAD"
        );

        let copied = root.join("vendor").join("alpha");
        assert!(copied.join("SKILL.md").is_file());
        assert_eq!(
            std::fs::read_to_string(copied.join("scripts").join("run.md"))
                .unwrap()
                .trim(),
            "步骤"
        );
        assert_eq!(
            std::fs::read_dir(root.join("vendor")).unwrap().count(),
            1,
            "提交后不留 .partial- 目录"
        );

        let sources = read_json(&root.join("sources.json"));
        let entry = &sources["alpha"];
        assert_eq!(entry["owner"], "registry");
        assert_eq!(entry["class"], "vendor");
        assert_eq!(entry["upstream"]["path"], "skills/alpha");
        assert_eq!(entry["upstream"]["url"], report.url.as_str());
        assert_eq!(entry["license"], DEFAULT_LICENSE);

        let lock = read_json(&root.join("lock.json"));
        let locked = &lock["alpha"];
        assert_eq!(locked["class"], "vendor");
        assert_eq!(locked["files"], report.files);
        assert_eq!(locked["bytes"], report.bytes);
        assert_eq!(locked["upstream_ref"], report.upstream_ref);
        assert_eq!(
            locked["migrated_at"],
            Local::now().format("%Y-%m-%d").to_string()
        );
        assert!(
            locked.get("skm_sha256").is_none(),
            "skm_sha256 算法未核实，不得写入：{locked}"
        );

        let snapshot = repo::snapshot(&root, &[]);
        assert!(snapshot.issues.is_empty(), "{:?}", snapshot.issues);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn existing_skm_sha256_is_preserved() {
        let base = temp_dir("upstream-preserve");
        let repo = new_repo(&base);
        write_skill(&repo.join("skills").join("alpha"), &front("alpha"));
        commit(&repo);
        let root = registry(&base);
        std::fs::write(
            root.join("lock.json"),
            r#"{ "alpha": { "class": "vendor", "skm_sha256": "deadbeef", "files": 0, "bytes": 0, "migrated_at": "2026-01-01", "upstream_ref": null }, "other": { "class": "own", "skm_sha256": "cafe" } }"#,
        )
        .unwrap();
        std::fs::write(
            root.join("sources.json"),
            r#"{ "other": { "owner": "registry", "class": "own" } }"#,
        )
        .unwrap();

        let request = request(&repo, Some("skills/alpha"), None);
        let report = import_clone(&root, &request, &request.url).unwrap();

        let lock = read_json(&root.join("lock.json"));
        assert_eq!(
            lock["alpha"]["skm_sha256"], "deadbeef",
            "既有指纹原样带过，不重算也不覆盖"
        );
        assert_eq!(lock["alpha"]["upstream_ref"], report.upstream_ref);
        assert_eq!(lock["other"]["skm_sha256"], "cafe", "其它条目不动");

        let sources = read_json(&root.join("sources.json"));
        assert_eq!(sources["other"]["owner"], "registry");
        assert_eq!(sources["alpha"]["class"], "vendor");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn path_escape_is_rejected() {
        let base = temp_dir("upstream-escape");
        let root = registry(&base);
        let request = request_url(
            "https://github.com/example/upstream",
            Some("../alpha"),
            None,
        );
        let error = add_upstream(&root, &request).unwrap_err();
        assert_eq!(error, "子路径不能含 ..：../alpha");
        assert!(!root.join("vendor").join("alpha").exists());
        assert!(!root.join("sources.json").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_skill_file_is_rejected() {
        let base = temp_dir("upstream-noskill");
        let repo = new_repo(&base);
        let directory = repo.join("skills").join("beta");
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("README.md"), "无技能\n").unwrap();
        commit(&repo);
        let root = registry(&base);

        let request = request(&repo, Some("skills/beta"), None);
        let error = import_clone(&root, &request, &request.url).unwrap_err();
        assert_eq!(error, "子路径缺少 SKILL.md：skills/beta");
        assert!(!root.join("vendor").join("beta").exists());
        assert!(!root.join("sources.json").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn existing_directory_is_a_conflict() {
        let base = temp_dir("upstream-conflict");
        let repo = new_repo(&base);
        write_skill(&repo.join("skills").join("alpha"), &front("alpha"));
        commit(&repo);
        let root = registry(&base);
        write_skill(&root.join("own").join("alpha"), &front("alpha"));

        let request = request(&repo, Some("skills/alpha"), None);
        let error = import_clone(&root, &request, &request.url).unwrap_err();
        assert_eq!(error, "仓库已存在同名技能：own/alpha");
        assert!(!root.join("vendor").join("alpha").exists());
        assert!(!root.join("sources.json").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn frontmatter_name_mismatch_is_rejected() {
        let base = temp_dir("upstream-mismatch");
        let repo = new_repo(&base);
        write_skill(&repo.join("skills").join("alpha"), &front("other"));
        commit(&repo);
        let root = registry(&base);

        let request = request(&repo, Some("skills/alpha"), None);
        let error = import_clone(&root, &request, &request.url).unwrap_err();
        assert_eq!(error, "frontmatter name 与技能名不一致：alpha -> other");
        assert!(!root.join("vendor").join("alpha").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn registry_failure_rolls_back_copied_directory() {
        let base = temp_dir("upstream-rollback");
        let repo = new_repo(&base);
        write_skill(&repo.join("skills").join("alpha"), &front("alpha"));
        commit(&repo);
        let root = registry(&base);
        std::fs::write(root.join("sources.json"), "{ not json").unwrap();

        let request = request(&repo, Some("skills/alpha"), None);
        let error = import_clone(&root, &request, &request.url).unwrap_err();
        assert!(
            error.contains("sources.json") && error.contains("已删除已复制的 vendor/alpha"),
            "{error}"
        );
        assert!(!root.join("vendor").join("alpha").exists(), "复制必须回滚");
        assert_eq!(
            std::fs::read_dir(root.join("vendor")).unwrap().count(),
            0,
            "不留 .partial- 目录"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("sources.json")).unwrap(),
            "{ not json",
            "损坏的登记表不被覆盖"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unknown_reference_is_a_clone_error() {
        let base = temp_dir("upstream-reference");
        let repo = new_repo(&base);
        write_skill(&repo.join("skills").join("alpha"), &front("alpha"));
        commit(&repo);
        let root = registry(&base);

        let mut request = request(&repo, Some("skills/alpha"), None);
        request.reference = Some("nope".to_string());
        let error = import_clone(&root, &request, &request.url).unwrap_err();
        assert!(error.starts_with("克隆失败："), "{error}");
        assert!(!root.join("vendor").exists());
        assert!(!root.join("sources.json").exists());

        let _ = std::fs::remove_dir_all(&base);
    }
}

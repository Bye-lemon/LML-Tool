//! 对比上游仓库内容与 lock.json 记录，判断哪些技能有更新。
//!
//! 真实登记表里 `upstream_ref` 几乎全是 null，只比 ref 会把每条都判成 unknown。
//! 判定改为比内容：按 `sources.json` 的 `upstream.url` 分组，每个 url 只浅克隆一次
//! （`git clone --depth 1 --single-branch --no-tags`，30 秒超时），再按 `upstream.path`
//! 定位技能子路径，统计该路径下的文件数与字节数，与 lock.json 的 `files`/`bytes`
//! 比对；两者相同而 `upstream_ref` 与克隆 HEAD 不同，仍判有新提交。克隆经
//! `check_updates_with` 注入，测试用手写实现；只有真机用例落到本机 git。本模块
//! 不写登记表：克隆落在临时目录，检查结束即删。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value};

use super::repo;

/// 一次 git 调用的上限。
const GIT_TIMEOUT: Duration = Duration::from_secs(30);
/// `remoteRef` 的短哈希长度。
const SHORT_HASH: usize = 8;
/// 消息里提交号的长度。
const COMMIT_HASH: usize = 7;

/// 判定结果。线上写字符串，内部用枚举，拼错状态名就编不过。
#[derive(Debug, Clone, Copy)]
enum Status {
    UpToDate,
    UpdateAvailable,
    Unknown,
    Unreachable,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::UpToDate => "up-to-date",
            Self::UpdateAvailable => "update-available",
            Self::Unknown => "unknown",
            Self::Unreachable => "unreachable",
        }
    }
}

/// 一条技能的更新判定。`local_ref` 是 lock.json 记的原值（可能是标签），
/// `remote_ref` 是克隆 HEAD 的短哈希；无法访问时为空。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub url: String,
    pub name: String,
    pub status: String,
    pub local_ref: Option<String>,
    pub remote_ref: Option<String>,
    pub message: String,
}

/// 同一个 url 下的判定统计，按该 url 在 `checks` 里首次出现的顺序排列。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlCounts {
    pub url: String,
    pub total: u32,
    pub up_to_date: u32,
    pub update_available: u32,
    pub unknown: u32,
    pub unreachable: u32,
}

impl UrlCounts {
    fn new(url: &str) -> Self {
        Self {
            url: url.to_string(),
            total: 0,
            up_to_date: 0,
            update_available: 0,
            unknown: 0,
            unreachable: 0,
        }
    }

    fn add(&mut self, status: Status) {
        self.total += 1;
        match status {
            Status::UpToDate => self.up_to_date += 1,
            Status::UpdateAvailable => self.update_available += 1,
            Status::Unknown => self.unknown += 1,
            Status::Unreachable => self.unreachable += 1,
        }
    }
}

/// `problem` 非空表示两本登记表里有一本读不出来，此时 `checks` 与 `counts`
/// 都是空：缺任何一本都无法判定，逐条猜 unknown 不如直说。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReport {
    pub checks: Vec<UpdateCheck>,
    pub counts: Vec<UrlCounts>,
    pub problem: Option<String>,
}

/// 上游子路径的一次快照：克隆 HEAD、文件数与字节数。
#[derive(Debug)]
pub(crate) struct Snapshot {
    pub head: String,
    pub files: u32,
    pub bytes: u64,
}

/// 取上游快照的注入点：输入仓库 url 与已规范化的子路径。实现方负责
/// 「每个 url 只克隆一次」，调用方按技能逐条来问。
pub(crate) trait Upstream {
    fn snapshot(&mut self, url: &str, path: &str) -> Result<Snapshot, String>;
}

type Fetch = Box<dyn FnMut(&str) -> Result<PathBuf, String>>;

/// 一次检查内克隆出来的仓库：目录随 `GitUpstream` 一起删。
struct Cloned {
    dir: PathBuf,
    head: String,
}

/// 真实现：每个 url 浅克隆一次，克隆失败同样缓存——同一 url 不重试，
/// 该 url 下每条技能都拿到同一个错误。
pub(crate) struct GitUpstream {
    fetch: Fetch,
    repos: HashMap<String, Result<Cloned, String>>,
    scratch: Vec<PathBuf>,
}

impl Default for GitUpstream {
    fn default() -> Self {
        Self::new(Box::new(git_clone))
    }
}

impl GitUpstream {
    fn new(fetch: Fetch) -> Self {
        Self {
            fetch,
            repos: HashMap::new(),
            scratch: Vec::new(),
        }
    }

    fn cloned(&mut self, url: &str) -> Result<&Cloned, String> {
        if !self.repos.contains_key(url) {
            let fetched = (self.fetch)(url);
            let opened = match fetched {
                Err(error) => Err(error),
                Ok(dir) => match read_head(&dir) {
                    Ok(head) => {
                        self.scratch.push(dir.clone());
                        Ok(Cloned { dir, head })
                    }
                    Err(error) => {
                        let _ = std::fs::remove_dir_all(&dir);
                        Err(error)
                    }
                },
            };
            self.repos.insert(url.to_string(), opened);
        }
        match self.repos.get(url).expect("刚写进去的克隆记录") {
            Ok(cloned) => Ok(cloned),
            Err(error) => Err(error.clone()),
        }
    }
}

impl Upstream for GitUpstream {
    fn snapshot(&mut self, url: &str, path: &str) -> Result<Snapshot, String> {
        let cloned = self.cloned(url)?;
        let directory = resolve(&cloned.dir, path)?;
        let (files, bytes) = measure(&directory)?;
        Ok(Snapshot {
            head: cloned.head.clone(),
            files,
            bytes,
        })
    }
}

impl Drop for GitUpstream {
    fn drop(&mut self) {
        for dir in self.scratch.drain(..) {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

pub(crate) fn check_updates(root: &Path) -> UpdateReport {
    check_updates_with(root, &mut GitUpstream::default())
}

/// `checks` 按技能名排序；同一个 url 在第一次遇到时克隆，后续技能复用。
pub(crate) fn check_updates_with(root: &Path, upstream: &mut impl Upstream) -> UpdateReport {
    let sources = match read_entries(&root.join("sources.json")) {
        Ok(entries) => entries,
        Err(problem) => return unreadable(problem),
    };
    let lock = match read_entries(&root.join("lock.json")) {
        Ok(entries) => entries,
        Err(problem) => return unreadable(problem),
    };

    let mut names: Vec<&String> = sources.keys().collect();
    names.sort_unstable();

    let mut checks: Vec<UpdateCheck> = Vec::new();
    let mut counts: Vec<UrlCounts> = Vec::new();
    for name in names {
        let Some(entry) = sources.get(name) else {
            continue;
        };
        let Some(url) = upstream_url(entry) else {
            continue;
        };
        let locked = lock_entry(&lock, name);
        let outcome = subpath(entry).and_then(|path| upstream.snapshot(&url, &path));
        let (status, remote_ref, message) = judge(locked.as_ref(), &outcome);
        match counts.iter_mut().find(|item| item.url == url) {
            Some(item) => item.add(status),
            None => {
                let mut item = UrlCounts::new(&url);
                item.add(status);
                counts.push(item);
            }
        }
        checks.push(UpdateCheck {
            url,
            name: name.clone(),
            status: status.as_str().to_string(),
            local_ref: locked.and_then(|locked| locked.reference),
            remote_ref,
            message,
        });
    }

    UpdateReport {
        checks,
        counts,
        problem: None,
    }
}

/// lock.json 里该技能记录的内容口径；`reference` 是 `upstream_ref`，可能为 null。
struct Locked {
    files: u32,
    bytes: u64,
    reference: Option<String>,
}

/// 由上游快照与 lock 记录定状态，返回 `(status, remote_ref, message)`。
fn judge(
    locked: Option<&Locked>,
    outcome: &Result<Snapshot, String>,
) -> (Status, Option<String>, String) {
    let snapshot = match outcome {
        Err(problem) => return (Status::Unreachable, None, problem.clone()),
        Ok(snapshot) => snapshot,
    };
    let remote = short(&snapshot.head, SHORT_HASH).to_string();
    let upstream = format!("{} 文件/{}", snapshot.files, size_text(snapshot.bytes));
    let Some(locked) = locked else {
        return (
            Status::Unknown,
            Some(remote),
            "lock.json 无记录".to_string(),
        );
    };
    if locked.files != snapshot.files || locked.bytes != snapshot.bytes {
        return (
            Status::UpdateAvailable,
            Some(remote),
            format!(
                "记录 {} 文件/{}，上游 {upstream}",
                locked.files,
                size_text(locked.bytes)
            ),
        );
    }
    match locked.reference.as_deref() {
        Some(reference) if !reference.eq_ignore_ascii_case(&snapshot.head) => (
            Status::UpdateAvailable,
            Some(remote),
            format!("上游有新提交 {}", short(&snapshot.head, COMMIT_HASH)),
        ),
        _ => (
            Status::UpToDate,
            Some(remote),
            format!("内容一致：{upstream}"),
        ),
    }
}

/// 浅克隆到临时目录，成功后返回该目录；失败删掉半成品，错误只留 stderr 末两行。
fn git_clone(url: &str) -> Result<PathBuf, String> {
    let directory = scratch_dir();
    let mut command = crate::process::hidden_command("git");
    command
        .arg("clone")
        .arg("--depth")
        .arg("1")
        .arg("--single-branch")
        .arg("--no-tags")
        .arg("--")
        .arg(url)
        .arg(&directory);
    let outcome = match crate::process::run(&mut command, GIT_TIMEOUT) {
        Err(error) => Err(format!("克隆失败：{error}")),
        Ok(output) if output.status.success() => Ok(()),
        Ok(output) => Err(format!(
            "克隆失败：{}",
            error_summary(&String::from_utf8_lossy(&output.stderr))
        )),
    };
    match outcome {
        Ok(()) => Ok(directory),
        Err(error) => {
            let _ = std::fs::remove_dir_all(&directory);
            Err(error)
        }
    }
}

/// 克隆目录的 HEAD 提交。读不到就按失败处理：没有提交号也算不出新提交。
fn read_head(directory: &Path) -> Result<String, String> {
    let mut command = crate::process::hidden_command("git");
    command
        .arg("-C")
        .arg(directory)
        .arg("rev-parse")
        .arg("HEAD");
    let output = crate::process::run(&mut command, GIT_TIMEOUT)
        .map_err(|error| format!("读取上游 HEAD 失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "读取上游 HEAD 失败：{}",
            error_summary(&String::from_utf8_lossy(&output.stderr))
        ));
    }
    let head = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if head.is_empty() {
        return Err("读取上游 HEAD 失败：无输出".to_string());
    }
    Ok(head)
}

/// 克隆目录：临时目录下的随机名，检查结束由 `GitUpstream` 删掉。
fn scratch_dir() -> PathBuf {
    std::env::temp_dir().join(format!(
        "lml-update-{:08x}-{:032x}",
        std::process::id(),
        rand::random::<u128>()
    ))
}

/// 子路径必须在克隆目录内且是目录；`..` 在规范化阶段已被拒，
/// 这里再拦一次符号链接指到仓库外的情形。
fn resolve(root: &Path, path: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|error| format!("无法打开克隆目录：{error}"))?;
    let directory = root
        .join(path)
        .canonicalize()
        .map_err(|_| format!("上游子路径不存在：{path}"))?;
    if !within(&root, &directory) {
        return Err(format!("上游子路径越界：{path}"));
    }
    if !directory.is_dir() {
        return Err(format!("上游子路径不存在：{path}"));
    }
    Ok(directory)
}

/// 统计目录下的文件数与字节数；`.git` 分量来自克隆本身，不算技能内容。
fn measure(directory: &Path) -> Result<(u32, u64), String> {
    let mut files = 0u32;
    let mut bytes = 0u64;
    for (relative, path) in repo::file_list(directory) {
        if relative.split('/').any(|part| part == ".git") {
            continue;
        }
        let meta =
            std::fs::metadata(&path).map_err(|error| format!("无法统计 {relative}：{error}"))?;
        files += 1;
        bytes += meta.len();
    }
    Ok((files, bytes))
}

/// 读一本登记表。文件缺失按空表（没有条目就没有要查的技能）；读不出、解析失败或
/// 不是 JSON 对象时返回错误，不猜。
fn read_entries(path: &Path) -> Result<Map<String, Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(entries)) => Ok(entries),
            Ok(_) => Err(format!("{} 内容不是 JSON 对象", label(path))),
            Err(error) => Err(format!("{} 解析失败：{error}", label(path))),
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(error) => Err(format!("无法读取 {}：{error}", label(path))),
    }
}

/// 只取 `upstream.url`；缺失、非字符串或空白都当作「没有上游」。
fn upstream_url(entry: &Value) -> Option<String> {
    let url = entry.get("upstream")?.get("url")?.as_str()?.trim();
    (!url.is_empty()).then(|| url.to_string())
}

/// 技能的仓库内子路径：取 `upstream.path`，缺失或非字符串按仓库根目录。
fn subpath(entry: &Value) -> Result<String, String> {
    let raw = entry
        .get("upstream")
        .and_then(|value| value.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    normalize(raw)
}

/// 子路径归一成仓库内相对路径：反斜杠转正斜杠、去掉空段与 `.`，空串归成 `.`；
/// 绝对路径（含盘符）与任何 `..` 组件一律拒绝。
fn normalize(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Ok(".".to_string());
    }
    let unified = raw.replace('\\', "/");
    let drive = unified.len() >= 2
        && unified.as_bytes()[1] == b':'
        && unified.as_bytes()[0].is_ascii_alphabetic();
    if unified.starts_with('/') || drive {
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

/// 同一个卷内比前缀：去掉 `\\?\` 与尾部分隔符，大小写不敏感。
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

/// lock.json 里该技能条目：文件数、字节数与 `upstream_ref`。条目缺失或不是对象
/// 都当作「没有记录」。
fn lock_entry(lock: &Map<String, Value>, name: &str) -> Option<Locked> {
    let entry = lock.get(name)?.as_object()?;
    Some(Locked {
        files: number(entry.get("files")).min(u64::from(u32::MAX)) as u32,
        bytes: number(entry.get("bytes")),
        reference: text(entry.get("upstream_ref")),
    })
}

fn number(value: Option<&Value>) -> u64 {
    value.and_then(Value::as_u64).unwrap_or(0)
}

/// 非字符串或空白都当作没有记录。
fn text(value: Option<&Value>) -> Option<String> {
    let text = value?.as_str()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// 展示用短哈希：前 `limit` 个字符，不足则原样返回。按字符切，非 ASCII 标签不会切在半路上。
fn short(reference: &str, limit: usize) -> &str {
    match reference.char_indices().nth(limit) {
        Some((index, _)) => &reference[..index],
        None => reference,
    }
}

/// 字节数用人读的单位：一 KB 记 1024 字节，保留一位小数。
fn size_text(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    let value = bytes as f64;
    if value < KB {
        format!("{bytes} B")
    } else if value < KB * KB {
        format!("{:.1} KB", value / KB)
    } else {
        format!("{:.1} MB", value / (KB * KB))
    }
}

/// 错误摘要只保留末尾两行非空内容，够定位又不把整段提示塞进界面。
fn error_summary(text: &str) -> String {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    match lines.len() {
        0 => "无输出".to_string(),
        len => lines[len.saturating_sub(2)..].join("；"),
    }
}

fn label(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn unreadable(problem: String) -> UpdateReport {
    UpdateReport {
        checks: Vec::new(),
        counts: Vec::new(),
        problem: Some(problem),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::temp_dir;
    use serde_json::json;

    const HEAD: &str = "2222222222222222222222222222222222222222";
    const OLD: &str = "1111111111111111111111111111111111111111";

    /// 假上游：按 (url, path) 回答，同时记下问过的顺序。缓存不是它的职责，
    /// 那是 GitUpstream 的事，所以同一个 url 会被问多次。
    struct Fake<F> {
        asked: Vec<String>,
        respond: F,
    }

    impl<F> Fake<F>
    where
        F: FnMut(&str, &str) -> Result<Snapshot, String>,
    {
        fn new(respond: F) -> Self {
            Self {
                asked: Vec::new(),
                respond,
            }
        }
    }

    impl<F> Upstream for Fake<F>
    where
        F: FnMut(&str, &str) -> Result<Snapshot, String>,
    {
        fn snapshot(&mut self, url: &str, path: &str) -> Result<Snapshot, String> {
            self.asked.push(format!("{url}#{path}"));
            (self.respond)(url, path)
        }
    }

    fn found(files: u32, bytes: u64) -> Snapshot {
        Snapshot {
            head: HEAD.to_string(),
            files,
            bytes,
        }
    }

    /// lock 的一行：(名字, files, bytes, upstream_ref)。两个数字与 ref 都可以缺。
    type LockedRow<'a> = (&'a str, Option<u64>, Option<u64>, Option<&'a str>);

    /// 两本登记表：sources 给 (名字, url, 子路径)，lock 按 LockedRow 给。
    /// 没列进 lock 的名字就没有条目。
    fn registry(
        base: &Path,
        sources: &[(&str, Option<&str>, Option<&str>)],
        lock: &[LockedRow<'_>],
    ) {
        let mut source_doc = Map::new();
        for (name, url, path) in sources {
            let entry = match url {
                Some(url) => json!({ "upstream": { "url": url, "path": path } }),
                None => json!({}),
            };
            source_doc.insert((*name).to_string(), entry);
        }
        let mut lock_doc = Map::new();
        for (name, files, bytes, reference) in lock {
            lock_doc.insert(
                (*name).to_string(),
                json!({ "files": files, "bytes": bytes, "upstream_ref": reference }),
            );
        }
        std::fs::write(
            base.join("sources.json"),
            Value::Object(source_doc).to_string(),
        )
        .unwrap();
        std::fs::write(base.join("lock.json"), Value::Object(lock_doc).to_string()).unwrap();
    }

    fn git(directory: &Path, args: &[&str]) {
        // 固定提交身份并关闭签名，不依赖本机 git 配置。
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

    fn head(repository: &Path) -> String {
        let output = crate::process::hidden_command("git")
            .arg("-C")
            .arg(repository)
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();
        assert!(output.status.success());
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    fn size(paths: &[&Path]) -> u64 {
        paths
            .iter()
            .map(|path| std::fs::metadata(path).unwrap().len())
            .sum()
    }

    /// 建一个仓库：SKILL.md 必有，extra 非空时再多一个文件。`.gitattributes` 关掉
    /// 换行转换，克隆出来的字节数与源目录一致，结论不随本机 git 配置变。
    /// 返回 (路径, HEAD, 文件数, 字节数)，只算内容文件，不算 .git。
    fn repository(base: &Path, name: &str, extra: Option<&str>) -> (String, String, u64, u64) {
        let directory = base.join(name);
        std::fs::create_dir_all(&directory).unwrap();
        git(&directory, &["init", "-q", "-b", "main"]);
        std::fs::write(directory.join(".gitattributes"), "* -text\n").unwrap();
        std::fs::write(
            directory.join("SKILL.md"),
            "---\nname: alpha\ndescription: 上游\n---\n",
        )
        .unwrap();
        let mut files = vec![directory.join(".gitattributes"), directory.join("SKILL.md")];
        if let Some(extra) = extra {
            let path = directory.join(extra);
            std::fs::write(&path, "新增\n").unwrap();
            files.push(path);
        }
        git(&directory, &["add", "-A"]);
        git(&directory, &["commit", "-q", "-m", "fixture"]);
        let paths: Vec<&Path> = files.iter().map(PathBuf::as_path).collect();
        (
            directory.to_string_lossy().into_owned(),
            head(&directory),
            files.len() as u64,
            size(&paths),
        )
    }

    #[test]
    fn matching_content_is_up_to_date() {
        let base = temp_dir("update-same");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[("alpha", Some(url), None)],
            &[("alpha", Some(2), Some(2048), Some(HEAD))],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(2, 2048)));
        let report = check_updates_with(&base, &mut upstream);
        assert!(report.problem.is_none(), "{:?}", report.problem);
        assert_eq!(
            upstream.asked,
            vec![format!("{url}#.")],
            "缺省子路径是仓库根"
        );
        let check = &report.checks[0];
        assert_eq!(check.status, "up-to-date", "{}", check.message);
        assert_eq!(check.local_ref.as_deref(), Some(HEAD));
        assert_eq!(check.remote_ref.as_deref(), Some(&HEAD[..SHORT_HASH]));
        assert_eq!(check.message, "内容一致：2 文件/2.0 KB");
        assert_eq!(report.counts[0].up_to_date, 1);
        assert_eq!(report.counts[0].update_available, 0);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn changed_content_reports_both_sides() {
        let base = temp_dir("update-diff");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[("alpha", Some(url), Some("skills/alpha"))],
            &[("alpha", Some(5), Some(81510), None)],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(6, 84070)));
        let report = check_updates_with(&base, &mut upstream);
        assert_eq!(upstream.asked, vec![format!("{url}#skills/alpha")]);
        let check = &report.checks[0];
        assert_eq!(check.status, "update-available");
        assert_eq!(check.message, "记录 5 文件/79.6 KB，上游 6 文件/82.1 KB");
        assert_eq!(check.local_ref, None, "lock 里 upstream_ref 为 null");
        assert_eq!(check.remote_ref.as_deref(), Some(&HEAD[..SHORT_HASH]));
        assert_eq!(report.counts[0].update_available, 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn new_commit_without_content_change_is_update_available() {
        let base = temp_dir("update-commit");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[("alpha", Some(url), None)],
            &[("alpha", Some(1), Some(10), Some(OLD))],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(1, 10)));
        let report = check_updates_with(&base, &mut upstream);
        let check = &report.checks[0];
        assert_eq!(check.status, "update-available", "{}", check.message);
        assert_eq!(
            check.message,
            format!("上游有新提交 {}", &HEAD[..COMMIT_HASH])
        );
        assert_eq!(check.local_ref.as_deref(), Some(OLD), "本地 ref 原样给出");
        assert_eq!(check.remote_ref.as_deref(), Some(&HEAD[..SHORT_HASH]));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_lock_entry_is_unknown() {
        let base = temp_dir("update-unknown");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[
                ("alpha", Some(url), None),
                ("beta", Some(url), None),
                ("gamma", Some(url), None),
            ],
            &[("alpha", None, None, None)],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(1, 10)));
        let report = check_updates_with(&base, &mut upstream);
        assert_eq!(report.checks.len(), 3);
        for check in &report.checks {
            if check.name == "alpha" {
                // 条目在但没有 files/bytes：0/0 对不上 1/10，只能是可更新。
                assert_eq!(check.status, "update-available", "{}", check.message);
                continue;
            }
            assert_eq!(check.status, "unknown", "{}", check.name);
            assert_eq!(check.message, "lock.json 无记录");
            assert_eq!(check.local_ref, None);
            assert_eq!(
                check.remote_ref.as_deref(),
                Some(&HEAD[..SHORT_HASH]),
                "克隆成功，HEAD 照给：{}",
                check.name
            );
        }
        assert_eq!(report.counts[0].unknown, 2);
        assert_eq!(report.counts[0].update_available, 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn clone_failure_marks_every_skill_of_the_url_unreachable() {
        let base = temp_dir("update-unreachable");
        let shared = "https://example.com/owner/repo";
        let other = "https://example.com/owner/other";
        registry(
            &base,
            &[
                ("alpha", Some(shared), None),
                ("beta", Some(shared), None),
                ("gamma", Some(other), None),
            ],
            &[
                ("alpha", Some(1), Some(10), Some(OLD)),
                ("beta", Some(1), Some(10), Some(OLD)),
                ("gamma", Some(1), Some(10), Some(OLD)),
            ],
        );

        let mut upstream = Fake::new(|url, _| {
            if url == shared {
                Err("克隆失败：fatal: 无法访问；fatal: 仓库不存在".to_string())
            } else {
                Ok(found(1, 10))
            }
        });
        let report = check_updates_with(&base, &mut upstream);
        let failed: Vec<&UpdateCheck> = report
            .checks
            .iter()
            .filter(|check| check.url == shared)
            .collect();
        assert_eq!(failed.len(), 2);
        for check in failed {
            assert_eq!(check.status, "unreachable");
            assert_eq!(
                check.message,
                "克隆失败：fatal: 无法访问；fatal: 仓库不存在"
            );
            assert_eq!(check.remote_ref, None);
            assert_eq!(check.local_ref.as_deref(), Some(OLD), "本地记录照给");
        }
        assert_eq!(report.counts[0].unreachable, 2);
        assert_eq!(
            report.counts[1].update_available, 1,
            "另一条内容一致但 ref 是旧的：新提交"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn invalid_subpath_is_unreachable_before_any_clone() {
        let base = temp_dir("update-escape");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[
                ("alpha", Some(url), Some("../alpha")),
                ("beta", Some(url), Some(r"skills\beta")),
                ("gamma", Some(url), Some("/absolute")),
            ],
            &[],
        );

        let mut upstream = Fake::new(|_, path| Ok(found(1, 10 * path.len() as u64)));
        let report = check_updates_with(&base, &mut upstream);
        assert_eq!(
            upstream.asked,
            vec![format!("{url}#skills/beta")],
            "只问合规的那条"
        );
        let find = |name: &str| {
            report
                .checks
                .iter()
                .find(|check| check.name == name)
                .unwrap()
        };
        assert_eq!(find("alpha").status, "unreachable");
        assert_eq!(find("alpha").message, "子路径不能含 ..：../alpha");
        assert_eq!(
            find("beta").status,
            "unknown",
            "反斜杠归一成正斜杠后照常判定"
        );
        assert_eq!(
            find("gamma").message,
            "子路径必须是仓库内相对路径：/absolute"
        );
        assert_eq!(find("alpha").remote_ref, None);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn subpaths_are_normalized_before_the_clone() {
        let base = temp_dir("update-normalize");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[
                ("alpha", Some(url), Some("./skills//alpha/")),
                ("beta", Some(url), Some("skills/./beta")),
            ],
            &[],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(1, 10)));
        check_updates_with(&base, &mut upstream);
        assert_eq!(
            upstream.asked,
            vec![format!("{url}#skills/alpha"), format!("{url}#skills/beta")],
            "每条技能问一次，路径已归一"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn skills_without_upstream_are_skipped() {
        let base = temp_dir("update-skip");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[
                ("alpha", None, None),
                ("beta", Some("   "), None),
                ("gamma", Some(url), None),
            ],
            &[],
        );

        let mut upstream = Fake::new(|_, _| Ok(found(1, 10)));
        let report = check_updates_with(&base, &mut upstream);
        assert_eq!(
            upstream.asked,
            vec![format!("{url}#.")],
            "没有上游的技能不问"
        );
        assert_eq!(report.checks.len(), 1);
        assert_eq!(report.checks[0].name, "gamma");
        assert_eq!(report.counts.len(), 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn non_object_upstream_is_skipped() {
        let base = temp_dir("update-upstream-type");
        std::fs::write(
            base.join("sources.json"),
            r#"{"alpha":{"upstream":{"url":42}},"beta":{"upstream":"https://example.com/o/r"},"gamma":5}"#,
        )
        .unwrap();
        std::fs::write(base.join("lock.json"), "{}").unwrap();

        let mut upstream = Fake::new(|_, _| Err("不该走到这里".to_string()));
        let report = check_updates_with(&base, &mut upstream);
        assert!(report.problem.is_none(), "{:?}", report.problem);
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unreadable_registry_is_a_problem_not_a_guess() {
        let base = temp_dir("update-broken");
        std::fs::write(base.join("lock.json"), "{}").unwrap();

        let mut upstream = Fake::new(|_, _| Err("登记表读不出来时不查上游".to_string()));
        std::fs::write(base.join("sources.json"), "{ not json").unwrap();
        let report = check_updates_with(&base, &mut upstream);
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());
        let problem = report.problem.unwrap();
        assert!(problem.contains("sources.json"), "{problem}");
        assert!(problem.contains("解析失败"), "{problem}");

        std::fs::write(base.join("sources.json"), "[]").unwrap();
        let report = check_updates_with(&base, &mut upstream);
        assert!(report.problem.unwrap().contains("不是 JSON 对象"));

        std::fs::write(
            base.join("sources.json"),
            r#"{"alpha":{"upstream":{"url":"https://example.com/o/r"}}}"#,
        )
        .unwrap();
        std::fs::write(base.join("lock.json"), "{ not json").unwrap();
        let report = check_updates_with(&base, &mut upstream);
        let problem = report.problem.unwrap();
        assert!(problem.contains("lock.json"), "{problem}");
        assert!(report.checks.is_empty(), "登记表读不出来就不克隆");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_registry_files_mean_nothing_to_check() {
        let base = temp_dir("update-missing");
        let mut upstream = Fake::new(|_, _| Err("没有登记表就无从查询".to_string()));
        let report = check_updates_with(&base, &mut upstream);
        assert!(report.problem.is_none());
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn one_clone_serves_every_skill_of_the_url() {
        let base = temp_dir("update-one-clone");
        let (source, tip, files, bytes) = repository(&base, "upstream", Some("notes.md"));
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let url = "https://example.com/owner/repo";
        registry(
            &root,
            &[("alpha", Some(url), None), ("beta", Some(url), Some("."))],
            &[
                ("alpha", Some(files), Some(bytes), Some(tip.as_str())),
                ("beta", Some(files), Some(bytes), Some(tip.as_str())),
            ],
        );

        let clones = std::rc::Rc::new(std::cell::Cell::new(0usize));
        let counter = clones.clone();
        let directory = PathBuf::from(&source);
        let mut upstream = GitUpstream::new(Box::new(move |_| {
            counter.set(counter.get() + 1);
            Ok(directory.clone())
        }));
        let report = check_updates_with(&root, &mut upstream);

        assert_eq!(clones.get(), 1, "同一个 url 只克隆一次");
        assert!(report.problem.is_none(), "{:?}", report.problem);
        assert_eq!(report.checks.len(), 2);
        for check in &report.checks {
            assert_eq!(
                check.status, "up-to-date",
                "{} 的结论：{}",
                check.name, check.message
            );
            assert!(
                check
                    .message
                    .starts_with(&format!("内容一致：{files} 文件/")),
                "克隆里的 .git 文件不算技能内容：{}",
                check.message
            );
        }

        drop(upstream);
        assert!(!Path::new(&source).exists(), "克隆目录随实现一起删掉");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn clone_failure_is_cached_per_url() {
        let base = temp_dir("update-cache-failure");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let url = "https://example.com/owner/repo";
        registry(
            &root,
            &[("alpha", Some(url), None), ("beta", Some(url), None)],
            &[],
        );

        let clones = std::rc::Rc::new(std::cell::Cell::new(0usize));
        let counter = clones.clone();
        let mut upstream = GitUpstream::new(Box::new(move |_| {
            counter.set(counter.get() + 1);
            Err("克隆失败：fatal: 仓库不存在".to_string())
        }));
        let report = check_updates_with(&root, &mut upstream);

        assert_eq!(clones.get(), 1, "克隆失败的结果同样缓存，不重试");
        for check in &report.checks {
            assert_eq!(check.status, "unreachable");
            assert_eq!(check.message, "克隆失败：fatal: 仓库不存在");
        }

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn check_updates_clones_real_repositories() {
        let started = std::time::Instant::now();
        let base = temp_dir("update-git");
        let (same, same_head, same_files, same_bytes) = repository(&base, "same", None);
        let (grown, grown_head, grown_files, grown_bytes) =
            repository(&base, "grown", Some("EXTRA.md"));

        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        registry(
            &root,
            &[
                ("alpha", Some(same.as_str()), None),
                ("beta", Some(grown.as_str()), Some(".")),
                ("gamma", Some(same.as_str()), Some("skills/gone")),
            ],
            &[
                (
                    "alpha",
                    Some(same_files),
                    Some(same_bytes),
                    Some(same_head.as_str()),
                ),
                (
                    "beta",
                    Some(1),
                    Some(grown_bytes),
                    Some(grown_head.as_str()),
                ),
                (
                    "gamma",
                    Some(same_files),
                    Some(same_bytes),
                    Some(same_head.as_str()),
                ),
            ],
        );

        let report = check_updates(&root);
        assert!(report.problem.is_none(), "{:?}", report.problem);
        let find = |name: &str| {
            report
                .checks
                .iter()
                .find(|check| check.name == name)
                .unwrap()
        };

        let alpha = find("alpha");
        assert_eq!(alpha.status, "up-to-date", "{}", alpha.message);
        assert_eq!(alpha.local_ref.as_deref(), Some(same_head.as_str()));
        assert_eq!(alpha.remote_ref.as_deref(), Some(&same_head[..SHORT_HASH]));
        assert!(
            alpha
                .message
                .starts_with(&format!("内容一致：{same_files} 文件/")),
            "{}",
            alpha.message
        );

        let beta = find("beta");
        assert_eq!(beta.status, "update-available", "{}", beta.message);
        assert!(beta.message.starts_with("记录 1 文件/"), "{}", beta.message);
        assert!(
            beta.message.contains(&format!("上游 {grown_files} 文件/")),
            "{}",
            beta.message
        );
        assert_eq!(beta.remote_ref.as_deref(), Some(&grown_head[..SHORT_HASH]));

        let gamma = find("gamma");
        assert_eq!(gamma.status, "unreachable", "{}", gamma.message);
        assert_eq!(gamma.message, "上游子路径不存在：skills/gone");
        assert_eq!(gamma.remote_ref, None);

        assert_eq!(report.counts.len(), 2);
        assert_eq!(report.counts[0].total, 2, "同一仓库只克隆一次，结果共享");
        assert_eq!(report.counts[0].up_to_date, 1);
        assert_eq!(report.counts[0].unreachable, 1);
        assert_eq!(report.counts[1].update_available, 1);

        println!("真机用例耗时：{:?}", started.elapsed());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn short_keeps_limit_characters() {
        assert_eq!(short(HEAD, SHORT_HASH), &HEAD[..SHORT_HASH]);
        assert_eq!(short(HEAD, COMMIT_HASH), &HEAD[..COMMIT_HASH]);
        assert_eq!(short("abc", SHORT_HASH), "abc");
        assert_eq!(short("", SHORT_HASH), "");
        let tag = "标签".repeat(6);
        assert_eq!(
            short(&tag, SHORT_HASH),
            "标签".repeat(4).as_str(),
            "按字符切：8 个字符是 24 字节，不会切在字符中间"
        );
        assert_eq!(short(&tag, SHORT_HASH).chars().count(), SHORT_HASH);
    }

    #[test]
    fn size_text_uses_readable_units() {
        assert_eq!(size_text(0), "0 B");
        assert_eq!(size_text(1023), "1023 B");
        assert_eq!(size_text(1024), "1.0 KB");
        assert_eq!(size_text(81510), "79.6 KB");
        assert_eq!(size_text(84070), "82.1 KB");
        assert_eq!(size_text(2 * 1024 * 1024), "2.0 MB");
    }

    #[test]
    fn error_summary_keeps_last_two_lines() {
        assert_eq!(error_summary(""), "无输出");
        assert_eq!(error_summary("  \n\n"), "无输出");
        assert_eq!(error_summary("one\n"), "one");
        assert_eq!(error_summary("a\nb\nc"), "b；c");
        assert_eq!(
            error_summary("fatal: a\n\nfatal: b\n请检查权限\n"),
            "fatal: b；请检查权限"
        );
    }
}

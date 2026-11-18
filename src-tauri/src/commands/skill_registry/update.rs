//! 对比本地记录与上游最新提交，判断哪些技能有更新。
//!
//! 只处理 `sources.json` 里 `upstream.url` 非空的技能，按 url 分组，一个仓库只查一次：
//! `git ls-remote <url> HEAD` 的第一行 sha，30 秒超时，失败只留 stderr 末两行。
//! 判定只看 `lock.json` 的 `upstream_ref`——与远端 HEAD 相同是 up-to-date，不同是
//! update-available，缺这条记录是 unknown，查询失败是 unreachable。本模块只读，不写
//! 任何文件；远端查询经 `check_updates_with` 注入，测试用手写实现即可，不联网。

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value};

/// 一次 `git ls-remote` 的上限。
const GIT_TIMEOUT: Duration = Duration::from_secs(30);
/// 展示用短哈希的字符数。
const SHORT_HASH: usize = 8;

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
/// `remote_ref` 是远端 HEAD 的短哈希；查询失败时 `remote_ref` 为空。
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

pub(crate) fn check_updates(root: &Path) -> UpdateReport {
    check_updates_with(root, remote_head)
}

/// `checks` 按技能名排序；同一个 url 的查询结果在一次调用内复用。
pub(crate) fn check_updates_with(
    root: &Path,
    mut remote: impl FnMut(&str) -> Result<String, String>,
) -> UpdateReport {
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
    let mut cache: HashMap<String, Result<String, String>> = HashMap::new();
    for name in names {
        let Some(entry) = sources.get(name) else {
            continue;
        };
        let Some(url) = upstream_url(entry) else {
            continue;
        };
        let local = locked_ref(&lock, name);
        let outcome = match cache.get(&url) {
            Some(outcome) => outcome.clone(),
            None => {
                let outcome = query(&mut remote, &url);
                cache.insert(url.clone(), outcome.clone());
                outcome
            }
        };
        let (status, remote_ref, message) = judge(&local, &outcome);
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
            local_ref: local,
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

/// 由远端结果与本地记录定状态，返回 `(status, remote_ref, message)`。
fn judge(
    local: &Option<String>,
    outcome: &Result<String, String>,
) -> (Status, Option<String>, String) {
    let remote = match outcome {
        Err(error) => return (Status::Unreachable, None, format!("查询失败：{error}")),
        Ok(remote) => remote.as_str(),
    };
    let short = short_hash(remote);
    match local.as_deref() {
        None => (
            Status::Unknown,
            Some(short.to_string()),
            "lock.json 无 upstream_ref，无法判断".to_string(),
        ),
        Some(local) if local.eq_ignore_ascii_case(remote) => (
            Status::UpToDate,
            Some(short.to_string()),
            format!("本地 ref 与远端 HEAD 一致：{short}"),
        ),
        Some(local) => (
            Status::UpdateAvailable,
            Some(short.to_string()),
            format!("本地 {} → 远端 {short}", short_hash(local)),
        ),
    }
}

/// 一次远端查询：空输出对应仓库没有提交，按失败处理，免得把空串当成 sha。
fn query(
    remote: &mut impl FnMut(&str) -> Result<String, String>,
    url: &str,
) -> Result<String, String> {
    match remote(url) {
        Ok(sha) if sha.trim().is_empty() => Err("远端未返回提交".to_string()),
        Ok(sha) => Ok(sha.trim().to_string()),
        Err(error) => Err(error),
    }
}

/// `git ls-remote <url> HEAD` 的第一行 sha。url 放在 `--` 之后，地址不会被当成选项。
fn remote_head(url: &str) -> Result<String, String> {
    let mut command = crate::process::hidden_command("git");
    command.arg("ls-remote").arg("--").arg(url).arg("HEAD");
    let output = crate::process::run(&mut command, GIT_TIMEOUT)
        .map_err(|error| format!("git ls-remote 失败：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("git ls-remote 失败：{}", error_summary(&stderr)));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let sha = stdout
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .and_then(|line| line.split_whitespace().next())
        .unwrap_or_default();
    if sha.is_empty() {
        return Err("git ls-remote 无输出".to_string());
    }
    Ok(sha.to_string())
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

/// lock.json 里该技能的 `upstream_ref`；null、缺失、非字符串或空白都当作没有记录。
fn locked_ref(lock: &Map<String, Value>, name: &str) -> Option<String> {
    let reference = lock.get(name)?.get("upstream_ref")?.as_str()?.trim();
    (!reference.is_empty()).then(|| reference.to_string())
}

/// 展示用短哈希：前 8 个字符，不足则原样返回。按字符切，非 ASCII 标签不会切在半路上。
fn short_hash(reference: &str) -> &str {
    match reference.char_indices().nth(SHORT_HASH) {
        Some((index, _)) => &reference[..index],
        None => reference,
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

    const LOCAL: &str = "1111111111111111111111111111111111111111";
    const REMOTE: &str = "2222222222222222222222222222222222222222";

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

    /// 两本登记表：sources 给 (名字, 上游 url)，refs 给 (名字, upstream_ref)。
    /// None 分别表示没有 upstream 字段与 upstream_ref 为 null。
    fn registry(base: &Path, sources: &[(&str, Option<&str>)], refs: &[(&str, Option<&str>)]) {
        let mut source_doc = Map::new();
        for (name, url) in sources {
            let entry = match url {
                Some(url) => json!({ "upstream": { "url": url } }),
                None => json!({}),
            };
            source_doc.insert((*name).to_string(), entry);
        }
        let mut lock_doc = Map::new();
        for (name, reference) in refs {
            lock_doc.insert((*name).to_string(), json!({ "upstream_ref": reference }));
        }
        std::fs::write(
            base.join("sources.json"),
            Value::Object(source_doc).to_string(),
        )
        .unwrap();
        std::fs::write(base.join("lock.json"), Value::Object(lock_doc).to_string()).unwrap();
    }

    #[test]
    fn same_ref_is_up_to_date() {
        let base = temp_dir("update-same");
        let url = "https://example.com/owner/repo";
        registry(&base, &[("alpha", Some(url))], &[("alpha", Some(REMOTE))]);

        let report = check_updates_with(&base, |_| Ok(REMOTE.to_string()));
        assert!(report.problem.is_none(), "{:?}", report.problem);
        assert_eq!(report.checks.len(), 1);
        let check = &report.checks[0];
        assert_eq!(check.name, "alpha");
        assert_eq!(check.url, url);
        assert_eq!(check.status, "up-to-date");
        assert_eq!(check.local_ref.as_deref(), Some(REMOTE));
        assert_eq!(check.remote_ref.as_deref(), Some(&REMOTE[..SHORT_HASH]));
        assert!(check.message.contains("一致"), "{}", check.message);

        assert_eq!(report.counts.len(), 1);
        assert_eq!(report.counts[0].total, 1);
        assert_eq!(report.counts[0].up_to_date, 1);
        assert_eq!(report.counts[0].update_available, 0);

        // 远端输出带空白、登记表里抄成大写：仍然是最新。
        let loud = format!("  {}  ", REMOTE.to_uppercase());
        let report = check_updates_with(&base, |_| Ok(loud.clone()));
        assert_eq!(report.checks[0].status, "up-to-date");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn different_ref_is_update_available() {
        let base = temp_dir("update-diff");
        let url = "https://example.com/owner/repo";
        registry(&base, &[("alpha", Some(url))], &[("alpha", Some(LOCAL))]);

        let report = check_updates_with(&base, |_| Ok(REMOTE.to_string()));
        let check = &report.checks[0];
        assert_eq!(check.status, "update-available");
        assert_eq!(check.local_ref.as_deref(), Some(LOCAL), "本地 ref 原样给出");
        assert_eq!(
            check.remote_ref.as_deref(),
            Some(&REMOTE[..SHORT_HASH]),
            "远端只给短哈希"
        );
        assert!(
            check.message.contains(&LOCAL[..SHORT_HASH]),
            "{}",
            check.message
        );
        assert!(
            check.message.contains(&REMOTE[..SHORT_HASH]),
            "{}",
            check.message
        );
        assert_eq!(report.counts[0].update_available, 1);
        assert_eq!(report.counts[0].up_to_date, 0);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_ref_is_unknown() {
        let base = temp_dir("update-unknown");
        let url = "https://example.com/owner/repo";
        std::fs::write(
            base.join("sources.json"),
            json!({
                "alpha": { "upstream": { "url": url } },
                "beta": { "upstream": { "url": url } },
                "gamma": { "upstream": { "url": url } },
            })
            .to_string(),
        )
        .unwrap();
        // alpha 是 null，beta 整个名字缺失，gamma 不是字符串。
        std::fs::write(
            base.join("lock.json"),
            r#"{"alpha":{"upstream_ref":null},"gamma":{"upstream_ref":42}}"#,
        )
        .unwrap();

        let report = check_updates_with(&base, |_| Ok(REMOTE.to_string()));
        assert_eq!(report.checks.len(), 3);
        for check in &report.checks {
            assert_eq!(check.status, "unknown", "{}", check.name);
            assert_eq!(check.local_ref, None);
            assert_eq!(
                check.remote_ref.as_deref(),
                Some(&REMOTE[..SHORT_HASH]),
                "远端已查到，短哈希照给：{}",
                check.name
            );
            assert!(check.message.contains("upstream_ref"), "{}", check.message);
        }
        assert_eq!(report.counts[0].unknown, 3);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn failed_query_is_unreachable() {
        let base = temp_dir("update-unreachable");
        let url = "https://example.com/owner/repo";
        registry(&base, &[("alpha", Some(url))], &[("alpha", Some(LOCAL))]);

        let report = check_updates_with(&base, |_| {
            Err("fatal: 无法访问\nfatal: 仓库不存在".to_string())
        });
        let check = &report.checks[0];
        assert_eq!(check.status, "unreachable");
        assert_eq!(check.remote_ref, None);
        assert_eq!(check.local_ref.as_deref(), Some(LOCAL), "本地记录照给");
        assert_eq!(
            check.message,
            "查询失败：fatal: 无法访问\nfatal: 仓库不存在"
        );
        assert_eq!(report.counts[0].unreachable, 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn empty_remote_output_is_unreachable() {
        let base = temp_dir("update-empty-remote");
        let url = "https://example.com/owner/repo";
        registry(&base, &[("alpha", Some(url))], &[("alpha", Some(LOCAL))]);

        let report = check_updates_with(&base, |_| Ok("  \n".to_string()));
        let check = &report.checks[0];
        assert_eq!(check.status, "unreachable");
        assert!(
            check.message.contains("远端未返回提交"),
            "{}",
            check.message
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn same_url_is_queried_once() {
        let base = temp_dir("update-group");
        let shared = "https://example.com/owner/repo";
        let other = "https://example.com/owner/other";
        registry(
            &base,
            &[
                ("alpha", Some(shared)),
                ("beta", Some(shared)),
                ("gamma", Some(other)),
            ],
            &[
                ("alpha", Some(REMOTE)),
                ("beta", Some(LOCAL)),
                ("gamma", Some(REMOTE)),
            ],
        );

        let mut asked: Vec<String> = Vec::new();
        let report = check_updates_with(&base, |url| {
            asked.push(url.to_string());
            Ok(REMOTE.to_string())
        });

        assert_eq!(
            asked,
            vec![shared.to_string(), other.to_string()],
            "每个 url 只查一次，顺序按技能名"
        );
        assert_eq!(report.checks.len(), 3);
        assert_eq!(report.counts.len(), 2);
        assert_eq!(report.counts[0].url, shared);
        assert_eq!(report.counts[0].total, 2);
        assert_eq!(report.counts[0].up_to_date, 1, "alpha 与远端相同");
        assert_eq!(report.counts[0].update_available, 1, "beta 与远端不同");
        assert_eq!(report.counts[1].url, other);
        assert_eq!(report.counts[1].total, 1);
        assert_eq!(report.counts[1].up_to_date, 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn skills_without_upstream_are_skipped() {
        let base = temp_dir("update-skip");
        let url = "https://example.com/owner/repo";
        registry(
            &base,
            &[("alpha", None), ("beta", Some("   ")), ("gamma", Some(url))],
            &[
                ("alpha", Some(REMOTE)),
                ("beta", Some(REMOTE)),
                ("gamma", Some(REMOTE)),
            ],
        );

        let mut asked: Vec<String> = Vec::new();
        let report = check_updates_with(&base, |url| {
            asked.push(url.to_string());
            Ok(REMOTE.to_string())
        });
        assert_eq!(asked, vec![url.to_string()], "没有上游的技能不查远端");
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

        let report = check_updates_with(&base, |_| panic!("没有可查的 url"));
        assert!(report.problem.is_none(), "{:?}", report.problem);
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unreadable_registry_is_a_problem_not_a_guess() {
        let base = temp_dir("update-broken");
        std::fs::write(base.join("lock.json"), "{}").unwrap();

        std::fs::write(base.join("sources.json"), "{ not json").unwrap();
        let report = check_updates_with(&base, |_| panic!("登记表读不出来时不查远端"));
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());
        let problem = report.problem.unwrap();
        assert!(problem.contains("sources.json"), "{problem}");
        assert!(problem.contains("解析失败"), "{problem}");

        std::fs::write(base.join("sources.json"), "[]").unwrap();
        let report = check_updates_with(&base, |_| panic!("同上"));
        assert!(report.problem.unwrap().contains("不是 JSON 对象"));

        std::fs::write(
            base.join("sources.json"),
            r#"{"alpha":{"upstream":{"url":"https://example.com/o/r"}}}"#,
        )
        .unwrap();
        std::fs::write(base.join("lock.json"), "{ not json").unwrap();
        let report = check_updates_with(&base, |_| panic!("lock.json 读不出来时不查远端"));
        let problem = report.problem.unwrap();
        assert!(problem.contains("lock.json"), "{problem}");
        assert!(report.checks.is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_registry_files_mean_nothing_to_check() {
        let base = temp_dir("update-missing");
        let report = check_updates_with(&base, |_| panic!("没有登记表就无从查询"));
        assert!(report.problem.is_none());
        assert!(report.checks.is_empty());
        assert!(report.counts.is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn short_hash_keeps_eight_characters() {
        assert_eq!(short_hash(REMOTE), &REMOTE[..SHORT_HASH]);
        assert_eq!(short_hash("abc"), "abc");
        assert_eq!(short_hash(""), "");
        let tag = "标签".repeat(6);
        assert_eq!(
            short_hash(&tag),
            "标签".repeat(4).as_str(),
            "按字符切：8 个字符是 24 字节，不会切在字符中间"
        );
        assert_eq!(short_hash(&tag).chars().count(), SHORT_HASH);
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

    #[test]
    fn check_updates_reads_real_remote_head() {
        let base = temp_dir("update-git");
        let repository = base.join("upstream");
        std::fs::create_dir_all(&repository).unwrap();
        git(&repository, &["init", "-q", "-b", "main"]);
        std::fs::write(
            repository.join("SKILL.md"),
            "---\nname: alpha\ndescription: 上游\n---\n",
        )
        .unwrap();
        git(&repository, &["add", "-A"]);
        git(&repository, &["commit", "-q", "-m", "fixture"]);
        let tip = head(&repository);

        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let url = repository.to_string_lossy().into_owned();
        let missing = base.join("missing").to_string_lossy().into_owned();
        registry(
            &root,
            &[
                ("alpha", Some(url.as_str())),
                ("beta", Some(url.as_str())),
                ("gamma", Some(missing.as_str())),
            ],
            &[
                ("alpha", Some(tip.as_str())),
                ("beta", Some(LOCAL)),
                ("gamma", Some(tip.as_str())),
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
        assert_eq!(alpha.remote_ref.as_deref(), Some(&tip[..SHORT_HASH]));

        let beta = find("beta");
        assert_eq!(beta.status, "update-available", "{}", beta.message);
        assert_eq!(beta.local_ref.as_deref(), Some(LOCAL));
        assert_eq!(beta.remote_ref.as_deref(), Some(&tip[..SHORT_HASH]));

        let gamma = find("gamma");
        assert_eq!(gamma.status, "unreachable", "{}", gamma.message);
        assert!(gamma.remote_ref.is_none());
        assert!(gamma.message.starts_with("查询失败："), "{}", gamma.message);

        assert_eq!(report.counts.len(), 2);
        assert_eq!(report.counts[0].url, url);
        assert_eq!(report.counts[0].total, 2, "同一仓库只查一次，结果共享");
        assert_eq!(report.counts[0].up_to_date, 1);
        assert_eq!(report.counts[0].update_available, 1);
        assert_eq!(report.counts[1].unreachable, 1);

        let _ = std::fs::remove_dir_all(&base);
    }
}

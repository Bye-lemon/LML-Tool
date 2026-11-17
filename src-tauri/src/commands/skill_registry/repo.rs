//! 仓库扫描：技能发现、frontmatter 解析、校验规则与内容指纹。
//!
//! 校验对齐 `scripts/verify.ps1`：missing-skill-file、no-frontmatter、missing-name、
//! name-mismatch、missing-description、invalid-name、duplicate-name、oversized、
//! missing-source、orphan-source、secret-pattern、lock-drift。

use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::{
    link, IssueInfo, LinkInfo, LockInfo, RegistryCounts, RegistrySnapshot, SkillInfo, SourceInfo,
    Target,
};

pub(crate) const CLASSES: [&str; 3] = ["own", "vendor", "local"];
const MAX_SKILL_BYTES: u64 = 10 * 1024 * 1024;
const MAX_DEPTH: usize = 32;

#[derive(Debug, Clone)]
pub(crate) struct SkillEntry {
    pub class: &'static str,
    pub name: String,
    pub path: PathBuf,
}

#[derive(Debug, Default, Clone)]
pub(crate) struct TreeStats {
    pub files: u32,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Frontmatter {
    pub name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
}

/// 按 own、vendor、local 顺序列出技能目录，每档内按名字升序。
pub(crate) fn discover(root: &Path) -> Vec<SkillEntry> {
    let mut entries = Vec::new();
    for class in CLASSES {
        let Ok(read) = std::fs::read_dir(root.join(class)) else {
            continue;
        };
        let mut names: Vec<String> = read
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        entries.extend(names.into_iter().map(|name| SkillEntry {
            class,
            path: root.join(class).join(&name),
            name,
        }));
    }
    entries
}

pub(crate) fn has_skill_file(entry: &SkillEntry) -> bool {
    entry.path.join("SKILL.md").is_file()
}

/// 目录下的全部普通文件（相对路径用正斜杠），按路径字典序。不跟随链接。
pub(crate) fn file_list(root: &Path) -> Vec<(String, PathBuf)> {
    let mut files = Vec::new();
    collect(root, root, &mut files, 0);
    files.sort_by(|left, right| left.0.cmp(&right.0));
    files
}

fn collect(root: &Path, dir: &Path, files: &mut Vec<(String, PathBuf)>, depth: usize) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() {
            collect(root, &path, files, depth + 1);
        } else if kind.is_file() {
            if let Ok(relative) = path.strip_prefix(root) {
                files.push((slash(relative), path));
            }
        }
    }
}

fn slash(path: &Path) -> String {
    path.components()
        .map(|component| component.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// sha256 口径：按相对路径字典序遍历，逐个 update(路径 + 0 + 内容 + 0)。
fn tree(files: &[(String, PathBuf)]) -> Result<TreeStats, String> {
    let mut hasher = Sha256::new();
    let mut bytes = 0u64;
    for (relative, path) in files {
        hasher.update(relative.as_bytes());
        hasher.update([0u8]);
        bytes += hash_file(path, &mut hasher)?;
        hasher.update([0u8]);
    }
    Ok(TreeStats {
        files: files.len() as u32,
        bytes,
        sha256: hex(&hasher.finalize()),
    })
}

fn hash_file(path: &Path, hasher: &mut Sha256) -> Result<u64, String> {
    let mut file = std::fs::File::open(path)
        .map_err(|error| format!("无法读取 {}：{error}", path.display()))?;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("无法读取 {}：{error}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
    Ok(total)
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[(byte >> 4) as usize] as char);
        out.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

pub(crate) fn parse_frontmatter(text: &str) -> Option<Frontmatter> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut fields: Vec<(String, String)> = Vec::new();
    let mut closed = false;
    // 只有当前一栏是已知键时，缩进行才算它的续行；否则未知键的列表项会被并进上一栏。
    let mut continuation = false;
    for line in lines {
        let line = line.trim_end();
        if line.trim() == "---" {
            closed = true;
            break;
        }
        if line.trim().is_empty() {
            continue;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some((_, value)) = fields.last_mut().filter(|_| continuation) {
                if !value.is_empty() {
                    value.push(' ');
                }
                value.push_str(line.trim());
            }
            continue;
        }
        continuation = false;
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim().to_ascii_lowercase();
        if !matches!(key.as_str(), "name" | "version" | "description") {
            continue;
        }
        let value = value.trim();
        let value = if matches!(value, "|" | ">" | "|-" | ">-" | "|+" | ">+") {
            ""
        } else {
            unquote(value)
        };
        fields.push((key, value.to_string()));
        continuation = true;
    }
    if !closed {
        return None;
    }
    let get = |key: &str| {
        fields
            .iter()
            .find(|(field, _)| field == key)
            .map(|(_, value)| value.trim().to_string())
            .filter(|value| !value.is_empty())
    };
    Some(Frontmatter {
        name: get("name"),
        version: get("version"),
        description: get("description"),
    })
}

fn unquote(value: &str) -> &str {
    for quote in ['"', '\''] {
        if value.len() >= 2 && value.starts_with(quote) && value.ends_with(quote) {
            return &value[1..value.len() - 1];
        }
    }
    value
}

pub(crate) fn snapshot(root: &Path, targets: &[Target]) -> RegistrySnapshot {
    let (sources, sources_problem) = read_json(&root.join("sources.json"));
    let (lock, lock_problem) = read_json(&root.join("lock.json"));
    let entries = discover(root);
    let mut counts = RegistryCounts {
        total: entries.len() as u32,
        own: 0,
        vendor: 0,
        local: 0,
        linked: 0,
        issues: 0,
        warnings: 0,
    };
    let mut skills = Vec::with_capacity(entries.len());
    let mut issues = Vec::new();
    // 登记表损坏时不能静默当成空表：先记一条仓库级问题，再按缺省继续扫描。
    for problem in [sources_problem, lock_problem].into_iter().flatten() {
        counts.issues += 1;
        issues.push(problem);
    }
    let mut seen: Vec<String> = Vec::new();

    for entry in &entries {
        let (mut info, mut own_issues) = scan(entry, &sources, &lock, &mut seen);
        info.links = targets
            .iter()
            .map(|target| {
                let destination = target.dir.join(&entry.name);
                let (state, current_path) = link::inspect(&destination, &entry.path);
                LinkInfo {
                    target: target.id.to_string(),
                    state,
                    current_path,
                }
            })
            .collect();
        if info
            .links
            .iter()
            .any(|info_link| info_link.state == link::LINKED)
        {
            counts.linked += 1;
        }
        info.issues = own_issues
            .iter()
            .filter(|issue| issue.severity == "error")
            .count() as u32;
        info.warnings = own_issues.len() as u32 - info.issues;
        counts.issues += info.issues;
        counts.warnings += info.warnings;
        match entry.class {
            "own" => counts.own += 1,
            "vendor" => counts.vendor += 1,
            _ => counts.local += 1,
        }
        issues.append(&mut own_issues);
        skills.push(info);
    }

    let mut orphans = source_names(&sources);
    orphans.sort();
    for name in orphans {
        if entries.iter().any(|entry| entry.name == name) {
            continue;
        }
        counts.issues += 1;
        issues.push(IssueInfo {
            skill: None,
            code: "orphan-source".into(),
            severity: "error".into(),
            message: format!("sources.json 有条目但无目录：{name}"),
        });
    }

    RegistrySnapshot {
        config: super::registry_config(root),
        counts,
        skills,
        issues,
    }
}

fn scan(
    entry: &SkillEntry,
    sources: &serde_json::Value,
    lock: &serde_json::Value,
    seen: &mut Vec<String>,
) -> (SkillInfo, Vec<IssueInfo>) {
    let mut issues = Vec::new();
    let files = file_list(&entry.path);
    let stats = tree(&files).unwrap_or_default();
    let mut description = None;
    let mut version = None;

    match std::fs::read_to_string(entry.path.join("SKILL.md")) {
        Err(_) => issues.push(issue(
            Some(&entry.name),
            "missing-skill-file",
            "error",
            "缺少 SKILL.md".to_string(),
        )),
        Ok(text) => match parse_frontmatter(&text) {
            None => issues.push(issue(
                Some(&entry.name),
                "no-frontmatter",
                "error",
                "SKILL.md 缺少 frontmatter".to_string(),
            )),
            Some(frontmatter) => {
                match frontmatter.name.as_deref() {
                    None => issues.push(issue(
                        Some(&entry.name),
                        "missing-name",
                        "error",
                        "frontmatter 无 name".to_string(),
                    )),
                    Some(name) if name != entry.name => issues.push(issue(
                        Some(&entry.name),
                        "name-mismatch",
                        "error",
                        format!("name 与目录不一致：{} -> {name}", entry.name),
                    )),
                    Some(_) => {}
                }
                if frontmatter.description.is_none() {
                    issues.push(issue(
                        Some(&entry.name),
                        "missing-description",
                        "error",
                        "frontmatter 无 description".to_string(),
                    ));
                }
                description = frontmatter.description;
                version = frontmatter.version;
            }
        },
    }

    if !valid_name(&entry.name) {
        issues.push(issue(
            Some(&entry.name),
            "invalid-name",
            "error",
            format!("目录名不合规：{}", entry.name),
        ));
    }
    if seen.iter().any(|name| name == &entry.name) {
        issues.push(issue(
            Some(&entry.name),
            "duplicate-name",
            "error",
            format!("重名：{}", entry.name),
        ));
    } else {
        seen.push(entry.name.clone());
    }
    if stats.bytes > MAX_SKILL_BYTES {
        issues.push(issue(
            Some(&entry.name),
            "oversized",
            "error",
            format!(
                "技能总大小超过 10 MB：{:.1} MB",
                stats.bytes as f64 / (1024.0 * 1024.0)
            ),
        ));
    }
    let source = source_info(sources, &entry.name);
    if source.is_none() {
        issues.push(issue(
            Some(&entry.name),
            "missing-source",
            "error",
            "sources.json 缺条目".to_string(),
        ));
    }
    if let Some(relative) = secret_hit(&files) {
        issues.push(issue(
            Some(&entry.name),
            "secret-pattern",
            "error",
            format!("疑似密钥：{relative}"),
        ));
    }

    let locked = lock_info(lock, &entry.name);
    let drift = locked.as_ref().is_some_and(|locked| {
        u64::from(locked.files) != u64::from(stats.files) || locked.bytes != stats.bytes
    });
    if drift {
        issues.push(issue(
            Some(&entry.name),
            "lock-drift",
            "warn",
            "files 或 bytes 与 lock.json 不一致".to_string(),
        ));
    }

    let info = SkillInfo {
        name: entry.name.clone(),
        class: entry.class.to_string(),
        path: entry.path.to_string_lossy().into_owned(),
        description,
        version,
        files: stats.files,
        bytes: stats.bytes,
        sha256: stats.sha256,
        locked,
        drift,
        source,
        links: Vec::new(),
        issues: 0,
        warnings: 0,
    };
    (info, issues)
}

fn issue(skill: Option<&str>, code: &str, severity: &str, message: String) -> IssueInfo {
    IssueInfo {
        skill: skill.map(str::to_string),
        code: code.to_string(),
        severity: severity.to_string(),
        message,
    }
}

fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|value| value.is_ascii_lowercase() || value.is_ascii_digit() || value == '-')
}

/// 读取登记表。文件不存在视为空表；读不出或解析失败返回一条仓库级问题。
fn read_json(path: &Path) -> (serde_json::Value, Option<IssueInfo>) {
    match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(value) => (value, None),
            Err(error) => (
                serde_json::Value::Null,
                Some(invalid_json(path, format!("解析失败：{error}"))),
            ),
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            (serde_json::Value::Null, None)
        }
        Err(error) => (
            serde_json::Value::Null,
            Some(invalid_json(path, format!("读取失败：{error}"))),
        ),
    }
}

fn invalid_json(path: &Path, detail: String) -> IssueInfo {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    issue(None, "invalid-json", "error", format!("{name} {detail}"))
}

fn source_names(sources: &serde_json::Value) -> Vec<String> {
    sources
        .as_object()
        .map(|object| object.keys().cloned().collect())
        .unwrap_or_default()
}

fn source_info(sources: &serde_json::Value, name: &str) -> Option<SourceInfo> {
    let entry = sources.get(name)?.as_object()?;
    let upstream = entry.get("upstream").and_then(|value| value.as_object());
    Some(SourceInfo {
        owner: text(entry.get("owner")),
        url: upstream.and_then(|value| text(value.get("url"))),
        path: upstream.and_then(|value| text(value.get("path"))),
        license: text(entry.get("license")),
        note: text(entry.get("note")),
    })
}

fn lock_info(lock: &serde_json::Value, name: &str) -> Option<LockInfo> {
    let entry = lock.get(name)?.as_object()?;
    Some(LockInfo {
        sha256: text(entry.get("skm_sha256")).unwrap_or_default(),
        files: number(entry.get("files")).min(u64::from(u32::MAX)) as u32,
        bytes: number(entry.get("bytes")),
        migrated_at: text(entry.get("migrated_at")),
        upstream_ref: text(entry.get("upstream_ref")),
    })
}

fn text(value: Option<&serde_json::Value>) -> Option<String> {
    value
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn number(value: Option<&serde_json::Value>) -> u64 {
    value.and_then(|value| value.as_u64()).unwrap_or(0)
}

fn secret_hit(files: &[(String, PathBuf)]) -> Option<String> {
    for (relative, path) in files {
        if !relative.to_ascii_lowercase().ends_with(".md") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(path) else {
            continue;
        };
        if has_secret(&text) {
            return Some(relative.clone());
        }
    }
    None
}

fn has_secret(text: &str) -> bool {
    prefixed_code(text, "sk-", 16)
        || prefixed_code(text, "ghp_", 20)
        || akia_code(text)
        || text.contains("BEGIN PRIVATE KEY")
        || text.contains("BEGIN RSA PRIVATE KEY")
        || text.contains("BEGIN EC PRIVATE KEY")
}

fn prefixed_code(text: &str, prefix: &str, minimum: usize) -> bool {
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < text.len() {
        let Some(offset) = text[index..].find(prefix) else {
            return false;
        };
        let start = index + offset + prefix.len();
        let mut end = start;
        while end < bytes.len() && bytes[end].is_ascii_alphanumeric() {
            end += 1;
        }
        if end - start >= minimum {
            return true;
        }
        index = start;
    }
    false
}

fn akia_code(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < text.len() {
        let Some(offset) = text[index..].find("AKIA") else {
            return false;
        };
        let start = index + offset + 4;
        if start + 16 <= bytes.len()
            && bytes[start..start + 16]
                .iter()
                .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
        {
            return true;
        }
        index = start;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::{temp_dir, Target};

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn skill(root: &Path, class: &str, name: &str, text: &str) {
        write(&root.join(class).join(name).join("SKILL.md"), text);
    }

    fn targets(base: &Path) -> Vec<Target> {
        vec![
            Target {
                id: "dsh",
                label: "DSH",
                dir: base.join("dsh"),
                available: true,
            },
            Target {
                id: "claude",
                label: "Claude Code",
                dir: base.join("claude"),
                available: true,
            },
            Target {
                id: "codex",
                label: "Codex",
                dir: base.join("codex"),
                available: true,
            },
        ]
    }

    fn sources(entries: &[(&str, &str)]) -> String {
        let mut object = serde_json::Map::new();
        for (name, class) in entries {
            object.insert(
                (*name).to_string(),
                serde_json::json!({
                    "owner": "registry",
                    "class": class,
                    "upstream": { "url": null, "path": null },
                    "license": "—"
                }),
            );
        }
        serde_json::to_string(&serde_json::Value::Object(object)).unwrap()
    }

    fn codes(snapshot: &RegistrySnapshot, name: &str) -> Vec<String> {
        snapshot
            .issues
            .iter()
            .filter(|issue| issue.skill.as_deref() == Some(name))
            .map(|issue| issue.code.clone())
            .collect()
    }

    #[test]
    fn frontmatter_parses_name_version_and_description() {
        let text =
            "---\nname: alpha\nversion: 1.2.3\ndescription: \"一句话说明\"\n---\n\n# alpha\n";
        let frontmatter = parse_frontmatter(text).unwrap();
        assert_eq!(frontmatter.name.as_deref(), Some("alpha"));
        assert_eq!(frontmatter.version.as_deref(), Some("1.2.3"));
        assert_eq!(frontmatter.description.as_deref(), Some("一句话说明"));
    }

    #[test]
    fn frontmatter_joins_block_scalar_lines() {
        let text = "---\nname: beta\ndescription: |\n  第一行\n  第二行\n---\n";
        let frontmatter = parse_frontmatter(text).unwrap();
        assert_eq!(frontmatter.description.as_deref(), Some("第一行 第二行"));
    }

    #[test]
    fn frontmatter_ignores_continuation_after_unknown_keys() {
        let text = "---\nname: agent-desktop\ntags: a, b\nrequirements:\n  - agent-desktop\ndescription: >\n  第一行\n  第二行\n---\n";
        let frontmatter = parse_frontmatter(text).unwrap();
        assert_eq!(frontmatter.name.as_deref(), Some("agent-desktop"));
        assert_eq!(frontmatter.description.as_deref(), Some("第一行 第二行"));
    }

    #[test]
    fn frontmatter_requires_both_markers() {
        assert!(parse_frontmatter("# alpha\n").is_none());
        assert!(parse_frontmatter("---\nname: alpha\n").is_none());
        assert!(parse_frontmatter("").is_none());
    }

    #[test]
    fn snapshot_reports_validation_issues() {
        let base = temp_dir("validate");
        let root = base.join("registry");
        skill(
            &root,
            "own",
            "good",
            "---\nname: good\ndescription: 说明\n---\n",
        );
        skill(&root, "vendor", "bare", "# bare\n");
        skill(&root, "vendor", "mismatch", "---\nname: other\n---\n");
        skill(
            &root,
            "vendor",
            "Bad_Name",
            "---\nname: Bad_Name\ndescription: 说明\n---\n",
        );
        std::fs::create_dir_all(root.join("local").join("empty")).unwrap();
        write(
            &root.join("sources.json"),
            &sources(&[
                ("good", "own"),
                ("bare", "vendor"),
                ("mismatch", "vendor"),
                ("Bad_Name", "vendor"),
                ("empty", "local"),
                ("orphan", "vendor"),
            ]),
        );

        let target_dirs = targets(&base);
        let snapshot = snapshot(&root, &target_dirs);

        assert!(codes(&snapshot, "good").is_empty());
        assert_eq!(codes(&snapshot, "bare"), vec!["no-frontmatter"]);
        assert!(codes(&snapshot, "mismatch").contains(&"name-mismatch".to_string()));
        assert!(codes(&snapshot, "mismatch").contains(&"missing-description".to_string()));
        assert!(codes(&snapshot, "Bad_Name").contains(&"invalid-name".to_string()));
        assert_eq!(codes(&snapshot, "empty"), vec!["missing-skill-file"]);
        assert!(snapshot
            .issues
            .iter()
            .any(|issue| issue.code == "orphan-source"
                && issue.skill.is_none()
                && issue.message.contains("orphan")));

        assert_eq!(snapshot.counts.total, 5);
        assert_eq!(snapshot.counts.own, 1);
        assert_eq!(snapshot.counts.vendor, 3);
        assert_eq!(snapshot.counts.local, 1);
        assert_eq!(
            snapshot.counts.issues,
            snapshot
                .issues
                .iter()
                .filter(|issue| issue.severity == "error")
                .count() as u32
        );
        assert_eq!(snapshot.counts.linked, 0);
        assert!(snapshot.skills.iter().all(|info| info
            .links
            .iter()
            .all(|info_link| info_link.state == "missing")));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn broken_registry_json_is_reported_not_swallowed() {
        let base = temp_dir("invalid-json");
        let root = base.join("registry");
        skill(
            &root,
            "own",
            "alpha",
            "---
name: alpha
description: 说明
---
",
        );
        write(&root.join("sources.json"), "{ not json");
        write(&root.join("lock.json"), r#"{"alpha": {"files": 1}}"#);

        let target_dirs = targets(&base);
        let broken = snapshot(&root, &target_dirs);
        let problem = broken
            .issues
            .iter()
            .find(|issue| issue.code == "invalid-json")
            .expect("损坏的 sources.json 必须有一条仓库级问题");
        assert!(problem.skill.is_none());
        assert_eq!(problem.severity, "error");
        assert!(
            problem.message.contains("sources.json"),
            "{}",
            problem.message
        );
        assert_eq!(
            broken.counts.issues,
            broken
                .issues
                .iter()
                .filter(|issue| issue.severity == "error")
                .count() as u32,
            "仓库级问题计入总数"
        );

        // 文件不存在视为空表，不产生问题。
        std::fs::remove_file(root.join("sources.json")).unwrap();
        std::fs::remove_file(root.join("lock.json")).unwrap();
        let clean = snapshot(&root, &target_dirs);
        assert!(!clean
            .issues
            .iter()
            .any(|issue| issue.code == "invalid-json"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn duplicate_names_across_classes_are_reported() {
        let base = temp_dir("duplicate");
        let root = base.join("registry");
        skill(
            &root,
            "own",
            "same",
            "---\nname: same\ndescription: 说明\n---\n",
        );
        skill(
            &root,
            "vendor",
            "same",
            "---\nname: same\ndescription: 说明\n---\n",
        );
        write(&root.join("sources.json"), &sources(&[("same", "own")]));

        let target_dirs = targets(&base);
        let snapshot = snapshot(&root, &target_dirs);
        assert_eq!(
            snapshot
                .issues
                .iter()
                .filter(|issue| issue.code == "duplicate-name")
                .count(),
            1
        );
        assert_eq!(codes(&snapshot, "same"), vec!["duplicate-name"]);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn lock_drift_compares_files_and_bytes_only() {
        let base = temp_dir("lock");
        let root = base.join("registry");
        let text = "---\nname: alpha\ndescription: 说明\n---\n正文\n";
        skill(&root, "own", "alpha", text);
        write(&root.join("sources.json"), &sources(&[("alpha", "own")]));
        let bytes = std::fs::metadata(root.join("own").join("alpha").join("SKILL.md"))
            .unwrap()
            .len();

        let write_lock = |files: u32, bytes: u64| {
            write(
                &root.join("lock.json"),
                &format!(
                    r#"{{"alpha": {{"class": "own", "skm_sha256": "{}", "files": {files}, "bytes": {bytes}, "migrated_at": "2026-11-16", "upstream_ref": null}}}}"#,
                    "0".repeat(64)
                ),
            );
        };

        write_lock(1, bytes);
        let target_dirs = targets(&base);
        let first = snapshot(&root, &target_dirs);
        let info = &first.skills[0];
        assert!(!info.drift, "skm_sha256 算法未知，不能参与比对");
        let locked = info.locked.as_ref().unwrap();
        assert_eq!(locked.sha256, "0".repeat(64));
        assert_eq!(locked.files, 1);
        assert_eq!(locked.migrated_at.as_deref(), Some("2026-11-16"));
        assert_eq!(info.sha256.len(), 64);
        assert_ne!(info.sha256, locked.sha256);

        write_lock(2, bytes);
        let second = snapshot(&root, &target_dirs);
        assert!(second.skills[0].drift);
        let drift = second
            .issues
            .iter()
            .find(|issue| issue.code == "lock-drift")
            .unwrap();
        assert_eq!(drift.severity, "warn");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn hash_is_order_independent() {
        let base = temp_dir("hash");
        let first = base.join("first");
        let second = base.join("second");
        write(&first.join("a.txt"), "aaa");
        write(&first.join("nested").join("b.txt"), "bbb");
        write(&second.join("nested").join("b.txt"), "bbb");
        write(&second.join("a.txt"), "aaa");

        let left = tree(&file_list(&first)).unwrap();
        let right = tree(&file_list(&second)).unwrap();
        assert_eq!(left.sha256, right.sha256);
        // 独立实现（PowerShell SHA256，同口径）算出的固定向量。
        assert_eq!(
            left.sha256,
            "07cdd68944ce99197e0d0ca0fb257ec8e1a8e0a57a353db85b086cf77dd2c66d"
        );
        assert_eq!(left.files, 2);
        assert_eq!(left.bytes, 6);

        write(&second.join("a.txt"), "aaaa");
        assert_ne!(left.sha256, tree(&file_list(&second)).unwrap().sha256);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn secret_patterns_match_verify_script() {
        assert!(has_secret("token sk-abcdefghijklmnop1234"));
        assert!(has_secret("ghp_abcdefghijklmnopqrstu"));
        assert!(has_secret("AKIAABCDEFGHIJKLMNOP"));
        assert!(has_secret("-----BEGIN RSA PRIVATE KEY-----"));
        assert!(has_secret("-----BEGIN EC PRIVATE KEY-----"));
        assert!(has_secret("-----BEGIN PRIVATE KEY-----"));
        assert!(!has_secret("sk-short"));
        assert!(!has_secret("ghp_short"));
        assert!(!has_secret("AKIA123"));
        assert!(!has_secret("普通说明文字"));
    }

    #[test]
    fn secrets_are_scanned_in_markdown_only() {
        let base = temp_dir("secret");
        let root = base.join("registry");
        skill(
            &root,
            "own",
            "leaky",
            "---\nname: leaky\ndescription: 说明\n---\nAKIAABCDEFGHIJKLMNOP\n",
        );
        skill(
            &root,
            "own",
            "quiet",
            "---\nname: quiet\ndescription: 说明\n---\n正文\n",
        );
        write(
            &root.join("own").join("quiet").join("notes.txt"),
            "AKIAABCDEFGHIJKLMNOP",
        );
        write(
            &root.join("sources.json"),
            &sources(&[("leaky", "own"), ("quiet", "own")]),
        );

        let target_dirs = targets(&base);
        let snapshot = snapshot(&root, &target_dirs);
        assert!(codes(&snapshot, "leaky").contains(&"secret-pattern".to_string()));
        assert!(!codes(&snapshot, "quiet").contains(&"secret-pattern".to_string()));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn oversized_skill_is_reported() {
        let base = temp_dir("oversized");
        let root = base.join("registry");
        skill(
            &root,
            "own",
            "big",
            "---\nname: big\ndescription: 说明\n---\n",
        );
        write(
            &root.join("own").join("big").join("payload.bin"),
            &"x".repeat(MAX_SKILL_BYTES as usize + 1),
        );
        write(&root.join("sources.json"), &sources(&[("big", "own")]));

        let target_dirs = targets(&base);
        let snapshot = snapshot(&root, &target_dirs);
        assert!(codes(&snapshot, "big").contains(&"oversized".to_string()));
        assert!(snapshot.skills[0].bytes > MAX_SKILL_BYTES);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn source_and_lock_fields_are_projected() {
        let base = temp_dir("projection");
        let root = base.join("registry");
        skill(
            &root,
            "vendor",
            "gamma",
            "---\nname: gamma\ndescription: 说明\n---\n",
        );
        write(
            &root.join("sources.json"),
            r#"{"gamma": {"owner": "registry", "class": "vendor", "upstream": {"url": "https://example.com/repo", "path": "skills/gamma"}, "license": "MIT", "note": "固定版本"}}"#,
        );
        write(
            &root.join("lock.json"),
            r#"{"gamma": {"class": "vendor", "skm_sha256": "abc", "files": 1, "bytes": 0, "migrated_at": "2026-11-16", "upstream_ref": "v1.0.0"}}"#,
        );

        let target_dirs = targets(&base);
        let snapshot = snapshot(&root, &target_dirs);
        let info = &snapshot.skills[0];
        assert_eq!(info.class, "vendor");
        assert_eq!(info.description.as_deref(), Some("说明"));
        let source = info.source.as_ref().unwrap();
        assert_eq!(source.owner.as_deref(), Some("registry"));
        assert_eq!(source.url.as_deref(), Some("https://example.com/repo"));
        assert_eq!(source.path.as_deref(), Some("skills/gamma"));
        assert_eq!(source.license.as_deref(), Some("MIT"));
        assert_eq!(source.note.as_deref(), Some("固定版本"));
        assert_eq!(
            info.locked.as_ref().unwrap().upstream_ref.as_deref(),
            Some("v1.0.0")
        );
        assert!(info.drift, "lock 的 bytes 与实测不一致");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[ignore = "需要本机真实仓库；cargo test -- --ignored --nocapture 查看结果"]
    fn snapshot_real_registry() {
        let root = PathBuf::from(super::super::DEFAULT_ROOT);
        if !root.is_dir() {
            eprintln!("跳过：{} 不存在", root.display());
            return;
        }
        let home = dirs::home_dir().unwrap_or_default();
        let target_dirs = vec![
            Target {
                id: "dsh",
                label: "DSH",
                dir: home.join(".ai4se").join("skills"),
                available: true,
            },
            Target {
                id: "claude",
                label: "Claude Code",
                dir: home.join(".claude").join("skills"),
                available: true,
            },
            Target {
                id: "codex",
                label: "Codex",
                dir: home.join(".codex").join("skills"),
                available: true,
            },
        ];
        let snapshot = snapshot(&root, &target_dirs);
        let counts = &snapshot.counts;
        eprintln!(
            "root={} total={} own={} vendor={} local={} linked={} issues={}",
            root.display(),
            counts.total,
            counts.own,
            counts.vendor,
            counts.local,
            counts.linked,
            counts.issues
        );
        for issue in &snapshot.issues {
            eprintln!("  [{}] {} {}", issue.code, issue.severity, issue.message);
        }
        assert_eq!(counts.total, 47, "REGISTRY.md 记录 47 条技能");
        assert_eq!(counts.own, 3);
        assert_eq!(counts.vendor, 44);
        assert_eq!(counts.local, 0);
        assert_eq!(counts.linked, 47, "47 条技能各自至少一个目标为 linked");
    }
}

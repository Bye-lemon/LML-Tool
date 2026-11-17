//! 从其他 Harness 的技能目录导入技能到仓库 `local/`。
//!
//! 候选是目标技能目录下一层里含 `SKILL.md` 的子目录；扫描只读，不改任何文件。
//! 导入把源目录复制到 `local/<name>`，再在 `sources.json` 登记一条溯源。
//! 复制走同卷暂存目录再改名；任何一步失败都删掉已复制的目录并逐条报告。
//!
//! 四类源一律拒绝：名字不合规、缺 `SKILL.md`、目录联接（内容属于其他工具）、
//! 位于技能仓库内（复制只会得到一份分叉副本）。frontmatter 缺 `name` 时按目录名登记。

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::repo::{self, SkillEntry};
use super::Target;

/// 一条导入候选。可导入要求四件事同时成立：条目是目标技能目录下的目录、
/// 含 `SKILL.md`、名字不在仓库任何档、名字匹配 `^[a-z0-9][a-z0-9-]*$`。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCandidate {
    pub harness_id: String,
    pub harness_label: String,
    pub skills_dir: String,
    pub name: String,
    pub path: String,
    pub has_skill_file: bool,
    pub is_link: bool,
    pub link_target: Option<String>,
    pub files: u32,
    pub bytes: u64,
    pub frontmatter_name: Option<String>,
    pub description: Option<String>,
    pub name_valid: bool,
    pub duplicate_in_registry: bool,
    pub duplicate_class: Option<String>,
    pub eligible: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub harness_id: String,
    pub names: Vec<String>,
    pub dry_run: bool,
}

/// `action`：import（成功或复制失败）、invalid-name、missing-source、link-source、
/// source-in-root、duplicate-name、destination-exists、bad-frontmatter、name-mismatch、
/// missing-description。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAction {
    pub name: String,
    pub ok: bool,
    pub action: String,
    pub message: String,
}

/// 计数口径：`conflicts` 只含 `action` 为 duplicate-name / destination-exists 的条目，
/// 其余 `ok == false` 一律计入 `failed`。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub dry_run: bool,
    pub actions: Vec<ImportAction>,
    pub imported: u32,
    pub conflicts: u32,
    pub failed: u32,
}

/// 一处阻止导入的原因。`code` 进 `ImportAction.action`，`message` 进候选的 `reason`。
struct Blocked {
    code: &'static str,
    message: String,
}

fn blocked(code: &'static str, message: impl Into<String>) -> Option<Blocked> {
    Some(Blocked {
        code,
        message: message.into(),
    })
}

struct Frontmatter {
    name: Option<String>,
    description: Option<String>,
    blocked: Option<Blocked>,
}

/// 读 `<dir>/SKILL.md` 的 frontmatter。`name` 缺失时按目录名处理，因此只拦三件事：
/// 读不出或没有 frontmatter、name 与目录不一致、缺 description。
fn frontmatter(dir: &Path, name: &str) -> Frontmatter {
    let text = match std::fs::read_to_string(dir.join("SKILL.md")) {
        Ok(text) => text,
        Err(error) => {
            return Frontmatter {
                name: None,
                description: None,
                blocked: blocked("bad-frontmatter", format!("无法读取 SKILL.md：{error}")),
            }
        }
    };
    let Some(parsed) = repo::parse_frontmatter(&text) else {
        return Frontmatter {
            name: None,
            description: None,
            blocked: blocked("bad-frontmatter", "SKILL.md 缺 frontmatter"),
        };
    };
    let problem = match parsed.name.as_deref() {
        Some(found) if !found.eq_ignore_ascii_case(name) => blocked(
            "name-mismatch",
            format!("frontmatter name 与目录不一致：{name} -> {found}"),
        ),
        _ if parsed.description.is_none() => {
            blocked("missing-description", "SKILL.md frontmatter 缺 description")
        }
        _ => None,
    };
    Frontmatter {
        name: parsed.name,
        description: parsed.description,
        blocked: problem,
    }
}

/// 一个源目录的全部判断。扫描与导入共用，预演与执行因此不会给出不同结论。
struct Probe {
    has_skill_file: bool,
    is_link: bool,
    link_target: Option<String>,
    files: u32,
    bytes: u64,
    frontmatter_name: Option<String>,
    description: Option<String>,
    duplicate_class: Option<&'static str>,
    blocked: Option<Blocked>,
}

fn probe(root: &Path, existing: &[SkillEntry], target: &Target, name: &str) -> Probe {
    let source = target.dir.join(name);
    let link = std::fs::symlink_metadata(&source).is_ok_and(|meta| meta.file_type().is_symlink());
    let link_target = link
        .then(|| std::fs::read_link(&source).ok())
        .flatten()
        .map(|path| path.to_string_lossy().into_owned());
    let has_skill_file = source.join("SKILL.md").is_file();
    let paths = if has_skill_file {
        repo::file_list(&source)
    } else {
        Vec::new()
    };
    let bytes = paths
        .iter()
        .filter_map(|(_, path)| std::fs::metadata(path).ok())
        .map(|meta| meta.len())
        .sum();
    let raw = frontmatter(&source, name);
    let duplicate = existing
        .iter()
        .find(|entry| entry.name.eq_ignore_ascii_case(name));
    let taken = std::fs::symlink_metadata(root.join("local").join(name)).is_ok();

    let reason = if !valid_name(name) {
        blocked("invalid-name", format!("目录名不合规：{name}"))
    } else if !has_skill_file {
        blocked("missing-source", "源目录缺少 SKILL.md")
    } else if link {
        blocked(
            "link-source",
            match &link_target {
                Some(target) => format!("源是目录联接，指向 {target}；导入会复制其他工具的内容"),
                None => "源是目录联接；导入会复制其他工具的内容".to_string(),
            },
        )
    } else if inside_root(root, &source) {
        blocked(
            "source-in-root",
            format!("源目录位于技能仓库内（{}），拒绝自引用", root.display()),
        )
    } else if let Some(entry) = duplicate {
        blocked(
            "duplicate-name",
            format!("仓库已存在同名技能：{}（{}）", entry.name, entry.class),
        )
    } else if taken {
        blocked("destination-exists", format!("local/{name} 已存在，未覆盖"))
    } else {
        raw.blocked
    };

    Probe {
        has_skill_file,
        is_link: link,
        link_target,
        files: paths.len() as u32,
        bytes,
        frontmatter_name: raw.name,
        description: raw.description,
        duplicate_class: duplicate.map(|entry| entry.class),
        blocked: reason,
    }
}

pub(crate) fn import_candidates(root: &Path, targets: &[Target]) -> Vec<ImportCandidate> {
    let existing = repo::discover(root);
    let mut candidates = Vec::new();
    for target in targets {
        let Ok(read) = std::fs::read_dir(&target.dir) else {
            continue;
        };
        let mut names: Vec<String> = read
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        for name in names {
            let source = target.dir.join(&name);
            // 目录联接也算：is_dir 跟随重解析点，链接目录其实体在别处。
            if !source.is_dir() || !source.join("SKILL.md").is_file() {
                continue;
            }
            let probe = probe(root, &existing, target, &name);
            candidates.push(ImportCandidate {
                harness_id: target.id.to_string(),
                harness_label: target.label.to_string(),
                skills_dir: target.dir.to_string_lossy().into_owned(),
                name_valid: valid_name(&name),
                name,
                path: source.to_string_lossy().into_owned(),
                has_skill_file: probe.has_skill_file,
                is_link: probe.is_link,
                link_target: probe.link_target,
                files: probe.files,
                bytes: probe.bytes,
                frontmatter_name: probe.frontmatter_name,
                description: probe.description,
                duplicate_in_registry: probe.duplicate_class.is_some(),
                duplicate_class: probe.duplicate_class.map(str::to_string),
                eligible: probe.blocked.is_none(),
                reason: probe.blocked.map(|blocked| blocked.message),
            });
        }
    }
    candidates
}

pub(crate) fn import_skill(
    root: &Path,
    targets: &[Target],
    request: &ImportRequest,
) -> Result<ImportReport, String> {
    let id = request.harness_id.trim();
    let target = targets
        .iter()
        .find(|target| target.id == id)
        .ok_or_else(|| format!("未知分发目标：{id}"))?;
    if !root.is_dir() {
        return Err(format!("技能仓库不存在：{}", root.display()));
    }
    let existing = repo::discover(root);
    let mut actions = Vec::new();
    for name in requested(&request.names) {
        actions.push(import_one(root, target, &existing, &name, request.dry_run));
    }
    Ok(summarize(request.dry_run, actions))
}

fn import_one(
    root: &Path,
    target: &Target,
    existing: &[SkillEntry],
    name: &str,
    dry_run: bool,
) -> ImportAction {
    let probe = probe(root, existing, target, name);
    if let Some(problem) = probe.blocked {
        return action(name, false, problem.code, problem.message);
    }
    let destination = root.join("local").join(name);
    if dry_run {
        return action(
            name,
            true,
            "import",
            format!(
                "将复制 {} 个文件到 local/{name} 并登记 sources.json",
                probe.files
            ),
        );
    }
    if let Err(error) = copy_into(&target.dir.join(name), &destination) {
        return action(name, false, "import", error);
    }
    // 副本再读一遍：源里的 SKILL.md 若是链接，复制阶段会漏掉它，只有这里能发现。
    if let Some(problem) = frontmatter(&destination, name).blocked {
        let _ = std::fs::remove_dir_all(&destination);
        return action(
            name,
            false,
            problem.code,
            format!("{}；已删除已复制的 local/{name}", problem.message),
        );
    }
    match register(root, name, target) {
        Ok(()) => {
            let files = probe.files;
            let message = match probe.frontmatter_name {
                Some(_) => format!("已导入 local/{name}（{files} 个文件）"),
                None => format!(
                    "已导入 local/{name}（{files} 个文件；frontmatter 无 name，按目录名登记）"
                ),
            };
            action(name, true, "import", message)
        }
        Err(error) => {
            let _ = std::fs::remove_dir_all(&destination);
            action(
                name,
                false,
                "import",
                format!("{error}；已删除已复制的 local/{name}"),
            )
        }
    }
}

/// 先在 `local` 下写同卷暂存目录，整目录改名到位；失败清掉暂存目录，目标位置不留半成品。
fn copy_into(source: &Path, destination: &Path) -> Result<(), String> {
    let files = repo::file_list(source);
    if files.is_empty() {
        return Err("源目录没有可复制的文件".to_string());
    }
    let parent = destination
        .parent()
        .ok_or_else(|| "导入目标没有父目录".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| format!("无法创建 local 目录：{error}"))?;
    let name = destination
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let staging = parent.join(format!(
        ".lml-import-{name}-{:032x}",
        rand::random::<u128>()
    ));

    let outcome = (|| -> Result<(), String> {
        for (relative, path) in &files {
            let staged = staging.join(Path::new(relative));
            if let Some(dir) = staged.parent() {
                std::fs::create_dir_all(dir)
                    .map_err(|error| format!("无法创建目录 {relative}：{error}"))?;
            }
            std::fs::copy(path, &staged)
                .map_err(|error| format!("复制 {relative} 失败：{error}"))?;
        }
        if !staging.join("SKILL.md").is_file() {
            return Err("复制后缺少 SKILL.md".to_string());
        }
        std::fs::rename(&staging, destination).map_err(|error| format!("无法移动到位：{error}"))
    })();
    if outcome.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    outcome
}

/// 在 `sources.json` 增加一条登记，用原子写覆盖；解析不出对象时不动文件。
fn register(root: &Path, name: &str, target: &Target) -> Result<(), String> {
    let path = root.join("sources.json");
    let mut value = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .filter(|value| value.is_object())
            .ok_or_else(|| "sources.json 内容不是 JSON 对象，未改动".to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            serde_json::Value::Object(serde_json::Map::new())
        }
        Err(error) => return Err(format!("无法读取 sources.json：{error}")),
    };
    let entries = value
        .as_object_mut()
        .ok_or_else(|| "sources.json 内容不是 JSON 对象，未改动".to_string())?;
    entries.insert(
        name.to_string(),
        json!({
            "owner": "registry",
            "class": "local",
            "upstream": { "url": null, "path": null },
            "note": format!("从 {} 导入", target.label),
            "license": "—",
        }),
    );
    let mut text = serde_json::to_string_pretty(&value)
        .map_err(|error| format!("无法序列化 sources.json：{error}"))?;
    text.push('\n');
    crate::atomic_file::write(&path, text.as_bytes())
}

fn summarize(dry_run: bool, actions: Vec<ImportAction>) -> ImportReport {
    let mut report = ImportReport {
        dry_run,
        actions,
        imported: 0,
        conflicts: 0,
        failed: 0,
    };
    for action in &report.actions {
        match action.action.as_str() {
            "duplicate-name" | "destination-exists" => report.conflicts += 1,
            "import" if action.ok => report.imported += 1,
            _ if !action.ok => report.failed += 1,
            _ => {}
        }
    }
    report
}

fn action(name: &str, ok: bool, code: &str, message: String) -> ImportAction {
    ImportAction {
        name: name.to_string(),
        ok,
        action: code.to_string(),
        message,
    }
}

/// names 去空白、去重，保持请求顺序。
fn requested(names: &[String]) -> Vec<String> {
    let mut unique: Vec<String> = Vec::new();
    for name in names {
        let name = name.trim();
        if name.is_empty()
            || unique
                .iter()
                .any(|chosen| chosen.eq_ignore_ascii_case(name))
        {
            continue;
        }
        unique.push(name.to_string());
    }
    unique
}

/// 与 `repo::valid_name` 同口径：小写字母或数字开头，其余为小写字母、数字或连字符。
fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|value| value.is_ascii_lowercase() || value.is_ascii_digit() || value == '-')
}

/// `path` 是否落在技能仓库内（大小写不敏感，能解析就解析）。仓库内的目录属于 registry 自己。
fn inside_root(root: &Path, path: &Path) -> bool {
    fn flat(path: &Path) -> String {
        let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let text = resolved.to_string_lossy().into_owned();
        let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
        text.trim_end_matches(['\\', '/']).to_lowercase()
    }
    let root = flat(root);
    let path = flat(path);
    path == root || path.starts_with(&(root + "\\"))
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::temp_dir;

    fn skill(dir: &Path, text: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), text).unwrap();
    }

    fn front(name: &str) -> String {
        format!("---\nname: {name}\ndescription: 说明\n---\n\n正文\n")
    }

    fn target(base: &Path, id: &'static str, label: &'static str) -> Target {
        Target {
            id: id.to_string(),
            label: label.to_string(),
            dir: base.join(id),
            available: true,
        }
    }

    fn request(harness: &str, names: &[&str], dry_run: bool) -> ImportRequest {
        ImportRequest {
            harness_id: harness.to_string(),
            names: names.iter().map(|name| (*name).to_string()).collect(),
            dry_run,
        }
    }

    #[test]
    fn candidates_need_skill_file_and_keep_each_harness() {
        let base = temp_dir("import-candidates");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let claude = target(&base, "claude", "Claude Code");
        let codex = target(&base, "codex", "Codex");
        skill(&claude.dir.join("alpha"), &front("alpha"));
        skill(
            &claude.dir.join("gamma"),
            "---\ndescription: 无 name\n---\n",
        );
        skill(&claude.dir.join("mismatch"), &front("other"));
        std::fs::create_dir_all(claude.dir.join("bare")).unwrap();
        std::fs::write(claude.dir.join("loose.md"), "x").unwrap();
        skill(&codex.dir.join("alpha"), &front("alpha"));

        let candidates = import_candidates(&root, &[claude, codex]);
        let listed: Vec<(&str, &str)> = candidates
            .iter()
            .map(|entry| (entry.harness_id.as_str(), entry.name.as_str()))
            .collect();
        assert_eq!(
            listed,
            vec![
                ("claude", "alpha"),
                ("claude", "gamma"),
                ("claude", "mismatch"),
                ("codex", "alpha")
            ],
            "含 SKILL.md 的目录才是候选；同名在不同 Harness 各占一条并标出 harnessId"
        );
        assert!(candidates.iter().all(|entry| entry.has_skill_file));
        assert!(candidates.iter().all(|entry| !entry.skills_dir.is_empty()));

        let find = |harness: &str, name: &str| {
            candidates
                .iter()
                .find(|entry| entry.harness_id == harness && entry.name == name)
                .unwrap()
        };
        let alpha = find("claude", "alpha");
        assert!(alpha.eligible);
        assert_eq!(alpha.reason, None);
        assert_eq!(alpha.frontmatter_name.as_deref(), Some("alpha"));
        assert_eq!(alpha.description.as_deref(), Some("说明"));
        assert!(alpha.files >= 1 && alpha.bytes > 0);
        assert_eq!(alpha.duplicate_class, None);

        let gamma = find("claude", "gamma");
        assert!(gamma.eligible, "缺 name 时按目录名处理，不阻止导入");
        assert_eq!(gamma.frontmatter_name, None);

        let mismatch = find("claude", "mismatch");
        assert!(!mismatch.eligible);
        assert!(mismatch.reason.as_deref().unwrap().contains("不一致"));

        assert_eq!(find("codex", "alpha").harness_label, "Codex");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn names_already_in_registry_are_conflicts() {
        let base = temp_dir("import-duplicate");
        let root = base.join("registry");
        skill(&root.join("vendor").join("beta"), &front("beta"));
        let claude = target(&base, "claude", "Claude Code");
        skill(&claude.dir.join("beta"), &front("beta"));

        let candidates = import_candidates(&root, std::slice::from_ref(&claude));
        assert_eq!(candidates.len(), 1);
        assert!(candidates[0].duplicate_in_registry);
        assert_eq!(candidates[0].duplicate_class.as_deref(), Some("vendor"));
        assert!(!candidates[0].eligible);
        assert!(candidates[0].reason.as_deref().unwrap().contains("beta"));

        let report = import_skill(&root, &[claude], &request("claude", &["beta"], false)).unwrap();
        assert_eq!(
            (report.imported, report.conflicts, report.failed),
            (0, 1, 0)
        );
        assert_eq!(report.actions[0].action, "duplicate-name");
        assert!(!root.join("local").join("beta").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_copies_files_and_registers_source() {
        let base = temp_dir("import-success");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let claude = target(&base, "claude", "Claude Code");
        let source = claude.dir.join("alpha");
        skill(&source, &front("alpha"));
        std::fs::create_dir_all(source.join("scripts")).unwrap();
        std::fs::write(source.join("scripts").join("run.md"), "步骤\n").unwrap();

        let report = import_skill(&root, &[claude], &request("claude", &["alpha"], false)).unwrap();
        assert_eq!(
            (report.imported, report.conflicts, report.failed),
            (1, 0, 0)
        );
        assert_eq!(report.actions[0].action, "import");
        assert!(report.actions[0].ok);
        assert!(
            report.actions[0].message.contains("2 个文件"),
            "{}",
            report.actions[0].message
        );

        let copied = root.join("local").join("alpha");
        assert!(copied.join("SKILL.md").is_file());
        assert_eq!(
            std::fs::read_to_string(copied.join("scripts").join("run.md")).unwrap(),
            "步骤\n",
            "子目录一并复制"
        );
        assert_eq!(
            std::fs::read_dir(root.join("local")).unwrap().count(),
            1,
            "提交后不留暂存目录"
        );

        let text = std::fs::read_to_string(root.join("sources.json")).unwrap();
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        let entry = &value["alpha"];
        assert_eq!(entry["owner"], "registry");
        assert_eq!(entry["class"], "local");
        assert!(entry["upstream"]["url"].is_null());
        assert!(entry["upstream"]["path"].is_null());
        assert_eq!(entry["license"], "—");
        assert!(
            entry["note"].as_str().unwrap().contains("Claude Code"),
            "note 记来源 Harness"
        );
        assert!(text.ends_with("}\n"), "结尾换行与既有文件一致");

        let snapshot = repo::snapshot(&root, &[]);
        assert_eq!(snapshot.counts.total, 1);
        assert_eq!(snapshot.counts.local, 1);
        assert!(snapshot.issues.is_empty(), "{:?}", snapshot.issues);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_failure_removes_copied_directory() {
        let base = temp_dir("import-rollback");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("sources.json"), "{ not json").unwrap();
        let claude = target(&base, "claude", "Claude Code");
        skill(&claude.dir.join("alpha"), &front("alpha"));

        let report = import_skill(&root, &[claude], &request("claude", &["alpha"], false)).unwrap();
        assert_eq!(
            (report.imported, report.conflicts, report.failed),
            (0, 0, 1)
        );
        assert_eq!(report.actions[0].action, "import");
        assert!(!report.actions[0].ok);
        assert!(
            report.actions[0].message.contains("sources.json"),
            "失败原因必须点明是登记表：{}",
            report.actions[0].message
        );
        assert!(
            report.actions[0]
                .message
                .contains("已删除已复制的 local/alpha"),
            "{}",
            report.actions[0].message
        );
        assert!(
            !root.join("local").join("alpha").exists(),
            "复制已发生，失败后必须回滚"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("sources.json")).unwrap(),
            "{ not json",
            "损坏的登记表不被覆盖"
        );
        assert_eq!(
            std::fs::read_dir(root.join("local")).unwrap().count(),
            0,
            "不留暂存目录"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn source_inside_registry_is_rejected() {
        let base = temp_dir("import-inside");
        let root = base.join("registry");
        skill(&root.join("tools").join("alpha"), &front("alpha"));
        let inside = Target {
            id: "claude".to_string(),
            label: "Claude Code".to_string(),
            dir: root.join("tools"),
            available: true,
        };

        let candidates = import_candidates(&root, std::slice::from_ref(&inside));
        assert_eq!(candidates.len(), 1);
        assert!(!candidates[0].eligible);
        assert!(candidates[0].reason.as_deref().unwrap().contains("仓库内"));

        let report = import_skill(&root, &[inside], &request("claude", &["alpha"], false)).unwrap();
        assert_eq!(report.actions[0].action, "source-in-root");
        assert_eq!(report.failed, 1);
        assert!(!root.join("local").join("alpha").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn dry_run_previews_without_writing() {
        let base = temp_dir("import-dry");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let claude = target(&base, "claude", "Claude Code");
        skill(&claude.dir.join("alpha"), &front("alpha"));

        let report = import_skill(&root, &[claude], &request("claude", &["alpha"], true)).unwrap();
        assert!(report.dry_run);
        assert_eq!((report.imported, report.failed), (1, 0));
        assert_eq!(report.actions[0].action, "import");
        assert!(report.actions[0].message.starts_with("将"));
        assert!(!root.join("local").join("alpha").exists());
        assert!(!root.join("sources.json").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn link_source_is_rejected() {
        let base = temp_dir("import-link");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let elsewhere = base.join("elsewhere").join("alpha");
        skill(&elsewhere, &front("alpha"));
        let claude = target(&base, "claude", "Claude Code");
        std::fs::create_dir_all(&claude.dir).unwrap();
        if std::os::windows::fs::symlink_dir(&elsewhere, claude.dir.join("alpha")).is_err() {
            eprintln!("跳过：当前账户不能创建目录符号链接");
            let _ = std::fs::remove_dir_all(&base);
            return;
        }

        let candidates = import_candidates(&root, std::slice::from_ref(&claude));
        assert_eq!(candidates.len(), 1);
        assert!(candidates[0].is_link);
        assert!(!candidates[0].eligible);
        assert!(candidates[0].link_target.is_some());

        let report = import_skill(&root, &[claude], &request("claude", &["alpha"], false)).unwrap();
        assert_eq!(report.actions[0].action, "link-source");
        assert!(elsewhere.join("SKILL.md").is_file(), "源不被改动");
        assert!(!root.join("local").join("alpha").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[ignore = "需要本机五台 Harness 与真实仓库；cargo test -- --ignored --nocapture 查看结果"]
    fn real_machine_candidates() {
        let root = std::path::PathBuf::from(super::super::DEFAULT_ROOT);
        if !root.is_dir() {
            eprintln!("跳过：{} 不存在", root.display());
            return;
        }
        let home = dirs::home_dir().unwrap_or_default();
        let targets = vec![
            Target {
                id: "ai4se".to_string(),
                label: "AI4SE".to_string(),
                dir: home.join(".ai4se").join("skills"),
                available: true,
            },
            Target {
                id: "codex".to_string(),
                label: "Codex".to_string(),
                dir: home.join(".codex").join("skills"),
                available: true,
            },
            Target {
                id: "claude".to_string(),
                label: "Claude Code".to_string(),
                dir: home.join(".claude").join("skills"),
                available: true,
            },
            Target {
                id: "workbuddy".to_string(),
                label: "WorkBuddy".to_string(),
                dir: home.join(".workbuddy").join("skills"),
                available: true,
            },
            Target {
                id: "opencode".to_string(),
                label: "OpenCode".to_string(),
                dir: home.join(".config").join("opencode").join("skills"),
                available: true,
            },
        ];

        let candidates = import_candidates(&root, &targets);
        for target in &targets {
            let own: Vec<&ImportCandidate> = candidates
                .iter()
                .filter(|entry| entry.harness_id == target.id)
                .collect();
            let eligible = own.iter().filter(|entry| entry.eligible).count();
            eprintln!("{}：候选 {}，可导入 {eligible}", target.id, own.len());
        }
        let mut eligible: Vec<&ImportCandidate> =
            candidates.iter().filter(|entry| entry.eligible).collect();
        eligible.sort_by(|left, right| left.name.cmp(&right.name));
        for candidate in &eligible {
            eprintln!(
                "可导入	{}	{}	{} 个文件	{} 字节",
                candidate.harness_id, candidate.name, candidate.files, candidate.bytes
            );
        }
        for candidate in candidates.iter().filter(|entry| !entry.eligible) {
            eprintln!(
                "跳过	{}	{}	{}",
                candidate.harness_id,
                candidate.name,
                candidate.reason.as_deref().unwrap_or("")
            );
        }
        eprintln!(
            "合计：候选 {}，可导入 {}，跳过 {}",
            candidates.len(),
            eligible.len(),
            candidates.len() - eligible.len()
        );

        // 预演不写任何文件：用它确认真实路径上报告的分条结果。
        for target in &targets {
            let names: Vec<String> = eligible
                .iter()
                .filter(|entry| entry.harness_id == target.id)
                .map(|entry| entry.name.clone())
                .collect();
            if names.is_empty() {
                continue;
            }
            let request = ImportRequest {
                harness_id: target.id.to_string(),
                names,
                dry_run: true,
            };
            let report = import_skill(&root, &targets, &request).unwrap();
            eprintln!(
                "预演 {}：imported={} conflicts={} failed={}",
                target.id, report.imported, report.conflicts, report.failed
            );
            for action in report.actions.iter().filter(|action| !action.ok) {
                eprintln!("  未通过	{}	{}", action.action, action.message);
            }
            assert!(
                report.conflicts == 0 && report.failed == 0,
                "可导入候选的预演不应有冲突"
            );
        }
        assert!(!candidates.is_empty());
    }

    #[test]
    fn unknown_harness_is_an_error() {
        let base = temp_dir("import-unknown");
        let root = base.join("registry");
        std::fs::create_dir_all(&root).unwrap();
        let claude = target(&base, "claude", "Claude Code");
        let error =
            import_skill(&root, &[claude], &request("nope", &["alpha"], false)).unwrap_err();
        assert_eq!(error, "未知分发目标：nope");
        let _ = std::fs::remove_dir_all(&base);
    }
}

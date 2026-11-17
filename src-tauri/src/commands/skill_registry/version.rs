//! 记录 lock.json 基线：按当前内容重算 files/bytes 写回，不动 skm_sha256。
//!
//! 基线只回答一件事：技能目录此刻有多少文件、多少字节。skm_sha256 的算法未核实，
//! 既不算也不写；upstream_ref 属于溯源信息，同样原样保留。条目其余字段一并保留——
//! 就地改那三个键，没经手的字段就不会丢。整份 lock.json 只在末尾原子写一次。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::repo;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineRequest {
    pub names: Vec<String>,
}

/// before_* 是 lock.json 里原来的记录，after_* 是本次实测值；条目失败时
/// after_* 为 0，表示没有写回。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineAction {
    pub name: String,
    pub ok: bool,
    pub message: String,
    pub before_files: u32,
    pub before_bytes: u64,
    pub after_files: u32,
    pub after_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineReport {
    pub actions: Vec<BaselineAction>,
    pub recorded: u32,
    pub failed: u32,
}

/// 一批技能重记基线。
///
/// 每条单独判定：名字不合规、目录不在 own/vendor/local 任何一档、lock.json 没有
/// 对应条目，都只让这一条失败，其余照常记录。全部失败时不碰 lock.json——
/// 不写一份没有内容的登记表。
pub(crate) fn record_baseline(
    root: &Path,
    req: &BaselineRequest,
) -> Result<BaselineReport, String> {
    let path = root.join("lock.json");
    let mut lock = read_lock(&path)?;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let mut actions = Vec::new();
    for name in requested(&req.names) {
        actions.push(record_one(root, &mut lock, &name, &today));
    }
    let report = summarize(actions);
    if report.recorded > 0 {
        write_lock(&path, &lock)?;
    }
    Ok(report)
}

fn record_one(
    root: &Path,
    lock: &mut Map<String, Value>,
    name: &str,
    today: &str,
) -> BaselineAction {
    if !valid_name(name) {
        return failure(name, format!("技能名不合规：{name}"), 0, 0);
    }
    let Some(dir) = class_dir(root, name) else {
        return failure(
            name,
            format!("技能目录不在 own、vendor、local 任何一档：{name}"),
            0,
            0,
        );
    };
    let (before_files, before_bytes) = match lock.get(name) {
        None => return failure(name, "lock.json 无条目".to_string(), 0, 0),
        Some(value) => match value.as_object() {
            None => {
                return failure(name, "lock.json 条目不是 JSON 对象".to_string(), 0, 0);
            }
            Some(entry) => (
                number(entry.get("files")).min(u64::from(u32::MAX)) as u32,
                number(entry.get("bytes")),
            ),
        },
    };
    let paths = repo::file_list(&dir);
    let bytes = match total_bytes(&paths) {
        Ok(bytes) => bytes,
        Err(error) => return failure(name, error, before_files, before_bytes),
    };
    let files = paths.len() as u32;
    let Some(entry) = lock.get_mut(name).and_then(|value| value.as_object_mut()) else {
        return failure(
            name,
            "lock.json 条目不是 JSON 对象".to_string(),
            before_files,
            before_bytes,
        );
    };
    entry.insert("files".into(), json!(files));
    entry.insert("bytes".into(), json!(bytes));
    entry.insert("migrated_at".into(), json!(today));
    BaselineAction {
        name: name.to_string(),
        ok: true,
        message: drift_message(before_files, before_bytes, files, bytes),
        before_files,
        before_bytes,
        after_files: files,
        after_bytes: bytes,
    }
}

/// 技能目录：own、vendor、local 里第一档存在的那个。
fn class_dir(root: &Path, name: &str) -> Option<PathBuf> {
    repo::CLASSES
        .iter()
        .map(|class| root.join(class).join(name))
        .find(|path| path.is_dir())
}

/// 与 repo::tree 同口径：目录下每个普通文件的字节数之和。
fn total_bytes(paths: &[(String, PathBuf)]) -> Result<u64, String> {
    let mut bytes = 0u64;
    for (relative, path) in paths {
        let meta =
            std::fs::metadata(path).map_err(|error| format!("无法统计 {relative}：{error}"))?;
        bytes += meta.len();
    }
    Ok(bytes)
}

fn drift_message(before_files: u32, before_bytes: u64, files: u32, bytes: u64) -> String {
    if u64::from(before_files) == u64::from(files) && before_bytes == bytes {
        format!("已记录基线：{files} 个文件 / {bytes} 字节，与原有记录一致")
    } else {
        format!(
            "已更新基线：{before_files} 个文件 / {before_bytes} 字节 → {files} 个文件 / {bytes} 字节"
        )
    }
}

fn failure(name: &str, message: String, before_files: u32, before_bytes: u64) -> BaselineAction {
    BaselineAction {
        name: name.to_string(),
        ok: false,
        message,
        before_files,
        before_bytes,
        after_files: 0,
        after_bytes: 0,
    }
}

fn summarize(actions: Vec<BaselineAction>) -> BaselineReport {
    let mut report = BaselineReport {
        actions,
        recorded: 0,
        failed: 0,
    };
    for action in &report.actions {
        if action.ok {
            report.recorded += 1;
        } else {
            report.failed += 1;
        }
    }
    report
}

/// 读 lock.json。文件缺失按空对象；读不出、解析失败或不是对象都返回错误——
/// 覆盖一份读不懂的登记表，等于销毁它记录的 skm_sha256 与 upstream_ref。
fn read_lock(path: &Path) -> Result<Map<String, Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(format!("无法读取 lock.json：{error}")),
    };
    let value: Value =
        serde_json::from_str(&text).map_err(|error| format!("lock.json 解析失败：{error}"))?;
    match value {
        Value::Object(object) => Ok(object),
        _ => Err("lock.json 内容不是 JSON 对象".to_string()),
    }
}

fn write_lock(path: &Path, lock: &Map<String, Value>) -> Result<(), String> {
    let mut text = serde_json::to_string_pretty(lock)
        .map_err(|error| format!("无法序列化 lock.json：{error}"))?;
    text.push('\n');
    crate::atomic_file::write(path, text.as_bytes())
}

/// names 去空白、去重，保持请求顺序。
fn requested(names: &[String]) -> Vec<String> {
    let mut unique: Vec<String> = Vec::new();
    for name in names {
        let name = name.trim();
        if name.is_empty() || unique.iter().any(|chosen| chosen == name) {
            continue;
        }
        unique.push(name.to_string());
    }
    unique
}

/// 与 repo::valid_name 同口径：小写字母或数字开头，其余为小写字母、数字或连字符。
fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|value| value.is_ascii_lowercase() || value.is_ascii_digit() || value == '-')
}

fn number(value: Option<&Value>) -> u64 {
    value.and_then(Value::as_u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::temp_dir;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn skill(dir: &Path, name: &str) {
        write(
            &dir.join("SKILL.md"),
            &format!("---\nname: {name}\ndescription: 说明\n---\n\n正文\n"),
        );
    }

    fn request(names: &[&str]) -> BaselineRequest {
        BaselineRequest {
            names: names.iter().map(|name| (*name).to_string()).collect(),
        }
    }

    fn size(path: &Path) -> u64 {
        std::fs::metadata(path).unwrap().len()
    }

    fn lock_text(root: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(root.join("lock.json")).unwrap()).unwrap()
    }

    #[test]
    fn record_recomputes_files_and_bytes_and_keeps_identity_fields() {
        let base = temp_dir("baseline-drift");
        let root = base.join("registry");
        let dir = root.join("vendor").join("alpha");
        skill(&dir, "alpha");
        write(&dir.join("scripts").join("run.md"), "步骤\n");
        let expected = size(&dir.join("SKILL.md")) + size(&dir.join("scripts").join("run.md"));
        let sha = "a".repeat(64);
        write(
            &root.join("lock.json"),
            &format!(
                r#"{{"alpha": {{"class": "vendor", "skm_sha256": "{sha}", "files": 9, "bytes": 1, "migrated_at": "2026-01-01", "upstream_ref": "v1.2.0"}}}}"#
            ),
        );

        let report = record_baseline(&root, &request(&["alpha"])).unwrap();
        assert_eq!((report.recorded, report.failed), (1, 0));
        let action = &report.actions[0];
        assert!(action.ok, "{}", action.message);
        assert_eq!(
            (action.before_files, action.before_bytes),
            (9, 1),
            "before 取 lock.json 原有的记录"
        );
        assert_eq!((action.after_files, action.after_bytes), (2, expected));

        let lock = lock_text(&root);
        assert_eq!(lock["alpha"]["class"], "vendor");
        assert_eq!(lock["alpha"]["skm_sha256"], sha, "算法未核实，原值不许改");
        assert_eq!(lock["alpha"]["upstream_ref"], "v1.2.0");
        assert_eq!(lock["alpha"]["files"], 2);
        assert_eq!(lock["alpha"]["bytes"], expected);
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        assert_eq!(lock["alpha"]["migrated_at"], today);

        // 记录之后不再有 lock-drift：这是这个函数存在的唯一理由。
        let snapshot = repo::snapshot(&root, &[]);
        assert!(!snapshot.skills[0].drift);
        assert!(!snapshot
            .issues
            .iter()
            .any(|issue| issue.code == "lock-drift"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_lock_entry_fails_and_leaves_lock_untouched() {
        let base = temp_dir("baseline-no-entry");
        let root = base.join("registry");
        skill(&root.join("own").join("beta"), "beta");

        // lock.json 不存在：按空表处理，条目缺失，全部失败时连文件都不建。
        let report = record_baseline(&root, &request(&["beta"])).unwrap();
        assert_eq!((report.recorded, report.failed), (0, 1));
        assert!(!report.actions[0].ok);
        assert!(
            report.actions[0].message.contains("lock.json"),
            "{}",
            report.actions[0].message
        );
        assert!(!root.join("lock.json").exists(), "全部失败时不写 lock.json");

        // lock.json 存在但没有该名字：原样保留，一字节不动。
        let original = r#"{"other": {"class": "own", "skm_sha256": "x", "files": 1, "bytes": 2}}"#;
        write(&root.join("lock.json"), original);
        let report = record_baseline(&root, &request(&["beta"])).unwrap();
        assert_eq!((report.recorded, report.failed), (0, 1));
        assert_eq!(
            std::fs::read_to_string(root.join("lock.json")).unwrap(),
            original,
            "没有记录任何条目时不许重写登记表"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_skill_directory_fails() {
        let base = temp_dir("baseline-no-dir");
        let root = base.join("registry");
        std::fs::create_dir_all(root.join("own")).unwrap();
        let original = format!(
            r#"{{"gamma": {{"class": "vendor", "skm_sha256": "{}", "files": 3, "bytes": 40, "migrated_at": "2026-01-01", "upstream_ref": null}}}}"#,
            "b".repeat(64)
        );
        write(&root.join("lock.json"), &original);

        let report = record_baseline(&root, &request(&["gamma"])).unwrap();
        assert_eq!((report.recorded, report.failed), (0, 1));
        assert!(!report.actions[0].ok);
        assert!(
            report.actions[0].message.contains("技能目录")
                && report.actions[0].message.contains("gamma"),
            "{}",
            report.actions[0].message
        );
        assert_eq!(
            std::fs::read_to_string(root.join("lock.json")).unwrap(),
            original,
            "目录缺失的条目不写回"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn partial_success_counts_each_name() {
        let base = temp_dir("baseline-partial");
        let root = base.join("registry");
        skill(&root.join("own").join("alpha"), "alpha");
        skill(&root.join("local").join("beta"), "beta");
        write(
            &root.join("lock.json"),
            r#"{
                "alpha": {"class": "own", "skm_sha256": "a", "files": 9, "bytes": 1, "migrated_at": "2026-01-01", "upstream_ref": "v1"},
                "beta": {"class": "local", "skm_sha256": "b", "files": 9, "bytes": 1, "migrated_at": "2026-01-01", "upstream_ref": null},
                "gamma": {"class": "vendor", "skm_sha256": "c", "files": 3, "bytes": 40, "migrated_at": "2026-01-01", "upstream_ref": null}
            }"#,
        );

        let names = ["alpha", "beta", "gamma", "alpha"];
        let report = record_baseline(&root, &request(&names)).unwrap();
        assert_eq!(report.actions.len(), 3, "重复名字只记一条");
        let ok: Vec<(&str, bool)> = report
            .actions
            .iter()
            .map(|action| (action.name.as_str(), action.ok))
            .collect();
        assert_eq!(
            ok,
            vec![("alpha", true), ("beta", true), ("gamma", false)],
            "部分成功：目录缺失的 gamma 不影响前两条"
        );
        assert_eq!((report.recorded, report.failed), (2, 1));

        let lock = lock_text(&root);
        assert_eq!(lock["alpha"]["files"], 1, "own/alpha 已重算");
        assert_eq!(lock["beta"]["files"], 1, "local/beta 已重算");
        assert_eq!(lock["beta"]["class"], "local");
        assert_eq!(lock["gamma"]["files"], 3, "失败的条目原样保留");
        assert_eq!(lock["gamma"]["migrated_at"], "2026-01-01");

        let _ = std::fs::remove_dir_all(&base);
    }
}

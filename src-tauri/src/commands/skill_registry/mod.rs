//! 本机 Skill 仓库（lml-skills-registry）的配置、快照校验、目录联接分发与导出。
//!
//! 根目录解析顺序：`~/.lml-tool/skill-registry.json` 的 `root`（`crate::paths::config_dir`）
//! → 环境变量 `LML_SKILLS_REGISTRY` → `D:\PlayGround\lml-skills-registry`。
//! 分发目标是 `commands::harness_registry` 的五个内置 Harness，目录取各自的 `skillsDir`。

mod export;
mod import;
mod link;
mod repo;
mod update;
mod upstream;
mod version;

pub use import::{ImportCandidate, ImportReport, ImportRequest};

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};
use crate::commands::harness_registry;

const DEFAULT_ROOT: &str = r"D:\PlayGround\lml-skills-registry";
const CONFIG_FILE: &str = "skill-registry.json";
const ENV_ROOT: &str = "LML_SKILLS_REGISTRY";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryConfig {
    pub root: String,
    pub root_exists: bool,
    pub targets: Vec<TargetInfo>,
    /// Harness 覆盖文件损坏并被备份时的提示；正常为 null。
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetInfo {
    pub id: String,
    pub label: String,
    pub path: String,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySnapshot {
    pub config: RegistryConfig,
    pub counts: RegistryCounts,
    pub skills: Vec<SkillInfo>,
    pub issues: Vec<IssueInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryCounts {
    pub total: u32,
    pub own: u32,
    pub vendor: u32,
    pub local: u32,
    pub linked: u32,
    pub issues: u32,
    pub warnings: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub name: String,
    pub class: String,
    pub path: String,
    pub description: Option<String>,
    pub version: Option<String>,
    pub files: u32,
    pub bytes: u64,
    pub sha256: String,
    pub locked: Option<LockInfo>,
    pub drift: bool,
    pub source: Option<SourceInfo>,
    pub links: Vec<LinkInfo>,
    /// error 级问题数；warn 级另计于 `warnings`。
    pub issues: u32,
    pub warnings: u32,
}

/// `sha256` 是 lock.json 里记录的 `skm_sha256`，只作展示；其算法未核实，
/// 不参与比对。本次计算值只在 `SkillInfo.sha256`。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    pub sha256: String,
    pub files: u32,
    pub bytes: u64,
    pub migrated_at: Option<String>,
    pub upstream_ref: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub owner: Option<String>,
    pub url: Option<String>,
    pub path: Option<String>,
    pub license: Option<String>,
    pub note: Option<String>,
}

/// `state`：linked | missing | wrong | conflict | dangling。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkInfo {
    pub target: String,
    pub state: String,
    pub current_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueInfo {
    pub skill: Option<String>,
    pub code: String,
    pub severity: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetRootRequest {
    pub root: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRequest {
    pub names: Option<Vec<String>>,
    pub targets: Vec<String>,
    pub dry_run: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneRequest {
    pub targets: Vec<String>,
    pub dry_run: bool,
}

/// 计数口径：`conflicts` 只含 `action == "conflict"` 的条目，其余 `ok == false`
/// 一律计入 `failed`（例如建链失败、源缺失）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkReport {
    pub dry_run: bool,
    pub actions: Vec<LinkAction>,
    pub created: u32,
    pub repointed: u32,
    pub skipped: u32,
    pub conflicts: u32,
    pub failed: u32,
    pub removed: u32,
}

/// `action`：create | repoint | skip | conflict | remove | missing-source。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkAction {
    pub skill: String,
    pub target: String,
    pub action: String,
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub names: Vec<String>,
    pub destination: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub bytes: u64,
    pub count: u32,
}

/// 一个分发目标。`id` 是 harness 标识，`label` 是展示名，`dir` 是技能目录，
/// 技能按名字挂在它下面。`dir` 与 `available` 都取自 harness_registry：目录不存在时
/// 目标仍列出，只是 `available` 为 false，不参与分发与剪枝。
#[derive(Debug, Clone)]
pub(crate) struct Target {
    pub id: String,
    pub label: String,
    pub dir: PathBuf,
    pub available: bool,
}

/// 注册表条目 → 分发目标。
fn to_targets(entries: Vec<harness_registry::SkillsEntry>) -> Vec<Target> {
    entries
        .into_iter()
        .map(|entry| Target {
            id: entry.id,
            label: entry.label,
            dir: PathBuf::from(entry.skills_dir),
            available: entry.skills_exists,
        })
        .collect()
}

/// 分发只按目录走，不看覆盖文件是否损坏；`home` 只用于解析默认目录。
fn targets_at(store: &Path, home: &Path) -> Vec<Target> {
    to_targets(harness_registry::skills_entries_at(store, home))
}

/// 与 `targets_at` 同源，额外带回 harnesses.json 损坏被备份时的提示，供配置读取使用。
fn targets_at_with_warning(store: &Path, home: &Path) -> (Vec<Target>, Option<String>) {
    let (entries, warning) = harness_registry::skills_targets_at(store, home);
    (to_targets(entries), warning)
}

pub(crate) fn targets() -> Vec<Target> {
    let home = dirs::home_dir().unwrap_or_default();
    targets_at(&harness_registry::override_path(), &home)
}

pub(crate) fn targets_with_warning() -> (Vec<Target>, Option<String>) {
    let home = dirs::home_dir().unwrap_or_default();
    targets_at_with_warning(&harness_registry::override_path(), &home)
}

fn override_path() -> PathBuf {
    crate::paths::config_dir().join(CONFIG_FILE)
}

/// 读取配置覆盖。文件缺失、损坏或 root 为空都退到下一层。
fn read_override(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let root = value.get("root")?.as_str()?.trim();
    (!root.is_empty()).then(|| root.to_string())
}

fn resolve_root_with(explicit: Option<&str>, config: &Path, env: Option<&str>) -> PathBuf {
    let candidate = explicit
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| read_override(config))
        .or_else(|| {
            env.map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
        });
    candidate
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_ROOT))
}

fn resolve_root() -> PathBuf {
    let env = std::env::var(ENV_ROOT).ok();
    resolve_root_with(None, &override_path(), env.as_deref())
}

/// None 或空串表示清除覆盖，回到「环境变量 → 默认」。
fn write_override(path: &Path, root: Option<&str>) -> Result<(), String> {
    let root = root.map(str::trim).filter(|value| !value.is_empty());
    match root {
        Some(root) => {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|error| format!("无法创建配置目录：{error}"))?;
            }
            let text = serde_json::to_string_pretty(&json!({ "root": root }))
                .map_err(|error| error.to_string())?;
            crate::atomic_file::write(path, text.as_bytes())
        }
        None => match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("清除根目录配置失败：{error}")),
        },
    }
}

pub(crate) fn registry_config(root: &Path) -> RegistryConfig {
    let (targets, warning) = targets_with_warning();
    config_for(root, targets, warning)
}

/// `exists` 与 `Target.available` 同义：目标的技能目录当前是否可用。
fn config_for(root: &Path, targets: Vec<Target>, warning: Option<String>) -> RegistryConfig {
    RegistryConfig {
        root: root.to_string_lossy().into_owned(),
        root_exists: root.is_dir(),
        targets: targets
            .into_iter()
            .map(|target| TargetInfo {
                id: target.id,
                label: target.label,
                path: target.dir.to_string_lossy().into_owned(),
                exists: target.available,
            })
            .collect(),
        warning,
    }
}

#[tauri::command]
pub async fn skill_registry_config() -> Result<RegistryConfig, String> {
    crate::blocking::run(|| Ok(registry_config(&resolve_root()))).await?
}

#[tauri::command]
pub async fn skill_registry_set_root(req: SetRootRequest) -> Result<RegistryConfig, String> {
    crate::blocking::run(move || {
        let path = override_path();
        let outcome = write_override(&path, req.root.as_deref());
        let config = registry_config(&resolve_root());
        match &outcome {
            Ok(()) => audit_command_ok(
                "skill_registry_set_root",
                json!({ "root": config.root, "rootExists": config.root_exists }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_set_root",
                json!({ "requested": req.root }),
                error,
            ),
        }
        outcome.map(|()| config)
    })
    .await?
}

#[tauri::command]
pub async fn skill_registry_snapshot(root: Option<String>) -> Result<RegistrySnapshot, String> {
    crate::blocking::run(move || {
        let env = std::env::var(ENV_ROOT).ok();
        let path = resolve_root_with(root.as_deref(), &override_path(), env.as_deref());
        Ok(repo::snapshot(&path, &targets()))
    })
    .await?
}

#[tauri::command]
pub async fn skill_registry_link(req: LinkRequest) -> Result<LinkReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = link::link(&root, &targets(), &req);
        audit_links(
            "skill_registry_link",
            &root,
            req.dry_run,
            &req.targets,
            req.names.as_deref().unwrap_or_default(),
            &outcome,
        );
        outcome
    })
    .await?
}

#[tauri::command]
pub async fn skill_registry_unlink(req: LinkRequest) -> Result<LinkReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = link::unlink(&root, &targets(), &req);
        audit_links(
            "skill_registry_unlink",
            &root,
            req.dry_run,
            &req.targets,
            req.names.as_deref().unwrap_or_default(),
            &outcome,
        );
        outcome
    })
    .await?
}

#[tauri::command]
pub async fn skill_registry_prune(req: PruneRequest) -> Result<LinkReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = link::prune(&root, &targets(), &req);
        audit_links(
            "skill_registry_prune",
            &root,
            req.dry_run,
            &req.targets,
            &[],
            &outcome,
        );
        outcome
    })
    .await?
}

#[tauri::command]
pub async fn skill_registry_export(req: ExportRequest) -> Result<ExportResult, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = export::export(&root, &req);
        match &outcome {
            Ok(result) => audit_command_ok(
                "skill_registry_export",
                json!({
                    "root": root.to_string_lossy(),
                    "destination": result.path,
                    "bytes": result.bytes,
                    "count": result.count,
                }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_export",
                json!({
                    "root": root.to_string_lossy(),
                    "destination": req.destination,
                    "names": req.names,
                }),
                error,
            ),
        }
        outcome
    })
    .await?
}

/// 只读扫描：五台 Harness 技能目录下的导入候选。仓库缺根目录时仍返回候选，
/// 因为候选只依赖各 Harness 的目录；导入阶段才要求仓库存在。
#[tauri::command]
pub async fn skill_registry_import_candidates() -> Result<Vec<ImportCandidate>, String> {
    crate::blocking::run(|| Ok(import::import_candidates(&resolve_root(), &targets()))).await?
}

#[tauri::command]
pub async fn skill_registry_import(req: ImportRequest) -> Result<ImportReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = import::import_skill(&root, &targets(), &req);
        match &outcome {
            Ok(report) => audit_command_ok(
                "skill_registry_import",
                json!({
                    "root": root.to_string_lossy(),
                    "harnessId": &req.harness_id,
                    "names": &req.names,
                    "dryRun": req.dry_run,
                    "imported": report.imported,
                    "conflicts": report.conflicts,
                    "failed": report.failed,
                }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_import",
                json!({
                    "root": root.to_string_lossy(),
                    "harnessId": &req.harness_id,
                    "names": &req.names,
                    "dryRun": req.dry_run,
                }),
                error,
            ),
        }
        outcome
    })
    .await?
}

fn audit_links(
    kind: &str,
    root: &Path,
    dry_run: bool,
    targets: &[String],
    names: &[String],
    outcome: &Result<LinkReport, String>,
) {
    let mut context = json!({
        "root": root.to_string_lossy(),
        "dryRun": dry_run,
        "targets": targets,
        "names": names,
    });
    match outcome {
        Ok(report) => {
            if let Some(object) = context.as_object_mut() {
                object.insert("created".into(), json!(report.created));
                object.insert("repointed".into(), json!(report.repointed));
                object.insert("skipped".into(), json!(report.skipped));
                object.insert("conflicts".into(), json!(report.conflicts));
                object.insert("failed".into(), json!(report.failed));
                object.insert("removed".into(), json!(report.removed));
            }
            audit_command_ok(kind, context);
        }
        Err(error) => audit_command_err(kind, context, error),
    }
}

#[cfg(test)]
pub(crate) fn temp_dir(tag: &str) -> PathBuf {
    let unique = format!(
        "lml-skill-registry-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or_default()
    );
    let path = std::env::temp_dir().join(unique);
    std::fs::create_dir_all(&path).unwrap();
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_prefers_explicit_then_config_then_env_then_default() {
        let base = temp_dir("resolve");
        let config = base.join("skill-registry.json");
        std::fs::write(&config, r#"{ "root": "C:\\from-config" }"#).unwrap();

        assert_eq!(
            resolve_root_with(Some(r"D:\explicit"), &config, Some(r"C:\env")),
            PathBuf::from(r"D:\explicit")
        );
        assert_eq!(
            resolve_root_with(Some("   "), &config, Some(r"C:\env")),
            PathBuf::from(r"C:\from-config")
        );

        std::fs::write(&config, r#"{ "root": "" }"#).unwrap();
        assert_eq!(
            resolve_root_with(None, &config, Some(r"C:\env")),
            PathBuf::from(r"C:\env")
        );

        let broken = base.join("broken.json");
        std::fs::write(&broken, "{ not json").unwrap();
        assert_eq!(
            resolve_root_with(None, &broken, None),
            PathBuf::from(DEFAULT_ROOT)
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn override_round_trip_sets_and_clears() {
        let base = temp_dir("override");
        let config = base.join("nested").join(CONFIG_FILE);

        write_override(&config, Some(r"D:\PlayGround\lml-skills-registry")).unwrap();
        assert_eq!(
            read_override(&config),
            Some(r"D:\PlayGround\lml-skills-registry".to_string())
        );

        write_override(&config, Some("   ")).unwrap();
        assert!(!config.exists());
        assert_eq!(read_override(&config), None);

        write_override(&config, None).unwrap();

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_request_and_report_use_camel_case_wire_names() {
        let request: ImportRequest = serde_json::from_str(
            r#"{ "harnessId": "claude", "names": ["alpha"], "dryRun": true }"#,
        )
        .unwrap();
        assert_eq!(request.harness_id, "claude");
        assert_eq!(request.names, vec!["alpha".to_string()]);
        assert!(request.dry_run);

        let report = ImportReport {
            dry_run: false,
            actions: vec![super::import::ImportAction {
                name: "alpha".to_string(),
                ok: true,
                action: "import".to_string(),
                message: "已导入".to_string(),
            }],
            imported: 1,
            conflicts: 0,
            failed: 0,
        };
        let value = serde_json::to_value(&report).unwrap();
        assert_eq!(value["dryRun"].as_bool(), Some(false));
        assert_eq!(value["imported"], 1);
        assert_eq!(value["actions"][0]["name"], "alpha");
        assert_eq!(value["actions"][0]["action"], "import");
    }

    #[test]
    fn config_reports_five_targets() {
        let base = temp_dir("config");
        let config = registry_config(&base);
        assert_eq!(config.root, base.to_string_lossy());
        assert!(config.root_exists);
        let ids: Vec<&str> = config
            .targets
            .iter()
            .map(|target| target.id.as_str())
            .collect();
        assert_eq!(
            ids,
            vec!["ai4se", "codex", "claude", "workbuddy", "opencode"]
        );
        for target in &config.targets {
            assert!(!target.path.is_empty() && !target.label.is_empty());
            assert_eq!(
                target.exists,
                Path::new(&target.path).is_dir(),
                "exists 与技能目录实际是否存在一致：{}",
                target.path
            );
        }

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn targets_follow_registry_order_and_override() {
        let base = temp_dir("targets");
        let home = base.join("home");
        let store = base.join("harnesses.json");
        std::fs::write(
            &store,
            r#"{ "version": 1, "overrides": { "codex": { "skillsDir": "D:\\codex-skills" } } }"#,
        )
        .unwrap();

        let targets = targets_at(&store, &home);
        let ids: Vec<&str> = targets.iter().map(|target| target.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["ai4se", "codex", "claude", "workbuddy", "opencode"]
        );
        assert_eq!(
            targets[1].dir,
            PathBuf::from(r"D:\codex-skills"),
            "覆盖的 skillsDir 生效"
        );
        assert_eq!(targets[0].dir, home.join(r".ai4se").join("skills"));
        assert_eq!(
            targets[4].dir,
            home.join(r".config").join("opencode").join("skills"),
            "opencode 的默认目录不是 ~/.opencode"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_skills_dir_marks_target_unavailable() {
        let base = temp_dir("unavailable");
        let home = base.join("home");
        let store = base.join("harnesses.json");
        std::fs::create_dir_all(home.join(r".workbuddy").join("skills")).unwrap();

        let targets = targets_at(&store, &home);
        let available: Vec<(&str, bool)> = targets
            .iter()
            .map(|target| (target.id.as_str(), target.available))
            .collect();
        assert_eq!(
            available,
            vec![
                ("ai4se", false),
                ("codex", false),
                ("claude", false),
                ("workbuddy", true),
                ("opencode", false),
            ],
            "缺目录的目标仍列出，只标为不可用"
        );
        assert!(!home.join(".ai4se").exists(), "判可用性不建目录");

        let config = config_for(&base, targets, None);
        let exists: Vec<bool> = config.targets.iter().map(|target| target.exists).collect();
        assert_eq!(
            exists,
            vec![false, false, false, true, false],
            "exists 透传 available"
        );
        let value = serde_json::to_value(&config).unwrap();
        assert_eq!(value["targets"][3]["id"], "workbuddy");
        assert_eq!(value["targets"][3]["exists"], true);
        assert!(value["targets"][3]["path"].is_string());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn config_carries_harness_store_warning() {
        let base = temp_dir("config-warning");
        let home = base.join("home");
        let store = base.join("harnesses.json");
        std::fs::write(&store, "{ not json").unwrap();

        let (targets, warning) = targets_at_with_warning(&store, &home);
        let config = config_for(&base, targets, warning);

        assert!(config
            .warning
            .as_deref()
            .is_some_and(|text| text.contains(".bak-")));
        assert_eq!(
            config.targets[1].path,
            home.join(r".codex\skills").to_string_lossy().into_owned(),
            "覆盖文件损坏时配置里的目标回落到默认目录"
        );
        let value = serde_json::to_value(&config).unwrap();
        assert!(
            value["warning"].is_string(),
            "warning 以 camelCase 键序列化"
        );

        let _ = std::fs::remove_dir_all(&base);
    }
}

/// 按契约从 GitHub 添加上游 Skill 到 `vendor/<name>`。
#[tauri::command]
pub async fn skill_registry_add_upstream(
    req: upstream::AddUpstreamRequest,
) -> Result<upstream::AddUpstreamReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = upstream::add_upstream(&root, &req);
        match &outcome {
            Ok(report) => audit_command_ok(
                "skill_registry_add_upstream",
                json!({
                    "root": root.to_string_lossy(),
                    "url": &req.url,
                    "path": &req.path,
                    "name": &report.name,
                    "upstreamRef": &report.upstream_ref,
                }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_add_upstream",
                json!({ "root": root.to_string_lossy(), "url": &req.url, "path": &req.path }),
                error,
            ),
        }
        outcome
    })
    .await?
}

/// 记录 lock.json 基线：按当前内容重算 files/bytes，不动 skm_sha256。
#[tauri::command]
pub async fn skill_registry_record_baseline(
    req: version::BaselineRequest,
) -> Result<version::BaselineReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = version::record_baseline(&root, &req);
        match &outcome {
            Ok(report) => audit_command_ok(
                "skill_registry_record_baseline",
                json!({ "root": root.to_string_lossy(), "names": &req.names, "recorded": report.recorded }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_record_baseline",
                json!({ "root": root.to_string_lossy(), "names": &req.names }),
                error,
            ),
        }
        outcome
    })
    .await?
}

/// 从任意本地目录导入 Skill 到 `local/<name>`。
#[tauri::command]
pub async fn skill_registry_import_path(
    req: import::ImportPathRequest,
) -> Result<import::ImportReport, String> {
    crate::blocking::run(move || {
        let root = resolve_root();
        let outcome = import::import_from_path(&root, &req);
        match &outcome {
            Ok(report) => audit_command_ok(
                "skill_registry_import_path",
                json!({
                    "root": root.to_string_lossy(),
                    "source": &req.source,
                    "dryRun": req.dry_run,
                    "imported": report.imported,
                    "conflicts": report.conflicts,
                    "failed": report.failed,
                }),
            ),
            Err(error) => audit_command_err(
                "skill_registry_import_path",
                json!({ "root": root.to_string_lossy(), "source": &req.source, "dryRun": req.dry_run }),
                error,
            ),
        }
        outcome
    })
    .await?
}

/// 对比 lock.json 的 upstream_ref 与上游最新提交，列出可更新的技能。
#[tauri::command]
pub async fn skill_registry_check_updates() -> Result<update::UpdateReport, String> {
    crate::blocking::run(|| {
        let root = resolve_root();
        let report = update::check_updates(&root);
        audit_command_ok(
            "skill_registry_check_updates",
            json!({
                "root": root.to_string_lossy(),
                "checked": report.checks.len(),
                "problem": &report.problem,
            }),
        );
        Ok(report)
    })
    .await?
}

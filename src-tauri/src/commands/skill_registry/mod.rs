//! 本机 Skill 仓库（lml-skills-registry）的配置、快照校验、目录联接分发与导出。
//!
//! 根目录解析顺序：`~/.lml-tool/skill-registry.json` 的 `root`（`crate::paths::config_dir`）
//! → 环境变量 `LML_SKILLS_REGISTRY` → `D:\PlayGround\lml-skills-registry`。
//! 分发目标固定三个：dsh、claude、codex。

mod export;
#[allow(dead_code)]
mod import;
mod link;
mod repo;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::audit::{audit_command_err, audit_command_ok};

const DEFAULT_ROOT: &str = r"D:\PlayGround\lml-skills-registry";
const CONFIG_FILE: &str = "skill-registry.json";
const ENV_ROOT: &str = "LML_SKILLS_REGISTRY";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryConfig {
    pub root: String,
    pub root_exists: bool,
    pub targets: Vec<TargetInfo>,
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
/// 技能按名字挂在它下面。`available` 表示该目标的技能目录可用；本轮由 `dir` 是否
/// 存在推出，改造数据源后改为透传 harness_registry 的 `skills_exists`。
#[derive(Debug, Clone)]
pub(crate) struct Target {
    pub id: &'static str,
    pub label: &'static str,
    pub dir: PathBuf,
    pub available: bool,
}

fn target(id: &'static str, label: &'static str, dir: PathBuf) -> Target {
    Target {
        id,
        label,
        available: dir.is_dir(),
        dir,
    }
}

pub(crate) fn targets() -> Vec<Target> {
    let home = dirs::home_dir().unwrap_or_default();
    vec![
        target("dsh", "DSH", home.join(".ai4se").join("skills")),
        target("claude", "Claude Code", home.join(".claude").join("skills")),
        target("codex", "Codex", home.join(".codex").join("skills")),
    ]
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
    RegistryConfig {
        root: root.to_string_lossy().into_owned(),
        root_exists: root.is_dir(),
        targets: targets()
            .into_iter()
            .map(|target| TargetInfo {
                id: target.id.to_string(),
                label: target.label.to_string(),
                path: target.dir.to_string_lossy().into_owned(),
                exists: target.available,
            })
            .collect(),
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
    fn config_reports_three_targets() {
        let base = temp_dir("config");
        let config = registry_config(&base);
        assert_eq!(config.root, base.to_string_lossy());
        assert!(config.root_exists);
        let ids: Vec<&str> = config
            .targets
            .iter()
            .map(|target| target.id.as_str())
            .collect();
        assert_eq!(ids, vec!["dsh", "claude", "codex"]);
        assert!(config.targets.iter().all(|target| !target.path.is_empty()));

        let _ = std::fs::remove_dir_all(&base);
    }
}

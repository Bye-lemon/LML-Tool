//! 从其他 Harness 的技能目录导入技能到仓库 `local/`。
//!
//! 本轮只落契约：候选与报告的 DTO，加上两个函数的签名。扫描与复制行为未实现。

use std::path::Path;

use serde::{Deserialize, Serialize};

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

/// `action`：import | duplicate-name | destination-exists | invalid-name。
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

pub(crate) fn import_candidates(_root: &Path, _targets: &[Target]) -> Vec<ImportCandidate> {
    // TODO(S3a): 逐个目标扫描技能目录，按四条判定填候选与剔除原因。
    Vec::new()
}

pub(crate) fn import_skill(
    _root: &Path,
    _targets: &[Target],
    _request: &ImportRequest,
) -> Result<ImportReport, String> {
    // TODO(S3a): 复制到 local/<name>，按契约登记 sources.json 与 lock.json。
    Err("技能导入尚未实现".to_string())
}

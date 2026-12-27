use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchInstance {
    pub path: String,
    pub version: Option<String>,
    pub manager: String,
    pub active: bool,
    pub status: String,
    pub evidence: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchTool {
    pub id: String,
    pub label: String,
    pub ecosystem: String,
    pub status: String,
    pub instances: Vec<WorkbenchInstance>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchIssue {
    pub id: String,
    pub tool_id: String,
    pub severity: String,
    pub title: String,
    pub detail: String,
    pub action: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchFact {
    pub tool_id: String,
    pub label: String,
    pub value: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchInstallationCheck {
    pub package_id: String,
    pub scope: String,
    pub status: String,
    pub versions: Vec<String>,
    pub evidence: String,
    pub checked_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchPath {
    pub index: usize,
    pub path: String,
    pub exists: bool,
    pub duplicate: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchScan {
    pub checked_at_ms: u64,
    pub context: String,
    pub directory: String,
    pub tools: Vec<WorkbenchTool>,
    pub issues: Vec<WorkbenchIssue>,
    pub facts: Vec<WorkbenchFact>,
    pub path_entries: Vec<WorkbenchPath>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchActionRequest {
    pub tool: String,
    pub provider: String,
    pub operation: String,
    pub version: String,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchPlan {
    pub token: String,
    pub request: WorkbenchActionRequest,
    pub program: String,
    pub args: Vec<String>,
    pub directory: String,
    pub impact: Vec<String>,
    pub evidence: String,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchOperation {
    pub id: String,
    pub tool: String,
    pub operation: String,
    pub state: String,
    pub started_at_ms: u64,
    pub finished_at_ms: Option<u64>,
    pub command: String,
    pub logs: String,
    pub exit_code: Option<i32>,
    pub verification: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchSource {
    pub id: String,
    pub label: String,
    pub ecosystem: String,
    pub value: Option<String>,
    pub origin: String,
    pub status: String,
    pub layers: Vec<WorkbenchFact>,
    pub test_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchDownloadTest {
    pub url: String,
    pub checked_at_ms: u64,
    pub elapsed_ms: u64,
    pub status: String,
    pub http_status: Option<u16>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchConfigPlan {
    pub token: String,
    pub source: String,
    pub target: String,
    pub before: String,
    pub after: String,
    pub impact: Vec<String>,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchSourceLayer {
    pub scope: String,
    pub target: String,
    pub before: String,
    pub after: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchSourceLayersPlan {
    pub token: String,
    pub source: String,
    pub value: String,
    pub layers: Vec<WorkbenchSourceLayer>,
    pub impact: Vec<String>,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchConfigBackup {
    pub id: String,
    pub source: String,
    pub target: String,
    pub created_at_ms: u64,
    pub restored: bool,
    /// 一次写入写下多个目标时共用同一个批次号，恢复按批次整批进行。
    /// 空字符串表示这条备份独自成批（旧版本留下的记录）。
    #[serde(default)]
    pub batch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchCustomSource {
    pub id: String,
    pub source: String,
    pub name: String,
    pub value: String,
    pub test_url: Option<String>,
    pub note: String,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchCustomSourceRequest {
    pub id: Option<String>,
    pub expected_revision: Option<u64>,
    pub source: String,
    pub name: String,
    pub value: String,
    pub test_url: Option<String>,
    pub note: String,
}

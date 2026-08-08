use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ApplyScope {
    Env,
    File,
    Both,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MirrorSnapshotDto {
    pub ecosystem: String,
    pub label: String,
    pub current_url: Option<String>,
    pub current_source: String,
    pub expected_preset_id: Option<String>,
    pub expected_url: Option<String>,
    pub drifted: bool,
    pub writable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupEntryDto {
    pub id: String,
    pub ecosystem: String,
    pub original_path: String,
    pub backup_path: String,
    pub created_at: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyStepDto {
    pub layer: String,
    pub action: String,
    pub detail: String,
    pub success: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyReportDto {
    pub ecosystem: String,
    pub preset_id: String,
    pub scope: ApplyScope,
    pub steps: Vec<ApplyStepDto>,
    pub message: String,
}

#[derive(Debug, Clone, Default)]
pub struct MirrorsFileFlags {
    pub npmrc: bool,
    pub pip_ini: bool,
    pub maven_settings: bool,
    pub gradle_init: bool,
    pub cargo_config: bool,
    pub bunfig: bool,
    pub uv_toml: bool,
}

#[derive(Debug, Clone, Default)]
pub struct MirrorsConfig {
    pub presets: std::collections::HashMap<String, String>,
    pub active: std::collections::HashMap<String, String>,
    pub files: MirrorsFileFlags,
}

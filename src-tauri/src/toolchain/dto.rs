use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathSnapshotDto {
    pub process_path_entries: Vec<String>,
    pub user_path: Option<String>,
    pub entry_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct DiscoveredToolDto {
    pub name: String,
    pub ecosystem: String,
    pub visibility: String,
    pub path: Option<String>,
    pub path_in_path: Option<String>,
    pub path_off_path: Option<String>,
    pub path_dir_hint: Option<String>,
    pub version: Option<String>,
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathEntryAuditDto {
    pub index: usize,
    pub raw: String,
    pub expanded: Option<String>,
    pub exists: bool,
    pub is_duplicate: bool,
    pub duplicate_of_index: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathLayerGovernanceDto {
    pub source: String,
    pub entries: Vec<PathEntryAuditDto>,
    pub total: usize,
    pub duplicate_count: usize,
    pub missing_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathGovernanceDto {
    pub process: PathLayerGovernanceDto,
    pub user: Option<PathLayerGovernanceDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct DevEnvironmentDto {
    pub path_snapshot: PathSnapshotDto,
    pub path_governance: PathGovernanceDto,
    pub tools: Vec<DiscoveredToolDto>,
    pub python_install_count: usize,
    pub default_python: Option<String>,
    pub preferred_python: Option<String>,
    pub path_default_python: Option<String>,
    pub pip_match: PipMatchDto,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathCleanResultDto {
    pub success: bool,
    pub message: String,
    pub removed_duplicates: usize,
    pub removed_missing: usize,
    pub remaining_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PathAppendResultDto {
    pub success: bool,
    pub message: String,
    pub path_dir: Option<String>,
    pub already_present: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ToolVersionDto {
    pub name: String,
    pub path: Option<String>,
    pub version: Option<String>,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct RegistryLayerDto {
    pub source: String,
    pub path: Option<String>,
    pub value: Option<String>,
    pub priority: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct NvmVersionDto {
    pub version: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct NvmStatusDto {
    pub detected: bool,
    pub manager: String,
    pub home: Option<String>,
    pub symlink: Option<String>,
    pub current: Option<String>,
    pub versions: Vec<NvmVersionDto>,
    pub node_from_nvm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct NodeEcosystemDto {
    pub tools: Vec<ToolVersionDto>,
    pub registry_layers: Vec<RegistryLayerDto>,
    pub effective_registry: Option<String>,
    pub global_prefix: Option<String>,
    pub pnpm_store: Option<String>,
    pub nvm: Option<NvmStatusDto>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PythonInstallDto {
    pub path: String,
    pub version: Option<String>,
    pub is_store_alias: bool,
    pub is_preferred: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PipMatchDto {
    pub pip_path: Option<String>,
    pub python_pip_path: Option<String>,
    pub matched: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PypiLayerDto {
    pub source: String,
    pub path: Option<String>,
    pub value: Option<String>,
    pub priority: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PythonEcosystemDto {
    pub python_installs: Vec<PythonInstallDto>,
    pub default_python: Option<String>,
    pub preferred_python: Option<String>,
    pub path_default_python: Option<String>,
    pub path_applied: bool,
    pub tools: Vec<ToolVersionDto>,
    pub pip_match: PipMatchDto,
    pub pypi_layers: Vec<PypiLayerDto>,
    pub effective_pypi: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PythonPathApplyResultDto {
    pub success: bool,
    pub message: String,
    pub preferred_path: String,
    pub prepended_dirs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct BunEcosystemDto {
    pub tools: Vec<ToolVersionDto>,
    pub registry_layers: Vec<RegistryLayerDto>,
    pub effective_registry: Option<String>,
    pub bunfig_path: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct GitIdentityDto {
    pub name: Option<String>,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct SshPublicKeyDto {
    pub filename: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct GitConfigSnippetDto {
    pub key: String,
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct GitEcosystemDto {
    pub git: ToolVersionDto,
    pub gh: Option<ToolVersionDto>,
    pub identity: GitIdentityDto,
    pub ssh_public_keys: Vec<SshPublicKeyDto>,
    pub config_snippets: Vec<GitConfigSnippetDto>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct InstallResultDto {
    pub tool: String,
    pub success: bool,
    pub message: String,
    pub stdout: String,
    pub stderr: String,
}

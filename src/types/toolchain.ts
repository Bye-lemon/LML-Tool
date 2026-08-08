export interface ToolVersionDto {
  name: string;
  path?: string | null;
  version?: string | null;
  available: boolean;
}

/** @deprecated 使用 ToolVersionDto */
export type ToolchainToolDto = ToolVersionDto;

export interface RegistryLayerDto {
  source: string;
  path?: string | null;
  value?: string | null;
  priority: number;
}

export interface NvmVersionDto {
  version: string;
  active: boolean;
}

export interface NvmStatusDto {
  detected: boolean;
  manager: string;
  home?: string | null;
  symlink?: string | null;
  current?: string | null;
  versions: NvmVersionDto[];
  node_from_nvm: boolean;
}

export interface NodeEcosystemDto {
  tools: ToolVersionDto[];
  effective_registry?: string | null;
  registry_layers: RegistryLayerDto[];
  global_prefix?: string | null;
  pnpm_store?: string | null;
  nvm?: NvmStatusDto | null;
  warnings: string[];
}

export interface PythonInstallDto {
  path: string;
  version?: string | null;
  is_store_alias: boolean;
  is_preferred: boolean;
}

export interface PipMatchDto {
  pip_path?: string | null;
  python_pip_path?: string | null;
  matched: boolean;
  detail: string;
}

export interface PypiLayerDto {
  source: string;
  path?: string | null;
  value?: string | null;
  priority: number;
}

export interface PythonEcosystemDto {
  python_installs: PythonInstallDto[];
  default_python?: string | null;
  preferred_python?: string | null;
  path_default_python?: string | null;
  path_applied: boolean;
  tools: ToolVersionDto[];
  pip_match: PipMatchDto;
  pypi_layers: PypiLayerDto[];
  effective_pypi?: string | null;
  warnings: string[];
}

export interface PythonPathApplyResultDto {
  success: boolean;
  message: string;
  preferred_path: string;
  prepended_dirs: string[];
}

export interface BunEcosystemDto {
  tools: ToolVersionDto[];
  effective_registry?: string | null;
  registry_layers: RegistryLayerDto[];
  bunfig_path?: string | null;
  warnings: string[];
}

export interface GitIdentityDto {
  name?: string | null;
  email?: string | null;
}

export interface SshPublicKeyDto {
  filename: string;
  path: string;
  public_key_content?: string | null;
}

export interface GitConfigSnippetDto {
  key: string;
  label: string;
  value: string;
}

export interface GitEcosystemDto {
  git: ToolVersionDto;
  gh?: ToolVersionDto | null;
  identity: GitIdentityDto;
  ssh_public_keys: SshPublicKeyDto[];
  config_snippets: GitConfigSnippetDto[];
  warnings: string[];
}

export type ToolVisibility = "in_path" | "off_path" | "not_found";

export interface PathSnapshotDto {
  process_path_entries: string[];
  user_path?: string | null;
  entry_count: number;
}

export interface DiscoveredToolDto {
  name: string;
  ecosystem: string;
  visibility: ToolVisibility;
  path?: string | null;
  path_in_path?: string | null;
  path_off_path?: string | null;
  path_dir_hint?: string | null;
  version?: string | null;
  hint?: string | null;
}

export interface PathEntryAuditDto {
  index: number;
  raw: string;
  expanded?: string | null;
  exists: boolean;
  is_duplicate: boolean;
  duplicate_of_index?: number | null;
}

export interface PathLayerGovernanceDto {
  source: string;
  entries: PathEntryAuditDto[];
  total: number;
  duplicate_count: number;
  missing_count: number;
}

export interface PathGovernanceDto {
  process: PathLayerGovernanceDto;
  user?: PathLayerGovernanceDto | null;
}

export interface DevEnvironmentDto {
  path_snapshot: PathSnapshotDto;
  path_governance: PathGovernanceDto;
  tools: DiscoveredToolDto[];
  python_install_count: number;
  default_python?: string | null;
  preferred_python?: string | null;
  path_default_python?: string | null;
  pip_match: PipMatchDto;
  warnings: string[];
}

export interface PathCleanResultDto {
  success: boolean;
  message: string;
  removed_duplicates: number;
  removed_missing: number;
  remaining_count: number;
}

export interface PathAppendResultDto {
  success: boolean;
  message: string;
  path_dir?: string | null;
  already_present: boolean;
}

export type NodeInstallTool = "pnpm" | "corepack";
export type PythonInstallTool = "uv";

export interface InstallResultDto {
  tool: string;
  success: boolean;
  message: string;
  stdout?: string;
  stderr?: string;
}

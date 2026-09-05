import { invoke } from "@tauri-apps/api/core";
import type { CodeStatsOptions, CodeStatsReport } from "@/types/code-stats";
import type { TokenizerInfo, TokenizerSource, TokenResult } from "@/types/nlp";
import { isTauriRuntime } from "@/lib/tools-constants";

export interface SystemFontInfo {
  name: string;
  path: string;
  fileSize: number;
  scope: "system" | "user";
}

export async function listSystemFonts(): Promise<SystemFontInfo[]> {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中选择系统字体");
  return invoke("list_system_fonts");
}

export async function scanCodeStats(options: CodeStatsOptions): Promise<CodeStatsReport> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中统计本地目录的代码量。");
  return invoke("scan_code_stats", { options });
}

export type NetworkProxyConfig = { mode: "system" | "custom" | "direct"; address: string };
export async function getNetworkProxy(): Promise<NetworkProxyConfig> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中配置网络代理。");
  return invoke("get_network_proxy");
}
export async function setNetworkProxy(settings: NetworkProxyConfig): Promise<void> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中配置网络代理。");
  return invoke("set_network_proxy", { settings });
}

function requireNlpDesktop() {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中使用 Tokenizer 下载、缓存和分词功能。");
}

export interface NlpCacheSettings {
  directory: string;
}
export interface NlpCacheMigrationPlan {
  source: string;
  destination: string;
  files: string[];
  bytes: number;
  digest: string;
}
export async function getNlpCacheSettings(): Promise<NlpCacheSettings> {
  requireNlpDesktop();
  return invoke("nlp_cache_settings");
}
export async function previewNlpCacheMigration(directory: string): Promise<NlpCacheMigrationPlan> {
  requireNlpDesktop();
  return invoke("nlp_preview_cache_migration", { directory });
}
export async function applyNlpCacheMigration(directory: string, digest: string): Promise<NlpCacheSettings> {
  requireNlpDesktop();
  return invoke("nlp_apply_cache_migration", { directory, digest });
}

export async function loadTokenizer(model: string, source: TokenizerSource): Promise<TokenizerInfo> {
  requireNlpDesktop();
  return invoke("nlp_load_tokenizer", { model, source });
}
export interface TokenizerDownloadProgress {
  model: string;
  source: TokenizerSource;
  phase:
    | "waiting"
    | "connecting"
    | "inspecting"
    | "converting"
    | "downloading"
    | "validating"
    | "saving"
    | "complete"
    | "failed";
  detail?: string;
  downloaded: number;
  total: number | null;
}
export async function getTokenizerDownloadProgress(): Promise<TokenizerDownloadProgress | null> {
  requireNlpDesktop();
  return invoke("nlp_download_progress");
}
export async function listTokenizers(): Promise<TokenizerInfo[]> {
  requireNlpDesktop();
  return invoke("nlp_list_tokenizers");
}
export async function encodeTokens(model: string, text: string, special: boolean): Promise<TokenResult> {
  requireNlpDesktop();
  return invoke("nlp_encode", { model, text, special });
}
import type { GeneralSettingsPayload } from "@/types/settings";
import type { NavGroupDto, WebstackMirrorPayloadDto } from "@/types/nav";
/** 类型化 Tauri invoke 封装；页面应优先使用此模块而非直接 invoke。 */

export async function getConfigDir(): Promise<string> {
  return invoke<string>("get_config_dir");
}

export async function readConfigFile(name: string): Promise<string> {
  return invoke<string>("read_config_file", { name });
}

export async function writeConfigFile(name: string, content: string): Promise<void> {
  return invoke("write_config_file", { name, content });
}

export async function listConfigSamples(): Promise<Array<{ id: string; content: string }>> {
  return invoke("list_config_samples");
}

export async function getGeneralSettings(): Promise<GeneralSettingsPayload> {
  return invoke<GeneralSettingsPayload>("get_general_settings");
}

export async function updateGeneralSettings(cfg: GeneralSettingsPayload): Promise<void> {
  return invoke("update_general_settings", { cfg });
}

export async function getLlmSettings(): Promise<Record<string, unknown>> {
  return invoke<Record<string, unknown>>("get_llm_settings");
}

export async function saveLlmSettings(cfg: Record<string, unknown>): Promise<void> {
  return invoke("save_llm_settings", { cfg });
}

export async function syncAutostart(enable: boolean): Promise<void> {
  return invoke("sync_autostart", { enable });
}

export async function syncWebstackMirror(): Promise<unknown> {
  return invoke("sync_webstack_mirror");
}

export async function llmTestConnection(cfg: Record<string, unknown>): Promise<{ success?: boolean; detail?: string }> {
  return invoke("llm_test_connection", { cfg });
}

export interface ImageGenServiceSummaryDto {
  id: string;
  label: string;
  model: string;
  base_url: string;
}

export interface ImageGenServicesResponseDto {
  active: string;
  services: ImageGenServiceSummaryDto[];
}

export interface ImageGenRequestDto {
  service_id: string;
  prompt: string;
  quality: string;
  aspect_ratio: string;
  count: number;
  reference_image_paths?: string[];
  background?: string;
  output_format?: string;
}

export interface ImageEditRequestDto extends ImageGenRequestDto {
  image_paths: string[];
  mask_path?: string | null;
  mask_base64?: string | null;
}

export interface GeneratedImageDto {
  b64: string;
  revised_prompt?: string | null;
  output_format?: string | null;
}

export async function stageVisualImage(input: string): Promise<string> {
  return invoke<string>("stage_visual_image", { input });
}

export async function getImageGenServices(): Promise<ImageGenServicesResponseDto> {
  return invoke<ImageGenServicesResponseDto>("get_image_gen_services");
}

export async function saveImageGenSettings(cfg: Record<string, unknown>): Promise<void> {
  return invoke("save_image_gen_settings", { cfg });
}

export async function generateGptImages(req: ImageGenRequestDto): Promise<GeneratedImageDto[]> {
  return invoke<GeneratedImageDto[]>("generate_gpt_images", { req });
}

export async function editGptImages(req: ImageEditRequestDto): Promise<GeneratedImageDto[]> {
  return invoke<GeneratedImageDto[]>("edit_gpt_images", { req });
}

export async function getMcpToolCategories(): Promise<
  Array<{ id: string; label: string; tools: Array<{ id: string; name: string; description: string }> }>
> {
  return invoke("get_mcp_tool_categories");
}

export async function saveMcpSettingsAndRestart(cfg: GeneralSettingsPayload): Promise<void> {
  return invoke("save_mcp_settings_and_restart", { cfg });
}

export async function loadEc2Config(): Promise<Array<{ tenant_id: string; aws: { alias: string } }>> {
  return invoke("load_ec2_config");
}

export async function listEc2Instances(
  tenantId: string,
): Promise<Array<{ key: string; id: string; alias: string; type: string; state: string; ip: string }>> {
  return invoke("list_ec2_instances", { tenantId });
}

export async function getEc2InstanceDetail(tenantId: string, instanceId: string): Promise<unknown> {
  return invoke("get_ec2_instance_detail", { tenantId, instanceId });
}

export async function startEc2Instance(tenantId: string, instanceId: string): Promise<void> {
  return invoke("start_ec2_instance", { tenantId, instanceId });
}

export async function stopEc2Instance(tenantId: string, instanceId: string, force: boolean): Promise<void> {
  return invoke("stop_ec2_instance", { tenantId, instanceId, force });
}

export async function rebootEc2Instance(tenantId: string, instanceId: string): Promise<void> {
  return invoke("reboot_ec2_instance", { tenantId, instanceId });
}

export async function loadEnvConfig<T = unknown>(): Promise<T> {
  return invoke<T>("load_env_config");
}

export async function getEnvStates<T = unknown>(): Promise<T> {
  return invoke<T>("get_env_states");
}

export async function applyEnvProfile(manager: string, profileId: string): Promise<string> {
  return invoke<string>("apply_env_profile", { manager, profileId });
}

export interface ServerProfileDto {
  profile_id: string;
  name: string;
  server: string;
}

export interface BypassEntryDto {
  pattern: string;
  comment: string;
}

export interface BypassProfileDto {
  profile_id: string;
  name: string;
  entries: BypassEntryDto[];
  bypass_display: string;
}

export interface ProxyConfigDto {
  default_server_profile: string;
  default_bypass_profiles: string[];
  bypass_local: boolean;
  server_profiles: ServerProfileDto[];
  bypass_profiles: BypassProfileDto[];
}

export interface ProxyStateDto {
  enabled: boolean;
  server: string;
  proxy_override: string;
}

export async function loadProxyConfig(): Promise<ProxyConfigDto> {
  return invoke<ProxyConfigDto>("load_proxy_config");
}

export async function getCurrentProxyState(): Promise<ProxyStateDto | null> {
  return invoke<ProxyStateDto>("get_current_proxy_state");
}

export async function disableProxy(): Promise<string> {
  return invoke<string>("disable_proxy");
}

export async function applyProxy(
  serverProfileId: string,
  bypassProfileIds: string[],
  bypassLocal: boolean,
): Promise<string> {
  return invoke<string>("apply_proxy", { serverProfileId, bypassProfileIds, bypassLocal });
}

export async function applyProxyProfile(profileId: string): Promise<string> {
  return invoke<string>("apply_proxy_profile", { profileId });
}

export interface NetworkConfigDto {
  default_interface: string;
  profiles: Array<{
    profile_id: string;
    name: string;
    mode: string;
    ip: string;
    mask: string;
    gateway: string;
    dns_display: string;
  }>;
}

export async function loadNetworkConfig(): Promise<NetworkConfigDto | null> {
  return invoke<NetworkConfigDto>("load_network_config");
}

export async function listNetworkInterfaces(): Promise<string[]> {
  return invoke<string[]>("list_network_interfaces");
}

export async function isProcessElevated(): Promise<boolean> {
  return invoke<boolean>("is_process_elevated");
}

export async function applyNetworkProfile(profileId: string, interfaceOverride: string): Promise<string> {
  return invoke<string>("apply_network_profile", { profileId, interfaceOverride });
}

export async function loadNavConfig<T = NavGroupDto[]>(): Promise<T> {
  return invoke<T>("load_nav_config");
}

export async function loadWebstackMirrorCache<T = WebstackMirrorPayloadDto>(): Promise<T> {
  return invoke<T>("load_webstack_mirror_cache");
}

export async function openUrl(url: string): Promise<void> {
  return invoke("open_url", { url });
}

export async function getMcpEnabled(): Promise<boolean> {
  return invoke<boolean>("get_mcp_enabled");
}

export async function toggleMcpServer(): Promise<boolean> {
  return invoke<boolean>("toggle_mcp_server");
}

export async function showMainWindow(): Promise<void> {
  return invoke("show_main_window");
}

export async function quitApp(): Promise<void> {
  return invoke("quit_app");
}

export async function cacheWebstackLogo(url: string): Promise<string> {
  return invoke<string>("cache_webstack_logo", { url });
}

export interface BackupSectionDefDto {
  id: string;
  label: string;
}

export interface BackupSectionPreviewDto {
  id: string;
  label: string;
  included: boolean;
  secret_hints: string[];
}

export interface BackupPreviewDto {
  format_version: number;
  app_version: string;
  created_at: string;
  machine_hint: string;
  exported_sections: string[];
  sections: BackupSectionPreviewDto[];
}

export interface ImportBackupResultDto {
  mode: string;
  sections: string[];
  pre_import_backup?: string | null;
  message: string;
}

export async function listConfigBackupSections(): Promise<BackupSectionDefDto[]> {
  return invoke<BackupSectionDefDto[]>("list_config_backup_sections");
}

export async function exportConfigBackup(args: { path: string; password: string; sections: string[] }): Promise<void> {
  return invoke("export_config_backup", args);
}

export async function previewConfigBackup(args: { path: string; password: string }): Promise<BackupPreviewDto> {
  return invoke<BackupPreviewDto>("preview_config_backup", args);
}

export async function importConfigBackup(args: {
  path: string;
  password: string;
  mode: string;
  sections: string[];
}): Promise<ImportBackupResultDto> {
  return invoke<ImportBackupResultDto>("import_config_backup", args);
}

export async function generateMcpAuthToken(): Promise<string> {
  return invoke<string>("generate_mcp_auth_token");
}

export interface SkillIntegrationTargetDto {
  id: string;
  name: string;
  skill_path: string;
  integrated: boolean;
}

export interface IntegrationTargetDto {
  id: string;
  name: string;
  config_path: string;
  integrated: boolean;
}

export async function getSkillIntegrationTargets(): Promise<SkillIntegrationTargetDto[]> {
  return invoke<SkillIntegrationTargetDto[]>("get_skill_integration_targets");
}

export async function getIntegrationTargets(): Promise<IntegrationTargetDto[]> {
  return invoke<IntegrationTargetDto[]>("get_integration_targets");
}

export async function skillIntegrationApply(agentId: string): Promise<void> {
  return invoke("skill_integration_apply", { agentId });
}

export async function skillIntegrationRemove(agentId: string): Promise<void> {
  return invoke("skill_integration_remove", { agentId });
}

export async function integrationApply(agentId: string): Promise<void> {
  return invoke("integration_apply", { agentId });
}

export async function integrationRemove(agentId: string): Promise<void> {
  return invoke("integration_remove", { agentId });
}

export interface Base64DecodePreviewDto {
  mime?: string | null;
  size_bytes?: number;
  valid?: boolean;
  error?: string | null;
  suggested_filename?: string;
}

export async function syncFileReadAllowlist(path: string): Promise<void> {
  return invoke("sync_file_read_allowlist", { path });
}

export async function syncFileSaveAllowlist(path: string): Promise<void> {
  return invoke("sync_file_save_allowlist", { path });
}

export async function encodeFileAsBase64(path: string, withMime: boolean): Promise<string> {
  return invoke<string>("encode_file_as_base64", { path, withMime });
}

export async function readFileAsText(path: string): Promise<string> {
  return invoke<string>("read_file_as_text", { path });
}

export async function pickFileForBase64(): Promise<string | { path?: string }> {
  return invoke<string | { path?: string }>("pick_file_for_base64");
}

export async function inspectBase64Payload(input: string): Promise<Base64DecodePreviewDto> {
  return invoke<Base64DecodePreviewDto>("inspect_base64_payload", { input });
}

export async function pickSaveFileForDecode(suggestedName: string): Promise<string | null> {
  return invoke<string | null>("pick_save_file_for_decode", { suggestedName });
}

export async function writeTextToFile(content: string, path: string): Promise<void> {
  return invoke("write_text_to_file", { content, path });
}

export async function writeBase64ToFile(input: string, path: string): Promise<{ size_bytes?: number }> {
  return invoke<{ size_bytes?: number }>("write_base64_to_file", { input, path });
}

export interface AuditLogEntryDto {
  ts: number;
  kind: string;
  status?: string | null;
  summary: string;
  data: Record<string, unknown>;
}

export interface HealthCheckItemDto {
  id: string;
  label: string;
  status: string;
  detail: string;
}

export interface HealthStatusDto {
  app_version: string;
  config_dir: string;
  config_dir_exists: boolean;
  close_behavior: string;
  autostart_configured: boolean;
  mcp_enabled: boolean;
  mcp_running: boolean;
  credential_manager: string;
  credential_keys_stored: number;
  credential_keys_total: number;
  ec2_tenant_count: number;
  network_online: boolean | null;
  checks: HealthCheckItemDto[];
}

export interface CredentialKeyStatusDto {
  key: string;
  label: string;
  stored: boolean;
}

export async function listOperationLogs(limit = 100): Promise<AuditLogEntryDto[]> {
  return invoke<AuditLogEntryDto[]>("list_operation_logs", { limit });
}

export async function getHealthStatus(): Promise<HealthStatusDto> {
  return invoke<HealthStatusDto>("get_health_status");
}

export async function getCredentialStatus(): Promise<CredentialKeyStatusDto[]> {
  return invoke<CredentialKeyStatusDto[]>("get_credential_status");
}

export async function exportDiagnosticBundle(path: string): Promise<string> {
  return invoke<string>("export_diagnostic_bundle", { path });
}

export async function refreshWindowsJumpList(): Promise<void> {
  return invoke("refresh_windows_jump_list");
}

export async function consumeStartupNavigation(): Promise<string | null> {
  return invoke<string | null>("consume_startup_navigation");
}

export async function consumeStartupOpenUrl(): Promise<string | null> {
  return invoke<string | null>("consume_startup_open_url");
}

export type {
  DevEnvironmentDto,
  PathAppendResultDto,
  NodeEcosystemDto,
  PythonEcosystemDto,
  BunEcosystemDto,
  GitEcosystemDto,
  InstallResultDto,
  NodeInstallTool,
  PythonInstallTool,
} from "@/types/toolchain";
export type {
  MirrorSnapshotDto,
  MirrorBackupEntryDto,
  ApplyMirrorReportDto,
  MirrorApplyScope,
  MirrorsConfigStatusDto,
} from "@/types/mirrors";
export type { NvmStatusDto } from "@/types/toolchain";

export async function detectDevEnvironment(): Promise<import("@/types/toolchain").DevEnvironmentDto> {
  return invoke("detect_dev_environment_cmd");
}

export async function detectNodeEcosystem(
  projectDir?: string | null,
): Promise<import("@/types/toolchain").NodeEcosystemDto> {
  return invoke("detect_node_ecosystem", { projectDir: projectDir ?? null });
}

export async function detectPythonEcosystem(
  projectDir?: string | null,
): Promise<import("@/types/toolchain").PythonEcosystemDto> {
  return invoke("detect_python_ecosystem", { projectDir: projectDir ?? null });
}

export async function detectBunEcosystem(
  projectDir?: string | null,
): Promise<import("@/types/toolchain").BunEcosystemDto> {
  return invoke("detect_bun_ecosystem", { projectDir: projectDir ?? null });
}

export async function detectGitEcosystem(): Promise<import("@/types/toolchain").GitEcosystemDto> {
  return invoke("detect_git_ecosystem");
}

export async function appendUserPath(
  tool: string,
  confirmToken: string,
): Promise<import("@/types/toolchain").PathAppendResultDto> {
  return invoke("append_user_path_cmd", { tool, confirmToken });
}

export async function cleanUserPath(
  mode: "duplicates" | "missing" | "all",
  confirmToken: string,
): Promise<import("@/types/toolchain").PathCleanResultDto> {
  return invoke("clean_user_path_cmd", { mode, confirmToken });
}

export async function revealPathInExplorer(raw: string): Promise<void> {
  return invoke("reveal_path_in_explorer_cmd", { raw });
}

export async function getPreferredPythonConfirmToken(path: string): Promise<string> {
  return invoke<string>("get_preferred_python_confirm_token", { path });
}

export async function applyPreferredPython(
  path: string,
  confirmToken: string,
): Promise<import("@/types/toolchain").PythonPathApplyResultDto> {
  return invoke("apply_preferred_python_cmd", { path, confirmToken });
}

export async function getInstallConfirmToken(tool: string): Promise<string> {
  return invoke<string>("get_install_confirm_token", { tool });
}

export async function installNodeTool(
  tool: import("@/types/toolchain").NodeInstallTool,
  confirmToken: string,
): Promise<import("@/types/toolchain").InstallResultDto> {
  return invoke("install_node_tool_cmd", { tool, confirmToken });
}

export async function installPythonTool(
  tool: import("@/types/toolchain").PythonInstallTool,
  confirmToken: string,
): Promise<import("@/types/toolchain").InstallResultDto> {
  return invoke("install_python_tool_cmd", { tool, confirmToken });
}

export async function scanAllMirrors(
  projectDir?: string | null,
): Promise<import("@/types/mirrors").MirrorSnapshotDto[]> {
  return invoke("scan_all_mirrors_cmd", { projectDir: projectDir ?? null });
}

export async function listMirrorBackups(ecosystem: string): Promise<import("@/types/mirrors").MirrorBackupEntryDto[]> {
  return invoke("list_mirror_backups_cmd", { ecosystem });
}

export async function applyMirrorPreset(
  ecosystem: string,
  presetId: string,
  scope: import("@/types/mirrors").MirrorApplyScope,
): Promise<import("@/types/mirrors").ApplyMirrorReportDto> {
  return invoke("apply_mirror_preset_cmd", { ecosystem, presetId, scope });
}

export async function restoreMirrorBackup(backupId: string): Promise<string> {
  return invoke<string>("restore_mirror_backup_cmd", { backupId });
}

export async function getMirrorsConfigStatus(): Promise<import("@/types/mirrors").MirrorsConfigStatusDto> {
  return invoke("get_mirrors_config_status");
}

export async function nvmUseCmd(
  version: string,
  confirmToken: string,
): Promise<import("@/types/toolchain").InstallResultDto> {
  return invoke("nvm_use_cmd", { version, confirmToken });
}

export async function listPortListeners(): Promise<import("@/types/ports").PortListenerDto[]> {
  return invoke("list_port_listeners_cmd");
}

export async function lookupPort(port: number): Promise<import("@/types/ports").PortLookupDto> {
  return invoke("lookup_port_cmd", { port });
}

export async function killPortProcess(
  pid: number,
  force: boolean,
): Promise<import("@/types/ports").KillProcessResultDto> {
  return invoke("kill_port_process_cmd", { pid, force });
}

export * from "./storage-api";
export * from "./materials";
export * from "./ssh-config-api";
export interface PublicIpInfo {
  ip: string;
  country: string;
  region: string;
  city: string;
}

export function getPublicIpInfo(): Promise<PublicIpInfo> {
  return wrapSpecta(spectaCommands.getPublicIpInfo());
}
export * from "./llm-benchmark";
export * from "./model-resources";
export * from "./podman-images";
import { Channel } from "@tauri-apps/api/core";
export * from "./development-workbench-api";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import type { DownloadProgress, ThirdPartyLicenses } from "@/lib/generated/specta-bindings";
import type { CodeStatsOptions, CodeStatsReport } from "@/types/code-stats";
import type { TokenizerInfo, TokenizerSource, TokenResult } from "@/types/nlp";
import { isTauriRuntime } from "@/lib/tools-constants";

export function getCrashReportDir(): Promise<string> {
  return wrapSpecta(spectaCommands.crashReportDir());
}

export async function revealInExplorer(path: string): Promise<void> {
  await wrapSpectaVoid(spectaCommands.revealInExplorer(path));
}

/** 读取随安装包分发的第三方库与许可证全文，由设置页在应用内直接展示。 */
export async function getThirdPartyLicenses(): Promise<ThirdPartyLicenses> {
  return wrapSpecta(spectaCommands.getThirdPartyLicenses());
}

export async function setWindowBackdrop(dark: boolean, enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return wrapSpecta(spectaCommands.setWindowBackdrop(dark, enabled));
}

export interface SystemFontInfo {
  id?: string;
  family?: string;
  faceName?: string;
  faceIndex?: number;
  weight?: number;
  stretch?: number;
  style?: number;
  name: string;
  path: string;
  fileSize: number;
  scope: "system" | "user";
}

export async function listSystemFonts(): Promise<SystemFontInfo[]> {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中选择系统字体");
  return wrapSpecta(spectaCommands.listSystemFonts());
}

export async function scanCodeStats(options: CodeStatsOptions, jobId?: string): Promise<CodeStatsReport> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中统计本地目录的代码量。");
  return wrapSpecta(spectaCommands.scanCodeStats(options, jobId ?? null));
}

export interface CodeStatsProgress {
  visitedFiles: number;
  processedFiles: number;
  currentFile: string;
  cancelRequested: boolean;
}
export async function getCodeStatsProgress(jobId: string): Promise<CodeStatsProgress | null> {
  return wrapSpecta(spectaCommands.getCodeStatsProgress(jobId));
}
export async function cancelCodeStats(jobId: string): Promise<boolean> {
  return wrapSpecta(spectaCommands.cancelCodeStats(jobId));
}

export type NetworkProxyConfig = { mode: "system" | "custom" | "direct"; address: string };
export async function getNetworkProxy(): Promise<NetworkProxyConfig> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中配置网络代理。");
  return wrapSpecta(spectaCommands.getNetworkProxy());
}
export async function setNetworkProxy(settings: NetworkProxyConfig): Promise<void> {
  if (!isTauriRuntime()) throw new Error("请在桌面应用中配置网络代理。");
  return wrapSpectaVoid(spectaCommands.setNetworkProxy(settings));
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
  return wrapSpecta(spectaCommands.nlpCacheSettings());
}
export async function previewNlpCacheMigration(directory: string): Promise<NlpCacheMigrationPlan> {
  requireNlpDesktop();
  return wrapSpecta(spectaCommands.nlpPreviewCacheMigration(directory));
}
export async function applyNlpCacheMigration(directory: string, digest: string): Promise<NlpCacheSettings> {
  requireNlpDesktop();
  return wrapSpecta(spectaCommands.nlpApplyCacheMigration(directory, digest));
}

export async function loadTokenizer(
  model: string,
  source: TokenizerSource,
  onProgress?: (progress: TokenizerDownloadProgress) => void,
): Promise<TokenizerInfo> {
  requireNlpDesktop();
  const channel = new Channel<TokenizerDownloadProgress>();
  if (onProgress) channel.onmessage = onProgress;
  return wrapSpecta(spectaCommands.nlpLoadTokenizer(model, source, channel));
}
export type TokenizerDownloadProgress = DownloadProgress;

/// 取消正在进行的分词器加载：后端在分块下载、等缓存锁和 uv 转换三处检查这个标志。
export async function cancelTokenizerLoad(): Promise<boolean> {
  requireNlpDesktop();
  return wrapSpecta(spectaCommands.nlpCancelTokenizer());
}
export async function listTokenizers(): Promise<TokenizerInfo[]> {
  requireNlpDesktop();
  return wrapSpecta(spectaCommands.nlpListTokenizers());
}
export async function encodeTokens(model: string, text: string, special: boolean): Promise<TokenResult> {
  requireNlpDesktop();
  return wrapSpecta(spectaCommands.nlpEncode(model, text, special));
}
import type { GeneralSettingsPayload } from "@/types/settings";
import type { NavGroupDto, WebstackMirrorPayloadDto } from "@/types/nav";
/** 类型化 Tauri invoke 封装；页面应优先使用此模块而非直接 invoke。 */

export async function readConfigFile(name: string): Promise<string> {
  return wrapSpecta(spectaCommands.readConfigFile(name));
}

export async function writeConfigFile(name: string, content: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.writeConfigFile(name, content));
}

export async function listConfigSamples(): Promise<Array<{ id: string; content: string }>> {
  return wrapSpecta(spectaCommands.listConfigSamples());
}

export async function getGeneralSettings(): Promise<GeneralSettingsPayload> {
  return wrapSpecta(spectaCommands.getGeneralSettings());
}

function toGeneralSettingsInput(cfg: GeneralSettingsPayload) {
  return {
    ...cfg,
    close_behavior: cfg.close_behavior ?? "to_tray",
    autostart_enabled: cfg.autostart_enabled ?? false,
    start_minimized: cfg.start_minimized ?? false,
  };
}

export async function updateGeneralSettings(cfg: GeneralSettingsPayload): Promise<void> {
  return wrapSpectaVoid(spectaCommands.updateGeneralSettings(toGeneralSettingsInput(cfg)));
}

export interface LlmServiceDto {
  label: string;
  base_url: string;
  api_key: string;
  model: string;
}

export interface LlmRegistryDto {
  active: string;
  services: Record<string, LlmServiceDto>;
}

export interface VoiceProviderSettingsDto {
  mode: "llm_service" | "custom";
  llm_service_id: string;
  base_url: string;
  api_key: string;
  model: string;
}

export async function getLlmSettings(): Promise<Record<string, unknown>> {
  return wrapSpecta(spectaCommands.getLlmSettings());
}

export async function saveLlmSettings(cfg: Record<string, unknown>): Promise<void> {
  return wrapSpectaVoid(spectaCommands.saveLlmSettings(cfg));
}

export async function getLlmRegistry(): Promise<LlmRegistryDto> {
  return wrapSpecta(spectaCommands.getLlmRegistry());
}

export async function saveLlmRegistry(cfg: LlmRegistryDto): Promise<void> {
  return wrapSpectaVoid(spectaCommands.saveLlmRegistry(cfg));
}

export async function getVoiceProviderSettings(): Promise<VoiceProviderSettingsDto> {
  return wrapSpecta(spectaCommands.voiceInputGetProviderSettings()) as Promise<VoiceProviderSettingsDto>;
}

export async function saveVoiceProviderSettings(cfg: VoiceProviderSettingsDto): Promise<void> {
  return wrapSpectaVoid(spectaCommands.voiceInputSaveProviderSettings(cfg));
}

export async function testVoiceProviderConnection(
  cfg: VoiceProviderSettingsDto,
): Promise<{ success?: boolean; detail?: string }> {
  return wrapSpecta(spectaCommands.voiceInputTestProviderConnection(cfg));
}

export async function syncAutostart(enable: boolean): Promise<void> {
  await wrapSpectaVoid(spectaCommands.syncAutostart(enable));
}

export async function syncWebstackMirror(): Promise<unknown> {
  return wrapSpecta(spectaCommands.syncWebstackMirror());
}

export async function llmTestConnection(cfg: Record<string, unknown>): Promise<{ success?: boolean; detail?: string }> {
  return wrapSpecta(spectaCommands.llmTestConnection(cfg));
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
  model?: string;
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
  return wrapSpecta(spectaCommands.stageVisualImage(input));
}

export async function stageVisualImageBytes(bytes: Uint8Array): Promise<string> {
  return wrapSpecta(spectaCommands.stageVisualImageBinary(bytes));
}

export async function getImageGenServices(): Promise<ImageGenServicesResponseDto> {
  return wrapSpecta(spectaCommands.getImageGenServices());
}

export async function getMcpToolCategories(): Promise<
  Array<{ id: string; label: string; tools: Array<{ id: string; name: string; description: string }> }>
> {
  return wrapSpecta(spectaCommands.getMcpToolCategories());
}

export async function saveMcpSettingsAndRestart(cfg: GeneralSettingsPayload): Promise<void> {
  return wrapSpectaVoid(spectaCommands.saveMcpSettingsAndRestart(toGeneralSettingsInput(cfg)));
}

export async function loadEc2Config(): Promise<Array<{ tenant_id: string; aws: { alias: string; region: string } }>> {
  return wrapSpecta(spectaCommands.loadEc2Config());
}

export async function listEc2Instances(
  tenantId: string,
): Promise<Array<{ key: string; id: string; alias: string; type: string; state: string; ip: string }>> {
  return wrapSpecta(spectaCommands.listEc2Instances(tenantId));
}

export async function getEc2InstanceDetail(tenantId: string, instanceId: string): Promise<unknown> {
  return wrapSpecta(spectaCommands.getEc2InstanceDetail(tenantId, instanceId));
}

export async function startEc2Instance(tenantId: string, instanceId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.startEc2Instance(tenantId, instanceId));
}

export async function stopEc2Instance(tenantId: string, instanceId: string, force: boolean): Promise<void> {
  return wrapSpectaVoid(spectaCommands.stopEc2Instance(tenantId, instanceId, force));
}

export async function rebootEc2Instance(tenantId: string, instanceId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.rebootEc2Instance(tenantId, instanceId));
}

export async function loadEnvConfig<T = unknown>(): Promise<T> {
  return wrapSpecta(spectaCommands.loadEnvConfig()) as Promise<T>;
}

export async function getEnvStates<T = unknown>(): Promise<T> {
  return wrapSpecta(spectaCommands.getEnvStates()) as Promise<T>;
}

export async function applyEnvProfile(manager: string, profileId: string): Promise<string> {
  return wrapSpecta(spectaCommands.applyEnvProfile(manager, profileId));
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
  use_setup_script: boolean | null;
  setup_script_url: string | null;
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
  use_setup_script: boolean;
  setup_script_url: string;
  auto_detect: boolean;
}

export interface ProxyApplySettings {
  enabled: boolean;
  use_setup_script: boolean;
  setup_script_url: string;
  /** Omitted by older callers: apply both sections. */
  apply_manual?: boolean;
  apply_setup_script?: boolean;
}

export async function loadProxyConfig(): Promise<ProxyConfigDto> {
  return wrapSpecta(spectaCommands.loadProxyConfig());
}

export async function getCurrentProxyState(): Promise<ProxyStateDto | null> {
  return wrapSpecta(spectaCommands.getCurrentProxyState());
}

export async function disableProxy(): Promise<string> {
  return wrapSpecta(spectaCommands.disableProxy());
}

export async function applyProxy(
  serverProfileId: string,
  bypassProfileIds: string[],
  bypassLocal: boolean,
  settings?: ProxyApplySettings,
): Promise<string> {
  return wrapSpecta(spectaCommands.applyProxy(serverProfileId, bypassProfileIds, bypassLocal, settings ?? null));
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
  return wrapSpecta(spectaCommands.loadNetworkConfig()) as Promise<NetworkConfigDto | null>;
}

export interface NetworkInterfaceDetails {
  name: string;
  status: string;
  description: string;
  ipv4: string[];
  dns: string[];
}
export async function getNetworkInterfaceDetails(): Promise<NetworkInterfaceDetails[]> {
  return wrapSpecta(spectaCommands.getNetworkInterfaceDetails());
}

export async function listNetworkInterfaces(): Promise<string[]> {
  return wrapSpecta(spectaCommands.listNetworkInterfaces());
}

export async function isProcessElevated(): Promise<boolean> {
  return wrapSpecta(spectaCommands.isProcessElevated());
}

export interface NetworkPreviewDto {
  current: {
    mode: string;
    ip: string;
    mask: string;
    gateway: string;
    gateway_metric?: number | null;
    dns_display: string;
  };
  target: NetworkConfigDto["profiles"][number];
  snapshot_token: string;
}

export async function previewNetworkProfile(profileId: string, interfaceOverride: string): Promise<NetworkPreviewDto> {
  return wrapSpecta(spectaCommands.previewNetworkProfile(profileId, interfaceOverride)) as Promise<NetworkPreviewDto>;
}

export async function applyNetworkProfile(
  profileId: string,
  interfaceOverride: string,
  expectedPreview: string,
): Promise<string> {
  return wrapSpecta(spectaCommands.applyNetworkProfile(profileId, interfaceOverride, expectedPreview));
}

export async function loadNavConfig<T = NavGroupDto[]>(): Promise<T> {
  return wrapSpecta(spectaCommands.loadNavConfig()) as Promise<T>;
}

export async function loadWebstackMirrorCache<T = WebstackMirrorPayloadDto>(): Promise<T> {
  return wrapSpecta(spectaCommands.loadWebstackMirrorCache()) as Promise<T>;
}

export async function openUrl(url: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.openUrl(url));
}

export async function cacheWebstackLogo(url: string): Promise<string> {
  return wrapSpecta(spectaCommands.cacheWebstackLogo(url));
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
  imported_frontend_prefs?: Record<string, string>;
  imported_theme_mode?: string | null;
}

export async function listConfigBackupSections(): Promise<BackupSectionDefDto[]> {
  return wrapSpecta(spectaCommands.listConfigBackupSections()) as unknown as Promise<BackupSectionDefDto[]>;
}

export async function exportConfigBackup(args: {
  path: string;
  password: string;
  sections: string[];
  frontend_prefs?: Record<string, string>;
}): Promise<void> {
  return wrapSpectaVoid(
    spectaCommands.exportConfigBackup(args.path, args.password, args.sections, args.frontend_prefs ?? null),
  );
}

export async function previewConfigBackup(args: { path: string; password: string }): Promise<BackupPreviewDto> {
  return wrapSpecta(spectaCommands.previewConfigBackup(args.path, args.password));
}

export async function importConfigBackup(args: {
  path: string;
  password: string;
  mode: string;
  sections: string[];
}): Promise<ImportBackupResultDto> {
  return wrapSpecta(spectaCommands.importConfigBackup(args.path, args.password, args.mode, args.sections));
}

export async function generateMcpAuthToken(): Promise<string> {
  return wrapSpecta(spectaCommands.generateMcpAuthToken());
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
  return wrapSpecta(spectaCommands.getSkillIntegrationTargets());
}

export async function getIntegrationTargets(): Promise<IntegrationTargetDto[]> {
  return wrapSpecta(spectaCommands.getIntegrationTargets());
}

export async function skillIntegrationApply(agentId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.skillIntegrationApply(agentId));
}

export async function skillIntegrationRemove(agentId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.skillIntegrationRemove(agentId));
}

export async function integrationApply(agentId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.integrationApply(agentId));
}

export async function integrationRemove(agentId: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.integrationRemove(agentId));
}

export interface Base64DecodePreviewDto {
  mime?: string | null;
  size_bytes?: number;
  valid?: boolean;
  error?: string | null;
  suggested_filename?: string;
}

export async function syncFileReadAllowlist(path: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.syncFileReadAllowlist(path));
}

export async function syncFileSaveAllowlist(path: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.syncFileSaveAllowlist(path));
}

export async function encodeFileAsBase64(path: string, withMime: boolean): Promise<string> {
  return wrapSpecta(spectaCommands.encodeFileAsBase64(path, withMime));
}

export async function readFileAsText(path: string): Promise<string> {
  return wrapSpecta(spectaCommands.readFileAsText(path));
}

export async function pickFileForBase64(): Promise<string | null> {
  return wrapSpecta(spectaCommands.pickFileForBase64());
}

export async function inspectBase64Payload(input: string): Promise<Base64DecodePreviewDto> {
  return wrapSpecta(spectaCommands.inspectBase64Payload(input));
}

export async function pickSaveFileForDecode(suggestedName: string): Promise<string | null> {
  return wrapSpecta(spectaCommands.pickSaveFileForDecode(suggestedName));
}

export async function writeTextToFile(content: string, path: string): Promise<void> {
  await wrapSpecta(spectaCommands.writeTextToFile(content, path));
}

export async function writeBase64ToFile(input: string, path: string): Promise<{ size_bytes?: number }> {
  return wrapSpecta(spectaCommands.writeBase64ToFile(input, path));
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
  return wrapSpecta(spectaCommands.listOperationLogs(limit)) as Promise<AuditLogEntryDto[]>;
}

export async function getHealthStatus(): Promise<HealthStatusDto> {
  return wrapSpecta(spectaCommands.getHealthStatus());
}

export async function getCredentialStatus(): Promise<CredentialKeyStatusDto[]> {
  return wrapSpecta(spectaCommands.getCredentialStatus());
}

export async function exportDiagnosticBundle(path: string): Promise<string> {
  return wrapSpecta(spectaCommands.exportDiagnosticBundle(path));
}

export async function consumeStartupNavigation(): Promise<string | null> {
  return wrapSpecta(spectaCommands.consumeStartupNavigation());
}

export async function consumeStartupOpenUrl(): Promise<string | null> {
  return wrapSpecta(spectaCommands.consumeStartupOpenUrl());
}

export async function listPortListeners(): Promise<import("@/types/ports").PortListenerDto[]> {
  return wrapSpecta(spectaCommands.listPortListenersCmd());
}

export async function lookupPort(port: number): Promise<import("@/types/ports").PortLookupDto> {
  return wrapSpecta(spectaCommands.lookupPortCmd(port));
}

export async function killPortProcess(
  pid: number,
  force: boolean,
  confirmToken: string,
): Promise<import("@/types/ports").KillProcessResultDto> {
  return wrapSpecta(spectaCommands.killPortProcessCmd(pid, force, confirmToken));
}

export async function previewKillPortProcess(
  listener: import("@/types/ports").PortListenerDto,
): Promise<import("@/types/ports").KillProcessPreviewDto> {
  return wrapSpecta(spectaCommands.previewKillPortProcessCmd(listener));
}

export async function syncDesktopDestinations(entries: Array<{ label: string; route: string }>): Promise<void> {
  return wrapSpectaVoid(spectaCommands.syncDesktopDestinations(entries));
}

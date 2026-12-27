import {
  applyProxy,
  disableProxy,
  getCurrentProxyState,
  loadProxyConfig,
  type ProxyConfigDto,
  type ProxyStateDto,
} from "@/lib/tauri-commands";
import { sceneApi, type EnvironmentScene, type SceneRun } from "@/lib/environment-scenes";
import {
  getVoiceStatus,
  loadVoiceSettings,
  saveVoiceSettings,
  type VoiceSettings,
  type VoiceStatus,
} from "@/lib/voice-input";
import { getWindowsColorMode, type WindowsColorMode } from "@/lib/windows-native";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export const TRAY_POPOVER_SHOWN_EVENT = "tray-popover-shown";
export const LAST_PROXY_KEY = "lml-tray-last-proxy";

export interface TrayPopoverMeta {
  version: string;
}

export interface SavedProxySelection {
  serverProfileId: string;
  bypassProfileIds: string[];
  bypassLocal: boolean;
  name: string;
  server: string;
}

export interface TrayPopoverSnapshot {
  version: string;
  mcpEnabled: boolean;
  proxyState: ProxyStateDto | null;
  proxyConfig: ProxyConfigDto | null;
  colorMode: WindowsColorMode;
  voiceSettings: VoiceSettings | null;
  voiceStatus: VoiceStatus | null;
  scenes: EnvironmentScene[];
  sceneRun: SceneRun | null;
}

export function getTrayPopoverMeta(): Promise<TrayPopoverMeta> {
  return wrapSpecta(spectaCommands.trayPopoverMeta());
}

export function hideTrayPopover(): Promise<void> {
  return wrapSpecta(spectaCommands.trayPopoverHide());
}

export function openMainFromTray(destination?: string): Promise<void> {
  return wrapSpecta(spectaCommands.trayPopoverOpenMain(destination ?? null));
}

export function resizeTrayPopover(height: number): Promise<void> {
  return wrapSpectaVoid(spectaCommands.trayPopoverResize(height));
}

export function getMcpEnabled(): Promise<boolean> {
  return wrapSpecta(spectaCommands.getMcpEnabled());
}

export function toggleMcpServer(): Promise<boolean> {
  return wrapSpecta(spectaCommands.toggleMcpServer());
}

export function quitApp(): Promise<void> {
  return wrapSpecta(spectaCommands.quitApp());
}

export function loadLastProxySelection(): SavedProxySelection | null {
  try {
    const raw = window.localStorage.getItem(LAST_PROXY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedProxySelection>;
    if (!parsed || typeof parsed.serverProfileId !== "string" || !parsed.serverProfileId.trim()) {
      return null;
    }
    return {
      serverProfileId: parsed.serverProfileId,
      bypassProfileIds: Array.isArray(parsed.bypassProfileIds)
        ? parsed.bypassProfileIds.filter((item): item is string => typeof item === "string")
        : [],
      bypassLocal: Boolean(parsed.bypassLocal),
      name: typeof parsed.name === "string" ? parsed.name : "",
      server: typeof parsed.server === "string" ? parsed.server : "",
    };
  } catch {
    return null;
  }
}

export function saveLastProxySelection(selection: SavedProxySelection): void {
  try {
    window.localStorage.setItem(LAST_PROXY_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage failures in restricted WebViews.
  }
}

export function resolveProxyProfileForEnable(
  config: ProxyConfigDto | null,
  saved: SavedProxySelection | null,
): SavedProxySelection | null {
  if (!config || config.server_profiles.length === 0) return null;
  const byId = (id: string) => config.server_profiles.find((profile) => profile.profile_id === id);

  if (saved) {
    const matched = byId(saved.serverProfileId);
    if (matched) {
      const validBypass = saved.bypassProfileIds.filter((id) =>
        config.bypass_profiles.some((profile) => profile.profile_id === id),
      );
      return {
        serverProfileId: matched.profile_id,
        bypassProfileIds: validBypass,
        bypassLocal: saved.bypassLocal,
        name: matched.name,
        server: matched.server,
      };
    }
  }

  const fallback = byId(config.default_server_profile) ?? config.server_profiles[0];
  if (!fallback) return null;
  const defaultBypass = config.default_bypass_profiles.filter((id) =>
    config.bypass_profiles.some((profile) => profile.profile_id === id),
  );
  return {
    serverProfileId: fallback.profile_id,
    bypassProfileIds: defaultBypass,
    bypassLocal: config.bypass_local,
    name: fallback.name,
    server: fallback.server,
  };
}

export function matchCurrentProxyProfile(
  state: ProxyStateDto | null,
  config: ProxyConfigDto | null,
): SavedProxySelection | null {
  if (!state?.enabled || !config) return null;
  const server = state.server.trim();
  if (!server) return null;
  const matched = config.server_profiles.find((profile) => profile.server.trim() === server);
  if (!matched) return null;
  return {
    serverProfileId: matched.profile_id,
    bypassProfileIds: config.default_bypass_profiles.filter((id) =>
      config.bypass_profiles.some((profile) => profile.profile_id === id),
    ),
    bypassLocal: config.bypass_local,
    name: matched.name,
    server: matched.server,
  };
}

export interface ProxyToggleResult {
  proxyState: ProxyStateDto | null;
  notice?: string;
  openProxySettings?: boolean;
}

export async function toggleProxyFromTray(
  current: ProxyStateDto | null,
  config: ProxyConfigDto | null,
): Promise<ProxyToggleResult> {
  if (current?.enabled) {
    const matched = matchCurrentProxyProfile(current, config);
    if (matched) {
      saveLastProxySelection(matched);
    }
    await disableProxy();
    const nextState = await getCurrentProxyState().catch(() => null);
    return {
      proxyState: nextState,
      notice: matched ? undefined : "当前代理未匹配已保存配置，下次开启将沿用默认配置",
    };
  }

  const resolved = resolveProxyProfileForEnable(config, loadLastProxySelection());
  if (!resolved) {
    return {
      proxyState: current,
      openProxySettings: true,
    };
  }

  saveLastProxySelection(resolved);
  await applyProxy(resolved.serverProfileId, resolved.bypassProfileIds, resolved.bypassLocal, {
    enabled: true,
    use_setup_script: current?.use_setup_script ?? false,
    setup_script_url: current?.setup_script_url ?? "",
    apply_manual: true,
    apply_setup_script: false,
  });
  const nextState = await getCurrentProxyState().catch(() => null);
  return { proxyState: nextState };
}

export async function toggleVoiceInputFromTray(settings: VoiceSettings | null): Promise<{
  settings: VoiceSettings;
  status: VoiceStatus | null;
}> {
  const base = settings ?? (await loadVoiceSettings());
  const next: VoiceSettings = { ...base, enabled: !base.enabled };
  await saveVoiceSettings(next);
  const status = await getVoiceStatus().catch(() => null);
  return { settings: next, status };
}

export async function loadTrayPopoverSnapshot(): Promise<TrayPopoverSnapshot> {
  const [meta, mcpEnabled, proxyState, proxyConfig, colorMode, voiceSettings, voiceStatus, scenesRes, sceneRun] =
    await Promise.all([
      getTrayPopoverMeta().catch(() => ({ version: "" })),
      getMcpEnabled().catch(() => false),
      getCurrentProxyState().catch(() => null),
      loadProxyConfig().catch(() => null),
      getWindowsColorMode().catch(() => ({ appsDark: false, systemDark: false })),
      loadVoiceSettings().catch(() => null),
      getVoiceStatus().catch(() => null),
      sceneApi.list().catch(() => ({ scenes: [] })),
      sceneApi.run().catch(() => null),
    ]);

  return {
    version: meta.version,
    mcpEnabled,
    proxyState,
    proxyConfig,
    colorMode,
    voiceSettings,
    voiceStatus,
    scenes: scenesRes.scenes,
    sceneRun,
  };
}

export function describeVoiceState(settings: VoiceSettings | null, status: VoiceStatus | null): string {
  if (!settings) return "不可用";
  if (!settings.enabled) return "已关闭";
  const phase = status?.overlay_phase || status?.phase || "";
  if (phase === "recording") return "正在聆听";
  if (phase === "recognizing") return "正在转写";
  if (phase === "polishing") return "正在整理";
  if (phase === "preparing") return "准备中";
  if (phase === "failed" || phase === "blocked") return "异常";
  return status?.recorder_ready === false ? "准备中" : "已就绪";
}

export function describeColorMode(mode: WindowsColorMode): { label: string; active: boolean } {
  if (mode.appsDark !== mode.systemDark) {
    return { label: "混合 · 点此统一", active: mode.appsDark };
  }
  return mode.appsDark ? { label: "深色", active: true } : { label: "浅色", active: false };
}

export function describeProxyState(
  state: ProxyStateDto | null,
  config: ProxyConfigDto | null,
  saved: SavedProxySelection | null,
): string {
  if (state?.enabled) {
    const matched = matchCurrentProxyProfile(state, config);
    return matched?.name || state.server || "已开启";
  }
  const fallback = resolveProxyProfileForEnable(config, saved);
  return fallback ? `直连 · ${fallback.name}` : "未配置";
}

export function summarizeSceneChanges(items: { label: string; before: string; after: string }[]): string[] {
  return items.map((item) => {
    const after = item.after.trim() || "—";
    return `${item.label} → ${after}`;
  });
}

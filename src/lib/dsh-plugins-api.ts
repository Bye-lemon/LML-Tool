import { Channel } from "@tauri-apps/api/core";
import { invokeCommand as invoke } from "@/lib/command-error";
import type {
  ApplyRequest,
  PluginInventory,
  PluginPlan,
  PluginRun,
  PluginRunEvent,
  PluginUpdateSettings,
  PluginVersion,
  RollbackCheckpoint,
  RuntimeProcess,
} from "@/types/dsh-plugins";

export function getDshPluginSettings(): Promise<PluginUpdateSettings> {
  return invoke<PluginUpdateSettings>("dsh_plugins_settings");
}

export function getDshPluginSettingsToken(): Promise<string> {
  return invoke<string>("dsh_plugins_settings_token");
}

export function saveDshPluginSettings(
  settings: PluginUpdateSettings,
  confirmToken: string,
): Promise<PluginUpdateSettings> {
  return invoke<PluginUpdateSettings>("dsh_plugins_save_settings", { settings, confirmToken });
}

export function getDshPluginInventory(profile?: string): Promise<PluginInventory> {
  return invoke<PluginInventory>("dsh_plugins_inventory", { profile: profile ?? null });
}

export function getDshPluginPlan(request: PlanRequest): Promise<PluginPlan> {
  return invoke<PluginPlan>("dsh_plugins_plan", { request });
}

export function getDshPluginVersions(
  name: string,
  installed: string,
  minReleaseAgeHours: number,
  profile?: string,
): Promise<PluginVersion[]> {
  return invoke<PluginVersion[]>("dsh_plugins_versions", {
    profile: profile ?? null,
    name,
    installed,
    minReleaseAgeHours,
  });
}

export interface PlanRequest {
  profile: string;
  plugins: string[];
  targets?: Record<string, string>;
  includeNested?: boolean;
  safeMode: boolean;
  allowPrerelease: boolean;
  minReleaseAgeHours: number;
  stopRuntime: boolean;
}

export function getDshPluginProcesses(profile?: string): Promise<RuntimeProcess[]> {
  return invoke<RuntimeProcess[]>("dsh_plugins_processes", { profile: profile ?? null });
}

export function getDshPluginApplyToken(profile: string, plugins: string[]): Promise<string> {
  return invoke<string>("dsh_plugins_apply_token", { profile, plugins });
}

export async function applyDshPluginUpdates(
  request: ApplyRequest,
  onEvent: (event: PluginRunEvent) => void,
): Promise<PluginRun> {
  const channel = new Channel<PluginRunEvent>();
  channel.onmessage = onEvent;
  return invoke<PluginRun>("dsh_plugins_apply", { request, onEvent: channel });
}

export function cancelDshPluginRun(): Promise<boolean> {
  return invoke<boolean>("dsh_plugins_cancel");
}

export function getDshPluginRollbackToken(profile: string, snapshot: string): Promise<string> {
  return invoke<string>("dsh_plugins_rollback_token", { profile, snapshot });
}

export async function rollbackDshPlugins(
  profile: string,
  snapshot: string,
  confirmToken: string,
  onEvent: (event: PluginRunEvent) => void,
): Promise<PluginRun> {
  const channel = new Channel<PluginRunEvent>();
  channel.onmessage = onEvent;
  return invoke<PluginRun>("dsh_plugins_rollback", { profile, snapshot, confirmToken, onEvent: channel });
}

export function listDshPluginSnapshots(profile?: string): Promise<RollbackCheckpoint[]> {
  return invoke<RollbackCheckpoint[]>("dsh_plugins_snapshots", { profile: profile ?? null });
}

export function getDshHome(): Promise<string> {
  return invoke<string>("dsh_plugins_home");
}

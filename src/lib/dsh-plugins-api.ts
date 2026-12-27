import { Channel } from "@tauri-apps/api/core";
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
import {
  commands as spectaCommands,
  type PluginRunEvent as SpectaPluginRunEvent,
} from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

export function getDshPluginSettings(): Promise<PluginUpdateSettings> {
  return wrapSpecta(spectaCommands.dshPluginsSettings()) as Promise<PluginUpdateSettings>;
}

export function getDshPluginSettingsToken(): Promise<string> {
  return wrapSpecta(spectaCommands.dshPluginsSettingsToken());
}

export function saveDshPluginSettings(
  settings: PluginUpdateSettings,
  confirmToken: string,
): Promise<PluginUpdateSettings> {
  return wrapSpecta(spectaCommands.dshPluginsSaveSettings(settings, confirmToken)) as Promise<PluginUpdateSettings>;
}

export function getDshPluginInventory(profile?: string): Promise<PluginInventory> {
  return wrapSpecta(spectaCommands.dshPluginsInventory(profile ?? null)) as Promise<PluginInventory>;
}

export function getDshPluginPlan(request: PlanRequest): Promise<PluginPlan> {
  return wrapSpecta(spectaCommands.dshPluginsPlan(request));
}

export function getDshPluginVersions(
  name: string,
  installed: string,
  minReleaseAgeHours: number,
  profile?: string,
): Promise<PluginVersion[]> {
  return wrapSpecta(spectaCommands.dshPluginsVersions(profile ?? null, name, installed, minReleaseAgeHours));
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
  return wrapSpecta(spectaCommands.dshPluginsProcesses(profile ?? null));
}

export function getDshPluginApplyToken(profile: string, plugins: string[]): Promise<string> {
  return wrapSpecta(spectaCommands.dshPluginsApplyToken(profile, plugins));
}

export async function applyDshPluginUpdates(
  request: ApplyRequest,
  onEvent: (event: PluginRunEvent) => void,
): Promise<PluginRun> {
  const channel = new Channel<SpectaPluginRunEvent>();
  channel.onmessage = (event) => onEvent(event as PluginRunEvent);
  return wrapSpecta(spectaCommands.dshPluginsApply(request, channel));
}

export function cancelDshPluginRun(): Promise<boolean> {
  return wrapSpecta(spectaCommands.dshPluginsCancel());
}

export function getDshPluginRollbackToken(profile: string, snapshot: string): Promise<string> {
  return wrapSpecta(spectaCommands.dshPluginsRollbackToken(profile, snapshot));
}

export async function rollbackDshPlugins(
  profile: string,
  snapshot: string,
  confirmToken: string,
  onEvent: (event: PluginRunEvent) => void,
): Promise<PluginRun> {
  const channel = new Channel<SpectaPluginRunEvent>();
  channel.onmessage = (event) => onEvent(event as PluginRunEvent);
  return wrapSpecta(spectaCommands.dshPluginsRollback(profile, snapshot, confirmToken, channel));
}

export function listDshPluginSnapshots(profile?: string): Promise<RollbackCheckpoint[]> {
  return wrapSpecta(spectaCommands.dshPluginsSnapshots(profile ?? null));
}

export function getDshHome(): Promise<string> {
  return wrapSpecta(spectaCommands.dshPluginsHome());
}

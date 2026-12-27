import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";
export type WifiSsidOperator = "equals" | "not_equals" | "in" | "not_in";
export interface WifiTrigger {
  enabled: boolean;
  operator: WifiSsidOperator;
  ssids: string[];
}
export interface WifiTriggerAttempt {
  at_ms: number;
  ssid: string;
  scene_id: string | null;
  scene_name: string | null;
  outcome: "applied" | "warning" | "failed" | "needs_confirmation" | "conflict" | "skipped";
  message: string;
}
export interface WifiTriggerStatus {
  available: boolean;
  message: string | null;
  connected: boolean;
  ssid: string | null;
  last: WifiTriggerAttempt | null;
}
export interface WifiSsidOptions {
  saved: string[];
  visible: string[];
  saved_error: string | null;
  visible_error: string | null;
}
export interface ModelsSelection {
  llm_service_id?: string | null;
  image_gen_service_id?: string | null;
  voice_llm_service_id?: string | null;
}

export interface EnvironmentScene {
  id: string;
  name: string;
  environment: { manager: string; profile_id: string }[];
  mirrors?: { source: string; scope: "env" | "file" | "both"; value: string }[];
  proxy: null | {
    enabled: boolean;
    server_profile_id: string;
    bypass_profile_ids: string[];
    bypass_local: boolean;
    sync_env?: boolean;
  };
  setup_script?: null | { enabled: boolean; url: string };
  network: null | { profile_id: string; interface: string };
  models?: ModelsSelection | null;
  triggers?: WifiTrigger[];
}
export interface ScenePreview {
  token: string;
  name: string;
  expires_in_seconds: number;
  one_click_ready?: boolean;
  items: { label: string; before: string; after: string }[];
}
export interface SceneResult {
  success: boolean;
  steps: { label: string; status: string; message: string }[];
  warning?: string | null;
}
export interface SceneRun {
  scene_id: string;
  name: string;
  state: "running" | "succeeded" | "failed" | "interrupted";
  started_at_ms: number;
  finished_at_ms: number | null;
  steps: SceneResult["steps"];
  warning: string | null;
}
export const sceneApi = {
  list: () =>
    wrapSpecta(spectaCommands.listEnvironmentScenes()) as Promise<{
      scenes: EnvironmentScene[];
      approvals: Record<string, string>;
    }>,
  save: (scene: EnvironmentScene) => wrapSpectaVoid(spectaCommands.saveEnvironmentScene(scene)),
  remove: (id: string) => wrapSpectaVoid(spectaCommands.deleteEnvironmentScene(id)),
  preview: (scene: EnvironmentScene) =>
    wrapSpecta(spectaCommands.previewEnvironmentScene(scene)) as Promise<ScenePreview>,
  apply: (token: string, remember = false) =>
    wrapSpecta(spectaCommands.applyEnvironmentScene(token, remember)) as Promise<SceneResult>,
  run: () => wrapSpecta(spectaCommands.getEnvironmentSceneRun()) as Promise<SceneRun | null>,
};
export const wifiTriggerApi = {
  status: () => wrapSpecta(spectaCommands.getWifiTriggerStatus()) as Promise<WifiTriggerStatus>,
};
export const wifiSsidApi = {
  options: () => wrapSpecta(spectaCommands.listWifiSsidOptions()),
};

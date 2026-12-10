import { invoke } from "@tauri-apps/api/core";
export interface EnvironmentScene {
  id: string;
  name: string;
  environment: { manager: string; profile_id: string }[];
  mirrors?: { source: string; scope: "env" | "file" | "both"; value: string }[];
  proxy: null | { enabled: boolean; server_profile_id: string; bypass_profile_ids: string[]; bypass_local: boolean };
  setup_script?: null | { enabled: boolean; url: string };
  network: null | { profile_id: string; interface: string };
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
  list: () => invoke<{ scenes: EnvironmentScene[] }>("list_environment_scenes"),
  save: (scene: EnvironmentScene) => invoke<void>("save_environment_scene", { scene }),
  remove: (id: string) => invoke<void>("delete_environment_scene", { id }),
  preview: (scene: EnvironmentScene) => invoke<ScenePreview>("preview_environment_scene", { scene }),
  apply: (token: string, remember = false) => invoke<SceneResult>("apply_environment_scene", { token, remember }),
  run: () => invoke<SceneRun | null>("get_environment_scene_run"),
};

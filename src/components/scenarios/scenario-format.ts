import type { EnvironmentScene, SceneRun } from "@/lib/environment-scenes";
import type {
  ImageGenServicesResponseDto,
  LlmRegistryDto,
  NetworkConfigDto,
  ProxyConfigDto,
} from "@/lib/tauri-commands";
import { proxyDisplay } from "@/lib/workbench-home";
import { wifiTriggerSummary } from "@/lib/wifi-trigger";

export interface ScenarioEnvManager {
  manager: string;
  label?: string;
  profiles: { profile_id: string; name: string }[];
}

export interface ScenarioConfigs {
  managers?: ScenarioEnvManager[];
  proxy?: ProxyConfigDto | null;
  network?: NetworkConfigDto | null;
  llm?: LlmRegistryDto | null;
  imageGen?: ImageGenServicesResponseDto | null;
}

export interface ScenarioDetailRow {
  key: string;
  value: string;
}

export interface ScenarioDetails {
  env: { count: number; rows: ScenarioDetailRow[] };
  mirrors: { count: number; rows: ScenarioDetailRow[] };
  proxy: { count: number; rows: ScenarioDetailRow[] };
  network: { count: number; rows: ScenarioDetailRow[] };
  models: { count: number; rows: ScenarioDetailRow[] };
  total: number;
}

export type ScenarioRecordState = "succeeded" | "failed" | "warning" | "interrupted" | "running";

export interface ScenarioRecord {
  id: string;
  at: number;
  from: string | null;
  to: string;
  sceneId: string;
  state: ScenarioRecordState;
}

export interface ScenarioHistoryEntry {
  id: string;
  at: number;
  from: string | null;
  to: string;
  sceneId: string;
  state: "succeeded" | "failed" | "warning";
}

export const SCENARIO_HISTORY_KEY = "lml-tool:scenario-history";

const MIRROR_LABELS: Record<string, string> = {
  npm: "npm",
  bun: "Bun",
  pip: "pip",
  uv: "uv",
  rustup: "Rust 工具链",
  cargo: "Cargo",
  go: "Go",
};

export function mirrorLabel(source: string) {
  return MIRROR_LABELS[source] ?? source;
}

export const SCENARIO_RECORD_LABELS: Record<ScenarioRecordState, string> = {
  succeeded: "成功",
  failed: "失败",
  warning: "有告警",
  interrupted: "中断",
  running: "进行中",
};

function envManager(configs: ScenarioConfigs, id: string) {
  return configs.managers?.find((item) => item.manager === id);
}

export function proxyCardValue(scene: EnvironmentScene, configs: ScenarioConfigs) {
  if (scene.proxy) {
    const syncSuffix = scene.proxy.sync_env === true ? " · 同步环境变量" : "";
    if (!scene.proxy.enabled) return `关闭${syncSuffix}`;
    const server = configs.proxy?.server_profiles.find((item) => item.profile_id === scene.proxy?.server_profile_id);
    return `${server ? proxyDisplay(server.server) : scene.proxy.server_profile_id || "启用"}${syncSuffix}`;
  }
  if (scene.setup_script) return scene.setup_script.enabled ? "PAC 脚本" : "关闭";
  return "不改动";
}

export function networkCardValue(scene: EnvironmentScene, configs: ScenarioConfigs) {
  if (!scene.network) return "不改动";
  const profile = configs.network?.profiles.find((item) => item.profile_id === scene.network?.profile_id);
  return profile?.ip || profile?.name || scene.network.profile_id;
}

export function modelsCount(scene: EnvironmentScene) {
  const m = scene.models;
  if (!m) return 0;
  return [m.llm_service_id, m.image_gen_service_id, m.voice_llm_service_id].filter((v) => v?.trim()).length;
}

function llmLabel(configs: ScenarioConfigs, id: string) {
  const svc = configs.llm?.services?.[id];
  return svc?.label?.trim() || id;
}

function imageGenLabel(configs: ScenarioConfigs, id: string) {
  const svc = configs.imageGen?.services?.find((item) => item.id === id);
  return svc?.label?.trim() || id;
}

export function modelsCardValue(scene: EnvironmentScene, configs: ScenarioConfigs) {
  const count = modelsCount(scene);
  if (count === 0) return "不改动";
  const m = scene.models!;
  const parts: string[] = [];
  if (m.llm_service_id?.trim()) parts.push(llmLabel(configs, m.llm_service_id.trim()));
  if (m.image_gen_service_id?.trim()) parts.push(imageGenLabel(configs, m.image_gen_service_id.trim()));
  if (m.voice_llm_service_id?.trim()) parts.push(`语音:${llmLabel(configs, m.voice_llm_service_id.trim())}`);
  return parts.join(" · ");
}

export function scenarioCardRows(scene: EnvironmentScene, configs: ScenarioConfigs) {
  return [
    { key: "环境变量", value: `${scene.environment.length} 项` },
    { key: "镜像源", value: `${scene.mirrors?.length ?? 0} 项` },
    { key: "代理", value: proxyCardValue(scene, configs) },
    { key: "IP · DNS", value: networkCardValue(scene, configs) },
    { key: "大模型", value: modelsCardValue(scene, configs) },
    { key: "触发", value: wifiTriggerSummary(scene.triggers) },
  ];
}

export function scenarioChips(scene: EnvironmentScene, configs: ScenarioConfigs) {
  return [
    `环境变量 ${scene.environment.length}`,
    `镜像源 ${scene.mirrors?.length ?? 0}`,
    `代理 ${proxyCardValue(scene, configs)}`,
    `IP · DNS ${networkCardValue(scene, configs)}`,
    `大模型 ${modelsCardValue(scene, configs)}`,
    `触发器 ${scene.triggers?.length ?? 0}`,
  ];
}

export function buildScenarioDetails(scene: EnvironmentScene, configs: ScenarioConfigs): ScenarioDetails {
  const envRows = scene.environment.map((item) => {
    const manager = envManager(configs, item.manager);
    const profile = manager?.profiles.find((entry) => entry.profile_id === item.profile_id);
    return { key: manager?.label || item.manager, value: profile?.name || item.profile_id };
  });
  const mirrorRows = (scene.mirrors ?? []).map((item) => ({
    key: mirrorLabel(item.source),
    value: item.value,
  }));
  const proxyRows: ScenarioDetailRow[] = [];
  if (scene.proxy?.enabled) {
    const server = configs.proxy?.server_profiles.find((item) => item.profile_id === scene.proxy?.server_profile_id);
    const bypass = (scene.proxy.bypass_profile_ids ?? []).map(
      (id) => configs.proxy?.bypass_profiles.find((item) => item.profile_id === id)?.name || id,
    );
    if (scene.proxy.bypass_local) bypass.push("本地地址");
    proxyRows.push(
      { key: "手动代理", value: "启用" },
      { key: "服务器", value: server ? proxyDisplay(server.server) : scene.proxy.server_profile_id || "—" },
      { key: "例外", value: bypass.join("、") || "—" },
    );
  } else {
    proxyRows.push({ key: "手动代理", value: scene.proxy ? "关闭" : "不改动" });
  }
  if (scene.proxy?.sync_env === true) proxyRows.push({ key: "环境变量", value: "同步环境变量" });
  proxyRows.push({
    key: "PAC 脚本",
    value: !scene.setup_script ? "不改动" : scene.setup_script.enabled ? "启用" : "关闭",
  });
  if (scene.setup_script?.enabled) proxyRows.push({ key: "脚本地址", value: scene.setup_script.url || "—" });
  const networkRows: ScenarioDetailRow[] = [];
  if (scene.network) {
    const profile = configs.network?.profiles.find((item) => item.profile_id === scene.network?.profile_id);
    networkRows.push({
      key: "网卡",
      value: profile
        ? `${profile.name} · ${scene.network.interface}`
        : `${scene.network.profile_id} · ${scene.network.interface}`,
    });
    if (profile) {
      networkRows.push(
        {
          key: "地址",
          value: profile.mode === "dhcp" ? "自动获取" : `${profile.ip}${profile.mask ? `/${profile.mask}` : ""}`,
        },
        { key: "网关", value: profile.gateway || "—" },
        { key: "DNS", value: profile.dns_display || "—" },
      );
    }
  } else {
    networkRows.push({ key: "网卡", value: "不改动" }, { key: "DNS", value: "不改动" });
  }
  const modelRows: ScenarioDetailRow[] = [];
  const models = scene.models;
  if (models?.llm_service_id?.trim()) {
    modelRows.push({ key: "LLM", value: llmLabel(configs, models.llm_service_id.trim()) });
  }
  if (models?.image_gen_service_id?.trim()) {
    modelRows.push({ key: "生图", value: imageGenLabel(configs, models.image_gen_service_id.trim()) });
  }
  if (models?.voice_llm_service_id?.trim()) {
    modelRows.push({ key: "语音", value: llmLabel(configs, models.voice_llm_service_id.trim()) });
  }
  const proxyCount = (scene.proxy ? 1 : 0) + (scene.setup_script ? 1 : 0);
  const networkCount = scene.network ? 1 : 0;
  return {
    env: { count: envRows.length, rows: envRows },
    mirrors: { count: mirrorRows.length, rows: mirrorRows },
    proxy: { count: proxyCount, rows: proxyRows },
    network: { count: networkCount, rows: networkRows },
    models: { count: modelRows.length, rows: modelRows },
    total: envRows.length + mirrorRows.length + proxyCount + networkCount + modelRows.length,
  };
}

export function formatScenarioTime(ms: number, now = Date.now()) {
  const date = new Date(ms);
  const today = new Date(now);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (date.toDateString() === today.toDateString()) return `今天 ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

export function readScenarioHistory(): ScenarioHistoryEntry[] {
  try {
    const raw = localStorage.getItem(SCENARIO_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is ScenarioHistoryEntry => {
        if (!entry || typeof entry !== "object") return false;
        const value = entry as Partial<ScenarioHistoryEntry>;
        return typeof value.id === "string" && typeof value.at === "number" && typeof value.to === "string";
      })
      .sort((left, right) => right.at - left.at);
  } catch {
    return [];
  }
}

export function appendScenarioHistory(entry: ScenarioHistoryEntry) {
  const next = [entry, ...readScenarioHistory().filter((item) => item.id !== entry.id)].slice(0, 20);
  try {
    localStorage.setItem(SCENARIO_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // History is supplementary to the backend run journal; storage failure must not block switching.
  }
  return next;
}

export function runRecord(run: SceneRun | null | undefined, local: ScenarioHistoryEntry[]): ScenarioRecord | null {
  if (!run) return null;
  const at = run.finished_at_ms ?? run.started_at_ms;
  const state: ScenarioRecordState = run.state === "succeeded" ? (run.warning ? "warning" : "succeeded") : run.state;
  const match = local.find((entry) => entry.sceneId === run.scene_id && Math.abs(entry.at - at) < 15_000);
  const earlier = local.filter((entry) => entry.at < run.started_at_ms).sort((left, right) => right.at - left.at)[0];
  return {
    id: `backend-${run.started_at_ms}-${run.scene_id}`,
    at,
    from: match?.from ?? earlier?.to ?? null,
    to: run.name,
    sceneId: run.scene_id,
    state,
  };
}

export function buildScenarioRecords(
  run: SceneRun | null | undefined,
  local: ScenarioHistoryEntry[],
): ScenarioRecord[] {
  const records: ScenarioRecord[] = [...local];
  const backend = runRecord(run, local);
  if (backend) {
    const at = backend.at;
    const index = records.findIndex((entry) => entry.sceneId === backend.sceneId && Math.abs(entry.at - at) < 15_000);
    if (index >= 0) records.splice(index, 1, backend);
    else records.push(backend);
  }
  return records.sort((left, right) => right.at - left.at);
}

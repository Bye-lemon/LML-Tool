export type PluginSourceKind = "npm" | "git" | "local" | "global";

export type PluginUpdateState = "outdated" | "current" | "prerelease" | "quarantined" | "local" | "unknown";

export interface PluginRow {
  name: string;
  versionSpec: string;
  installed: string;
  latest: string;
  source: PluginSourceKind;
  state: PluginUpdateState;
  registry: string;
  isolationHours: number;
  publishedAt: string;
  note: string;
}

export interface PluginInventory {
  profile: string;
  rows: PluginRow[];
  registry: string;
  pnpm: string;
  node: string;
  dshVersion: string;
}

export interface PluginChange {
  name: string;
  current: string;
  target: string;
  scope: string;
  from: string;
  to: string;
  reason: string;
}

export interface RuntimeProcess {
  name: string;
  pid: number;
  port: number;
  version: string;
  startCommand: string;
  stopCommand: string;
  statusCommand: string;
  selfRestart: boolean;
  stopNow: boolean;
}

export interface SystemCheck {
  nodeVersion: string;
  nodeOk: boolean;
  diskFreeBytes: number;
  diskNeededBytes: number;
  writable: boolean;
}

export interface PluginPlan {
  profile: string;
  strategy: string;
  requireFrozen: boolean;
  changes: PluginChange[];
  processes: RuntimeProcess[];
  skipped: string[];
  notes: string[];
  warnings: string[];
  system: SystemCheck;
  command: string;
  exitCodeOnApply: number;
}

export interface PluginUpdateSettings {
  profile: string;
  safeMode: boolean;
  allowPrerelease: boolean;
  minReleaseAgeHours: number;
  stopRuntime: boolean;
  verifyRuntime: boolean;
  autoSnapshot: boolean;
}

export interface ApplyRequest {
  profile: string;
  plugins: string[];
  /** 插件名 → 目标版本；缺省时取 registry 最新版。 */
  targets?: Record<string, string>;
  confirmToken: string;
  dryRun?: boolean;
}

export interface PluginVersion {
  version: string;
  publishedAt: string;
  installed: boolean;
  latest: boolean;
  cooling: boolean;
  prerelease: boolean;
}

export interface PluginRunEvent {
  kind: "phase" | "log" | "done" | string;
  plugin: string;
  message: string;
  progress: number;
  phase: string;
}

export interface PluginRun {
  ok: boolean;
  /** 用户取消或超时被杀，而不是安装本身失败。 */
  cancelled: boolean;
  strategy: string;
  message: string;
  steps: string[];
  snapshot: string | null;
}

export interface RollbackCheckpoint {
  id: string;
  at: string;
  reason: string;
}

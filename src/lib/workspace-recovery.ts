import { useSyncExternalStore } from "react";

export type SavedDrafts = { text: string; drafts: Record<string, { primary: string; secondary: string }> };
export type RecoveryRecord = SavedDrafts & { version: 1; savedAt: number; tasks: string[] };
export const RECOVERY_ENABLED_KEY = "lml-tool-workspace-recovery-enabled";
export const RECOVERY_DATA_KEY = "lml-tool-workspace-recovery-v1";
const LIMIT = 1024 * 1024;

export function parseRecovery(raw: string): RecoveryRecord {
  if (new TextEncoder().encode(raw).length > LIMIT) throw new Error("草稿超过 1 MiB，无法恢复。");
  const value = JSON.parse(raw) as RecoveryRecord;
  if (
    !value ||
    value.version !== 1 ||
    typeof value.text !== "string" ||
    !Number.isFinite(value.savedAt) ||
    !Number.isFinite(new Date(value.savedAt).getTime()) ||
    !value.drafts ||
    typeof value.drafts !== "object" ||
    Array.isArray(value.drafts) ||
    !Array.isArray(value.tasks) ||
    value.tasks.length > 100 ||
    value.tasks.some((task) => typeof task !== "string")
  )
    throw new Error("草稿格式无效，未恢复内容。");
  for (const [scope, draft] of Object.entries(value.drafts)) {
    if (
      !/^\/nlp(?:\/[a-z0-9-]+)*$/.test(scope) ||
      !draft ||
      typeof draft.primary !== "string" ||
      typeof draft.secondary !== "string"
    )
      throw new Error("草稿内容无效，未恢复内容。");
  }
  return value;
}

let enabled = false;
let pending: RecoveryRecord | null = null;
let error = "";
let readFailed = false;
try {
  enabled = localStorage.getItem(RECOVERY_ENABLED_KEY) === "1";
  if (enabled) {
    const raw = localStorage.getItem(RECOVERY_DATA_KEY);
    if (raw) {
      const record = parseRecovery(raw);
      if (
        record.text ||
        record.tasks.length ||
        Object.values(record.drafts).some((draft) => draft.primary || draft.secondary)
      )
        pending = record;
    }
  }
} catch {
  readFailed = true;
  error = "无法读取本机草稿，已暂停自动保存；当前输入仍可使用。可在设置中关闭草稿保存以清除旧记录后重新开启。";
}
let snapshot = { enabled, pending, error };
const listeners = new Set<() => void>();
let current: SavedDrafts = { text: "", drafts: {} };
let tasks: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
function notify() {
  snapshot = { enabled, pending, error };
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useWorkspaceRecovery() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}

export function flushRecovery() {
  clearTimeout(timer);
  timer = undefined;
  if (!enabled || pending || readFailed) return;
  try {
    const raw = JSON.stringify({ version: 1, savedAt: Date.now(), ...current, tasks });
    if (new TextEncoder().encode(raw).length > LIMIT)
      throw new Error("草稿超过 1 MiB；本次修改未保存，保留上次成功保存的内容。");
    localStorage.setItem(RECOVERY_DATA_KEY, raw);
    if (error) {
      error = "";
      notify();
    }
  } catch (cause) {
    error =
      cause instanceof Error && cause.message.startsWith("草稿超过")
        ? cause.message
        : "本机草稿保存失败；本次修改未保存，请先导出重要内容。";
    notify();
  }
}
export function stageRecoveryDrafts(value: SavedDrafts) {
  current = value;
  if (!enabled || pending) return;
  clearTimeout(timer);
  timer = setTimeout(flushRecovery, 400);
}
export function stageRecoveryTasks(value: string[]) {
  if (tasks.length === value.length && tasks.every((task, index) => task === value[index])) return;
  tasks = value;
  flushRecovery();
}
export function setRecoveryEnabled(value: boolean) {
  try {
    localStorage.setItem(RECOVERY_ENABLED_KEY, value ? "1" : "0");
    enabled = value;
    pending = null;
    if (!value) {
      clearTimeout(timer);
      localStorage.removeItem(RECOVERY_DATA_KEY);
    }
    readFailed = false;
    error = "";
    notify();
    flushRecovery();
  } catch {
    error = "无法更新草稿保存设置，请重试。";
    notify();
  }
}
export function resolveRecovery() {
  pending = null;
  notify();
  flushRecovery();
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushRecovery);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushRecovery();
  });
}

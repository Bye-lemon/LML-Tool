import { LEGACY_TOOL_ID_TO_HUB } from "@/lib/tools-constants";

const PINNED_TOOLS_KEY = "lml-pinned-tools";
const RECENT_TOOLS_KEY = "lml-recent-tools";
const RECENT_ACTIONS_KEY = "lml-recent-actions";
const ALWAYS_SHOW_TABLE_ACTIONS_KEY = "lml-always-show-table-actions";
export const PINNED_TOOLS_CHANGED = "lml-pinned-tools-changed";

function migrateToolId(id: string): string {
  return LEGACY_TOOL_ID_TO_HUB[id] ?? id;
}

export interface RecentToolEntry {
  id: string;
  at: number;
}

export interface RecentActionEntry {
  id: string;
  label: string;
  at: number;
  path?: string;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function getPinnedToolIds(): string[] {
  const raw = readJson<string[]>(PINNED_TOOLS_KEY, []);
  const next = [...new Set(raw.map(migrateToolId))];
  if (next.length !== raw.length || next.some((id, i) => id !== raw[i])) {
    writeJson(PINNED_TOOLS_KEY, next);
  }
  return next;
}

export function isToolPinned(id: string): boolean {
  return getPinnedToolIds().includes(id);
}

export function togglePinnedTool(id: string): string[] {
  const set = new Set(getPinnedToolIds());
  if (set.has(id)) set.delete(id);
  else set.add(id);
  const next = [...set];
  writeJson(PINNED_TOOLS_KEY, next);
  window.dispatchEvent(new Event(PINNED_TOOLS_CHANGED));
  return next;
}

export function recordToolVisit(id: string) {
  if (id === "home" || id === "settings") return;
  const hubId = migrateToolId(id);
  const list = readJson<RecentToolEntry[]>(RECENT_TOOLS_KEY, []).filter((e) => migrateToolId(e.id) !== hubId);
  list.unshift({ id: hubId, at: Date.now() });
  writeJson(RECENT_TOOLS_KEY, list.slice(0, 12));
}

export function getRecentTools(limit = 6): RecentToolEntry[] {
  const raw = readJson<RecentToolEntry[]>(RECENT_TOOLS_KEY, []);
  const seen = new Set<string>();
  const next: RecentToolEntry[] = [];
  for (const e of raw) {
    const id = migrateToolId(e.id);
    if (seen.has(id)) continue;
    seen.add(id);
    next.push({ id, at: e.at });
  }
  if (JSON.stringify(next) !== JSON.stringify(raw)) {
    writeJson(RECENT_TOOLS_KEY, next.slice(0, 12));
  }
  return next.slice(0, limit);
}

export function recordRecentAction(entry: Omit<RecentActionEntry, "at">) {
  const list = readJson<RecentActionEntry[]>(RECENT_ACTIONS_KEY, []).filter((e) => e.id !== entry.id);
  list.unshift({ ...entry, at: Date.now() });
  writeJson(RECENT_ACTIONS_KEY, list.slice(0, 20));
}

export function getRecentActions(limit = 8): RecentActionEntry[] {
  return readJson<RecentActionEntry[]>(RECENT_ACTIONS_KEY, []).slice(0, limit);
}

export function getAlwaysShowTableActions(): boolean {
  return localStorage.getItem(ALWAYS_SHOW_TABLE_ACTIONS_KEY) === "1";
}

export function setAlwaysShowTableActions(value: boolean) {
  localStorage.setItem(ALWAYS_SHOW_TABLE_ACTIONS_KEY, value ? "1" : "0");
}

export function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

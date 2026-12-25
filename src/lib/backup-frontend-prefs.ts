import { THEME_KEY } from "./tools-constants";

/**
 * 界面与工具偏好段（ui_preferences）的白名单 localStorage 键。
 * 只导出/写回这些键；临时历史、分栏宽度等不在白名单内的键绝不触碰。
 */
export const BACKUP_FRONTEND_PREF_KEYS = [
  "lml-tool-enabled-tools",
  "lml-pinned-tools",
  "lml-always-show-table-actions",
  "lml-tool-theme",
  "lml-windows-accent",
  "lml-tool-todo-inbox",
  "doc-lint-disabled-rules",
  "doc-lint-rule-presets",
  "doc-lint-unified-fonts",
  "lml-tool.image-gen.models.v1",
  "lml-nlp-source",
  "model-memory:params",
] as const;

const WHITELIST = new Set<string>(BACKUP_FRONTEND_PREF_KEYS);

export function isBackupFrontendPrefKey(key: string): boolean {
  return WHITELIST.has(key);
}

/** 采集白名单内已存在的 localStorage 键；不在白名单内的键不采集。 */
export function collectBackupFrontendPrefs(): Record<string, string> {
  const prefs: Record<string, string> = {};
  for (const key of BACKUP_FRONTEND_PREF_KEYS) {
    const value = window.localStorage.getItem(key);
    if (value !== null && value !== "") prefs[key] = value;
  }
  return prefs;
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // 非 JSON 或非对象：Merge 时按标量整体替换。
  }
  return null;
}

function deepMergeJsonObject(
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...current };
  for (const [key, incomingValue] of Object.entries(incoming)) {
    const currentValue = merged[key];
    if (
      currentValue !== null &&
      typeof currentValue === "object" &&
      !Array.isArray(currentValue) &&
      incomingValue !== null &&
      typeof incomingValue === "object" &&
      !Array.isArray(incomingValue)
    ) {
      merged[key] = deepMergeJsonObject(
        currentValue as Record<string, unknown>,
        incomingValue as Record<string, unknown>,
      );
    } else {
      merged[key] = incomingValue;
    }
  }
  return merged;
}

function mergePrefValue(existing: string | null, incoming: string): string {
  const existingObject = parseJsonObject(existing);
  const incomingObject = parseJsonObject(incoming);
  if (existingObject && incomingObject) {
    return JSON.stringify(deepMergeJsonObject(existingObject, incomingObject));
  }
  return incoming;
}

function resolveEffectiveTheme(mode: string): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

function notifyThemeChanged(mode: string): void {
  document.documentElement.setAttribute("data-theme", resolveEffectiveTheme(mode));
  document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: mode } }));
}

/** 导出供单测验证 system 模式下按 matchMedia 解析 data-theme（不硬编码 dark）。 */
export const __testing = { resolveEffectiveTheme, notifyThemeChanged };

/**
 * 把导入结果中的前端偏好写回 localStorage。
 * - Merge：只合并/覆盖备份中存在的白名单键；JSON 对象递归深合并，数组/标量整体替换；保留本地其余白名单键。
 * - Replace：清除备份中不存在的白名单键，仅保留备份中的白名单键。
 * - 白名单外键绝不触碰。
 * - importedThemeMode（general.theme_mode）在 ui_preferences 未携带不同的 lml-tool-theme 时同步主题缓存。
 */
export function applyImportedFrontendPrefs(
  mode: "merge" | "replace",
  prefs: Record<string, string> | undefined | null,
  importedThemeMode?: string | null,
): void {
  const incoming: Record<string, string> = {};
  for (const [key, value] of Object.entries(prefs ?? {})) {
    if (WHITELIST.has(key)) incoming[key] = value;
  }

  if (mode === "replace") {
    for (const key of BACKUP_FRONTEND_PREF_KEYS) {
      if (!(key in incoming)) window.localStorage.removeItem(key);
    }
    for (const [key, value] of Object.entries(incoming)) {
      window.localStorage.setItem(key, value);
    }
  } else {
    for (const [key, value] of Object.entries(incoming)) {
      const existing = window.localStorage.getItem(key);
      window.localStorage.setItem(key, mergePrefValue(existing, value));
    }
  }

  const explicitTheme = incoming[THEME_KEY];
  const hasThemeMode = typeof importedThemeMode === "string" && ["light", "dark", "system"].includes(importedThemeMode);
  if (hasThemeMode && (explicitTheme === undefined || explicitTheme === importedThemeMode)) {
    window.localStorage.setItem(THEME_KEY, importedThemeMode);
    notifyThemeChanged(importedThemeMode);
  }
}

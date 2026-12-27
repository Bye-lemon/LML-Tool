import {
  ENABLED_TOOLS_KEY,
  LEGACY_TOOL_ID_TO_HUB,
  SIDEBAR_EXPANDED_KEY,
  SIDEBAR_GROUPS_KEY,
  TOOLS,
} from "./tools-constants";

export {
  CONFIG_FEATURE_TO_TOOL_IDS,
  ENABLED_TOOLS_KEY,
  LEGACY_TOOL_ID_TO_HUB,
  SIDEBAR_EXPANDED_KEY,
  SIDEBAR_GROUPS_KEY,
  THEME_KEY,
} from "./tools-constants";

export type { ThemeMode, ToolDef, ToolId } from "./tools-constants";

export { getThemeMode, isTauriRuntime, TOOLS } from "./tools-constants";

const THEME_COLOR: Record<"light" | "dark", string> = {
  light: "#F3F3F3",
  dark: "#202020",
};

export function syncThemeColorMeta(resolvedTheme: "light" | "dark") {
  const meta = document.querySelector('meta[name="theme-color"]');

  if (meta) {
    meta.setAttribute("content", THEME_COLOR[resolvedTheme]);
  }
}

/** 升级后默认开启、避免旧 localStorage 漏掉的新工具 */
const UPGRADE_TOOLS_DISCOVERED_KEY = "lml-tool-upgrade-tools-discovered";
const DEFAULT_ON_UPGRADE_TOOL_IDS = ["toolchains", "ports"] as const;
const DISCOVERED_TOOLS = {
  "smart-input": "lml-tool-smart-input-discovered",
  "code-stats": "lml-tool-code-stats-discovered",
  "doc-lint": "lml-tool-doc-lint-discovered",
  "font-lab": "lml-tool-font-lab-discovered",
  "ssh-config": "lml-tool-ssh-config-discovered",
  "port-forward": "lml-tool-port-forward-discovered",
  "dsh-plugins": "lml-tool-dsh-plugins-discovered",
  "proxy-convert": "lml-tool-proxy-convert-discovered",
  scenarios: "lml-tool-scenarios-discovered",
} as const;

/** Old discovery keys still count as discovered so an explicit disable survives the rename. */
const LEGACY_DISCOVERED_TOOL_KEYS: Record<string, readonly string[]> = {
  "smart-input": ["lml-tool-minimax-discovered"],
};

function isToolDiscovered(id: string, key: string) {
  if (localStorage.getItem(key) === "1") return true;
  return (LEGACY_DISCOVERED_TOOL_KEYS[id] ?? []).some((legacyKey) => localStorage.getItem(legacyKey) === "1");
}

function markToolsDiscovered() {
  for (const key of Object.values(DISCOVERED_TOOLS)) localStorage.setItem(key, "1");
}

export function loadEnabledTools(): Set<string> | null {
  try {
    const raw = localStorage.getItem(ENABLED_TOOLS_KEY);

    if (!raw) {
      markToolsDiscovered();
      return null;
    }

    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) return null;

    const validIds = new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));

    const loaded = new Set<string>();
    let migrated = false;
    for (const id of parsed) {
      if (typeof id !== "string") continue;
      if (validIds.has(id)) {
        loaded.add(id);
        continue;
      }
      const hub = LEGACY_TOOL_ID_TO_HUB[id];
      if (hub && validIds.has(hub)) {
        loaded.add(hub);
        migrated = true;
      }
    }

    for (const id of localStorage.getItem(UPGRADE_TOOLS_DISCOVERED_KEY) === "1" ? [] : DEFAULT_ON_UPGRADE_TOOL_IDS) {
      if (validIds.has(id) && !loaded.has(id)) {
        loaded.add(id);
        migrated = true;
      }
    }

    // Introduce each tool once, while preserving a later explicit disable.
    for (const [id, key] of Object.entries(DISCOVERED_TOOLS)) {
      if (isToolDiscovered(id, key)) continue;
      loaded.add(id);
      migrated = true;
    }

    if (migrated) {
      saveEnabledTools(loaded);
    }

    return loaded;
  } catch {
    return null;
  }
}

export function saveEnabledTools(ids: Iterable<string>) {
  try {
    localStorage.setItem(ENABLED_TOOLS_KEY, JSON.stringify(Array.from(ids)));
    localStorage.setItem(UPGRADE_TOOLS_DISCOVERED_KEY, "1");
    markToolsDiscovered();
  } catch {
    /* ignore */
  }
}

export function loadSidebarExpanded(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_EXPANDED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarExpanded(expanded: boolean) {
  try {
    localStorage.setItem(SIDEBAR_EXPANDED_KEY, expanded ? "1" : "0");
  } catch {
    /* ignore */
  }
}

const LEGACY_SIDEBAR_GROUP_KEYS: Record<string, string> = {
  minimax: "smart-input",
};

export function loadSidebarGroupsExpanded(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(SIDEBAR_GROUPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "boolean") result[key] = value;
    }
    for (const [legacyKey, key] of Object.entries(LEGACY_SIDEBAR_GROUP_KEYS)) {
      if (!(legacyKey in result)) continue;
      if (!(key in result)) result[key] = result[legacyKey];
      delete result[legacyKey];
    }
    return result;
  } catch {
    return {};
  }
}

export function saveSidebarGroupsExpanded(state: Record<string, boolean>) {
  try {
    localStorage.setItem(SIDEBAR_GROUPS_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

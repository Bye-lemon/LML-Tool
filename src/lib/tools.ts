import {
  ENABLED_TOOLS_KEY,
  LEGACY_TOOL_ID_TO_HUB,
  SIDEBAR_EXPANDED_KEY,
  SIDEBAR_GROUPS_KEY,
  TOOLS,
} from "./tools-constants";

export {
  ENABLED_TOOLS_KEY,
  SIDEBAR_EXPANDED_KEY,
  SIDEBAR_GROUPS_KEY,
  CONFIG_FEATURE_TO_TOOL_IDS,
  LEGACY_TOOL_ID_TO_HUB,
  THEME_KEY,
} from "./tools-constants";

export type { ToolId, ToolDef, ThemeMode } from "./tools-constants";

export { TOOLS, isTauriRuntime, getThemeMode } from "./tools-constants";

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
const DEFAULT_ON_UPGRADE_TOOL_IDS = ["toolchains", "mirrors", "ports"] as const;
const CODE_STATS_DISCOVERED_KEY = "lml-tool-code-stats-discovered";
const FONT_LAB_DISCOVERED_KEY = "lml-tool-font-lab-discovered";
const AGENT_TRACE_DISCOVERED_KEY = "lml-tool-agent-trace-discovered";

export function loadEnabledTools(): Set<string> | null {
  try {
    const raw = localStorage.getItem(ENABLED_TOOLS_KEY);

    if (!raw) {
      localStorage.setItem(CODE_STATS_DISCOVERED_KEY, "1");
      localStorage.setItem(FONT_LAB_DISCOVERED_KEY, "1");
      localStorage.setItem(AGENT_TRACE_DISCOVERED_KEY, "1");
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

    // Introduce this tool once, while preserving a later explicit disable.
    if (localStorage.getItem(AGENT_TRACE_DISCOVERED_KEY) !== "1") {
      loaded.add("agent-trace");
      migrated = true;
    }
    if (localStorage.getItem(CODE_STATS_DISCOVERED_KEY) !== "1") {
      loaded.add("code-stats");
      migrated = true;
    }
    if (localStorage.getItem(FONT_LAB_DISCOVERED_KEY) !== "1") {
      loaded.add("font-lab");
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
    localStorage.setItem(CODE_STATS_DISCOVERED_KEY, "1");
    localStorage.setItem(FONT_LAB_DISCOVERED_KEY, "1");
    localStorage.setItem(AGENT_TRACE_DISCOVERED_KEY, "1");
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

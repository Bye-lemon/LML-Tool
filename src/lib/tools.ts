import { ENABLED_TOOLS_KEY, SIDEBAR_EXPANDED_KEY, TOOLS } from "./tools-constants";

export {
  ENABLED_TOOLS_KEY,
  SIDEBAR_EXPANDED_KEY,
  CONFIG_FEATURE_TO_TOOL_IDS,
  THEME_KEY,
} from "./tools-constants";

export type { ToolId, ToolDef, ThemeMode } from "./tools-constants";
export { TOOLS, isTauriRuntime, getThemeMode } from "./tools-constants";

const THEME_COLOR: Record<"light" | "dark", string> = {
  light: "#f8f8f2",
  dark: "#282a36",
};

export function syncThemeColorMeta(resolvedTheme: "light" | "dark") {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", THEME_COLOR[resolvedTheme]);
  }
}

export function loadEnabledTools(): Set<string> | null {
  try {
    const raw = localStorage.getItem(ENABLED_TOOLS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const validIds = new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
    return new Set(parsed.filter((id): id is string => typeof id === "string" && validIds.has(id)));
  } catch {
    return null;
  }
}

export function saveEnabledTools(ids: Iterable<string>) {
  try {
    localStorage.setItem(ENABLED_TOOLS_KEY, JSON.stringify(Array.from(ids)));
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

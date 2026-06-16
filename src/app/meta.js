/** @deprecated Use @/lib/tools and @/lib/icons — kept for tray/webstack JS modules */
export {
  THEME_KEY,
  SKIN_KEY,
  ENABLED_TOOLS_KEY,
  UI_SKINS,
  TOOLS,
  LML_CONFIG_CHANGED_EVENT,
  CONFIG_FEATURE_TO_TOOL_IDS,
  isTauriRuntime,
  getUiSkin,
  applyUiSkin,
  setUiSkin,
  getTheme,
  getThemeMode,
  applyTheme,
  setTheme,
  setThemeMode,
  loadEnabledTools,
  saveEnabledTools,
} from "../lib/tools.ts";

export { NAV_ICONS, ICON_SETTINGS, ICON_PAGE_AGENT, SUN_ICON, MOON_ICON } from "../lib/icons.ts";

export function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

export function titleWithHint(title, hint) {
  const q = typeof hint === "string" && hint ? hint : "";
  return `${escapeHtml(title)}<abbr class="hint-trigger" title="${escapeHtml(q)}" aria-label="说明">?</abbr>`;
}

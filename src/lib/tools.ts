export const THEME_KEY = "lml-tool-theme";
export const SKIN_KEY = "lml-tool-ui-skin";
export const ENABLED_TOOLS_KEY = "lml-tool-enabled-tools";
export const SIDEBAR_EXPANDED_KEY = "lml-tool-sidebar-expanded";

export const LML_CONFIG_CHANGED_EVENT = "lml-config-changed";

export const CONFIG_FEATURE_TO_TOOL_IDS: Record<string, string[]> = {
  ec2: ["ec2"],
  nav: ["nav"],
  network: ["net"],
  proxy: ["net"],
  env: ["env"],
};

export type ToolId = "home" | "ec2" | "net" | "env" | "nav" | "pdf-viewer" | "settings";

export interface ToolDef {
  id: ToolId | string;
  label: string;
  tags?: string[];
  desc?: string;
  disabled?: boolean;
}

export const TOOLS: ToolDef[] = [
  { id: "home", label: "Home" },
  { id: "ec2", label: "EC2 机器", tags: ["云服务", "AWS"], desc: "管理 EC2 实例开关机、重启与状态" },
  { id: "net", label: "网络", tags: ["系统", "网络"], desc: "切换网卡 IP 配置（DHCP / 静态）" },
  { id: "env", label: "环境变量", tags: ["开发", "系统"], desc: "管理 NPM/PIP/UV/Rustup/OpenAI 等用户级环境变量 profile" },
  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "分组管理常用链接，一键打开" },
  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 中的注释与批注" },
];

export const UI_SKINS = [
  { id: "industrial", label: "工业默认", subtitle: "Industrial", desc: "暖石色底 + 青绿强调，当前默认风格" },
  { id: "neon-shrine", label: "NEON SHRINE 终端神社", subtitle: "Retro Cyber JP", desc: "霓虹粉青 · 鸟居侧栏 · 透视网格 · 符咒标签（推荐暗色）" },
  { id: "dracula", label: "Dracula", subtitle: "Classic Dark IDE", desc: "经典 Dracula 配色 · 紫粉强调 · 代码编辑器气质（推荐暗色）" },
] as const;

export type SkinId = (typeof UI_SKINS)[number]["id"];
export type ThemeMode = "light" | "dark" | "system";

const VALID_SKIN_IDS = new Set(UI_SKINS.map((s) => s.id));

const THEME_COLOR_BY_SKIN: Record<string, { light: string; dark: string }> = {
  industrial: { light: "#f5f4f0", dark: "#0f0f10" },
  "neon-shrine": { light: "#1a1024", dark: "#0a0612" },
  dracula: { light: "#f8f8f2", dark: "#14151c" },
};

function normalizeSkinId(skin: string | null | undefined): SkinId {
  if (skin === "gateway") return "industrial";
  return typeof skin === "string" && VALID_SKIN_IDS.has(skin as SkinId) ? (skin as SkinId) : "industrial";
}

export function isTauriRuntime() {
  return typeof window !== "undefined" && !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
}

export function getUiSkin(): SkinId {
  return normalizeSkinId(localStorage.getItem(SKIN_KEY));
}

function syncThemeColorMeta() {
  const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const skinAttr = document.documentElement.getAttribute("data-skin") || "industrial";
  const skin = normalizeSkinId(skinAttr);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLOR_BY_SKIN[skin]?.[theme] ?? THEME_COLOR_BY_SKIN.industrial[theme]);
}

export function applyUiSkin(skin: string) {
  const id = normalizeSkinId(skin);
  if (id === "industrial") document.documentElement.removeAttribute("data-skin");
  else document.documentElement.setAttribute("data-skin", id);
  syncThemeColorMeta();
}

export function setUiSkin(skin: string): SkinId {
  const id = normalizeSkinId(skin);
  localStorage.setItem(SKIN_KEY, id);
  applyUiSkin(id);
  return id;
}

export function getTheme(): "light" | "dark" {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getThemeMode(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "dark" || saved === "light" ? saved : "system";
}

export function applyTheme(theme: "light" | "dark") {
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.classList.toggle("dark", theme === "dark");
  syncThemeColorMeta();
}

export function setTheme(theme: "light" | "dark") {
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
}

export function setThemeMode(mode: ThemeMode): "light" | "dark" {
  if (mode === "dark" || mode === "light") {
    setTheme(mode);
    return mode;
  }
  localStorage.removeItem(THEME_KEY);
  const resolved = getTheme();
  applyTheme(resolved);
  return resolved;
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

export function initTheme() {
  applyTheme(getTheme());
  applyUiSkin(getUiSkin());
}

/**
 * 布局元数据：主题、工具列表、图标与跨页事件名（由 app.js 引用，减轻单文件体积）。
 */

export const THEME_KEY = "lml-tool-theme";
export const SKIN_KEY = "lml-tool-ui-skin";
export const ENABLED_TOOLS_KEY = "lml-tool-enabled-tools";

/** 可选 UI 皮肤 */
export const UI_SKINS = [
  {
    id: "industrial",
    label: "工业默认",
    subtitle: "Industrial",
    desc: "暖石色底 + 青绿强调，当前默认风格",
  },
  {
    id: "neon-shrine",
    label: "NEON SHRINE 终端神社",
    subtitle: "Retro Cyber JP",
    desc: "霓虹粉青 · 鸟居侧栏 · 透视网格 · 符咒标签（推荐暗色）",
  },
  {
    id: "dracula",
    label: "Dracula",
    subtitle: "Classic Dark IDE",
    desc: "经典 Dracula 配色 · 紫粉强调 · 代码编辑器气质（推荐暗色）",
  },
];

const VALID_SKIN_IDS = new Set(UI_SKINS.map((s) => s.id));

function normalizeSkinId(skin) {
  if (skin === "gateway") return "industrial";
  return typeof skin === "string" && VALID_SKIN_IDS.has(skin) ? skin : "industrial";
}

const THEME_COLOR_BY_SKIN = {
  industrial: { light: "#f5f4f0", dark: "#0f0f10" },
  "neon-shrine": { light: "#1a1024", dark: "#0a0612" },
  dracula: { light: "#f8f8f2", dark: "#14151c" },
};

export function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

/** 标题后附加「?」悬停浮窗说明（规范：所有页统一使用） */
export function titleWithHint(title, hint) {
  const q = typeof hint === "string" && hint ? hint : "";
  return `${escapeHtml(title)}<abbr class="hint-trigger" title="${escapeHtml(q)}" aria-label="说明">?</abbr>`;
}

/**
 * 工具页统一顶栏（与设置页 settings-console-head 同系）。
 * lead / note 可含受信任 HTML；title / kicker 会转义。
 */
export function renderToolPageHead({ kicker, title, lead, note, actionsHtml = "", className = "" }) {
  const classes = ["settings-console-head", "tool-page-head", className].filter(Boolean).join(" ");
  const titleBlock = actionsHtml
    ? `<div class="tool-page-head-row"><h1 class="settings-page-title">${escapeHtml(title)}</h1><div class="tool-page-head-actions">${actionsHtml}</div></div>`
    : `<h1 class="settings-page-title">${escapeHtml(title)}</h1>`;
  return `
    <header class="${classes}">
      ${kicker ? `<span class="settings-console-kicker">${escapeHtml(kicker)}</span>` : ""}
      ${titleBlock}
      ${lead ? `<p class="settings-console-lead">${lead}</p>` : ""}
      ${note ? `<p class="settings-console-note">${note}</p>` : ""}
    </header>
  `.trim();
}

export function loadEnabledTools() {
  try {
    const raw = localStorage.getItem(ENABLED_TOOLS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const stringIds = parsed.filter((id) => typeof id === "string");
    const validIds = new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
    const ids = stringIds.filter((id) => validIds.has(id));
    return new Set(ids);
  } catch {
    return null;
  }
}

export function saveEnabledTools(ids) {
  try {
    const arr = Array.isArray(ids) ? ids : Array.from(ids || []);
    localStorage.setItem(ENABLED_TOOLS_KEY, JSON.stringify(arr));
  } catch {
    // ignore
  }
}

export function isTauriRuntime() {
  return typeof window !== "undefined" && !!window.__TAURI_INTERNALS__;
}

export function getUiSkin() {
  const saved = localStorage.getItem(SKIN_KEY);
  return normalizeSkinId(saved);
}

export function applyUiSkin(skin) {
  const id = normalizeSkinId(skin);
  if (id === "industrial") {
    document.documentElement.removeAttribute("data-skin");
  } else {
    document.documentElement.setAttribute("data-skin", id);
  }
  syncThemeColorMeta();
}

export function setUiSkin(skin) {
  const id = normalizeSkinId(skin);
  localStorage.setItem(SKIN_KEY, id);
  applyUiSkin(id);
  return id;
}

function syncThemeColorMeta() {
  const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const skinAttr = document.documentElement.getAttribute("data-skin") || "industrial";
  const skin = normalizeSkinId(skinAttr);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLOR_BY_SKIN[skin]?.[theme] ?? THEME_COLOR_BY_SKIN.industrial[theme];
}

export function getTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getThemeMode() {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "dark" || saved === "light" ? saved : "system";
}

export function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  syncThemeColorMeta();
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
}

export function setThemeMode(mode) {
  if (mode === "dark" || mode === "light") {
    setTheme(mode);
    return mode;
  }
  localStorage.removeItem(THEME_KEY);
  const resolved = getTheme();
  applyTheme(resolved);
  return resolved;
}

export const TOOLS = [
  { id: "home", label: "Home" },
  { id: "ec2", label: "EC2 机器", tags: ["云服务", "AWS"], desc: "管理 EC2 实例开关机、重启与状态" },
  { id: "net", label: "网络", tags: ["系统", "网络"], desc: "切换网卡 IP 配置（DHCP / 静态）" },
  { id: "env", label: "环境变量", tags: ["开发", "系统"], desc: "管理 NPM/PIP/UV/Rustup/OpenAI 等用户级环境变量 profile" },
  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "分组管理常用链接，一键打开" },
  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 中的注释与批注" },
];

export const NAV_ICONS = {
  home: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  ec2: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6v.01M6 18v.01"/></svg>',
  net: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  env: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h6M7 16h4"/></svg>',
  nav: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  "pdf-viewer": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8"/><path d="M16 17H8"/><polyline points="10 9 9 9 8 9"/></svg>',
};

export const ICON_SETTINGS = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-1.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h1.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v1.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-1.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

/** 侧栏 PageAgent 入口（自然语言操控界面） */
export const ICON_PAGE_AGENT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/><path d="M8 22h8"/></svg>';

/** 设置里保存某配置文件后派发，用于刷新依赖该文件的工具页 */
export const LML_CONFIG_CHANGED_EVENT = "lml-config-changed";

/** 设置「配置文件管理」中的 feature.id → 需刷新的侧边栏工具 id（与 toolRegistry 一致） */
export const CONFIG_FEATURE_TO_TOOL_IDS = {
  ec2: ["ec2"],
  nav: ["nav"],
  network: ["net"],
  proxy: ["net"],
  env: ["env"],
};

export const SUN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
export const MOON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

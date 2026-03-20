/**
 * lml-tool 桌面端：多工具布局（EC2、网络、网页导航、PDF 注释查看器），深浅色主题。
 */
import { invoke } from "@tauri-apps/api/core";
import { TrayIcon } from "@tauri-apps/api/tray";
import { Menu } from "@tauri-apps/api/menu";
import { enable as enableAutostart, disable as disableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.mjs?url";
import {
  createRawEditor,
  parseTomlSafe,
  stringifyToml,
  renderFormEditor,
  RAW_MODE,
  EDITOR_MODE,
} from "./config-editor.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const THEME_KEY = "lml-tool-theme";
const ENABLED_TOOLS_KEY = "lml-tool-enabled-tools";

/** 标题后附加「?」悬停浮窗说明（规范：所有页统一使用） */
function titleWithHint(title, hint) {
  const q = typeof hint === "string" && hint ? hint : "";
  return `${escapeHtml(title)}<abbr class="hint-trigger" title="${escapeHtml(q)}" aria-label="说明">?</abbr>`;
}

function loadEnabledTools() {
  try {
    const raw = localStorage.getItem(ENABLED_TOOLS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const ids = parsed.filter((id) => typeof id === "string");
    return new Set(ids);
  } catch {
    return null;
  }
}

function saveEnabledTools(ids) {
  try {
    const arr = Array.isArray(ids) ? ids : Array.from(ids || []);
    localStorage.setItem(ENABLED_TOOLS_KEY, JSON.stringify(arr));
  } catch {
    // ignore
  }
}

function isTauriRuntime() {
  return typeof window !== "undefined" && !!window.__TAURI_INTERNALS__;
}

function getTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === "dark" ? "#0f0f10" : "#f5f4f0";
}

function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
}

const TOOLS = [
  { id: "home", label: "Home" },
  { id: "ec2", label: "EC2 机器", tags: ["云服务", "AWS"], desc: "管理 EC2 实例开关机、重启与状态" },
  { id: "net", label: "网络", tags: ["系统", "网络"], desc: "切换网卡 IP 配置（DHCP / 静态）" },
  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "分组管理常用链接，一键打开" },
  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 中的注释与批注" },
];

const NAV_ICONS = {
  home: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  ec2: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6v.01M6 18v.01"/></svg>',
  net: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  nav: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  "pdf-viewer": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8"/><path d="M16 17H8"/><polyline points="10 9 9 9 8 9"/></svg>',
};

const ICON_SETTINGS = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-1.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h1.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v1.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-1.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

/** 设置里保存某配置文件后派发，用于刷新依赖该文件的工具页 */
const LML_CONFIG_CHANGED_EVENT = "lml-config-changed";

/** 设置「配置文件管理」中的 feature.id → 需刷新的侧边栏工具 id（与 toolRegistry 一致） */
const CONFIG_FEATURE_TO_TOOL_IDS = {
  ec2: ["ec2"],
  nav: ["nav"],
  network: ["net"],
  proxy: ["net"],
};

const SUN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const MOON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

export function initApp(root) {
  applyTheme(getTheme());

  // 延迟创建托盘，确保后端 invoke 已就绪后再请求 MCP 状态并构建菜单
  setTimeout(() => setupTray().catch(() => {}), 100);

  root.innerHTML = `
    <aside class="sidebar">
      <h2>工具</h2>
      <nav id="nav"></nav>
      <div class="sidebar-footer">
        <button type="button" class="sidebar-btn" id="btn-settings" title="设置">${ICON_SETTINGS}</button>
        <button type="button" class="theme-toggle" id="theme-toggle" title="切换深浅色" aria-label="切换深浅色"></button>
      </div>
    </aside>
    <main class="main"><div class="main-inner" id="main"></div></main>
    <div id="modal-container" class="modal-container" aria-hidden="true"></div>
  `;

  const navEl = root.querySelector("#nav");
  const mainEl = root.querySelector("#main");
  const btnSettings = root.querySelector("#btn-settings");
  const themeToggle = root.querySelector("#theme-toggle");
  const modalContainer = root.querySelector("#modal-container");

  let enabledToolIds = loadEnabledTools();
  if (!enabledToolIds) {
    enabledToolIds = new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
  }

  function isToolEnabled(id) {
    return id === "home" || enabledToolIds.has(id);
  }

  function showConfirm(title, message) {
    return new Promise((resolve) => {
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="confirm">
          <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-desc">
            <h3 id="modal-title" class="modal-title">${escapeHtml(title)}</h3>
            <p id="modal-desc" class="modal-desc">${escapeHtml(message)}</p>
            <div class="modal-actions">
              <button type="button" class="btn btn-primary modal-confirm">确定</button>
              <button type="button" class="btn modal-cancel">取消</button>
            </div>
          </div>
        </div>
      `;
      modalContainer.removeAttribute("aria-hidden");
      const overlay = modalContainer.querySelector(".modal-overlay");
      const confirmBtn = overlay.querySelector(".modal-confirm");
      const cancelBtn = overlay.querySelector(".modal-cancel");
      const close = (result) => {
        modalContainer.innerHTML = "";
        modalContainer.setAttribute("aria-hidden", "true");
        resolve(result);
      };
      confirmBtn.addEventListener("click", () => close(true));
      cancelBtn.addEventListener("click", () => close(false));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(false); });
      const key = (e) => {
        if (e.key === "Escape") { close(false); document.removeEventListener("keydown", key); }
      };
      document.addEventListener("keydown", key);
      confirmBtn.focus();
    });
  }

  function showAlert(title, message) {
    return new Promise((resolve) => {
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="alert">
          <div class="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-desc">
            <h3 id="modal-title" class="modal-title">${escapeHtml(title)}</h3>
            <p id="modal-desc" class="modal-desc">${escapeHtml(message)}</p>
            <div class="modal-actions">
              <button type="button" class="btn btn-primary modal-ok">确定</button>
            </div>
          </div>
        </div>
      `;
      modalContainer.removeAttribute("aria-hidden");
      const overlay = modalContainer.querySelector(".modal-overlay");
      const okBtn = overlay.querySelector(".modal-ok");
      const close = () => {
        modalContainer.innerHTML = "";
        modalContainer.setAttribute("aria-hidden", "true");
        resolve();
      };
      okBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
      const key = (e) => {
        if (e.key === "Escape" || e.key === "Enter") { close(); document.removeEventListener("keydown", key); }
      };
      document.addEventListener("keydown", key);
      okBtn.focus();
    });
  }

  function showEc2Detail(detail) {
    return new Promise((resolve) => {
      const sgTags = (detail.security_groups || []).length
        ? (detail.security_groups || []).map((s) => `<span class="ec2-detail-tag">${escapeHtml(s)}</span>`).join("")
        : '<span class="ec2-detail-empty">-</span>';
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="ec2-detail">
          <div class="modal-dialog modal-dialog--detail" role="dialog" aria-modal="true" aria-labelledby="ec2-detail-title">
            <h3 id="ec2-detail-title" class="modal-title">${escapeHtml(detail.alias)} — ${escapeHtml(detail.id)}</h3>
            <div class="ec2-detail-body">
              <div class="ec2-detail-row"><span class="ec2-detail-label">状态</span><span class="status-${detail.state}">${escapeHtml(detail.state)}</span></div>
              <div class="ec2-detail-row"><span class="ec2-detail-label">内部 IP</span><span class="ec2-detail-value tabular-nums">${escapeHtml(detail.private_ip)}</span></div>
              <div class="ec2-detail-row"><span class="ec2-detail-label">公网 IP</span><span class="ec2-detail-value tabular-nums">${escapeHtml(detail.public_ip)}</span></div>
              <div class="ec2-detail-row"><span class="ec2-detail-label">实例类型</span><span>${escapeHtml(detail.type)}</span></div>
              <div class="ec2-detail-row"><span class="ec2-detail-label">可用区</span><span>${escapeHtml(detail.availability_zone)}</span></div>
              <div class="ec2-detail-row"><span class="ec2-detail-label">安全组</span><div class="ec2-detail-tags">${sgTags}</div></div>
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-primary modal-close">关闭</button>
            </div>
          </div>
        </div>
      `;
      modalContainer.removeAttribute("aria-hidden");
      const overlay = modalContainer.querySelector(".modal-overlay");
      const closeBtn = overlay.querySelector(".modal-close");
      const close = () => {
        modalContainer.innerHTML = "";
        modalContainer.setAttribute("aria-hidden", "true");
        resolve();
      };
      closeBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
      const key = (e) => {
        if (e.key === "Escape") { close(); document.removeEventListener("keydown", key); }
      };
      document.addEventListener("keydown", key);
      closeBtn.focus();
    });
  }

  function buildModals() {
    return { showConfirm, showAlert, showEc2Detail };
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  function updateThemeToggleIcon() {
    themeToggle.innerHTML = getTheme() === "dark" ? SUN_ICON : MOON_ICON;
    themeToggle.title = getTheme() === "dark" ? "切换为浅色" : "切换为深色";
  }

  themeToggle.addEventListener("click", () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    setTheme(next);
    updateThemeToggleIcon();
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: next } }));
  });
  updateThemeToggleIcon();

  function renderNavButtons() {
    navEl.innerHTML = "";
    TOOLS.forEach((t) => {
      if (t.id !== "home" && !isToolEnabled(t.id)) return;
      const btn = document.createElement("button");
      btn.innerHTML = (NAV_ICONS[t.id] || "") + `<span class="sidebar-nav-label">${t.label}</span>`;
      btn.dataset.tool = t.id;
      btn.title = t.label;
      btn.setAttribute("aria-label", t.label);
      if (t.disabled) btn.disabled = true;
      btn.addEventListener("click", () => switchTool(t.id));
      navEl.appendChild(btn);
    });
  }

  const TOOL_IDS = [...new Set([...TOOLS.map((t) => t.id), "settings"])];
  /** @type {Map<string, HTMLDivElement>} */
  const panels = new Map();
  /** @type {Map<string, { initialized: boolean, init: Function }>} */
  const toolRegistry = new Map();

  function createPanels() {
    mainEl.innerHTML = "";
    panels.clear();
    TOOL_IDS.forEach((id) => {
      const panel = document.createElement("div");
      panel.className = "tool-panel";
      panel.dataset.tool = id;
      panel.hidden = true;
      mainEl.appendChild(panel);
      panels.set(id, panel);
    });
  }

  function getPanel(id) {
    const panel = panels.get(id);
    if (!panel) throw new Error(`missing panel for tool: ${id}`);
    return panel;
  }

  function registerTools() {
    toolRegistry.clear();
    toolRegistry.set("home", {
      initialized: false,
      init: (panel) => renderHome(panel, (toolId) => switchTool(toolId), enabledToolIds),
    });
    toolRegistry.set("ec2", {
      initialized: false,
      init: (panel, modals) => renderEc2(panel, modals),
    });
    toolRegistry.set("nav", {
      initialized: false,
      init: (panel) => renderNav(panel),
    });
    toolRegistry.set("net", {
      initialized: false,
      init: (panel, modals) => renderNet(panel, modals),
    });
    toolRegistry.set("pdf-viewer", {
      initialized: false,
      init: (panel, modals) => renderPdfViewer(panel, modals),
    });
    toolRegistry.set("settings", {
      initialized: false,
      init: (panel) =>
        renderSettings(panel, {
          enabledToolIds,
          onChangeEnabledTools: handleEnabledToolsChange,
        }),
    });
  }

  let currentTool = "home";

  function invalidateToolPanelsForSavedConfig(featureId) {
    const ids = CONFIG_FEATURE_TO_TOOL_IDS[featureId];
    if (!ids?.length) return;
    const modals = buildModals();
    for (const id of [...new Set(ids)]) {
      const reg = toolRegistry.get(id);
      if (!reg) continue;
      reg.initialized = false;
      if (currentTool === id) {
        reg.init(getPanel(id), modals);
        reg.initialized = true;
      }
    }
  }

  document.addEventListener(LML_CONFIG_CHANGED_EVENT, (e) => {
    const fid = e.detail?.featureId;
    if (fid) invalidateToolPanelsForSavedConfig(fid);
  });

  renderNavButtons();
  updateNavActive();

  function handleEnabledToolsChange(newIds) {
    const next = new Set(newIds || []);
    enabledToolIds.clear();
    next.forEach((id) => enabledToolIds.add(id));
    saveEnabledTools(Array.from(enabledToolIds));
    renderNavButtons();
    if (!isToolEnabled(currentTool)) {
      switchTool("home");
      return;
    }
    if (currentTool === "home") {
      const homePanel = getPanel("home");
      renderHome(homePanel, (toolId) => switchTool(toolId), enabledToolIds);
    }
    updateNavActive();
  }

  btnSettings.addEventListener("click", () => {
    switchTool("settings");
  });

  function switchTool(id) {
    if (!TOOL_IDS.includes(id)) id = "home";

    const modals = buildModals();

    // hide all panels
    panels.forEach((panel) => {
      panel.hidden = true;
      panel.classList.remove("active");
    });

    currentTool = id;
    updateNavActive();

    const panel = getPanel(id);
    const reg = toolRegistry.get(id);
    if (reg && !reg.initialized) {
      reg.initialized = true;
      reg.init(panel, modals);
    }
    panel.hidden = false;
    panel.classList.add("active");
  }

  function updateNavActive() {
    const isSettings = currentTool === "settings";
    navEl.querySelectorAll("button").forEach((b) => b.classList.toggle("active", !isSettings && b.dataset.tool === currentTool));
    btnSettings.classList.toggle("active", isSettings);
  }

  createPanels();
  registerTools();
  switchTool("home");
}

let trayIconRef = null;

async function buildTrayMenu() {
  let mcpEnabled = false;
  try {
    mcpEnabled = await invoke("get_mcp_enabled");
  } catch {
    // ignore
  }
  const items = [
    {
      id: "open",
      text: "打开窗口",
      async action() {
        try {
          await invoke("show_main_window");
        } catch {
          // ignore
        }
      },
    },
    {
      id: "mcp-status",
      text: `MCP 服务：${mcpEnabled ? "已开" : "已关"}`,
      action: () => {},
    },
    {
      id: "mcp-toggle",
      text: "切换 MCP 服务",
      async action() {
        try {
          await invoke("toggle_mcp_server");
          if (trayIconRef) {
            const newMenu = await buildTrayMenu();
            await trayIconRef.setMenu(newMenu);
          }
        } catch {
          // ignore
        }
      },
    },
    {
      id: "quit",
      text: "退出",
      async action() {
        try {
          await invoke("quit_app");
        } catch {
          // ignore
        }
      },
    },
  ];
  return Menu.new({ items });
}

async function setupTray() {
  if (!isTauriRuntime()) return;
  try {
    const menu = await buildTrayMenu();
    trayIconRef = await TrayIcon.new({
      menu,
      menuOnLeftClick: true,
      tooltip: "英平的工具箱",
    });
  } catch {
    // ignore tray errors in non-supported environments
  }
}

function renderHome(container, onOpenTool, enabledToolIds) {
  const enabledSet = enabledToolIds instanceof Set ? enabledToolIds : null;
  const toolList = TOOLS.filter(
    (t) => t.id !== "home" && (!enabledSet || enabledSet.has(t.id))
  );
  const allTags = [...new Set(toolList.flatMap((t) => t.tags || []))].sort();

  container.innerHTML = `
    <h1 class="home-title">工具</h1>
    <div class="home-search-bar">
      <span class="home-search-wrap">
        <input type="search" class="home-search-input" id="home-search" placeholder="搜索工具…" aria-label="搜索工具" />
        <button type="button" class="home-search-clear" id="home-search-clear" aria-label="清除搜索" title="清除">×</button>
      </span>
    </div>
    <div class="home-tag-filter" id="home-tag-filter">
      <button type="button" class="home-tag home-tag-all active" data-tag="">全部</button>
      ${allTags.map((tag) => `<button type="button" class="home-tag" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("")}
    </div>
    <div class="home-cards" id="home-cards"></div>
  `;

  const searchInput = container.querySelector("#home-search");
  const searchClearBtn = container.querySelector("#home-search-clear");
  const tagFilter = container.querySelector("#home-tag-filter");
  const cardsWrap = container.querySelector("#home-cards");

  let searchQuery = "";
  let selectedTag = "";

  function updateClearVisibility() {
    if (searchClearBtn) searchClearBtn.classList.toggle("visible", (searchInput?.value?.trim() || "").length > 0);
  }

  function filterTools() {
    return toolList.filter((t) => {
      const matchSearch =
        !searchQuery ||
        [t.label, t.desc || "", ...(t.tags || [])].some((s) => s.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchTag = !selectedTag || (t.tags || []).includes(selectedTag);
      return matchSearch && matchTag;
    });
  }

  function renderCards() {
    const list = filterTools();
    cardsWrap.innerHTML = list
      .map(
        (t) => `
      <button type="button" class="home-card" data-tool-id="${escapeHtml(t.id)}">
        <span class="home-card-icon">${NAV_ICONS[t.id] || ""}</span>
        <h3 class="home-card-title">${escapeHtml(t.label)}</h3>
        ${t.desc ? `<p class="home-card-desc">${escapeHtml(t.desc)}</p>` : ""}
        ${(t.tags || []).length ? `<div class="home-card-tags">${(t.tags || []).map((tag) => `<span class="home-card-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
      </button>
    `
      )
      .join("");

    cardsWrap.querySelectorAll(".home-card").forEach((btn) => {
      btn.addEventListener("click", () => onOpenTool(btn.dataset.toolId));
    });
  }

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value.trim();
    updateClearVisibility();
    renderCards();
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      searchInput.value = "";
      searchQuery = "";
      updateClearVisibility();
      renderCards();
      searchInput.blur();
    }
  });

  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      searchInput.value = "";
      searchQuery = "";
      updateClearVisibility();
      renderCards();
      searchInput.focus();
    });
  }

  updateClearVisibility();

  tagFilter.addEventListener("click", (e) => {
    const tagBtn = e.target.closest(".home-tag");
    if (!tagBtn) return;
    tagFilter.querySelectorAll(".home-tag").forEach((b) => b.classList.remove("active"));
    tagBtn.classList.add("active");
    selectedTag = tagBtn.dataset.tag || "";
    renderCards();
  });

  renderCards();
}

async function renderEc2(container, modals = {}) {
  const { showConfirm, showAlert, showEc2Detail } = modals;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;

  let tenants = [];
  let error = null;
  try {
    tenants = await invoke("load_ec2_config");
  } catch (e) {
    error = String(e);
  }

  if (error) {
    container.innerHTML = `
      <h1>EC2 机器</h1>
      <p class="error">${error}</p>
      <p class="empty">请确保已配置 ~/.lml-tool/ec2.toml（参见项目配置规范）</p>
    `;
    return;
  }

  if (tenants.length === 0) {
    container.innerHTML = `
      <h1>EC2 机器</h1>
      <p class="empty">未找到租户配置，请在 ~/.lml-tool/ec2.toml 中配置</p>
    `;
    return;
  }

  const tenantOptions = tenants.map((t) => ({
    id: t.tenant_id,
    label: t.aws?.alias || t.tenant_id,
  }));

  const selectedTenantId = tenantOptions[0]?.id || "";
  let instances = [];
  try {
    instances = await invoke("list_ec2_instances", { tenantId: selectedTenantId });
  } catch (e) {
    instances = [];
    error = String(e);
  }

  container.innerHTML = `
    <header class="page-header page-header-immersive">
      <h1>EC2 机器</h1>
      <div class="toolbar">
        <select id="tenant-select">
          ${tenantOptions.map((o) => `<option value="${o.id}">${o.label}</option>`).join("")}
        </select>
        <button class="btn" id="btn-refresh">刷新</button>
      </div>
    </header>
    ${error ? `<p class="error">${error}</p>` : ""}
    <div id="ec2-table-wrap"></div>
  `;

  const tableWrap = container.querySelector("#ec2-table-wrap");
  const tenantSelect = container.querySelector("#tenant-select");

  function renderTable(rows) {
    if (!rows || rows.length === 0) {
      tableWrap.innerHTML = `<p class="empty">该租户下暂无实例或无法拉取</p>`;
      return;
    }
    const currentTenantId = tenantSelect?.value || selectedTenantId;
    tableWrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>别名</th>
              <th>实例 ID</th>
              <th>类型</th>
              <th>状态</th>
              <th>IP</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr data-instance-id="${r.id}" data-tenant-id="${currentTenantId}">
                <td class="alias-cell" title="${escapeHtml(r.alias)}">${r.alias}</td>
                <td>${r.id}</td>
                <td>${r.type}</td>
                <td><span class="status-${r.state}">${r.state}</span></td>
                <td>${r.ip}</td>
                <td class="actions">
                  <button class="btn btn-detail" type="button" title="查看详情">详情</button>
                  ${r.state === "stopped" ? `<button class="btn btn-start">开机</button>` : ""}
                  ${r.state === "running" ? `<button class="btn btn-stop">关机</button> <button class="btn btn-danger btn-force">强制关机</button> <button class="btn btn-reboot">重启</button>` : ""}
                  ${r.state === "stopping" ? `<button class="btn btn-danger btn-force">强制关机</button>` : ""}
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    tableWrap.querySelectorAll(".btn-detail").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        const row = e.target.closest("tr");
        const instanceId = row.dataset.instanceId;
        const tenantId = row.dataset.tenantId;
        btn.disabled = true;
        btn.textContent = "加载中…";
        try {
          const detail = await invoke("get_ec2_instance_detail", { tenantId, instanceId });
          if (showEc2Detail) showEc2Detail(detail);
        } catch (err) {
          showAlert("获取详情失败", String(err));
        } finally {
          btn.disabled = false;
          btn.textContent = "详情";
        }
      });
    });
    tableWrap.querySelectorAll(".btn-start").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        const row = e.target.closest("tr");
        const instanceId = row.dataset.instanceId;
        const tenantId = row.dataset.tenantId;
        setBtnLoading(btn, true);
        try {
          await invoke("start_ec2_instance", { tenantId, instanceId });
          await refreshTable();
        } catch (err) {
          showAlert("开机失败", String(err));
        } finally {
          setBtnLoading(btn, false);
        }
      });
    });
    tableWrap.querySelectorAll(".btn-stop").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        const row = e.target.closest("tr");
        await doStop(row, false);
      });
    });
    tableWrap.querySelectorAll(".btn-force").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        const row = e.target.closest("tr");
        await doStop(row, true);
      });
    });
    tableWrap.querySelectorAll(".btn-reboot").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        const row = e.target.closest("tr");
        const instanceId = row.dataset.instanceId;
        const tenantId = row.dataset.tenantId;
        const alias = row.querySelector("td:first-child")?.textContent?.trim() || instanceId;
        const ok = await showConfirm("确认重启", `确定要重启实例「${alias}」（${instanceId}）吗？`);
        if (!ok) return;
        setBtnLoading(btn, true);
        try {
          await invoke("reboot_ec2_instance", { tenantId, instanceId });
          await refreshTable();
        } catch (err) {
          showAlert("重启失败", String(err));
        } finally {
          setBtnLoading(btn, false);
        }
      });
    });
  }

  async function doStop(row, force) {
    const instanceId = row.dataset.instanceId;
    const tenantId = row.dataset.tenantId;
    const alias = row.querySelector("td:first-child")?.textContent?.trim() || instanceId;
    const action = force ? "强制关机" : "关机";
    const ok = await showConfirm("确认操作", `确定要${action}实例「${alias}」（${instanceId}）吗？`);
    if (!ok) return;
    const btn = row.querySelector(force ? ".btn-force" : ".btn-stop");
    setBtnLoading(btn, true);
    try {
      await invoke("stop_ec2_instance", { tenantId, instanceId, force });
      await refreshTable();
    } catch (err) {
      showAlert("操作失败", String(err));
    } finally {
      setBtnLoading(btn, false);
    }
  }

  function setTableLoading(loading) {
    if (!tableWrap) return;
    if (loading) {
      tableWrap.classList.add("loading-wrap");
      tableWrap.dataset.loading = "1";
      tableWrap.innerHTML = `<div class="loading-spinner"><span class="spinner"></span>加载中…</div>`;
    } else {
      tableWrap.classList.remove("loading-wrap");
      tableWrap.removeAttribute("data-loading");
    }
  }

  function setBtnLoading(btn, loading) {
    if (!btn) return;
    btn.disabled = loading;
    btn.dataset.loading = loading ? "1" : "";
    const label = btn.classList.contains("btn-start") ? "开机" : btn.classList.contains("btn-force") ? "强制关机" : btn.classList.contains("btn-reboot") ? "重启" : "关机";
    btn.textContent = loading ? "请求中…" : label;
  }

  async function refreshTable() {
    const tid = container.querySelector("#tenant-select")?.value || selectedTenantId;
    setTableLoading(true);
    let rows = [];
    try {
      rows = await invoke("list_ec2_instances", { tenantId: tid });
    } catch (_) {}
    setTableLoading(false);
    renderTable(rows);
  }

  tenantSelect?.addEventListener("change", async () => {
    const tid = tenantSelect.value;
    setTableLoading(true);
    let rows = [];
    try {
      rows = await invoke("list_ec2_instances", { tenantId: tid });
    } catch (_) {}
    setTableLoading(false);
    renderTable(rows);
  });

  container.querySelector("#btn-refresh")?.addEventListener("click", refreshTable);

  renderTable(instances);
}

async function renderNav(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let groups = [];
  try {
    groups = await invoke("load_nav_config");
  } catch (e) {
    container.innerHTML = `
      <h1>网页导航</h1>
      <p class="error">${String(e)}</p>
      <p class="empty">可创建 ~/.lml-tool/nav.toml 配置导航链接（参见 README）</p>
    `;
    return;
  }
  if (!groups || groups.length === 0) {
    container.innerHTML = `
      <h1>网页导航</h1>
      <p class="empty">暂无导航，请在 ~/.lml-tool/nav.toml 中配置，或使用默认链接</p>
    `;
    return;
  }
  container.innerHTML = `
    <h1>网页导航</h1>
    <p class="nav-hint">点击链接将在系统默认浏览器中打开</p>
    <div id="nav-groups"></div>
  `;
  const wrap = container.querySelector("#nav-groups");
  for (const g of groups) {
    const section = document.createElement("section");
    section.className = "nav-group";
    section.innerHTML = `<h2 class="nav-group-title">${escapeHtml(g.name)}</h2><div class="nav-links"></div>`;
    const linksEl = section.querySelector(".nav-links");
    for (const link of g.links || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-link";
      btn.textContent = link.label;
      btn.dataset.url = link.url;
      btn.addEventListener("click", () => invoke("open_url", { url: link.url }));
      linksEl.appendChild(btn);
    }
    wrap.appendChild(section);
  }
}

async function renderNet(container, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let proxyCfg = null;
  let proxyState = null;
  try {
    const [pxCfg, pxState] = await Promise.all([
      invoke("load_proxy_config").catch(() => ({ default_profile: "", profiles: [] })),
      invoke("get_current_proxy_state").catch(() => null),
    ]);
    proxyCfg = pxCfg;
    proxyState = pxState;
  } catch (e) {
    container.innerHTML = `
      <h1>网络</h1>
      <p class="error">${escapeHtml(String(e))}</p>
    `;
    return;
  }
  const proxyProfiles = proxyCfg?.profiles || [];
  const proxyStateHtml =
    proxyState == null
      ? `<p class="nav-hint">当前系统代理状态不可用（仅 Windows 可读取）。</p>`
      : proxyState.enabled
        ? `<p class="proxy-state proxy-state-on">当前代理：<strong>${escapeHtml(proxyState.server)}</strong>${proxyState.proxy_override ? `，排除：${escapeHtml(proxyState.proxy_override)}` : ""}</p>`
        : `<p class="proxy-state proxy-state-off">当前未启用本地代理。</p>`;

  container.innerHTML = `
    <h1>网络</h1>
    <div class="net-tabs" role="tablist" aria-label="网络与代理">
      <button type="button" class="net-tab active" role="tab" aria-selected="true" data-net-tab="proxy">本地代理</button>
      <button type="button" class="net-tab" role="tab" aria-selected="false" data-net-tab="ip">网络 IP</button>
    </div>
    <div id="net-tab-proxy" class="net-tab-panel" role="tabpanel">
      <div class="proxy-state-row">
        <div id="net-proxy-state-wrap">${proxyStateHtml}</div>
        <button type="button" class="btn btn-outline btn-sm proxy-refresh-btn" id="net-proxy-refresh" title="重新查询当前系统代理状态" aria-label="刷新代理状态">
          <span class="proxy-refresh-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
              <polyline points="21 3 21 9 15 9"/>
            </svg>
          </span>
        </button>
      </div>
      <div id="net-proxy-actions-wrap" class="proxy-actions">${proxyState && proxyState.enabled ? '<button type="button" class="btn btn-outline" id="net-proxy-disable">关闭代理</button>' : ""}</div>
      <p class="nav-hint">应用下方某一配置将启用对应代理；配置来自 <code>~/.lml-tool/proxy.toml</code>，可在设置中编辑。</p>
      <div id="net-proxy-profiles"></div>
    </div>
    <div id="net-tab-ip" class="net-tab-panel net-tab-panel-hidden" role="tabpanel">
      <div class="toolbar net-toolbar">
        <label class="net-iface-label">选择网卡：</label>
        <select id="net-interface-select"><option value="">（切换到此 tab 时加载）</option></select>
        <span id="net-admin-status" class="net-admin-status" title="当前进程是否以管理员/root 运行">权限：未加载</span>
      </div>
      <p class="nav-hint">应用 profile 时将使用上方所选网卡。点击「应用」会请求管理员权限（若当前非管理员）。</p>
      <div id="net-profiles"></div>
    </div>
  `;

  const tabIp = container.querySelector('[data-net-tab="ip"]');
  const tabProxy = container.querySelector('[data-net-tab="proxy"]');
  const panelIp = container.querySelector("#net-tab-ip");
  const panelProxy = container.querySelector("#net-tab-proxy");
  const wrap = container.querySelector("#net-profiles");
  const proxyWrap = container.querySelector("#net-proxy-profiles");
  const ifaceSelect = container.querySelector("#net-interface-select");
  const adminStatusEl = container.querySelector("#net-admin-status");
  const proxyStateWrap = container.querySelector("#net-proxy-state-wrap");
  const proxyActionsWrap = container.querySelector("#net-proxy-actions-wrap");
  const btnProxyRefresh = container.querySelector("#net-proxy-refresh");

  let ipTabLoaded = false;
  let ipTabLoading = false;

  async function handleDisableProxy() {
    const btn = proxyActionsWrap?.querySelector("#net-proxy-disable");
    if (!btn) return;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "关闭中…";
    try {
      const msg = await invoke("disable_proxy");
      showAlert("已关闭代理", msg);
      await refreshProxyState();
    } catch (err) {
      showAlert("关闭代理失败", String(err));
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function updateProxyStateDisplay(state) {
    if (proxyStateWrap) {
      if (state == null) {
        proxyStateWrap.innerHTML = `<p class="proxy-state nav-hint">当前系统代理状态不可用（仅 Windows 可读取）。</p>`;
      } else if (state.enabled) {
        proxyStateWrap.innerHTML = `<p class="proxy-state proxy-state-on">当前代理：<strong>${escapeHtml(state.server)}</strong>${state.proxy_override ? `，排除：${escapeHtml(state.proxy_override)}` : ""}</p>`;
      } else {
        proxyStateWrap.innerHTML = `<p class="proxy-state proxy-state-off">当前未启用本地代理。</p>`;
      }
    }
    if (proxyActionsWrap) {
      if (state && state.enabled) {
        proxyActionsWrap.innerHTML = '<button type="button" class="btn btn-outline" id="net-proxy-disable">关闭代理</button>';
        proxyActionsWrap.querySelector("#net-proxy-disable")?.addEventListener("click", handleDisableProxy);
      } else {
        proxyActionsWrap.innerHTML = "";
      }
    }
  }

  async function refreshProxyState() {
    if (!proxyStateWrap) return;
    if (btnProxyRefresh) btnProxyRefresh.disabled = true;
    try {
      const state = await invoke("get_current_proxy_state").catch(() => null);
      updateProxyStateDisplay(state);
    } finally {
      if (btnProxyRefresh) btnProxyRefresh.disabled = false;
    }
  }

  btnProxyRefresh?.addEventListener("click", refreshProxyState);

  async function loadIpTab() {
    if (ipTabLoaded || ipTabLoading) return;
    ipTabLoading = true;
    if (adminStatusEl) adminStatusEl.textContent = "权限：加载中…";
    if (ifaceSelect) {
      ifaceSelect.innerHTML = '<option value="">加载中…</option>';
      ifaceSelect.disabled = true;
    }
    if (wrap) wrap.innerHTML = '<p class="loading"><span class="spinner"></span>加载中…</p>';
    try {
      const [netCfg, interfaces] = await Promise.all([
        invoke("load_network_config").catch(() => null),
        invoke("list_network_interfaces").catch(() => []),
      ]);
      const cfg = netCfg;
      const profiles = cfg?.profiles || [];
      const ifaceOptions =
        (interfaces && interfaces.length > 0)
          ? `<option value="">请选择网卡</option>` + interfaces.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join("")
          : `<option value="">无可用网卡</option>`;
      if (ifaceSelect) {
        ifaceSelect.innerHTML = ifaceOptions;
        ifaceSelect.disabled = false;
      }
      invoke("is_process_elevated")
        .then((elevated) => {
          if (adminStatusEl) {
            adminStatusEl.textContent = elevated ? "当前权限：管理员" : "当前权限：普通用户";
            adminStatusEl.classList.toggle("net-admin-elevated", elevated);
            adminStatusEl.classList.toggle("net-admin-normal", !elevated);
          }
        })
        .catch(() => {
          if (adminStatusEl) {
            adminStatusEl.textContent = "当前权限：未知";
            adminStatusEl.classList.add("net-admin-unknown");
          }
        });
      if (wrap) {
        if (profiles.length === 0) {
          wrap.innerHTML = `<p class="empty">未配置 profile。在 设置 → 网络 中用默认模板创建 <code>network.toml</code>。</p>`;
        } else {
          wrap.innerHTML = "";
          for (const p of profiles) {
            const summary = p.mode === "dhcp" ? `DHCP，DNS ${p.dns_display}` : `${p.ip} / ${p.mask} / ${p.gateway}，DNS ${p.dns_display}`;
            const card = document.createElement("div");
            card.className = "net-profile-card";
            card.innerHTML = `
              <div class="net-profile-info">
                <strong>${escapeHtml(p.name)}</strong>
                <span class="net-profile-summary">${escapeHtml(summary)}</span>
              </div>
              <button type="button" class="btn" data-profile-id="${escapeHtml(p.profile_id)}">应用</button>
            `;
            const btn = card.querySelector("button");
            btn.addEventListener("click", async () => {
              const iface = (ifaceSelect?.value || "").trim();
              if (!iface) {
                showAlert("请选择网卡", "请先在上方选择要应用该 profile 的网卡。");
                return;
              }
              const origText = btn.textContent;
              btn.disabled = true;
              btn.textContent = "应用中…";
              try {
                const msg = await invoke("apply_network_profile", { profileId: p.profile_id, interfaceOverride: iface });
                showAlert("应用结果", msg);
              } catch (err) {
                showAlert("应用失败", String(err));
              } finally {
                btn.disabled = false;
                btn.textContent = origText;
              }
            });
            wrap.appendChild(card);
          }
        }
      }
      ipTabLoaded = true;
    } catch (e) {
      if (adminStatusEl) adminStatusEl.textContent = "权限：加载失败";
      if (ifaceSelect) {
        ifaceSelect.innerHTML = '<option value="">加载失败</option>';
        ifaceSelect.disabled = false;
      }
      if (wrap) wrap.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    } finally {
      ipTabLoading = false;
    }
  }

  function switchNetTab(tab) {
    const isIp = tab === "ip";
    tabIp.classList.toggle("active", isIp);
    tabProxy.classList.toggle("active", !isIp);
    tabIp.setAttribute("aria-selected", isIp ? "true" : "false");
    tabProxy.setAttribute("aria-selected", !isIp ? "true" : "false");
    panelIp.classList.toggle("net-tab-panel-hidden", !isIp);
    panelProxy.classList.toggle("net-tab-panel-hidden", isIp);
    if (isIp) loadIpTab();
  }
  tabIp.addEventListener("click", () => switchNetTab("ip"));
  tabProxy.addEventListener("click", () => switchNetTab("proxy"));

  if (proxyProfiles.length === 0) {
    proxyWrap.innerHTML = `<p class="empty">未配置代理 profile。在 设置 → 代理 中用默认模板创建 <code>proxy.toml</code>。</p>`;
  } else {
    for (const p of proxyProfiles) {
      const summary = `${escapeHtml(p.server)}${p.bypass_display ? `，排除：${escapeHtml(p.bypass_display)}` : ""}${p.bypass_local ? "，本地地址不走代理" : ""}`;
      const card = document.createElement("div");
      card.className = "net-profile-card proxy-profile-card";
      card.innerHTML = `
        <div class="net-profile-info">
          <strong>${escapeHtml(p.name)}</strong>
          <span class="net-profile-summary">${summary}</span>
        </div>
        <button type="button" class="btn" data-proxy-profile-id="${escapeHtml(p.profile_id)}">应用</button>
      `;
      const btn = card.querySelector("button");
      btn.addEventListener("click", async () => {
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = "应用中…";
        try {
          const msg = await invoke("apply_proxy_profile", { profileId: p.profile_id });
          showAlert("应用结果", msg);
          await refreshProxyState();
        } catch (err) {
          showAlert("应用失败", String(err));
        } finally {
          btn.disabled = false;
          btn.textContent = origText;
        }
      });
      proxyWrap.appendChild(card);
    }
  }
}

function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function renderPdfViewer(container, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `
    <h1>PDF 注释查看器</h1>
    <p class="nav-hint">选择或拖拽 PDF 文件后即可查看其中的注释与批注，支持按页、按注释浏览。</p>
    <div id="pdf-dropzone" class="pdf-dropzone" tabindex="0" role="button" aria-label="拖拽或点击选择 PDF">
      <div class="pdf-dropzone-inner">
        <strong>拖拽或点击选择 PDF</strong>
        <span>支持拖拽文件到此处，或点击本区域打开文件选择</span>
      </div>
    </div>
    <div id="pdf-viewer-wrap" class="pdf-viewer-wrap" hidden>
      <div class="pdf-viewer-main">
        <div class="pdf-viewer-canvas-area">
          <div class="pdf-viewer-toolbar">
            <button type="button" class="btn" id="pdf-close-file" title="关闭当前 PDF" hidden>关闭文件</button>
            <button type="button" class="btn btn-link" id="pdf-prev-page">上一页</button>
            <span id="pdf-page-info" class="pdf-page-info">1 / 1</span>
            <button type="button" class="btn btn-link" id="pdf-next-page">下一页</button>
            <span class="pdf-zoom-wrap">
              <button type="button" class="btn btn-link" id="pdf-zoom-out">−</button>
              <span id="pdf-zoom-value">100%</span>
              <button type="button" class="btn btn-link" id="pdf-zoom-in">+</button>
            </span>
          </div>
          <div class="pdf-viewer-canvas-wrap">
            <canvas id="pdf-canvas"></canvas>
            <div id="pdf-annotation-overlay" class="pdf-annotation-overlay"></div>
          </div>
        </div>
        <aside class="pdf-viewer-sidebar">
          <h3 class="pdf-sidebar-title">注释列表</h3>
          <div id="pdf-annotation-list" class="pdf-annotation-list"></div>
          <div id="pdf-annotation-detail" class="pdf-annotation-detail">
            <p class="empty">选中注释可查看详情</p>
          </div>
        </aside>
      </div>
    </div>
  `;

  const wrap = container.querySelector("#pdf-viewer-wrap");
  const closeBtn = container.querySelector("#pdf-close-file");
  const canvas = container.querySelector("#pdf-canvas");
  const overlay = container.querySelector("#pdf-annotation-overlay");
  const dropzone = container.querySelector("#pdf-dropzone");
  const pageInfo = container.querySelector("#pdf-page-info");
  const zoomValue = container.querySelector("#pdf-zoom-value");
  const listEl = container.querySelector("#pdf-annotation-list");
  const detailEl = container.querySelector("#pdf-annotation-detail");

  let pdfDoc = null;
  let totalPages = 0;
  let currentPage = 1;
  let scale = 1.2;
  let allAnnotations = [];
  let currentAnnotationIndex = -1;

  async function openPdfFile() {
    try {
      if (!isTauriRuntime()) {
        showAlert?.("无法打开系统文件对话框", "当前不在桌面端运行环境（Tauri）。请使用拖拽加载，或用 `npm run tauri dev` 启动桌面端。");
        return;
      }
      let file = null;
      try {
        file = await openDialog({
          multiple: false,
          directory: false,
          filters: [{ name: "PDF", extensions: ["pdf"] }],
        });
      } catch (_) {
        file = null;
      }
      if (!file) file = await invoke("pick_pdf_file");
      if (file) await loadPdfFromPath(file);
    } catch (e) {
      const msg = `选择文件失败：${String(e)}`;
      showAlert?.("选择文件失败", msg);
    }
  }

  async function loadPdfFromBytes(bytes) {
    if (dropzone) dropzone.innerHTML = `<div class="pdf-dropzone-inner"><span class="loading"><span class="spinner"></span>加载中…</span></div>`;
    try {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      pdfDoc = await pdfjsLib.getDocument({ data }).promise;
      totalPages = pdfDoc.numPages;
      allAnnotations = [];
      for (let i = 1; i <= totalPages; i++) {
        const page = await pdfDoc.getPage(i);
        const anns = await page.getAnnotations();
        anns.forEach((a) => {
          allAnnotations.push({
            pageNum: i,
            subtype: a.subtype || "",
            contents: a.contents || a.title || "",
            rect: a.rect,
            id: a.id,
            annotation: a,
            pageProxy: page,
          });
        });
      }
      if (dropzone) {
        dropzone.hidden = true;
        dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
      }
      wrap.hidden = false;
      if (closeBtn) closeBtn.hidden = false;
      currentPage = 1;
      currentAnnotationIndex = -1;
      renderAnnotationList();
      renderPage();
      updateAnnotationDetail(null);
    } catch (e) {
      const msg = `加载失败：${String(e)}`;
      showAlert?.("加载失败", msg);
      if (dropzone) {
        dropzone.hidden = false;
        dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
      }
    }
  }

  function closePdfFile() {
    if (pdfDoc?.destroy) pdfDoc.destroy();
    pdfDoc = null;
    totalPages = 0;
    currentPage = 1;
    allAnnotations = [];
    currentAnnotationIndex = -1;
    // 清空 UI（列表/详情/画布/高亮/状态）
    if (listEl) listEl.innerHTML = "";
    updateAnnotationDetail(null);
    if (overlay) overlay.innerHTML = "";
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    if (pageInfo) pageInfo.textContent = "1 / 1";
    if (zoomValue) zoomValue.textContent = "100%";
    if (closeBtn) closeBtn.hidden = true;
    if (dropzone) {
      dropzone.hidden = false;
      dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
    }
    wrap.hidden = true;
  }

  async function loadPdfFromPath(path) {
    const base64 = await invoke("read_file_as_base64", { path });
    return loadPdfFromBytes(base64ToUint8Array(base64));
  }

  function renderAnnotationList() {
    if (allAnnotations.length === 0) {
      listEl.innerHTML = `<p class="empty">本 PDF 暂无注释</p>`;
      return;
    }
    listEl.innerHTML = allAnnotations
      .map(
        (a, i) => `
      <button type="button" class="pdf-annot-item ${i === currentAnnotationIndex ? "active" : ""}" data-index="${i}">
        <span class="pdf-annot-page">第 ${a.pageNum} 页</span>
        <span class="pdf-annot-type">${escapeHtml(a.subtype)}</span>
        <span class="pdf-annot-preview">${escapeHtml((a.contents || "").slice(0, 40))}${(a.contents || "").length > 40 ? "…" : ""}</span>
      </button>
    `
      )
      .join("");
    listEl.querySelectorAll(".pdf-annot-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentAnnotationIndex = Number(btn.dataset.index);
        const a = allAnnotations[currentAnnotationIndex];
        currentPage = a.pageNum;
        renderPage();
        renderAnnotationList();
        updateAnnotationDetail(a);
      });
    });
  }

  function getAnnotationProperties(annotation) {
    const o = {};
    if (!annotation || typeof annotation !== "object") return o;
    const skip = new Set(["pageProxy", "parent", "ref"]);
    for (const key of Object.keys(annotation)) {
      if (skip.has(key)) continue;
      const v = annotation[key];
      if (typeof v === "function") continue;
      try {
        if (v !== null && typeof v === "object" && (Array.isArray(v) || (v.constructor && v.constructor.name === "Object"))) {
          o[key] = JSON.parse(JSON.stringify(v));
        } else if (v !== null && typeof v === "object") {
          o[key] = String(v);
        } else {
          o[key] = v;
        }
      } catch (_) {
        o[key] = String(v);
      }
    }
    return o;
  }

  function updateAnnotationDetail(annot) {
    if (!annot) {
      detailEl.innerHTML = `<p class="empty">选中注释可查看详情</p>`;
      return;
    }
    const rectStr = annot.rect ? `[${annot.rect.map((n) => Math.round(n)).join(", ")}]` : "";
    const props = getAnnotationProperties(annot.annotation);
    const propsJson = JSON.stringify(props, null, 2);
    detailEl.innerHTML = `
      <div class="pdf-detail-block">
        <h4 class="pdf-detail-heading">注释基本信息</h4>
        <p><strong>页码</strong> ${annot.pageNum}</p>
        <p><strong>类型</strong> ${escapeHtml(annot.subtype)}</p>
        ${rectStr ? `<p><strong>区域</strong> ${rectStr}</p>` : ""}
        ${annot.contents ? `<p><strong>内容</strong></p><pre class="pdf-detail-content">${escapeHtml(annot.contents)}</pre>` : ""}
        <h4 class="pdf-detail-heading">完整属性</h4>
        <pre class="pdf-detail-props">${escapeHtml(propsJson)}</pre>
      </div>
    `;
  }

  async function renderPage() {
    if (!pdfDoc) return;
    const page = await pdfDoc.getPage(currentPage);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    overlay.innerHTML = "";
    overlay.style.width = viewport.width + "px";
    overlay.style.height = viewport.height + "px";
    const pageAnnots = allAnnotations.filter((a) => a.pageNum === currentPage);
    pageAnnots.forEach((ann, i) => {
      const rect = ann.rect;
      if (!rect || rect.length < 4) return;
      const div = document.createElement("div");
      div.className = "pdf-annot-highlight" + (allAnnotations[currentAnnotationIndex] === ann ? " current" : "");
      const [x1, y1, x2, y2] = rect;
      const x = Math.min(x1, x2);
      const w = Math.abs(x2 - x1);
      const y = viewport.height - Math.max(y1, y2);
      const h = Math.abs(y2 - y1);
      // rect 为 PDF 坐标系（左下角原点），需要映射到 canvas（左上角原点）
      div.style.left = x * viewport.scale + "px";
      div.style.top = y * viewport.scale + "px";
      div.style.width = w * viewport.scale + "px";
      div.style.height = h * viewport.scale + "px";
      overlay.appendChild(div);
    });

    pageInfo.textContent = `${currentPage} / ${totalPages}`;
    zoomValue.textContent = Math.round(scale * 100) + "%";
  }

  dropzone?.addEventListener("click", () => {
    if (wrap.hidden) openPdfFile();
  });

  container.querySelector("#pdf-close-file")?.addEventListener("click", closePdfFile);

  container.querySelector("#pdf-prev-page")?.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      renderPage();
    }
  });
  container.querySelector("#pdf-next-page")?.addEventListener("click", () => {
    if (currentPage < totalPages) {
      currentPage++;
      renderPage();
    }
  });
  container.querySelector("#pdf-zoom-in")?.addEventListener("click", () => {
    scale = Math.min(3, scale + 0.2);
    renderPage();
  });
  container.querySelector("#pdf-zoom-out")?.addEventListener("click", () => {
    scale = Math.max(0.5, scale - 0.2);
    renderPage();
  });

  // HTML5 拖拽兜底（在浏览器环境通常拿不到真实路径，但能读取 File 字节）
  function setDropzoneActive(active) {
    if (!dropzone) return;
    dropzone.classList.toggle("active", active);
  }
  const prevent = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  ["dragenter", "dragover"].forEach((name) => {
    dropzone?.addEventListener(name, (e) => {
      prevent(e);
      setDropzoneActive(true);
    });
  });
  ["dragleave", "dragend", "drop"].forEach((name) => {
    dropzone?.addEventListener(name, (e) => {
      prevent(e);
      setDropzoneActive(false);
    });
  });
  dropzone?.addEventListener("drop", async (e) => {
    const files = e.dataTransfer?.files;
    const f = files && files[0];
    if (!f) return;
    try {
      // 在部分 WebView/环境里 file 可能带 path
      const anyFile = /** @type {any} */ (f);
      if (anyFile.path && isTauriRuntime()) {
        await loadPdfFromPath(anyFile.path);
        return;
      }
      const buf = await f.arrayBuffer();
      await loadPdfFromBytes(new Uint8Array(buf));
    } catch (err) {
      showAlert?.("拖拽加载失败", String(err));
    }
  });

  // Tauri 原生拖拽：可直接拿到文件路径（更可靠）
  if (isTauriRuntime()) {
    try {
      const mod = await import("@tauri-apps/api/window");
      const win = mod.getCurrentWindow?.();
      if (win?.onDragDropEvent) {
        await win.onDragDropEvent(async (event) => {
          const payload = event?.payload || event;
          const paths = payload?.paths || payload?.files || payload?.payload?.paths;
          const type = payload?.type || payload?.event || payload?.payload?.type;
          if (type === "drop" && Array.isArray(paths) && paths[0]) {
            const p = String(paths[0]);
            if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
          }
        });
      } else if (win?.listen) {
        // 兼容：部分版本可能通过事件名派发
        await win.listen("tauri://drop", async (e) => {
          const paths = e?.payload?.paths || e?.payload;
          if (Array.isArray(paths) && paths[0]) {
            const p = String(paths[0]);
            if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
          }
        });
      }
    } catch (_) {}
  }
}

function renderSettings(container, options = {}) {
  const { enabledToolIds = new Set(), onChangeEnabledTools } = options;
  const FEATURES = [
    { id: "ec2", label: "EC2", file: "ec2.toml", defaultSampleId: "ec2-minimal" },
    { id: "nav", label: "网页导航", file: "nav.toml", defaultSampleId: "nav-links" },
    { id: "network", label: "网络", file: "network.toml", defaultSampleId: "network-full" },
    { id: "proxy", label: "代理", file: "proxy.toml", defaultSampleId: "proxy-full" },
  ];
  const FEATURE_TOGGLE_SECTION_ID = "feature-toggle";
  const GENERAL_SECTION_ID = "general";
  const MCP_SECTION_ID = "mcp";
  const INTEGRATION_SECTION_ID = "mcp-integration";

  container.innerHTML = `
    <div class="settings-view">
      <aside class="settings-sidebar">
        <h2 class="settings-sidebar-title">设置</h2>
        <nav class="settings-nav">
          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="general" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              通用
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="general">
              <button type="button" class="settings-nav-btn" data-section="${GENERAL_SECTION_ID}">通用</button>
            </div>
          </div>
          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="mcp" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              MCP 服务
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="mcp">
              <button type="button" class="settings-nav-btn" data-section="${MCP_SECTION_ID}">MCP 服务</button>
              <button type="button" class="settings-nav-btn" data-section="${INTEGRATION_SECTION_ID}">一键集成</button>
            </div>
          </div>
          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="config" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              配置文件管理
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="config">
              ${FEATURES.map((f) => `<button type="button" class="settings-nav-btn" data-section="${f.id}">${f.label}</button>`).join("")}
            </div>
          </div>

          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="features" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              功能管理
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="features">
              <button type="button" class="settings-nav-btn" data-section="${FEATURE_TOGGLE_SECTION_ID}">功能开关</button>
            </div>
          </div>
        </nav>
      </aside>
      <section class="settings-content" id="settings-content"></section>
    </div>
  `;
  const contentEl = container.querySelector("#settings-content");
  const navBtns = container.querySelectorAll(".settings-nav-btn");

  container.querySelectorAll("[data-settings-group-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-settings-group-toggle");
      const expanded = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", expanded);
      const children = container.querySelector(`[data-settings-group-children="${key}"]`);
      children?.classList.toggle("settings-nav-group-collapsed", !expanded);
      btn.querySelector(".settings-nav-group-icon").textContent = expanded ? "▼" : "▶";
    });
  });

  function showSection(sectionId) {
    navBtns.forEach((b) => b.classList.toggle("active", b.dataset.section === sectionId));
    if (sectionId === GENERAL_SECTION_ID) {
      renderGeneralSettings(contentEl);
      return;
    }
    if (sectionId === MCP_SECTION_ID) {
      renderMcpSettings(contentEl);
      return;
    }
    if (sectionId === INTEGRATION_SECTION_ID) {
      renderIntegrationSettings(contentEl);
      return;
    }
    if (sectionId === FEATURE_TOGGLE_SECTION_ID) {
      renderFeatureToggle(contentEl, enabledToolIds, onChangeEnabledTools);
      return;
    }
    const feature = FEATURES.find((f) => f.id === sectionId);
    if (feature) renderConfigByFeature(contentEl, feature);
  }

  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => showSection(btn.dataset.section));
  });

  showSection(FEATURES[0].id);
}

async function renderGeneralSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let settings = {
    close_behavior: "to_tray",
    autostart_enabled: false,
    start_minimized: false,
  };
  try {
    const cfg = await invoke("get_general_settings");
    if (cfg && typeof cfg === "object") {
      settings = {
        close_behavior: cfg.close_behavior === "exit" ? "exit" : "to_tray",
        autostart_enabled: !!cfg.autostart_enabled,
        start_minimized: !!cfg.start_minimized,
      };
    }
  } catch {
    // ignore, keep defaults
  }

  let actualAutostart = null;
  if (isTauriRuntime()) {
    try {
      actualAutostart = await isAutostartEnabled();
    } catch {
      actualAutostart = null;
    }
  }

  container.innerHTML = `
    <header class="general-page-head">
      <h1 class="settings-page-title">通用</h1>
      <p class="general-page-hint">关闭行为与自启动，系统级配置。</p>
    </header>

    <div class="general-blocks">
      <section class="general-block" aria-labelledby="general-close-title">
        <h2 id="general-close-title" class="general-block-title">${titleWithHint("关闭行为", "点关闭按钮时：收起到托盘或直接退出。")}</h2>
        <div class="general-option-list" role="radiogroup" aria-label="关闭行为">
          <label class="general-option-row ${settings.close_behavior === "to_tray" ? "is-selected" : ""}">
            <input type="radio" name="close-behavior" value="to_tray" ${settings.close_behavior === "to_tray" ? "checked" : ""} class="general-option-radio" />
            <span class="general-option-key">收起到托盘</span>
            <span class="general-option-desc">窗口关闭后保持在托盘，可再次打开</span>
          </label>
          <label class="general-option-row ${settings.close_behavior === "exit" ? "is-selected" : ""}">
            <input type="radio" name="close-behavior" value="exit" ${settings.close_behavior === "exit" ? "checked" : ""} class="general-option-radio" />
            <span class="general-option-key">直接退出</span>
            <span class="general-option-desc">完全退出进程</span>
          </label>
        </div>
        <p class="general-block-note">托盘菜单中仍可随时选择「退出」。</p>
      </section>

      <section class="general-block" aria-labelledby="general-autostart-title">
        <h2 id="general-autostart-title" class="general-block-title">${titleWithHint("开机自启动", "登录系统时是否自动启动本应用。")}</h2>
        <div class="general-switch-rows">
          <label class="general-switch-row">
            <input type="checkbox" id="general-autostart" ${settings.autostart_enabled ? "checked" : ""} class="general-option-cb" />
            <span class="settings-switch-track" aria-hidden="true"></span>
            <span class="settings-switch-thumb" aria-hidden="true"></span>
            <span class="general-option-key">开机自启动</span>
          </label>
          <label class="general-switch-row general-switch-row-sub">
            <input type="checkbox" id="general-start-minimized" ${settings.start_minimized ? "checked" : ""} class="general-option-cb" />
            <span class="settings-checkbox-box" aria-hidden="true"></span>
            <span class="general-option-desc">启动时最小化（仅托盘，不弹窗）</span>
          </label>
        </div>
        <p class="general-block-note">
          ${actualAutostart == null ? "无法检测系统自启动注册状态。" : (actualAutostart ? "当前：已注册" : "当前：未注册")}
        </p>
      </section>
    </div>

    <div class="general-save-row">
      <button type="button" class="btn btn-primary" id="general-save">保存</button>
      <span id="general-save-status" class="settings-save-status"></span>
    </div>
  `;

  const autostartCheckbox = container.querySelector("#general-autostart");
  const startMinCheckbox = container.querySelector("#general-start-minimized");
  const saveBtn = container.querySelector("#general-save");
  const statusEl = container.querySelector("#general-save-status");

  function updateStartMinEnabled() {
    const enabled = autostartCheckbox.checked;
    startMinCheckbox.disabled = !enabled;
    if (!enabled) startMinCheckbox.checked = false;
  }

  updateStartMinEnabled();
  autostartCheckbox.addEventListener("change", updateStartMinEnabled);

  container.querySelectorAll(".general-option-radio").forEach((radio) => {
    radio.addEventListener("change", () => {
      container.querySelectorAll(".general-option-row").forEach((row) => row.classList.remove("is-selected"));
      const row = radio.closest(".general-option-row");
      if (row) row.classList.add("is-selected");
    });
  });

  saveBtn.addEventListener("click", async () => {
    const radios = Array.from(container.querySelectorAll('input[name="close-behavior"]'));
    const selected = radios.find((r) => r.checked);
    const close_behavior = selected ? selected.value : "to_tray";
    const autostart_enabled = !!autostartCheckbox.checked;
    const start_minimized = !!startMinCheckbox.checked;

    saveBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.style.color = "";
    }

    try {
      await invoke("update_general_settings", {
        cfg: {
          close_behavior,
          autostart_enabled,
          start_minimized,
        },
      });

      if (isTauriRuntime()) {
        try {
          if (autostart_enabled) {
            await enableAutostart();
          } else {
            await disableAutostart();
          }
        } catch (e) {
          if (statusEl) {
            statusEl.textContent = `已保存配置，但更新系统自启动状态失败：${String(e)}`;
            statusEl.style.color = "var(--color-danger)";
          }
          saveBtn.disabled = false;
          return;
        }
      }

      if (statusEl) {
        statusEl.textContent = "已保存";
        statusEl.style.color = "var(--color-success)";
      }
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = String(e);
        statusEl.style.color = "var(--color-danger)";
      }
    }

    saveBtn.disabled = false;
  });
}

function getDefaultMcpToolIdsFromLegacy(cfg) {
  const ids = [];
  if (cfg.mcp_tools_ec2 !== false) {
    ids.push("ec2_list_tenants", "ec2_list_instances", "ec2_start_instance", "ec2_stop_instance", "ec2_reboot_instance");
  }
  if (cfg.mcp_tools_network !== false) {
    ids.push("network_list_interfaces", "network_list_profiles", "network_apply_profile");
  }
  if (cfg.mcp_tools_proxy !== false) {
    ids.push("proxy_list_profiles", "proxy_apply", "proxy_disable", "proxy_get_state");
  }
  return ids.length ? ids : [
    "ec2_list_tenants", "ec2_list_instances", "ec2_start_instance", "ec2_stop_instance", "ec2_reboot_instance",
    "network_list_interfaces", "network_list_profiles", "network_apply_profile",
    "proxy_list_profiles", "proxy_apply", "proxy_disable", "proxy_get_state",
  ];
}

async function renderMcpSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let settings = {
    mcp_enabled: false,
    mcp_port: 12806,
    mcp_tool_ids: null,
    mcp_tools_ec2: true,
    mcp_tools_network: true,
    mcp_tools_proxy: true,
    mcp_auth_token: null,
  };
  let categories = [];
  try {
    const [cfg, cats] = await Promise.all([
      invoke("get_general_settings"),
      invoke("get_mcp_tool_categories"),
    ]);
    if (cfg && typeof cfg === "object") {
      settings = {
        mcp_enabled: !!cfg.mcp_enabled,
        mcp_port: typeof cfg.mcp_port === "number" ? cfg.mcp_port : 12806,
        mcp_tool_ids: Array.isArray(cfg.mcp_tool_ids) ? cfg.mcp_tool_ids : null,
        mcp_tools_ec2: cfg.mcp_tools_ec2 !== false,
        mcp_tools_network: cfg.mcp_tools_network !== false,
        mcp_tools_proxy: cfg.mcp_tools_proxy !== false,
        mcp_auth_token: typeof cfg.mcp_auth_token === "string" && cfg.mcp_auth_token ? cfg.mcp_auth_token : null,
      };
    }
    if (Array.isArray(cats)) categories = cats;
  } catch {
    // keep defaults
  }

  const enabledSet = new Set(
    settings.mcp_tool_ids?.length
      ? settings.mcp_tool_ids
      : getDefaultMcpToolIdsFromLegacy(settings)
  );

  const tabs = [
    { id: "base", label: "基础" },
    ...categories.map((c) => ({ id: c.id, label: c.label })),
  ];
  const panelsHtml = [
    `
    <div id="mcp-panel-base" class="mcp-panel net-tab-panel" role="tabpanel">
      <div class="mcp-base-block">
        <div class="mcp-base-row">
          <label class="settings-switch mcp-switch">
            <input type="checkbox" id="mcp-enabled" ${settings.mcp_enabled ? "checked" : ""} />
            <span class="settings-switch-track" aria-hidden="true"></span>
            <span class="settings-switch-thumb" aria-hidden="true"></span>
            <span class="settings-switch-label">启用 MCP 服务</span>
          </label>
        </div>
        <div class="mcp-base-row mcp-port-row">
          <div class="mcp-port-wrap">
            <span class="mcp-port-label" id="mcp-port-label">端口</span>
            <span class="mcp-port-input-wrap">
              <input type="number" id="mcp-port" min="1" max="65535" value="${settings.mcp_port}" class="mcp-port-input" aria-labelledby="mcp-port-label" />
              <span class="mcp-port-suffix" aria-hidden="true">1–65535</span>
            </span>
          </div>
        </div>
        <div class="mcp-base-row mcp-auth-row">
          <label class="settings-switch mcp-switch">
            <input type="checkbox" id="mcp-auth-enabled" ${settings.mcp_auth_token ? "checked" : ""} />
            <span class="settings-switch-track" aria-hidden="true"></span>
            <span class="settings-switch-thumb" aria-hidden="true"></span>
            <span class="settings-switch-label">MCP 鉴权（Token）</span>
          </label>
        </div>
        <div id="mcp-auth-block" class="mcp-auth-block ${settings.mcp_auth_token ? "" : "hidden"}">
          <div class="mcp-auth-token-row">
            <span class="mcp-auth-label">Token</span>
            <code id="mcp-auth-token-display" class="mcp-auth-token-display" title="${settings.mcp_auth_token ? "点击复制" : ""}">${settings.mcp_auth_token ? "••••••••" + settings.mcp_auth_token.slice(-4) : "未设置"}</code>
            <button type="button" class="btn btn-outline btn-sm" id="mcp-auth-generate">生成新 Token</button>
            <button type="button" class="btn btn-outline btn-sm" id="mcp-auth-copy">复制</button>
          </div>
          <p class="mcp-auth-hint">启用后，客户端需在请求头 <code>Authorization: Bearer &lt;token&gt;</code> 或 <code>X-MCP-Auth</code> 中携带 Token；一键集成时会写入各客户端配置。</p>
        </div>
      </div>
      <p class="mcp-hint">保存后立即生效。鉴权开启时，请在一键集成中重新「集成」以写入 Token。</p>
    </div>
    `,
    ...categories.map(
      (cat) => `
    <div id="mcp-panel-${escapeHtml(cat.id)}" class="mcp-panel net-tab-panel net-tab-panel-hidden" role="tabpanel">
      <div class="mcp-tool-actions">
        <button type="button" class="btn btn-link mcp-tool-action" data-mcp-category="${escapeHtml(cat.id)}" data-action="all">全选</button>
        <button type="button" class="btn btn-link mcp-tool-action" data-mcp-category="${escapeHtml(cat.id)}" data-action="none">取消</button>
      </div>
      <ul class="mcp-tool-list" aria-label="${escapeHtml(cat.label)} 工具">
        ${cat.tools
          .map(
            (t) => `
        <li class="mcp-tool-row">
          <label class="mcp-tool-label">
            <input type="checkbox" class="mcp-tool-cb" data-tool-id="${escapeHtml(t.id)}" ${enabledSet.has(t.id) ? "checked" : ""} />
            <span class="mcp-tool-id">${escapeHtml(t.id)}</span>
            <span class="mcp-tool-name">${escapeHtml(t.name)}</span>
            <span class="mcp-tool-desc">${escapeHtml(t.description)}</span>
          </label>
        </li>`
          )
          .join("")}
      </ul>
    </div>
    `
    ),
  ].join("");

  container.innerHTML = `
    <header class="mcp-page-head">
      <h1 class="settings-page-title">MCP 服务</h1>
      <p class="mcp-page-hint">对外提供 Model Context Protocol，供 Cursor、Claude 等通过 JSON-RPC 调用本机能力。勾选要暴露的工具。</p>
    </header>

    <div class="mcp-tabs net-tabs" role="tablist" aria-label="MCP 配置">
      ${tabs.map((t, i) => `<button type="button" class="net-tab mcp-tab ${i === 0 ? "active" : ""}" role="tab" aria-selected="${i === 0}" data-mcp-tab="${escapeHtml(t.id)}">${escapeHtml(t.label)}</button>`).join("")}
    </div>

    <div class="mcp-panels">
      ${panelsHtml}
    </div>

    <div class="mcp-footer">
      <button type="button" class="btn btn-primary" id="mcp-save">保存</button>
      <span id="mcp-save-status" class="settings-save-status"></span>
    </div>
  `;

  const tabBtns = container.querySelectorAll(".mcp-tab");
  const panels = container.querySelectorAll(".mcp-panel");
  const saveBtn = container.querySelector("#mcp-save");
  const statusEl = container.querySelector("#mcp-save-status");

  let currentMcpAuthToken = settings.mcp_auth_token;
  const authBlock = container.querySelector("#mcp-auth-block");
  const authEnabledCb = container.querySelector("#mcp-auth-enabled");
  const tokenDisplay = container.querySelector("#mcp-auth-token-display");

  function updateAuthBlockVisibility() {
    const on = !!authEnabledCb?.checked;
    authBlock?.classList.toggle("hidden", !on);
  }
  function updateTokenDisplay(masked = true) {
    if (!tokenDisplay) return;
    if (currentMcpAuthToken) {
      tokenDisplay.textContent = masked ? "••••••••" + currentMcpAuthToken.slice(-4) : currentMcpAuthToken;
      tokenDisplay.title = "点击复制";
    } else {
      tokenDisplay.textContent = "未设置";
      tokenDisplay.title = "";
    }
  }

  authEnabledCb?.addEventListener("change", updateAuthBlockVisibility);
  updateAuthBlockVisibility();

  container.querySelector("#mcp-auth-generate")?.addEventListener("click", async () => {
    try {
      const token = await invoke("generate_mcp_auth_token");
      currentMcpAuthToken = token;
      updateTokenDisplay(true);
      if (statusEl) {
        statusEl.textContent = "已生成新 Token，请复制保存；保存设置后生效。";
        statusEl.style.color = "var(--color-success)";
      }
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = String(e);
        statusEl.style.color = "var(--color-danger)";
      }
    }
  });
  container.querySelector("#mcp-auth-copy")?.addEventListener("click", async () => {
    if (!currentMcpAuthToken) return;
    try {
      await navigator.clipboard.writeText(currentMcpAuthToken);
      if (statusEl) {
        statusEl.textContent = "已复制到剪贴板";
        statusEl.style.color = "var(--color-success)";
      }
    } catch {
      if (statusEl) statusEl.textContent = "复制失败";
    }
  });
  tokenDisplay?.addEventListener("click", async () => {
    if (!currentMcpAuthToken) return;
    try {
      await navigator.clipboard.writeText(currentMcpAuthToken);
      if (statusEl) {
        statusEl.textContent = "已复制到剪贴板";
        statusEl.style.color = "var(--color-success)";
      }
    } catch {}
  });

  function switchMcpTab(id) {
    tabBtns.forEach((btn, i) => {
      const isActive = btn.dataset.mcpTab === id;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive);
    });
    panels.forEach((panel) => {
      const panelId = panel.id.replace("mcp-panel-", "");
      panel.classList.toggle("net-tab-panel-hidden", panelId !== id);
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => switchMcpTab(btn.dataset.mcpTab));
  });

  container.querySelectorAll(".mcp-tool-action").forEach((btn) => {
    btn.addEventListener("click", () => {
      const categoryId = btn.dataset.mcpCategory;
      const action = btn.dataset.action;
      const panel = container.querySelector(`#mcp-panel-${categoryId}`);
      if (!panel) return;
      const checkboxes = panel.querySelectorAll(".mcp-tool-cb");
      checkboxes.forEach((cb) => {
        cb.checked = action === "all";
      });
    });
  });

  saveBtn.addEventListener("click", async () => {
    const mcpEnabled = !!container.querySelector("#mcp-enabled").checked;
    const portInput = container.querySelector("#mcp-port");
    let mcpPort = parseInt(portInput.value, 10);
    if (Number.isNaN(mcpPort) || mcpPort < 1 || mcpPort > 65535) {
      mcpPort = 12806;
    }
    const checked = container.querySelectorAll(".mcp-tool-cb:checked");
    const mcpToolIds = Array.from(checked).map((cb) => cb.dataset.toolId);
    const mcpAuthEnabled = !!authEnabledCb?.checked;

    saveBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent = "正在保存并应用…";
      statusEl.style.color = "var(--text-secondary)";
    }
    try {
      const current = await invoke("get_general_settings");
      const cfg = {
        ...current,
        mcp_enabled: mcpEnabled,
        mcp_port: mcpPort,
        mcp_tool_ids: mcpToolIds,
        mcp_auth_token: mcpAuthEnabled ? (currentMcpAuthToken || current?.mcp_auth_token || null) : null,
      };
      await invoke("save_mcp_settings_and_restart", { cfg });
      if (statusEl) {
        statusEl.textContent = "已保存，MCP 已应用";
        statusEl.style.color = "var(--color-success)";
      }
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = String(e);
        statusEl.style.color = "var(--color-danger)";
      }
    }
    saveBtn.disabled = false;
  });
}

async function loadIntegrationList(containerEl) {
  const listEl = containerEl?.querySelector("#mcp-integration-list");
  if (!listEl) return;
  try {
    const targets = await invoke("get_integration_targets");
    if (!targets || targets.length === 0) {
      listEl.innerHTML = "<p class=\"empty\">当前平台暂无预设智能体配置路径。</p>";
      return;
    }
    listEl.innerHTML = targets
      .map(
        (t) => `
    <div class="mcp-integration-row">
      <div class="mcp-integration-info">
        <strong>${escapeHtml(t.name)}</strong>
        <span class="mcp-integration-path">${escapeHtml(t.config_path)}</span>
        <span class="mcp-integration-status ${t.integrated ? "is-integrated" : ""}">${t.integrated ? "已集成" : "未集成"}</span>
      </div>
      <div class="mcp-integration-actions">
        ${t.integrated ? `<button type="button" class="btn btn-outline btn-sm mcp-integration-btn" data-agent-id="${escapeHtml(t.id)}" data-action="remove">注销</button>` : `<button type="button" class="btn btn-primary btn-sm mcp-integration-btn" data-agent-id="${escapeHtml(t.id)}" data-action="apply">集成</button>`}
      </div>
    </div>`
      )
      .join("");
    listEl.querySelectorAll(".mcp-integration-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const agentId = btn.dataset.agentId;
        const action = btn.dataset.action;
        btn.disabled = true;
        try {
          if (action === "apply") await invoke("integration_apply", { agentId });
          else await invoke("integration_remove", { agentId });
          await loadIntegrationList(containerEl);
        } catch (e) {
          const statusEl = containerEl?.querySelector("#mcp-save-status") ?? containerEl?.querySelector("#mcp-integration-status");
          if (statusEl) {
            statusEl.textContent = String(e);
            statusEl.style.color = "var(--color-danger)";
          }
        }
        btn.disabled = false;
      });
    });
  } catch (e) {
    listEl.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
  }
}

function renderIntegrationSettings(container) {
  container.innerHTML = `
    <header class="settings-page-head">
      <h1 class="settings-page-title">一键集成</h1>
      <p class="mcp-integration-hint">将本 MCP 服务写入各智能体的配置文件，或从配置中注销。仅修改对应文件中的 lml-tool 条目，不影响其他配置。</p>
    </header>
    <div id="mcp-integration-list" class="mcp-integration-list"><span class="loading">加载中…</span></div>
    <p id="mcp-integration-status" class="settings-save-status" aria-live="polite"></p>
  `;
  loadIntegrationList(container);
}

function renderFeatureToggle(container, enabledToolIds, onChangeEnabledTools) {
  const allTools = TOOLS.filter((t) => t.id !== "home");
  const defaultEnabled = new Set(allTools.map((t) => t.id));
  const enabledSet = enabledToolIds instanceof Set ? new Set(enabledToolIds) : new Set(defaultEnabled);

  const enabledCount = Array.from(enabledSet).filter((id) => defaultEnabled.has(id)).length;
  const totalCount = allTools.length;

  container.innerHTML = `
    <header class="settings-page-head">
      <div class="settings-page-title-row">
        <h1 class="settings-page-title">功能开关</h1>
        <span class="settings-page-meta"><span class="settings-page-meta-dot"></span>已启用 <strong>${enabledCount}</strong> / ${totalCount}</span>
      </div>
      <p class="settings-hint">控制左侧导航与首页可见的工具。关闭不会删除任何配置文件。</p>

      <div class="feature-toggle-toolbar">
        <div class="feature-toggle-search">
          <input type="search" class="feature-toggle-search-input" id="feature-toggle-search" placeholder="搜索功能、标签…" aria-label="搜索功能" />
          <button type="button" class="feature-toggle-search-clear" id="feature-toggle-search-clear" aria-label="清除搜索" title="清除">×</button>
        </div>
        <div class="feature-toggle-actions">
          <button type="button" class="btn btn-link" id="feature-enable-all">全开</button>
          <button type="button" class="btn btn-link" id="feature-disable-all">全关</button>
          <button type="button" class="btn" id="feature-restore-default">恢复默认</button>
        </div>
      </div>
    </header>

    <div class="feature-toggle-grid" id="feature-toggle-grid"></div>
  `;

  const grid = container.querySelector("#feature-toggle-grid");
  const searchInput = container.querySelector("#feature-toggle-search");
  const searchClear = container.querySelector("#feature-toggle-search-clear");
  const btnAll = container.querySelector("#feature-enable-all");
  const btnNone = container.querySelector("#feature-disable-all");
  const btnDefault = container.querySelector("#feature-restore-default");

  let q = "";

  function toolMatches(t) {
    if (!q) return true;
    const hay = [t.label, t.desc || "", ...(t.tags || [])].join(" ").toLowerCase();
    return hay.includes(q.toLowerCase());
  }

  function emitChange(nextSet) {
    if (onChangeEnabledTools) onChangeEnabledTools(Array.from(nextSet));
  }

  function render() {
    const list = allTools.filter(toolMatches);
    if (!list.length) {
      grid.innerHTML = `<div class="feature-toggle-empty"><p class="empty">未找到匹配的功能</p></div>`;
      return;
    }

    grid.innerHTML = list
      .map((t) => {
        const checked = enabledSet.has(t.id);
        const tags = (t.tags || []).slice(0, 3);
        return `
          <article class="feature-card" data-tool-id="${escapeHtml(t.id)}">
            <div class="feature-card-head">
              <div class="feature-card-icon" aria-hidden="true">${NAV_ICONS[t.id] || ""}</div>
              <div class="feature-card-title-wrap">
                <h3 class="feature-card-title">${escapeHtml(t.label)}</h3>
                ${t.desc ? `<p class="feature-card-desc">${escapeHtml(t.desc)}</p>` : ""}
              </div>
              <label class="feature-switch" aria-label="切换 ${escapeHtml(t.label)}">
                <input type="checkbox" class="feature-switch-input" data-tool-id="${escapeHtml(t.id)}" ${checked ? "checked" : ""} />
                <span class="feature-switch-track" aria-hidden="true"></span>
                <span class="feature-switch-thumb" aria-hidden="true"></span>
              </label>
            </div>
            ${
              tags.length
                ? `<div class="feature-card-tags">${tags.map((tag) => `<span class="feature-card-tag">${escapeHtml(tag)}</span>`).join("")}</div>`
                : `<div class="feature-card-tags feature-card-tags-empty"></div>`
            }
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll(".feature-switch-input").forEach((input) => {
      input.addEventListener("change", () => {
        const id = input.dataset.toolId;
        if (!id) return;
        if (input.checked) enabledSet.add(id);
        else enabledSet.delete(id);
        emitChange(enabledSet);
        renderMeta();
      });
    });

    grid.querySelectorAll(".feature-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        const target = e.target;
        if (target && (target.closest(".feature-switch") || target.closest(".feature-switch-input"))) return;
        const id = card.dataset.toolId;
        const input = card.querySelector(`.feature-switch-input[data-tool-id="${CSS.escape(id)}"]`);
        if (input) {
          input.checked = !input.checked;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    });
  }

  function renderMeta() {
    const meta = container.querySelector(".settings-page-meta");
    if (!meta) return;
    const count = Array.from(enabledSet).filter((id) => defaultEnabled.has(id)).length;
    meta.innerHTML = `<span class="settings-page-meta-dot"></span>已启用 <strong>${count}</strong> / ${totalCount}`;
  }

  function updateClearVisibility() {
    if (!searchClear) return;
    searchClear.classList.toggle("visible", (searchInput?.value?.trim() || "").length > 0);
  }

  searchInput?.addEventListener("input", () => {
    q = searchInput.value.trim();
    updateClearVisibility();
    render();
  });
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      searchInput.value = "";
      q = "";
      updateClearVisibility();
      render();
      searchInput.blur();
    }
  });
  searchClear?.addEventListener("click", () => {
    searchInput.value = "";
    q = "";
    updateClearVisibility();
    render();
    searchInput.focus();
  });

  btnAll?.addEventListener("click", () => {
    allTools.forEach((t) => enabledSet.add(t.id));
    emitChange(enabledSet);
    renderMeta();
    render();
  });
  btnNone?.addEventListener("click", () => {
    enabledSet.clear();
    emitChange(enabledSet);
    renderMeta();
    render();
  });
  btnDefault?.addEventListener("click", () => {
    enabledSet.clear();
    defaultEnabled.forEach((id) => enabledSet.add(id));
    emitChange(enabledSet);
    renderMeta();
    render();
  });

  updateClearVisibility();
  render();
}

function renderConfigByFeature(container, feature) {
  const file = feature.file;
  const title = feature.label + " 配置";
  let rawEditorInstance = null;
  let formGetValue = null;
  let currentMode = RAW_MODE;
  let themeListener = null;
  let lastLoadedContent = "";

  container.innerHTML = `
    <h1>${escapeHtml(title)}</h1>
    <p class="settings-hint">配置文件：<code id="config-dir-path">...</code> / <strong>${escapeHtml(file)}</strong></p>
    <div class="toolbar config-toolbar">
      <div class="net-tabs config-editor-tabs" role="tablist" aria-label="编辑模式">
        <button type="button" class="net-tab active" data-mode="raw" role="tab" aria-selected="true">Raw</button>
        <button type="button" class="net-tab" data-mode="editor" role="tab" aria-selected="false">Editor</button>
      </div>
      <button type="button" class="btn" id="config-use-default">用默认模板创建</button>
      <button type="button" class="btn btn-link" id="config-reset" title="重置为上次加载的版本">重置</button>
    </div>
    <div id="config-raw-panel" class="config-panel config-panel-raw net-tab-panel" role="tabpanel"></div>
    <div id="config-editor-panel" class="config-panel config-panel-editor net-tab-panel net-tab-panel-hidden" role="tabpanel"></div>
    <div class="toolbar config-save-bar">
      <button type="button" class="btn" id="config-save">保存</button>
      <span id="config-save-status"></span>
    </div>
  `;

  const dirEl = container.querySelector("#config-dir-path");
  const useDefaultBtn = container.querySelector("#config-use-default");
  const resetBtn = container.querySelector("#config-reset");
  const saveBtn = container.querySelector("#config-save");
  const statusEl = container.querySelector("#config-save-status");
  const rawPanel = container.querySelector("#config-raw-panel");
  const editorPanel = container.querySelector("#config-editor-panel");
  const modeBtns = container.querySelectorAll(".net-tab[data-mode]");

  invoke("get_config_dir").then((path) => {
    dirEl.textContent = path;
  });

  function getContentFromCurrentMode() {
    if (currentMode === RAW_MODE && rawEditorInstance) return rawEditorInstance.getValue();
    if (currentMode === EDITOR_MODE && formGetValue) {
      const obj = formGetValue();
      return stringifyToml(obj);
    }
    return "";
  }

  function setRawContent(value) {
    if (rawEditorInstance) {
      rawEditorInstance.setValue(value);
    } else {
      rawPanel.innerHTML = "";
      rawEditorInstance = createRawEditor(rawPanel, { initialValue: value });
      if (rawEditorInstance.setTheme && !themeListener) {
        themeListener = (e) => rawEditorInstance?.setTheme?.(e.detail?.theme);
        document.addEventListener("lml-theme-change", themeListener);
      }
    }
  }

  function switchMode(mode) {
    if (mode === currentMode) return;
    const prevMode = currentMode;
    currentMode = mode;
    modeBtns.forEach((b) => {
      const isActive = b.dataset.mode === mode;
      b.classList.toggle("active", isActive);
      b.setAttribute("aria-selected", isActive ? "true" : "false");
    });

    if (mode === RAW_MODE) {
      const content = prevMode === EDITOR_MODE && formGetValue ? stringifyToml(formGetValue()) : getContentFromCurrentMode();
      setRawContent(content);
      rawPanel.classList.remove("net-tab-panel-hidden");
      rawPanel.hidden = false;
      editorPanel.classList.add("net-tab-panel-hidden");
      editorPanel.hidden = true;
    } else {
      const rawContent = rawEditorInstance ? rawEditorInstance.getValue() : "";
      const data = parseTomlSafe(rawContent);
      editorPanel.classList.remove("net-tab-panel-hidden");
      editorPanel.hidden = false;
      rawPanel.classList.add("net-tab-panel-hidden");
      rawPanel.hidden = true;
      editorPanel.innerHTML = "";
      const root = document.createElement("div");
      root.className = "config-form-root";
      editorPanel.appendChild(root);
      const result = renderFormEditor(root, feature.id, data);
      formGetValue = result.getValue;
    }
  }

  modeBtns.forEach((btn) => {
    const mode = btn.dataset.mode;
    if (mode) btn.addEventListener("click", () => switchMode(mode));
  });

  function loadContent() {
    invoke("read_config_file", { name: file })
      .then((content) => {
        lastLoadedContent = content ?? "";
        statusEl.textContent = "";
        setRawContent(lastLoadedContent);
        rawPanel.classList.remove("net-tab-panel-hidden");
        rawPanel.hidden = false;
        editorPanel.classList.add("net-tab-panel-hidden");
        editorPanel.hidden = true;
        currentMode = RAW_MODE;
        modeBtns.forEach((b) => {
          const isRaw = b.dataset.mode === RAW_MODE;
          b.classList.toggle("active", isRaw);
          b.setAttribute("aria-selected", isRaw ? "true" : "false");
        });
      })
      .catch((e) => {
        lastLoadedContent = "";
        setRawContent("");
        statusEl.textContent = String(e);
        statusEl.style.color = "var(--color-danger)";
      });
  }

  function resetToLoaded() {
    setRawContent(lastLoadedContent);
    if (currentMode === EDITOR_MODE) {
      const data = parseTomlSafe(lastLoadedContent);
      editorPanel.innerHTML = "";
      const root = document.createElement("div");
      root.className = "config-form-root";
      editorPanel.appendChild(root);
      const result = renderFormEditor(root, feature.id, data);
      formGetValue = result.getValue;
    }
    statusEl.textContent = "已重置为上次加载的版本";
    statusEl.style.color = "var(--color-success)";
    setTimeout(() => { statusEl.textContent = ""; }, 2000);
  }

  resetBtn.addEventListener("click", resetToLoaded);

  loadContent();

  useDefaultBtn.addEventListener("click", async () => {
    let defaultContent = "";
    try {
      const list = await invoke("list_config_samples");
      const sample = (list || []).find((s) => s.id === feature.defaultSampleId);
      defaultContent = sample ? sample.content : "";
    } catch (_) {}
    if (!defaultContent) {
      statusEl.textContent = "无法获取默认模板";
      statusEl.style.color = "var(--color-danger)";
      return;
    }
    useDefaultBtn.disabled = true;
    try {
      await invoke("write_config_file", { name: file, content: defaultContent });
      lastLoadedContent = defaultContent;
      setRawContent(defaultContent);
      statusEl.textContent = "已用默认模板写入 " + file;
      statusEl.style.color = "var(--color-success)";
      document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId: feature.id } }));
    } catch (e) {
      statusEl.textContent = String(e);
      statusEl.style.color = "var(--color-danger)";
    }
    useDefaultBtn.disabled = false;
  });

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    statusEl.textContent = "";
    try {
      const content = getContentFromCurrentMode();
      await invoke("write_config_file", { name: file, content });
      lastLoadedContent = content;
      statusEl.textContent = "已保存";
      statusEl.style.color = "var(--color-success)";
      document.dispatchEvent(new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId: feature.id } }));
    } catch (e) {
      statusEl.textContent = String(e);
      statusEl.style.color = "var(--color-danger)";
    }
    saveBtn.disabled = false;
  });
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

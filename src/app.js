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
import { franc } from "franc-min";
import trayIconIcoUrl from "../src-tauri/icons/icon.ico?url";
import { PageAgent } from "page-agent";
import {
  createRawEditor,
  parseTomlSafe,
  stringifyToml,
  renderFormEditor,
  RAW_MODE,
  EDITOR_MODE,
} from "./config-editor.js";
import { renderChat } from "./chat/chat-page.js";
import {
  applyTheme,
  getTheme,
  getThemeMode,
  setThemeMode,
  loadEnabledTools,
  saveEnabledTools,
  isTauriRuntime,
  titleWithHint,
  escapeHtml,
  TOOLS,
  NAV_ICONS,
  ICON_SETTINGS,
  ICON_PAGE_AGENT,
  LML_CONFIG_CHANGED_EVENT,
  CONFIG_FEATURE_TO_TOOL_IDS,
} from "./app/meta.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const DEFAULT_WEBSTACK_MIRROR_URL =
  "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml";

let webstackMirrorSyncIntervalId = null;
/** 在线导航图标前端缓存：url -> data/blob/http src */
const webstackLogoSrcCache = new Map();
/** 正在加载中的图标请求去重：url -> Promise<string> */
const webstackLogoInFlight = new Map();
/** 短时失败退避，避免每次切页都重复请求失败地址：url -> retryAt(ms) */
const webstackLogoRetryAt = new Map();

/** PageAgent 实例（面板挂在 document.body，离开应用时释放） */
let homePageAgentRef = null;
let homePageAgentKey = "";
let homePageAgentUnloadRegistered = false;
let homePageAgentPanelVisible = false;
/** @type {HTMLButtonElement | null} */
let pageAgentToggleBtnRef = null;

function syncPageAgentToggleButton() {
  const btn = pageAgentToggleBtnRef;
  if (!btn) return;
  btn.title = homePageAgentPanelVisible ? "隐藏页面自动化" : "页面自动化";
  btn.setAttribute("aria-pressed", homePageAgentPanelVisible ? "true" : "false");
  btn.setAttribute("aria-label", homePageAgentPanelVisible ? "隐藏页面自动化面板" : "显示页面自动化面板");
  btn.classList.toggle("active", homePageAgentPanelVisible);
}

function clearWebstackMirrorSyncTimer() {
  if (webstackMirrorSyncIntervalId != null) {
    clearInterval(webstackMirrorSyncIntervalId);
    webstackMirrorSyncIntervalId = null;
  }
}

const LML_WEBSTACK_MIRROR_UPDATED = "lml-webstack-mirror-updated";
const SIDEBAR_EXPANDED_KEY = "lml-tool-sidebar-expanded";

/** 设置中同步镜像后刷新在线导航区（若已打开过网页导航） */
let refreshWebstackMirrorView = null;

function scheduleMirrorLogoHydration(root) {
  if (!root) return;
  if (!root.querySelector(".nav-mirror-logo-slot[data-logo-url]")) return;
  const run = () => {
    runMirrorLogoHydration(root).catch(() => {});
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 32);
  }
}

async function runMirrorLogoHydration(root) {
  const slots = [...root.querySelectorAll(".nav-mirror-logo-slot[data-logo-url]")];
  if (!slots.length) return;
  const byUrl = new Map();
  for (const slot of slots) {
    const u = slot.getAttribute("data-logo-url");
    if (!u) continue;
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(slot);
  }
  const urls = [...byUrl.keys()];
  const nWorkers = Math.min(4, Math.max(1, urls.length));
  let next = 0;

  function applyLogoToSlots(list, src) {
    for (const slot of list) {
      if (!slot.isConnected) continue;
      const existing = slot.querySelector(".nav-mirror-card-logo");
      if (existing) {
        if (existing.getAttribute("src") !== src) existing.setAttribute("src", src);
        continue;
      }
      const fb = slot.querySelector(".nav-mirror-card-logo-fallback");
      const img = document.createElement("img");
      img.className = "nav-mirror-card-logo";
      img.alt = "";
      img.width = 40;
      img.height = 40;
      img.decoding = "async";
      if (!isTauriRuntime()) img.referrerPolicy = "no-referrer";
      img.src = src;
      if (fb) fb.replaceWith(img);
      else slot.insertBefore(img, slot.firstChild);
    }
  }

  async function resolveLogoSrc(url) {
    const cached = webstackLogoSrcCache.get(url);
    if (cached) return cached;

    const now = Date.now();
    const retryAt = webstackLogoRetryAt.get(url) || 0;
    if (retryAt > now) throw new Error("logo backoff");

    const inFlight = webstackLogoInFlight.get(url);
    if (inFlight) return await inFlight;

    const p = (async () => {
      if (isTauriRuntime()) {
        return await invoke("cache_webstack_logo", { url });
      }
      return url;
    })();
    webstackLogoInFlight.set(url, p);
    try {
      const src = await p;
      if (typeof src === "string" && src) {
        webstackLogoSrcCache.set(url, src);
        webstackLogoRetryAt.delete(url);
      }
      return src;
    } catch (e) {
      webstackLogoRetryAt.set(url, Date.now() + 2 * 60 * 1000);
      throw e;
    } finally {
      webstackLogoInFlight.delete(url);
    }
  }

  // 先同步命中缓存，切页返回时可立即显示
  for (const url of urls) {
    const src = webstackLogoSrcCache.get(url);
    if (src) applyLogoToSlots(byUrl.get(url) || [], src);
  }

  async function worker() {
    for (;;) {
      const idx = next;
      next += 1;
      if (idx >= urls.length) break;
      const url = urls[idx];
      const list = byUrl.get(url) || [];
      try {
        const src = await resolveLogoSrc(url);
        if (src) applyLogoToSlots(list, src);
      } catch {
        /* 保留占位，不阻塞导航 */
      }
    }
  }

  await Promise.all(Array.from({ length: nWorkers }, () => worker()));
}

export function initApp(root) {
  applyTheme(getTheme());

  // 桌面端：优先使用后端持久化的主题模式（避免 localStorage 丢失导致“回到默认”）
  if (isTauriRuntime()) {
    invoke("get_general_settings")
      .then((cfg) => {
        // 如果用户本地已经明确指定了 light/dark，就优先保留本地选择（兼容老版本未持久化的情况）
        if (getThemeMode() !== "system") return;
        const mode = cfg?.theme_mode;
        if (mode !== "light" && mode !== "dark" && mode !== "system") return;
        const resolved = setThemeMode(mode);
        document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
      })
      .catch(() => {});
  }

  const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemThemeChange = () => {
    if (getThemeMode() !== "system") return;
    const resolved = getTheme();
    applyTheme(resolved);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
  };
  if (typeof systemThemeQuery.addEventListener === "function") {
    systemThemeQuery.addEventListener("change", onSystemThemeChange);
  } else if (typeof systemThemeQuery.addListener === "function") {
    systemThemeQuery.addListener(onSystemThemeChange);
  }

  // 延迟创建托盘，确保后端 invoke 已就绪后再请求 MCP 状态并构建菜单
  setTimeout(() => setupTray().catch(() => {}), 100);

  root.innerHTML = `
    <aside class="sidebar">
      <h2>工具</h2>
      <nav id="nav"></nav>
      <div class="sidebar-footer">
        <button type="button" class="sidebar-btn" id="btn-page-agent" title="页面自动化" aria-pressed="false" aria-label="显示页面自动化面板">${ICON_PAGE_AGENT}<span class="sidebar-btn-label">页面自动化</span></button>
        <button type="button" class="sidebar-btn" id="btn-settings" title="设置">${ICON_SETTINGS}<span class="sidebar-btn-label">设置</span></button>
        <button type="button" class="sidebar-toggle" id="sidebar-toggle" aria-pressed="false" aria-label="展开导航栏" title="展开导航栏">
          <span class="sidebar-toggle-icon" aria-hidden="true">>></span>
          <span class="sidebar-toggle-label">展开导航</span>
        </button>
      </div>
    </aside>
    <main class="main"><div class="main-inner" id="main"></div></main>
    <div id="modal-container" class="modal-container" aria-hidden="true"></div>
  `;

  const navEl = root.querySelector("#nav");
  const mainEl = root.querySelector("#main");
  const sidebarEl = root.querySelector(".sidebar");
  const sidebarToggle = root.querySelector("#sidebar-toggle");
  const btnPageAgent = root.querySelector("#btn-page-agent");
  const btnSettings = root.querySelector("#btn-settings");
  const modalContainer = root.querySelector("#modal-container");

  function loadSidebarExpanded() {
    try {
      return localStorage.getItem(SIDEBAR_EXPANDED_KEY) === "1";
    } catch {
      return false;
    }
  }

  function setSidebarExpanded(expanded) {
    if (!sidebarEl || !sidebarToggle) return;
    sidebarEl.classList.toggle("is-expanded", expanded);
    root.style.setProperty("--shell-sidebar-current-w", expanded ? "var(--shell-sidebar-expanded-w)" : "var(--shell-sidebar-w)");
    sidebarToggle.setAttribute("aria-pressed", expanded ? "true" : "false");
    sidebarToggle.setAttribute("aria-label", expanded ? "收起导航栏" : "展开导航栏");
    sidebarToggle.title = expanded ? "收起导航栏" : "展开导航栏";
    const icon = sidebarToggle.querySelector(".sidebar-toggle-icon");
    const label = sidebarToggle.querySelector(".sidebar-toggle-label");
    if (icon) icon.textContent = expanded ? "<<" : ">>";
    if (label) label.textContent = expanded ? "收起导航" : "展开导航";
  }

  let sidebarExpanded = loadSidebarExpanded();
  setSidebarExpanded(sidebarExpanded);
  sidebarToggle?.addEventListener("click", () => {
    sidebarExpanded = !sidebarExpanded;
    setSidebarExpanded(sidebarExpanded);
    try {
      localStorage.setItem(SIDEBAR_EXPANDED_KEY, sidebarExpanded ? "1" : "0");
    } catch {
      // ignore
    }
  });

  let enabledToolIds = loadEnabledTools();
  if (!enabledToolIds) {
    enabledToolIds = new Set(TOOLS.filter((t) => t.id !== "home").map((t) => t.id));
  }

  function isToolEnabled(id) {
    return id === "home" || enabledToolIds.has(id);
  }

  function showConfirm(title, message, options = {}) {
    return new Promise((resolve) => {
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="confirm">
          <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-desc">
            <h3 id="modal-title" class="modal-title">${escapeHtml(title)}</h3>
            <p id="modal-desc" class="modal-desc">${escapeHtml(message)}</p>
            <div class="modal-actions">
              <button type="button" class="btn ${options.danger ? "btn-danger" : "btn-primary"} modal-confirm">${escapeHtml(options.confirmText || "确定")}</button>
              <button type="button" class="btn modal-cancel">${escapeHtml(options.cancelText || "取消")}</button>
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

  function showAlert(title, message, options = {}) {
    return new Promise((resolve) => {
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="alert">
          <div class="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-desc">
            <h3 id="modal-title" class="modal-title">${escapeHtml(title)}</h3>
            <p id="modal-desc" class="modal-desc">${escapeHtml(message)}</p>
            <div class="modal-actions">
              <button type="button" class="btn btn-primary modal-ok">${escapeHtml(options.okText || "确定")}</button>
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

  function showPrompt(title, message, options = {}) {
    return new Promise((resolve) => {
      modalContainer.innerHTML = `
        <div class="modal-overlay" data-modal="prompt">
          <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-desc">
            <h3 id="modal-title" class="modal-title">${escapeHtml(title)}</h3>
            <p id="modal-desc" class="modal-desc">${escapeHtml(message)}</p>
            <div class="modal-input-wrap">
              <input class="translate-input modal-input" id="modal-input" value="${escapeHtml(options.value || "")}" placeholder="${escapeHtml(options.placeholder || "")}" />
            </div>
            <div class="modal-actions">
              <button type="button" class="btn btn-primary modal-confirm">${escapeHtml(options.confirmText || "确定")}</button>
              <button type="button" class="btn modal-cancel">${escapeHtml(options.cancelText || "取消")}</button>
            </div>
          </div>
        </div>
      `;
      modalContainer.removeAttribute("aria-hidden");
      const overlay = modalContainer.querySelector(".modal-overlay");
      const inputEl = overlay.querySelector("#modal-input");
      const confirmBtn = overlay.querySelector(".modal-confirm");
      const cancelBtn = overlay.querySelector(".modal-cancel");
      const close = (result) => {
        modalContainer.innerHTML = "";
        modalContainer.setAttribute("aria-hidden", "true");
        resolve(result);
      };
      confirmBtn.addEventListener("click", () => close(inputEl.value));
      cancelBtn.addEventListener("click", () => close(null));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(null); });
      const key = (e) => {
        if (e.key === "Escape") { close(null); document.removeEventListener("keydown", key); }
        if (e.key === "Enter") { close(inputEl.value); document.removeEventListener("keydown", key); }
      };
      document.addEventListener("keydown", key);
      inputEl.focus();
      inputEl.select();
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
    return { showConfirm, showAlert, showPrompt, showEc2Detail };
  }

  if (btnPageAgent) {
    pageAgentToggleBtnRef = btnPageAgent;
    syncPageAgentToggleButton();
    btnPageAgent.addEventListener("click", async () => {
      if (homePageAgentRef?.disposed) homePageAgentPanelVisible = false;
      btnPageAgent.disabled = true;
      try {
        const res = await ensureHomePageAgentFromSettings();
        if (!res.ok) {
          await showAlert("页面自动化", res.message);
          return;
        }
        const { agent } = res;
        if (homePageAgentPanelVisible) {
          agent.panel?.hide?.();
          homePageAgentPanelVisible = false;
        } else {
          agent.panel?.show?.();
          homePageAgentPanelVisible = true;
        }
      } catch (e) {
        await showAlert("页面自动化", String(e));
      } finally {
        btnPageAgent.disabled = false;
        syncPageAgentToggleButton();
      }
    });
  }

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
    toolRegistry.set("chat", {
      initialized: false,
      init: (panel, modals) => renderChat(panel, modals),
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
    toolRegistry.set("translate", {
      initialized: false,
      init: (panel, modals) => renderTranslate(panel, modals),
    });
    toolRegistry.set("quotation", {
      initialized: false,
      init: (panel, modals) => renderQuotation(panel, modals),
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

  document.addEventListener(LML_WEBSTACK_MIRROR_UPDATED, () => {
    refreshWebstackMirrorView?.();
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

    if (currentTool === "nav" && id !== "nav") {
      clearWebstackMirrorSyncTimer();
      refreshWebstackMirrorView = null;
    }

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
    // Windows 托盘图标对透明通道/尺寸更敏感；这里用 Canvas 动态生成一张不透明 PNG
    // 并显式传给 TrayIcon，避免默认 icon.ico 出现“透明/不显示”。
    const makeTrayIconBytes = async () => {
      const size = 32;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      // 保持画布背景为透明，让导出的托盘 PNG 保留图标原始透明背景
      ctx.clearRect(0, 0, size, size);

      // 视觉上居中绘制（略留边，避免笔画被裁切）
      const pad = Math.round(size * 0.08);
      try {
        // 使用项目自带的 icon.ico 作为“源”，再合成到不透明 PNG，避免 alpha/尺寸导致托盘“透明”
        const res = await fetch(trayIconIcoUrl);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);

        const img = new Image();
        img.src = url;
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });

        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        URL.revokeObjectURL(url);
      } catch {
        // fallback：用首页 svg 生成一个可见图标
        const svg = (NAV_ICONS.home || "")
          // 把 currentColor 替换成固定白色，避免在 Image 上渲染时颜色不确定
          .replaceAll("currentColor", "#ffffff");
        const encoded = encodeURIComponent(svg);
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encoded}`;
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
      }

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) return null;
      const buf = await blob.arrayBuffer();
      return new Uint8Array(buf);
    };

    const iconBytes = await makeTrayIconBytes().catch(() => null);
    trayIconRef = await TrayIcon.new({
      menu,
      menuOnLeftClick: true,
      tooltip: "英平的工具箱",
      icon: iconBytes || undefined,
    });
  } catch {
    // ignore tray errors in non-supported environments
  }
}

function disposeHomePageAgent() {
  if (!homePageAgentRef) return;
  try {
    // 用户点面板「X」时会先 dispose agent（并移除面板 DOM），避免二次 dispose 抛错
    if (!homePageAgentRef.disposed) {
      homePageAgentRef.panel?.dispose?.();
      homePageAgentRef.dispose?.();
    }
  } catch {
    /* ignore */
  }
  homePageAgentRef = null;
  homePageAgentKey = "";
  homePageAgentPanelVisible = false;
  syncPageAgentToggleButton();
}

function registerHomePageAgentUnloadOnce() {
  if (homePageAgentUnloadRegistered || typeof window === "undefined") return;
  homePageAgentUnloadRegistered = true;
  window.addEventListener("beforeunload", () => disposeHomePageAgent());
}

function pageAgentResolveProvider(cfg) {
  const c = normalizeLlmSettings(cfg);
  const did = c.page_agent_provider_id;
  if (did) {
    const hit = c.providers.find((p) => p.id === did);
    if (hit) return hit;
  }
  const id = c.default_provider_id;
  if (id) {
    const hit = c.providers.find((p) => p.id === id);
    if (hit) return hit;
  }
  return c.providers[0] || null;
}

function pageAgentResolveModel(cfg, provider) {
  const c = normalizeLlmSettings(cfg);
  const o = c.page_agent_model != null ? String(c.page_agent_model).trim() : "";
  if (o) return o;
  return String(provider?.default_model || "").trim();
}

/** PageAgent 请求 ${baseURL}/chat/completions，需去掉末尾 /chat/completions 并保留 …/v1 */
function normalizeOpenAiBaseUrlForPageAgent(raw) {
  if (!raw || typeof raw !== "string") return "";
  let s = raw.trim();
  if (s.endsWith("#")) s = s.slice(0, -1).trim();
  s = s.replace(/\/+$/, "");
  const suf = "/chat/completions";
  if (s.endsWith(suf)) s = s.slice(0, -suf.length).replace(/\/+$/, "");
  if (!s.endsWith("/v1")) s = `${s}/v1`;
  return s;
}

function getPageAgentReadyFromLlmCfg(cfg) {
  const p = pageAgentResolveProvider(cfg);
  if (!p) {
    return { ok: false, message: "请先在设置 → Agent 服务中添加至少一个 Provider。" };
  }
  if (p.protocol !== "openai_chat") {
    return {
      ok: false,
      message:
        "PageAgent 仅支持 OpenAI 兼容接口。请在「当前模型 → PageAgent」中选用 OpenAI 协议 Provider，或将全局默认改为 OpenAI 兼容（参见文档）。",
    };
  }
  const baseURL = normalizeOpenAiBaseUrlForPageAgent(p.base_url);
  const model = pageAgentResolveModel(cfg, p);
  if (!baseURL) return { ok: false, message: "所选 Provider 的接口地址无效。" };
  if (!model) return { ok: false, message: "请填写 PageAgent 专用模型，或在对应 Provider 中设置「默认模型」。" };
  if (!String(p.api_key || "").trim()) return { ok: false, message: "所选 Provider 尚未填写 API Key。" };
  return { ok: true, provider: p, baseURL, model };
}

function makeHomePageAgentCacheKey(info) {
  return `${info.provider.id}|${info.baseURL}|${info.model}`;
}

async function ensureHomePageAgentFromSettings() {
  let llmCfg;
  try {
    llmCfg = await invoke("get_llm_settings");
  } catch (e) {
    return { ok: false, message: String(e) };
  }
  const info = getPageAgentReadyFromLlmCfg(llmCfg);
  if (!info.ok) return info;
  const key = makeHomePageAgentCacheKey(info);
  if (homePageAgentRef && !homePageAgentRef.disposed && homePageAgentKey === key) {
    return { ok: true, agent: homePageAgentRef };
  }
  disposeHomePageAgent();
  registerHomePageAgentUnloadOnce();
  const agent = new PageAgent({
    baseURL: info.baseURL,
    model: info.model,
    apiKey: info.provider.api_key,
    language: "zh-CN",
    instructions: {
      system:
        "你是「英平的工具箱」桌面应用内的页面自动化助手，通过页面上标注的交互元素索引完成点击、输入、选择、滚动等操作。界面包含左侧工具导航与主内容区。用简短中文说明进展；不确定时先观察再操作。",
    },
  });
  homePageAgentRef = agent;
  homePageAgentKey = key;
  agent.addEventListener("dispose", () => {
    homePageAgentPanelVisible = false;
    if (homePageAgentRef === agent) {
      homePageAgentRef = null;
      homePageAgentKey = "";
    }
    syncPageAgentToggleButton();
  });
  return { ok: true, agent };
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
      <p class="error">${escapeHtml(error)}</p>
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
          ${tenantOptions.map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.label)}</option>`).join("")}
        </select>
        <button class="btn" id="btn-refresh">刷新</button>
      </div>
    </header>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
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
    const safeState = (s) => {
      const v = String(s ?? "").toLowerCase();
      const t = v.replace(/[^a-z0-9_-]/g, "");
      return t || "unknown";
    };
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
              <tr data-instance-id="${escapeHtml(r.id)}" data-tenant-id="${escapeHtml(currentTenantId)}">
                <td class="alias-cell" title="${escapeHtml(r.alias)}">${escapeHtml(r.alias)}</td>
                <td>${escapeHtml(r.id)}</td>
                <td>${escapeHtml(r.type)}</td>
                <td><span class="status-${safeState(r.state)}">${escapeHtml(safeState(r.state))}</span></td>
                <td>${escapeHtml(r.ip)}</td>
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
  clearWebstackMirrorSyncTimer();
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;

  let groups = [];
  let groupsError = null;
  try {
    groups = await invoke("load_nav_config");
  } catch (e) {
    groupsError = String(e);
  }

  container.innerHTML = `
    <h1>网页导航</h1>
    <div class="net-tabs nav-page-tabs" role="tablist" aria-label="导航来源">
      <button type="button" class="net-tab active" role="tab" data-nav-tab="local" aria-selected="true">本地导航</button>
      <button type="button" class="net-tab" role="tab" data-nav-tab="online" aria-selected="false">在线导航镜像</button>
    </div>
    <div id="nav-panel-local" class="net-tab-panel nav-tab-panel" role="tabpanel">
      <div id="nav-local-inner"></div>
    </div>
    <div id="nav-panel-online" class="net-tab-panel nav-tab-panel net-tab-panel-hidden" role="tabpanel">
      <div class="nav-mirror-layout">
        <aside id="nav-mirror-toc" class="nav-mirror-toc nav-mirror-toc--hidden" aria-label="在线镜像目录"></aside>
        <div class="nav-mirror-main">
          <div id="nav-mirror-body"></div>
        </div>
      </div>
    </div>
  `;

  const panelLocal = container.querySelector("#nav-panel-local");
  const panelOnline = container.querySelector("#nav-panel-online");
  const tabLocal = container.querySelector('[data-nav-tab="local"]');
  const tabOnline = container.querySelector('[data-nav-tab="online"]');
  const localInner = container.querySelector("#nav-local-inner");
  const mirrorBody = container.querySelector("#nav-mirror-body");
  const mirrorMain = container.querySelector(".nav-mirror-main");
  const mirrorToc = container.querySelector("#nav-mirror-toc");

  function scrollMirrorTargetIntoMain(scrollEl, targetEl) {
    if (!scrollEl || !targetEl) return;
    const cr = scrollEl.getBoundingClientRect();
    const tr = targetEl.getBoundingClientRect();
    const nextTop = scrollEl.scrollTop + (tr.top - cr.top) - 16;
    scrollEl.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" });
  }

  function buildMirrorTocHtml(sections) {
    const headingsOrder = [];
    const byHeading = new Map();
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const id = `nav-mirror-sec-${i}`;
      const h = sec.heading || "";
      if (!byHeading.has(h)) {
        byHeading.set(h, []);
        headingsOrder.push(h);
      }
      byHeading.get(h).push({ id, sub: (sec.subheading || "").trim() });
    }
    let html = `<div class="nav-mirror-toc-kicker">目录</div>`;
    for (const h of headingsOrder) {
      const entries = byHeading.get(h);
      const showL2 = entries.length > 1 || (entries.length === 1 && entries[0].sub);
      html += `<div class="nav-mirror-toc-group">`;
      html += `<button type="button" class="nav-mirror-toc-l1" data-target="${entries[0].id}">${escapeHtml(h)}</button>`;
      if (showL2) {
        entries.forEach((e, j) => {
          const label = e.sub || (entries.length > 1 ? `条目 ${j + 1}` : h);
          html += `<button type="button" class="nav-mirror-toc-l2" data-target="${e.id}">${escapeHtml(label)}</button>`;
        });
      }
      html += `</div>`;
    }
    return html;
  }

  function bindMirrorToc(tocRoot, scrollContainer) {
    tocRoot.querySelectorAll("[data-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-target");
        if (!id || !scrollContainer) return;
        const el = scrollContainer.querySelector(`#${id}`);
        scrollMirrorTargetIntoMain(scrollContainer, el);
        tocRoot.querySelectorAll(".nav-mirror-toc-l1, .nav-mirror-toc-l2").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
      });
    });
  }

  function renderLocalPanel() {
    if (groupsError) {
      localInner.innerHTML = `
        <p class="error">${escapeHtml(groupsError)}</p>
        <p class="empty">可创建 ~/.lml-tool/nav.toml 配置导航链接（参见 README）</p>
      `;
      return;
    }
    if (!groups || groups.length === 0) {
      localInner.innerHTML = `<p class="empty">暂无导航，请在 ~/.lml-tool/nav.toml 中配置，或使用默认链接</p>`;
      return;
    }
    localInner.innerHTML = `<p class="nav-hint">点击链接将在系统默认浏览器中打开</p><div id="nav-groups"></div>`;
    const wrap = localInner.querySelector("#nav-groups");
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

  function bindMirrorCardClicks(root) {
    root.querySelectorAll(".nav-mirror-card[data-url]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = btn.getAttribute("data-url");
        if (u) invoke("open_url", { url: u });
      });
    });
  }

  function renderMirrorPayload(payload) {
    const errBanner =
      payload?.last_sync_error && (!payload?.sections || payload.sections.length === 0)
        ? `<p class="error nav-mirror-banner">${escapeHtml(payload.last_sync_error)}</p>`
        : payload?.last_sync_error
          ? `<p class="settings-hint-warn nav-mirror-banner">${escapeHtml(payload.last_sync_error)}</p>`
          : "";
    if (!payload?.sections?.length) {
      if (mirrorToc) {
        mirrorToc.innerHTML = "";
        mirrorToc.classList.add("nav-mirror-toc--hidden");
      }
      mirrorBody.innerHTML =
        errBanner +
        `<p class="empty nav-mirror-empty">暂无镜像数据。请在 <strong>设置 → 通用 → 在线导航镜像</strong> 中点击「立即同步在线导航」，或配置自动同步间隔。</p>`;
      return;
    }
    if (mirrorToc) {
      mirrorToc.innerHTML = buildMirrorTocHtml(payload.sections);
      mirrorToc.classList.remove("nav-mirror-toc--hidden");
      bindMirrorToc(mirrorToc, mirrorMain);
    }
    const blocks = payload.sections
      .map((sec, i) => {
        const sub = sec.subheading
          ? `<h3 class="nav-mirror-sub">${escapeHtml(sec.subheading)}</h3>`
          : "";
        const cards = (sec.items || [])
          .map((item) => {
            const logo = item.logo
              ? `<span class="nav-mirror-card-logo-wrap nav-mirror-logo-slot" data-logo-url="${escapeHtml(item.logo)}"><span class="nav-mirror-card-logo-fallback" aria-hidden="true"></span></span>`
              : `<span class="nav-mirror-card-logo-wrap"><span class="nav-mirror-card-logo-fallback" aria-hidden="true"></span></span>`;
            const desc = item.description
              ? `<span class="nav-mirror-card-desc">${escapeHtml(item.description)}</span>`
              : "";
            return `<button type="button" class="nav-mirror-card" data-url="${escapeHtml(item.url)}">
        ${logo}
        <span class="nav-mirror-card-title">${escapeHtml(item.title)}</span>
        ${desc}
      </button>`;
          })
          .join("");
        return `<section class="nav-mirror-block" id="nav-mirror-sec-${i}">
      <h2 class="nav-group-title nav-mirror-taxonomy">${escapeHtml(sec.heading)}</h2>
      ${sub}
      <div class="nav-mirror-cards">${cards}</div>
    </section>`;
      })
      .join("");
    mirrorBody.innerHTML = errBanner + blocks;
    bindMirrorCardClicks(mirrorBody);
    scheduleMirrorLogoHydration(mirrorBody);
  }

  async function showMirrorFromCache() {
    try {
      const payload = await invoke("load_webstack_mirror_cache");
      renderMirrorPayload(payload);
    } catch (e) {
      if (mirrorToc) {
        mirrorToc.innerHTML = "";
        mirrorToc.classList.add("nav-mirror-toc--hidden");
      }
      mirrorBody.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    }
  }

  async function maybeAutoSyncIfStale() {
    let intervalMin = 0;
    try {
      const gen = await invoke("get_general_settings");
      intervalMin =
        gen && typeof gen.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
    } catch {
      intervalMin = 0;
    }
    if (intervalMin <= 0) return;
    let payload = null;
    try {
      payload = await invoke("load_webstack_mirror_cache");
    } catch {
      return;
    }
    const last = payload?.fetched_at_ms;
    const stale = last == null || Date.now() - last > intervalMin * 60 * 1000;
    if (stale) {
      try {
        const fresh = await invoke("sync_webstack_mirror");
        renderMirrorPayload(fresh);
      } catch {
        /* 保留缓存 UI */
      }
    }
  }

  function switchNavTab(which) {
    const isOnline = which === "online";
    tabLocal.classList.toggle("active", !isOnline);
    tabOnline.classList.toggle("active", isOnline);
    tabLocal.setAttribute("aria-selected", (!isOnline).toString());
    tabOnline.setAttribute("aria-selected", isOnline.toString());
    panelLocal.classList.toggle("net-tab-panel-hidden", isOnline);
    panelOnline.classList.toggle("net-tab-panel-hidden", !isOnline);
    if (isOnline) {
      showMirrorFromCache().then(() => maybeAutoSyncIfStale());
    }
  }

  tabLocal.addEventListener("click", () => switchNavTab("local"));
  tabOnline.addEventListener("click", () => switchNavTab("online"));

  renderLocalPanel();

  refreshWebstackMirrorView = async () => {
    try {
      const payload = await invoke("load_webstack_mirror_cache");
      renderMirrorPayload(payload);
    } catch {
      /* ignore */
    }
  };

  let intervalMin = 0;
  try {
    const gen = await invoke("get_general_settings");
    intervalMin =
      gen && typeof gen.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
  } catch {
    intervalMin = 0;
  }
  if (intervalMin > 0) {
    webstackMirrorSyncIntervalId = setInterval(() => {
      invoke("sync_webstack_mirror")
        .then((payload) => {
          if (!panelOnline.classList.contains("net-tab-panel-hidden")) {
            renderMirrorPayload(payload);
          }
        })
        .catch(() => {});
    }, intervalMin * 60 * 1000);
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

  async function loadPdfFromPath(pathOrRef) {
    const path =
      typeof pathOrRef === "string"
        ? pathOrRef
        : pathOrRef && typeof pathOrRef === "object" && pathOrRef.path != null
          ? String(pathOrRef.path)
          : String(pathOrRef ?? "");
    if (!path.trim()) {
      showAlert?.("路径无效", "未获得有效的文件路径。");
      return;
    }
    await invoke("sync_pdf_read_allowlist", { path });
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

const TRANSLATE_LANGS = [
  { code: "zh", label: "中文" },
  { code: "en", label: "English" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "es", label: "Español" },
  { code: "ru", label: "Русский" },
];

function parseLlmJsonResponse(raw) {
  let t = String(raw || "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  return JSON.parse(t);
}

function translateLangLabel(code) {
  const x = TRANSLATE_LANGS.find((l) => l.code === code);
  return x ? x.label : code;
}

function mapFrancIso3ToAppLang(iso3) {
  if (!iso3 || iso3 === "und") return null;
  const table = {
    cmn: "zh",
    zho: "zh",
    jpn: "ja",
    eng: "en",
    kor: "ko",
    fra: "fr",
    fre: "fr",
    deu: "de",
    ger: "de",
    spa: "es",
    rus: "ru",
  };
  return table[iso3] || null;
}

function detectLangByFranc(text) {
  const raw = String(text || "").trim();
  if (raw.length < 3) return null;
  try {
    const iso3 = franc(raw, {
      minLength: 3,
      only: ["cmn", "zho", "jpn", "eng", "kor", "fra", "deu", "spa", "rus"],
    });
    return mapFrancIso3ToAppLang(iso3);
  } catch {
    return null;
  }
}

/** 翻译页下拉默认选中：翻译 LLM → 全局默认 LLM → 列表第一项 */
function resolveTranslateProviderId(llmCfg) {
  const provs = llmCfg.providers || [];
  const has = (pid) => pid && provs.some((p) => p.id === pid);
  if (has(llmCfg.translation_provider_id)) return llmCfg.translation_provider_id;
  if (has(llmCfg.default_provider_id)) return llmCfg.default_provider_id;
  return provs[0]?.id || null;
}

function defaultTranslateModesSeed() {
  return [
    {
      id: "general",
      label: "常规",
      system_prompt: "You are a professional translator.",
      tri_system_prompt:
        'You only output compact JSON objects. You maintain a tri-lingual pad (Chinese zh, Japanese ja, English en): follow user instructions exactly and return valid JSON with keys "zh", "ja", "en" only.',
    },
    {
      id: "tech",
      label: "科技",
      system_prompt:
        "You are a professional technical translator. Preserve terminology, units, and code identifiers accurately; prefer industry-standard equivalents.",
      tri_system_prompt:
        'You only output compact JSON objects. You are a technical translator for a tri-lingual pad (zh, ja, en). Preserve terminology and identifiers; return valid JSON with keys "zh", "ja", "en" only.',
    },
    {
      id: "business",
      label: "商务",
      system_prompt:
        "You are a professional business translator. Use formal, natural register appropriate for corporate communication.",
      tri_system_prompt:
        'You only output compact JSON objects. You are a business translator for a tri-lingual pad (zh, ja, en). Use appropriate formal tone; return valid JSON with keys "zh", "ja", "en" only.',
    },
  ];
}

function normalizeTranslateSettings(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  let modes = Array.isArray(o.modes)
    ? o.modes
        .map((m) => ({
          id: String(m.id || "").trim(),
          label: String(m.label || "").trim(),
          system_prompt: String(m.system_prompt ?? ""),
          tri_system_prompt: String(m.tri_system_prompt ?? ""),
        }))
        .filter((m) => m.id)
    : [];
  let debounce = parseFloat(o.tri_debounce_secs);
  if (!Number.isFinite(debounce)) debounce = 0.65;
  debounce = Math.min(5, Math.max(0.2, debounce));
  const detect = o.default_detect_method === "llm" ? "llm" : "franc";
  if (!modes.length) modes = defaultTranslateModesSeed();
  const dm = typeof o.default_mode_id === "string" ? o.default_mode_id.trim() : "";
  const default_mode_id = dm && modes.some((m) => m.id === dm) ? dm : modes[0].id;
  return {
    default_detect_method: detect,
    tri_debounce_secs: debounce,
    default_mode_id,
    modes,
  };
}

/* ---- Translation History (localStorage) ---- */
const TRANSLATE_HISTORY_KEY = "lml-tool-translate-history";
const TRANSLATE_HISTORY_MAX = 200;

function loadTranslateHistory() {
  try {
    const raw = localStorage.getItem(TRANSLATE_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function saveTranslateHistory(arr) {
  try {
    localStorage.setItem(TRANSLATE_HISTORY_KEY, JSON.stringify(arr.slice(0, TRANSLATE_HISTORY_MAX)));
  } catch { /* quota */ }
}

function addTranslateHistoryEntry(entry) {
  const hist = loadTranslateHistory();
  entry.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  entry.ts = Date.now();
  entry.fav = false;
  hist.unshift(entry);
  saveTranslateHistory(hist);
  return hist;
}

function toggleTranslateHistoryFav(id) {
  const hist = loadTranslateHistory();
  const item = hist.find((h) => h.id === id);
  if (item) item.fav = !item.fav;
  saveTranslateHistory(hist);
  return hist;
}

function deleteTranslateHistoryItem(id) {
  let hist = loadTranslateHistory();
  hist = hist.filter((h) => h.id !== id);
  saveTranslateHistory(hist);
  return hist;
}

function clearTranslateHistory(favOnly) {
  if (favOnly) { saveTranslateHistory([]); return []; }
  const hist = loadTranslateHistory().filter((h) => h.fav);
  saveTranslateHistory(hist);
  return hist;
}

function fmtHistoryTime(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function historyModeLabel(mode) {
  return mode === "tri" ? "中日英三语" : "普通翻译";
}

function truncateText(txt, max = 60) {
  if (!txt) return "";
  return txt.length > max ? txt.slice(0, max) + "…" : txt;
}

async function renderTranslate(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;

  let llmCfg = { providers: [], default_provider_id: null };
  try {
    llmCfg = await invoke("get_llm_settings");
  } catch (e) {
    container.innerHTML = `<div class="translate-page"><h1>翻译</h1><p class="error">${escapeHtml(String(e))}</p></div>`;
    return;
  }

  let translateCfg;
  try {
    translateCfg = normalizeTranslateSettings(await invoke("get_translate_settings"));
  } catch (e) {
    container.innerHTML = `<div class="translate-page"><h1>翻译</h1><p class="error">${escapeHtml(String(e))}</p></div>`;
    return;
  }

  if (!llmCfg.providers?.length) {
    container.innerHTML = `
      <div class="translate-page">
        <h1 class="translate-title">翻译</h1>
        <p class="settings-hint">请先在 <strong>设置 → Agent 服务 → 添加 Provider</strong> 中添加至少一个 Provider。</p>
      </div>`;
    return;
  }

  const activeProviderId = resolveTranslateProviderId(llmCfg);
  const activeProvider = llmCfg.providers.find((p) => p.id === activeProviderId) || null;
  if (!activeProvider) {
    container.innerHTML = `
      <div class="translate-page">
        <h1 class="translate-title">翻译</h1>
        <p class="settings-hint">请先在 <strong>设置 → Agent 服务 → 当前模型</strong> 里配置默认项。</p>
      </div>`;
    return;
  }

  const langOpts = TRANSLATE_LANGS.map((l) => `<option value="${l.code}">${escapeHtml(l.label)}</option>`).join("");
  const srcLangOpts = `<option value="auto">自适应源语言</option>${langOpts}`;
  const selectedModeId =
    translateCfg.default_mode_id && translateCfg.modes.some((m) => m.id === translateCfg.default_mode_id)
      ? translateCfg.default_mode_id
      : translateCfg.modes[0].id;
  const modeOptsHtml = translateCfg.modes
    .map(
      (m) =>
        `<option value="${escapeHtml(m.id)}"${m.id === selectedModeId ? " selected" : ""}>${escapeHtml(m.label || m.id)}</option>`,
    )
    .join("");
  const triDebounceMs = Math.round(translateCfg.tri_debounce_secs * 1000);
  const triSecsLabel = Number.isInteger(translateCfg.tri_debounce_secs)
    ? String(translateCfg.tri_debounce_secs)
    : translateCfg.tri_debounce_secs.toFixed(2).replace(/\.?0+$/, "");

  container.innerHTML = `
    <div class="translate-page translate-page--with-history">
      <header class="translate-head">
        <h1 class="translate-title">翻译</h1>
        <button type="button" class="btn translate-history-toggle" id="translate-history-toggle" title="翻译历史">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span>翻译历史</span>
        </button>
      </header>

      <div class="net-tabs translate-tabs" role="tablist" aria-label="翻译模式">
        <button type="button" class="net-tab active" role="tab" aria-selected="true" data-translate-tab="normal">选择语言</button>
        <button type="button" class="net-tab" role="tab" aria-selected="false" data-translate-tab="tri">中日英三语</button>
      </div>

      <div id="translate-panel-normal" class="net-tab-panel translate-panel" role="tabpanel">
        <div class="translate-row translate-row-lang">
          <label>翻译模式 <select id="translate-mode" class="translate-select">${modeOptsHtml}</select></label>
          <label>源语言 <select id="translate-src-lang" class="translate-select">${srcLangOpts}</select></label>
          <span class="translate-arrow" aria-hidden="true">→</span>
          <label>目标语言 <select id="translate-tgt-lang" class="translate-select">${langOpts}</select></label>
        </div>
        <p class="settings-hint translate-detect-hint">源语言为「自适应」时，使用设置中的识别方式（当前：<strong>${translateCfg.default_detect_method === "llm" ? "大模型检测" : "franc 本地检测"}</strong>）。可在 <strong>设置 → Agent 服务 → 翻译 → 基本设置</strong> 中修改。</p>
        <div class="translate-split">
          <div class="translate-col translate-card">
            <label class="translate-area-label">原文</label>
            <textarea id="translate-src-text" class="translate-textarea" rows="10" placeholder="输入要翻译的文本…"></textarea>
            <div class="translate-actions-row">
              <button type="button" class="btn btn-primary" id="translate-run">翻译</button>
              <span id="translate-normal-status" class="settings-save-status"></span>
            </div>
          </div>
          <div class="translate-col translate-card">
            <label class="translate-area-label">译文</label>
            <textarea id="translate-tgt-text" class="translate-textarea" rows="10" placeholder="译文将显示在此"></textarea>
          </div>
        </div>
      </div>

      <div id="translate-panel-tri" class="net-tab-panel net-tab-panel-hidden translate-panel" role="tabpanel">
        <p class="settings-hint translate-tri-hint">在任一语言框中输入，停顿约 ${escapeHtml(triSecsLabel)} 秒后自动填充另外两种语言（可在 <strong>设置 → Agent 服务 → 翻译</strong> 中调整）。OpenAI 兼容 Provider 会启用 JSON 模式；Anthropic 仅依赖提示词。</p>
        <div class="translate-tri-grid">
          <div class="translate-tri-cell translate-card">
            <label class="translate-area-label">中文</label>
            <textarea id="translate-tri-zh" class="translate-textarea" rows="8" data-locale="zh"></textarea>
          </div>
          <div class="translate-tri-cell translate-card">
            <label class="translate-area-label">日本語</label>
            <textarea id="translate-tri-ja" class="translate-textarea" rows="8" data-locale="ja"></textarea>
          </div>
          <div class="translate-tri-cell translate-card">
            <label class="translate-area-label">English</label>
            <textarea id="translate-tri-en" class="translate-textarea" rows="8" data-locale="en"></textarea>
          </div>
        </div>
        <p id="translate-tri-status" class="settings-save-status" aria-live="polite"></p>
      </div>
    </div>
  `;

  /* -- History modal: mount directly on document.body to escape all parent overflow/layout -- */
  let historyModalRoot = document.getElementById("translate-history-modal-root");
  if (historyModalRoot) historyModalRoot.remove();
  historyModalRoot = document.createElement("div");
  historyModalRoot.id = "translate-history-modal-root";
  historyModalRoot.innerHTML = `
    <div class="th-modal-overlay" id="th-modal-overlay">
      <div class="th-modal" role="dialog" aria-modal="true" aria-label="翻译历史">
        <div class="th-modal-header">
          <h2 class="th-modal-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            翻译历史
          </h2>
          <button type="button" class="th-modal-close" id="th-modal-close" title="关闭">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="th-modal-toolbar">
          <input type="text" class="th-modal-search" id="th-modal-search" placeholder="搜索翻译历史…" />
          <div class="th-modal-filter-row">
            <select class="translate-select th-modal-filter" id="th-modal-filter">
              <option value="all">全部</option>
              <option value="fav">收藏</option>
              <option value="normal">普通翻译</option>
              <option value="tri">中日英三语</option>
            </select>
            <button type="button" class="btn btn-sm th-modal-clear-btn" id="th-modal-clear" title="清空历史">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              清空历史
            </button>
          </div>
        </div>
        <div class="th-modal-list" id="th-modal-list"></div>
      </div>
    </div>
  `;
  document.body.appendChild(historyModalRoot);

  function getActiveTranslateMode() {
    const sel = container.querySelector("#translate-mode");
    const id = sel?.value || translateCfg.modes[0]?.id;
    return translateCfg.modes.find((m) => m.id === id) || translateCfg.modes[0];
  }

  function systemPromptForNormal() {
    const m = getActiveTranslateMode();
    const t = (m?.system_prompt || "").trim();
    return t || "You are a professional translator.";
  }

  function systemPromptForTri() {
    const m = getActiveTranslateMode();
    const t = (m?.tri_system_prompt || "").trim();
    return t || "You only output compact JSON objects.";
  }

  /* -- Tab switching -- */
  const tabBtns = container.querySelectorAll("[data-translate-tab]");
  const panelNormal = container.querySelector("#translate-panel-normal");
  const panelTri = container.querySelector("#translate-panel-tri");
  let currentTranslateTab = "normal";
  tabBtns.forEach((btn) =>
    btn.addEventListener("click", () => {
      const tab = btn.dataset.translateTab;
      currentTranslateTab = tab;
      const isNormal = tab === "normal";
      tabBtns.forEach((b) => {
        const on = b.dataset.translateTab === tab;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      panelNormal.classList.toggle("net-tab-panel-hidden", !isNormal);
      panelTri.classList.toggle("net-tab-panel-hidden", isNormal);
    }),
  );

  /* -- History modal toggle -- */
  const historyOverlay = document.getElementById("th-modal-overlay");
  const historyToggleBtn = container.querySelector("#translate-history-toggle");
  const historyCloseBtn = document.getElementById("th-modal-close");
  const historyListEl = document.getElementById("th-modal-list");
  const historySearchEl = document.getElementById("th-modal-search");
  const historyFilterEl = document.getElementById("th-modal-filter");
  const historyClearBtn = document.getElementById("th-modal-clear");

  function setHistoryOpen(open) {
    historyOverlay.classList.toggle("th-modal-overlay--open", open);
    historyToggleBtn.classList.toggle("active", open);
    if (open) {
      refreshHistoryList();
      historySearchEl.focus();
    }
  }
  historyToggleBtn.addEventListener("click", () => {
    const isOpen = historyOverlay.classList.contains("th-modal-overlay--open");
    setHistoryOpen(!isOpen);
  });
  historyCloseBtn.addEventListener("click", () => setHistoryOpen(false));
  historyOverlay.addEventListener("click", (e) => {
    if (e.target === historyOverlay) setHistoryOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && historyOverlay.classList.contains("th-modal-overlay--open")) {
      setHistoryOpen(false);
    }
  });

  function buildHistoryItemHtml(item) {
    const favCls = item.fav ? "translate-history-fav--active" : "";
    const modeTag =
      item.mode === "tri"
        ? item.translateModeLabel
          ? `${item.translateModeLabel} · 中日英`
          : "中日英"
        : `${item.translateModeLabel ? `${item.translateModeLabel} · ` : ""}${translateLangLabel(item.srcLang || "auto")} → ${translateLangLabel(item.tgtLang || "")}`;
    let preview = "";
    if (item.mode === "tri") {
      const parts = [];
      if (item.zh) parts.push(`中: ${truncateText(item.zh, 30)}`);
      if (item.ja) parts.push(`日: ${truncateText(item.ja, 30)}`);
      if (item.en) parts.push(`英: ${truncateText(item.en, 30)}`);
      preview = parts.join("<br>");
    } else {
      preview = `<span class="translate-history-src">${escapeHtml(truncateText(item.srcText, 50))}</span>
        <span class="translate-history-arrow">→</span>
        <span class="translate-history-tgt">${escapeHtml(truncateText(item.tgtText, 50))}</span>`;
    }
    return `
      <div class="translate-history-item" data-history-id="${item.id}">
        <div class="translate-history-item-head">
          <span class="translate-history-mode-tag">${escapeHtml(modeTag)}</span>
          <span class="translate-history-time">${fmtHistoryTime(item.ts)}</span>
          <div class="translate-history-item-actions">
            <button type="button" class="translate-history-fav ${favCls}" data-fav-id="${item.id}" title="${item.fav ? "取消收藏" : "收藏"}">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="${item.fav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </button>
            <button type="button" class="translate-history-del" data-del-id="${item.id}" title="删除">
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </div>
        <div class="translate-history-item-body" data-restore-id="${item.id}">${preview}</div>
      </div>`;
  }

  function refreshHistoryList() {
    const hist = loadTranslateHistory();
    const filter = historyFilterEl.value;
    const search = (historySearchEl.value || "").trim().toLowerCase();
    const filtered = hist.filter((h) => {
      if (filter === "fav" && !h.fav) return false;
      if (filter === "normal" && h.mode !== "normal") return false;
      if (filter === "tri" && h.mode !== "tri") return false;
      if (search) {
        const haystack = [h.srcText, h.tgtText, h.zh, h.ja, h.en].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
    if (!filtered.length) {
      historyListEl.innerHTML = `<p class="translate-history-empty">暂无翻译历史</p>`;
      return;
    }
    historyListEl.innerHTML = filtered.map(buildHistoryItemHtml).join("");
  }

  historySearchEl.addEventListener("input", () => refreshHistoryList());
  historyFilterEl.addEventListener("change", () => refreshHistoryList());
  historyClearBtn.addEventListener("click", () => {
    const hist = loadTranslateHistory();
    if (!hist.length) return;
    const hasFav = hist.some((h) => h.fav);
    if (hasFav) {
      if (!confirm("确认清空所有历史？（收藏的记录也会被清除）")) return;
      clearTranslateHistory(true);
    } else {
      if (!confirm("确认清空所有翻译历史？")) return;
      clearTranslateHistory(true);
    }
    refreshHistoryList();
  });

  historyListEl.addEventListener("click", (e) => {
    const favBtn = e.target.closest("[data-fav-id]");
    if (favBtn) {
      toggleTranslateHistoryFav(favBtn.dataset.favId);
      refreshHistoryList();
      return;
    }
    const delBtn = e.target.closest("[data-del-id]");
    if (delBtn) {
      deleteTranslateHistoryItem(delBtn.dataset.delId);
      refreshHistoryList();
      return;
    }
    const restoreEl = e.target.closest("[data-restore-id]");
    if (restoreEl) {
      restoreHistoryItem(restoreEl.dataset.restoreId);
    }
  });

  function restoreHistoryItem(id) {
    const hist = loadTranslateHistory();
    const item = hist.find((h) => h.id === id);
    if (!item) return;
    if (item.mode === "tri") {
      tabBtns.forEach((b) => {
        const on = b.dataset.translateTab === "tri";
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      panelNormal.classList.add("net-tab-panel-hidden");
      panelTri.classList.remove("net-tab-panel-hidden");
      currentTranslateTab = "tri";
      if (item.zh != null) container.querySelector("#translate-tri-zh").value = item.zh;
      if (item.ja != null) container.querySelector("#translate-tri-ja").value = item.ja;
      if (item.en != null) container.querySelector("#translate-tri-en").value = item.en;
    } else {
      tabBtns.forEach((b) => {
        const on = b.dataset.translateTab === "normal";
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      panelNormal.classList.remove("net-tab-panel-hidden");
      panelTri.classList.add("net-tab-panel-hidden");
      currentTranslateTab = "normal";
      if (item.srcLang) container.querySelector("#translate-src-lang").value = item.srcLang;
      if (item.tgtLang) container.querySelector("#translate-tgt-lang").value = item.tgtLang;
      container.querySelector("#translate-src-text").value = item.srcText || "";
      container.querySelector("#translate-tgt-text").value = item.tgtText || "";
    }
    setHistoryOpen(false);
  }

  /* -- Normal translate -- */
  async function runNormalTranslate() {
    const src = container.querySelector("#translate-src-lang").value;
    const tgt = container.querySelector("#translate-tgt-lang").value;
    const detectMethod = translateCfg.default_detect_method;
    const text = container.querySelector("#translate-src-text").value.trim();
    const st = container.querySelector("#translate-normal-status");
    const tgtTa = container.querySelector("#translate-tgt-text");
    const srcTa = container.querySelector("#translate-src-text");
    const runBtn = container.querySelector("#translate-run");
    const splitCards = container.querySelectorAll(".translate-split .translate-card");
    const setBusy = (busy) => {
      runBtn.disabled = busy;
      srcTa.classList.toggle("is-translating", busy);
      tgtTa.classList.toggle("is-translating", busy);
      splitCards.forEach((c) => c.classList.toggle("is-translating", busy));
      st.classList.toggle("status-pending", busy);
    };
    st.textContent = "";
    tgtTa.value = "";
    if (!text) {
      st.textContent = "请输入原文";
      st.style.color = "var(--color-warning)";
      return;
    }
    if (src !== "auto" && src === tgt) {
      st.textContent = "源语言与目标语言相同";
      st.style.color = "var(--color-warning)";
      return;
    }
    let resolvedSrc = src;
    if (src === "auto" && detectMethod === "franc") {
      resolvedSrc = detectLangByFranc(text) || "auto";
    }
    const userPrompt = resolvedSrc === "auto"
      ? `Detect the source language of the text, then translate it to ${translateLangLabel(tgt)}. Output ONLY the translation, no notes or markdown.\n\n---\n${text}`
      : `Translate the following text from ${translateLangLabel(resolvedSrc)} to ${translateLangLabel(tgt)}. Output ONLY the translation, no notes or markdown.\n\n---\n${text}`;
    try {
      setBusy(true);
      if (src === "auto" && detectMethod === "franc") {
        st.textContent = resolvedSrc === "auto"
          ? "翻译中…（franc 未识别，回退大模型检测）"
          : `翻译中…（franc 检测为 ${translateLangLabel(resolvedSrc)}）`;
      } else if (src === "auto") {
        st.textContent = "翻译中…（大模型检测源语言）";
      } else {
        st.textContent = "翻译中…";
      }
      st.style.color = "";
      const modeSnap = getActiveTranslateMode();
      const out = await invoke("llm_chat", {
        provider_id: activeProviderId,
        model: null,
        messages: [
          { role: "system", content: systemPromptForNormal() },
          { role: "user", content: userPrompt },
        ],
        json_mode: false,
      });
      tgtTa.value = out || "";
      st.textContent = "完成";
      st.style.color = "var(--color-success)";
      addTranslateHistoryEntry({
        mode: "normal",
        srcLang: src,
        tgtLang: tgt,
        srcText: text,
        tgtText: out || "",
        translateModeId: modeSnap?.id,
        translateModeLabel: modeSnap?.label || modeSnap?.id,
      });
      if (historyOverlay.classList.contains("th-modal-overlay--open")) refreshHistoryList();
    } catch (e) {
      st.textContent = String(e);
      st.style.color = "var(--color-danger)";
    } finally {
      setBusy(false);
    }
  }

  container.querySelector("#translate-run").addEventListener("click", () => runNormalTranslate());

  /* -- Tri-language translate -- */
  /* -- Tri-language translate -- */
  const triZh = container.querySelector("#translate-tri-zh");
  const triJa = container.querySelector("#translate-tri-ja");
  const triEn = container.querySelector("#translate-tri-en");
  const triStatus = container.querySelector("#translate-tri-status");
  const triMap = { zh: triZh, ja: triJa, en: triEn };
  let triDebounce = null;
  let triSeq = 0;
  let triProgrammatic = false;

  function setTriProgrammatic(el, val) {
    triProgrammatic = true;
    el.value = val;
    triProgrammatic = false;
  }

  const SOURCE_LABELS = { zh: "中文", ja: "日本語", en: "English" };

  async function runTriFrom(source) {
    const ta = triMap[source];
    const raw = (ta?.value || "").trim();
    if (!raw) {
      triStatus.textContent = "";
      return;
    }
    const triCards = container.querySelectorAll(".translate-tri-cell");
    const setTriBusy = (busy) => {
      triStatus.classList.toggle("status-pending", busy);
      triCards.forEach((c) => c.classList.toggle("is-translating", busy));
      Object.values(triMap).forEach((taNode) => taNode.classList.toggle("is-translating", busy));
    };
    setTriBusy(true);
    triSeq += 1;
    const seq = triSeq;
    triStatus.textContent = "翻译中…";
    triStatus.style.color = "";
    const userPrompt = `You maintain a tri-lingual pad (Chinese zh, Japanese ja, English en).

The user is editing the ${SOURCE_LABELS[source]} field. Their current text is:

---
${raw}
---

Return ONLY a valid JSON object with keys "zh", "ja", "en" (all three required). Each value is the full text in that language for the same meaning.
- For key "${source}", copy the user's text exactly (after trim).
- For the other two keys, provide natural translations.

No markdown, no code fences, no explanation — JSON only.`;

    try {
      const modeSnap = getActiveTranslateMode();
      const out = await invoke("llm_chat", {
        provider_id: activeProviderId,
        model: null,
        messages: [
          { role: "system", content: systemPromptForTri() },
          { role: "user", content: userPrompt },
        ],
        json_mode: true,
      });
      if (seq !== triSeq) return;
      let data;
      try {
        data = parseLlmJsonResponse(out);
      } catch {
        triStatus.textContent = "无法解析模型返回的 JSON，请重试或更换模型";
        triStatus.style.color = "var(--color-danger)";
        setTriBusy(false);
        return;
      }
      if (typeof data.zh === "string" && source !== "zh") setTriProgrammatic(triZh, data.zh);
      if (typeof data.ja === "string" && source !== "ja") setTriProgrammatic(triJa, data.ja);
      if (typeof data.en === "string" && source !== "en") setTriProgrammatic(triEn, data.en);
      triStatus.textContent = "完成";
      triStatus.style.color = "var(--color-success)";
      addTranslateHistoryEntry({
        mode: "tri",
        zh: data.zh || triZh.value,
        ja: data.ja || triJa.value,
        en: data.en || triEn.value,
        translateModeId: modeSnap?.id,
        translateModeLabel: modeSnap?.label || modeSnap?.id,
      });
      if (historyOverlay.classList.contains("th-modal-overlay--open")) refreshHistoryList();
    } catch (e) {
      if (seq !== triSeq) return;
      triStatus.textContent = String(e);
      triStatus.style.color = "var(--color-danger)";
    } finally {
      if (seq === triSeq) setTriBusy(false);
    }
  }

  ["zh", "ja", "en"].forEach((loc) => {
    const el = triMap[loc];
    el.addEventListener("input", () => {
      if (triProgrammatic) return;
      clearTimeout(triDebounce);
      triDebounce = setTimeout(() => runTriFrom(loc), triDebounceMs);
    });
  });
}

function normalizeLlmSettings(cfg) {
  const out = cfg && typeof cfg === "object" ? cfg : {};
  if (!Array.isArray(out.providers)) out.providers = [];
  if (out.default_provider_id === undefined) out.default_provider_id = null;
  if (out.translation_provider_id === undefined) out.translation_provider_id = null;
  if (out.page_agent_provider_id === undefined) out.page_agent_provider_id = null;
  if (out.page_agent_model === undefined) out.page_agent_model = null;
  else if (out.page_agent_model === "") out.page_agent_model = null;
  return out;
}

function llmMaskKey(k) {
  const s = String(k || "");
  if (!s.length) return "（未设置）";
  if (s.length <= 8) return "••••";
  return `••••${s.slice(-4)}`;
}

function llmProtocolLabel(protocol) {
  return protocol === "anthropic_messages" ? "Anthropic" : "OpenAI 兼容";
}

function buildLlmPresetFallbacks() {
  return [
    {
      provider_key: "kimi",
      provider_name: "Kimi",
      protocol: "openai_chat",
      base_url: "https://api.kimi.com/v1",
      default_model: "kimi-for-coding",
      name_template: "Kimi (OpenAI)",
    },
    {
      provider_key: "kimi",
      provider_name: "Kimi",
      protocol: "anthropic_messages",
      base_url: "https://api.moonshot.cn/anthropic",
      default_model: "kimi-k2.5",
      name_template: "Kimi (Anthropic)",
    },
    {
      provider_key: "minimax",
      provider_name: "MiniMax",
      protocol: "openai_chat",
      base_url: "https://api.minimaxi.com/v1",
      default_model: "MiniMax-M2.5",
      name_template: "MiniMax (OpenAI)",
    },
    {
      provider_key: "minimax",
      provider_name: "MiniMax",
      protocol: "anthropic_messages",
      base_url: "https://api.minimaxi.com/anthropic",
      default_model: "MiniMax-M2.5",
      name_template: "MiniMax (Anthropic)",
    },
    {
      provider_key: "xiaomi_mimo",
      provider_name: "Xiaomi MiMo",
      protocol: "openai_chat",
      base_url: "https://api.xiaomimimo.com/v1",
      default_model: "mimo-v2-flash",
      name_template: "Xiaomi MiMo (OpenAI)",
    },
    {
      provider_key: "xiaomi_mimo",
      provider_name: "Xiaomi MiMo",
      protocol: "anthropic_messages",
      base_url: "https://api.xiaomimimo.com/anthropic",
      default_model: "mimo-v2-flash",
      name_template: "Xiaomi MiMo (Anthropic)",
    },
  ];
}

async function loadLlmProviderPresets() {
  try {
    const presets = await invoke("get_llm_provider_presets");
    if (Array.isArray(presets) && presets.length) {
      return presets;
    }
  } catch {
    // fallback to builtin defaults
  }
  return buildLlmPresetFallbacks();
}

function makeLlmProviderId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `p-${Date.now()}`;
}

function makeQuoteId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `q-${Date.now()}`;
}

function fmtQuoteDate(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function quoteRound3(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function quoteCeilJhc(unitPrice) {
  const n = Number(unitPrice);
  if (!Number.isFinite(n)) return 0;
  return Math.ceil(n / 0.92);
}

async function renderLlmProviderAddSettings(container, options = {}) {
  const embedded = !!options.embedded;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let cfg;
  try {
    cfg = normalizeLlmSettings(await invoke("get_llm_settings"));
  } catch (e) {
    container.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    return;
  }
  const presetList = await loadLlmProviderPresets();
  const editProviderId = typeof options.editProviderId === "string" ? options.editProviderId : "";
  const editingProvider = editProviderId ? cfg.providers.find((p) => p.id === editProviderId) : null;

  const providerMap = new Map();
  presetList.forEach((item) => {
    const key = String(item.provider_key || "");
    if (!key) return;
    if (!providerMap.has(key)) {
      providerMap.set(key, String(item.provider_name || key));
    }
  });

  const providerOptions = [`<option value="custom">自定义</option>`].concat(
    [...providerMap.entries()].map(
      ([key, name]) => `<option value="${escapeHtml(key)}">${escapeHtml(name)}</option>`,
    ),
  );

  const headBlock = embedded
    ? ""
    : `
    <header class="settings-page-head settings-console-head">
      <span class="settings-console-kicker">provider</span>
      <h1 class="settings-page-title">${editingProvider ? "编辑 Provider" : "添加 Provider"}</h1>
      <p class="settings-console-lead">Kimi / MiniMax / Xiaomi MiMo 的 OpenAI 与 Anthropic 默认参数已内置，常见场景只需填写 API Key。</p>
    </header>`;

  container.innerHTML = `
    ${headBlock}
    <section class="llm-section llm-form-section settings-console-block">
      <h2 class="settings-console-block-title" id="llm-form-title">${editingProvider ? "编辑 Provider" : "新建 Provider"}</h2>
      <p class="settings-console-block-hint">接口地址、密钥与默认模型；保存后写入 llm 配置。</p>
      <input type="hidden" id="llm-edit-id" value="${escapeHtml(editingProvider ? editingProvider.id : "")}" />
      <div class="llm-form-grid">
        <label>预设 Provider
          <select id="llm-preset-provider" class="translate-select">
            ${providerOptions.join("")}
          </select>
        </label>
        <label>接口协议
          <select id="llm-protocol" class="translate-select">
            <option value="openai_chat">OpenAI 兼容</option>
            <option value="anthropic_messages">Anthropic</option>
          </select>
        </label>
        <label id="llm-minimax-region-wrap" style="display:none;">MiniMax 地区
          <select id="llm-minimax-region" class="translate-select">
            <option value="cn">中国区（minimaxi.com）</option>
            <option value="en">海外（minimax.io）</option>
          </select>
        </label>
        <label>显示名称 <input type="text" id="llm-name" class="translate-input" placeholder="如 公司网关" /></label>
        <label class="llm-span-2">Base URL <input type="text" id="llm-base-url" class="translate-input" placeholder="https://api.openai.com" /></label>
        <label class="llm-span-2">API Key <input type="password" id="llm-api-key" class="translate-input" autocomplete="off" placeholder="编辑时留空表示不改" /></label>
        <label>默认模型 <input type="text" id="llm-default-model" class="translate-input" placeholder="gpt-4o-mini" /></label>
        <label id="llm-max-tokens-wrap">max_tokens（Anthropic，可选）
          <input type="number" id="llm-max-tokens" class="translate-input" min="1" placeholder="4096" />
        </label>
      </div>
      <div class="llm-form-actions">
        <button type="button" class="btn btn-primary" id="llm-save-provider">${editingProvider ? "保存修改" : "新增并保存"}</button>
        <button type="button" class="btn" id="llm-test-provider">测试连接</button>
        <button type="button" class="btn" id="llm-reset-form">重置</button>
      </div>
      <p id="llm-form-status" class="settings-save-status"></p>
    </section>
  `;

  const presetProviderEl = container.querySelector("#llm-preset-provider");
  const protocolEl = container.querySelector("#llm-protocol");
  const nameEl = container.querySelector("#llm-name");
  const baseUrlEl = container.querySelector("#llm-base-url");
  const apiKeyEl = container.querySelector("#llm-api-key");
  const modelEl = container.querySelector("#llm-default-model");
  const maxTokensWrapEl = container.querySelector("#llm-max-tokens-wrap");
  const maxTokensEl = container.querySelector("#llm-max-tokens");
  const statusEl = container.querySelector("#llm-form-status");
  const saveBtn = container.querySelector("#llm-save-provider");
  const testBtn = container.querySelector("#llm-test-provider");
  const resetBtn = container.querySelector("#llm-reset-form");
  const minimaxRegionWrapEl = container.querySelector("#llm-minimax-region-wrap");
  const minimaxRegionEl = container.querySelector("#llm-minimax-region");

  const presetByPair = new Map();
  presetList.forEach((item) => {
    presetByPair.set(`${item.provider_key}::${item.protocol}`, item);
  });

  function syncMaxTokensVisibility() {
    maxTokensWrapEl.style.display = protocolEl.value === "anthropic_messages" ? "" : "none";
  }

  function resolveMiniMaxBaseUrlByProtocol(protocol, region) {
    if (protocol === "anthropic_messages") {
      return region === "en" ? "https://api.minimax.io/anthropic" : "https://api.minimaxi.com/anthropic";
    }
    return region === "en" ? "https://api.minimax.io/v1" : "https://api.minimaxi.com/v1";
  }

  function inferMiniMaxRegionFromUrl(url) {
    const u = String(url || "");
    return u.includes("minimax.io") ? "en" : "cn";
  }

  function syncMiniMaxRegionVisibility() {
    const show = presetProviderEl.value === "minimax";
    minimaxRegionWrapEl.style.display = show ? "" : "none";
    if (!show) minimaxRegionEl.value = "cn";
  }

  function applyPresetIfMatched() {
    const providerKey = presetProviderEl.value;
    if (providerKey === "custom") return;
    const preset = presetByPair.get(`${providerKey}::${protocolEl.value}`);
    if (!preset) return;
    const providerName = preset.provider_name || providerKey;
    if (providerKey === "minimax") {
      const region = minimaxRegionEl.value || "cn";
      nameEl.value = `MiniMax ${region === "en" ? "EN" : "CN"} (${llmProtocolLabel(preset.protocol)})`;
      baseUrlEl.value = resolveMiniMaxBaseUrlByProtocol(protocolEl.value, region);
    } else {
      nameEl.value = preset.name_template || `${providerName} (${llmProtocolLabel(preset.protocol)})`;
      baseUrlEl.value = preset.base_url || "";
    }
    modelEl.value = preset.default_model || "";
    if (protocolEl.value !== "anthropic_messages") {
      maxTokensEl.value = "";
    }
  }

  function inferPresetKey(provider) {
    if (!provider || !provider.base_url) return "custom";
    const url = String(provider.base_url);
    if (url.includes("api.kimi.com") || url.includes("moonshot")) return "kimi";
    if (url.includes("minimax")) return "minimax";
    if (url.includes("xiaomimimo")) return "xiaomi_mimo";
    return "custom";
  }

  if (editingProvider) {
    presetProviderEl.value = inferPresetKey(editingProvider);
    if (presetProviderEl.value === "minimax") {
      minimaxRegionEl.value = inferMiniMaxRegionFromUrl(editingProvider.base_url || "");
    }
    protocolEl.value = editingProvider.protocol || "openai_chat";
    nameEl.value = editingProvider.name || "";
    baseUrlEl.value = editingProvider.base_url || "";
    modelEl.value = editingProvider.default_model || "";
    maxTokensEl.value =
      editingProvider.max_tokens != null && editingProvider.max_tokens !== undefined
        ? String(editingProvider.max_tokens)
        : "";
  } else {
    presetProviderEl.value = "kimi";
    protocolEl.value = "openai_chat";
    applyPresetIfMatched();
  }
  syncMiniMaxRegionVisibility();
  syncMaxTokensVisibility();

  presetProviderEl.addEventListener("change", () => {
    syncMiniMaxRegionVisibility();
    applyPresetIfMatched();
    syncMaxTokensVisibility();
  });
  minimaxRegionEl.addEventListener("change", () => {
    if (presetProviderEl.value === "minimax") {
      applyPresetIfMatched();
    }
  });
  protocolEl.addEventListener("change", () => {
    applyPresetIfMatched();
    syncMaxTokensVisibility();
  });
  resetBtn.addEventListener("click", () => {
    statusEl.textContent = "";
    if (editingProvider) {
      protocolEl.value = editingProvider.protocol || "openai_chat";
      presetProviderEl.value = inferPresetKey(editingProvider);
      minimaxRegionEl.value = inferMiniMaxRegionFromUrl(editingProvider.base_url || "");
      nameEl.value = editingProvider.name || "";
      baseUrlEl.value = editingProvider.base_url || "";
      modelEl.value = editingProvider.default_model || "";
      maxTokensEl.value =
        editingProvider.max_tokens != null && editingProvider.max_tokens !== undefined
          ? String(editingProvider.max_tokens)
          : "";
      apiKeyEl.value = "";
    } else {
      presetProviderEl.value = "kimi";
      protocolEl.value = "openai_chat";
      minimaxRegionEl.value = "cn";
      applyPresetIfMatched();
      apiKeyEl.value = "";
      maxTokensEl.value = "";
    }
    syncMiniMaxRegionVisibility();
    syncMaxTokensVisibility();
  });

  saveBtn.addEventListener("click", async () => {
    statusEl.textContent = "";
    const idEdit = container.querySelector("#llm-edit-id").value.trim();
    const protocol = protocolEl.value;
    const name = nameEl.value.trim();
    const base_url = baseUrlEl.value.trim();
    let api_key = apiKeyEl.value;
    const default_model = modelEl.value.trim();
    const maxTokRaw = maxTokensEl.value.trim();
    if (!name || !base_url) {
      statusEl.textContent = "请填写名称与 Base URL";
      statusEl.style.color = "var(--color-danger)";
      return;
    }
    let max_tokens = null;
    if (protocol === "anthropic_messages" && maxTokRaw) {
      const n = parseInt(maxTokRaw, 10);
      if (Number.isNaN(n) || n < 1) {
        statusEl.textContent = "max_tokens 无效";
        statusEl.style.color = "var(--color-danger)";
        return;
      }
      max_tokens = n;
    }
    const prev = idEdit ? cfg.providers.find((p) => p.id === idEdit) : null;
    if (idEdit && !api_key && prev) api_key = prev.api_key || "";
    if (!idEdit && !api_key) {
      statusEl.textContent = "请填写 API Key";
      statusEl.style.color = "var(--color-danger)";
      return;
    }
    const entry = {
      id: idEdit || makeLlmProviderId(),
      name,
      protocol,
      base_url,
      api_key: api_key || "",
      default_model,
      max_tokens,
      ...(prev && prev.anthropic_version ? { anthropic_version: prev.anthropic_version } : {}),
    };
    if (idEdit) {
      const idx = cfg.providers.findIndex((p) => p.id === idEdit);
      if (idx >= 0) cfg.providers[idx] = entry;
    } else {
      cfg.providers.push(entry);
    }
    saveBtn.disabled = true;
    try {
      await invoke("save_llm_settings", { cfg });
      statusEl.textContent = idEdit ? "Provider 已保存" : "Provider 已添加并保存";
      statusEl.style.color = "var(--color-success)";
      if (!idEdit) {
        apiKeyEl.value = "";
      }
    } catch (e) {
      statusEl.textContent = String(e);
      statusEl.style.color = "var(--color-danger)";
    } finally {
      saveBtn.disabled = false;
    }
  });

  testBtn.addEventListener("click", async () => {
    statusEl.textContent = "";
    const idEdit = container.querySelector("#llm-edit-id").value.trim();
    const protocol = protocolEl.value;
    const name = nameEl.value.trim();
    const base_url = baseUrlEl.value.trim();
    let api_key = apiKeyEl.value;
    const default_model = modelEl.value.trim();
    const maxTokRaw = maxTokensEl.value.trim();
    if (!base_url) {
      statusEl.textContent = "请先填写 Base URL";
      statusEl.style.color = "var(--color-warning)";
      return;
    }
    if (!default_model) {
      statusEl.textContent = "请先填写默认模型";
      statusEl.style.color = "var(--color-warning)";
      return;
    }
    const prev = idEdit ? cfg.providers.find((p) => p.id === idEdit) : null;
    if (idEdit && !api_key && prev) api_key = prev.api_key || "";
    if (!api_key) {
      statusEl.textContent = "请先填写 API Key";
      statusEl.style.color = "var(--color-warning)";
      return;
    }
    let max_tokens = null;
    if (protocol === "anthropic_messages" && maxTokRaw) {
      const n = parseInt(maxTokRaw, 10);
      if (Number.isNaN(n) || n < 1) {
        statusEl.textContent = "max_tokens 无效";
        statusEl.style.color = "var(--color-danger)";
        return;
      }
      max_tokens = n;
    }
    const provider = {
      id: idEdit || "test-provider",
      name: name || "test-provider",
      protocol,
      base_url,
      api_key,
      default_model,
      max_tokens,
      ...(prev && prev.anthropic_version ? { anthropic_version: prev.anthropic_version } : {}),
    };
    testBtn.disabled = true;
    saveBtn.disabled = true;
    statusEl.textContent = "测试连接中…";
    statusEl.style.color = "";
    try {
      const result = await invoke("llm_test_provider", { provider });
      if (result && typeof result === "object") {
        const connectivity = result.connectivity || "未验证";
        const auth = result.auth || "未验证";
        const modelState = result.model || "未验证";
        const detail = result.detail || "";
        statusEl.textContent = `网络连通：${connectivity}｜鉴权：${auth}｜模型：${modelState}${detail ? `｜${detail}` : ""}`;
        statusEl.style.color = result.success ? "var(--color-success)" : "var(--color-warning)";
      } else {
        statusEl.textContent = "连接结果未知，请重试";
        statusEl.style.color = "var(--color-warning)";
      }
    } catch (e) {
      statusEl.textContent = String(e);
      statusEl.style.color = "var(--color-danger)";
    } finally {
      testBtn.disabled = false;
      saveBtn.disabled = false;
    }
  });
}

async function renderLlmModelListSettings(container, options = {}) {
  const embedded = !!options.embedded;
  const onOpenAddTab = typeof options.onOpenAddTab === "function" ? options.onOpenAddTab : null;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let cfg;
  try {
    cfg = normalizeLlmSettings(await invoke("get_llm_settings"));
  } catch (e) {
    container.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    return;
  }

  function paint() {
    const listHtml =
      cfg.providers.length === 0
        ? onOpenAddTab
          ? `<div class="llm-empty-console">
          <p class="settings-console-lead">尚未配置任何 Provider。</p>
          <button type="button" class="btn btn-primary" id="llm-open-add-tab">添加 Provider</button>
        </div>`
          : `<p class="settings-hint">尚未添加 Provider。请先在侧栏进入「添加 Provider」。</p>`
        : `<ul class="llm-provider-list">
            ${cfg.providers
              .map(
                (p) => `
              <li class="llm-provider-row" data-id="${escapeHtml(p.id)}">
                <div class="llm-provider-summary">
                  <strong>${escapeHtml(p.name || p.id)}</strong>
                  <span class="llm-provider-meta">${llmProtocolLabel(p.protocol)}</span>
                  <code class="llm-provider-url">${escapeHtml(p.base_url || "")}</code>
                  <span class="llm-provider-model">${escapeHtml(p.default_model || "（无默认模型）")}</span>
                  <span class="llm-provider-key">${escapeHtml(llmMaskKey(p.api_key))}</span>
                </div>
                <div class="llm-provider-actions">
                  <button type="button" class="btn btn-link llm-edit" data-id="${escapeHtml(p.id)}">编辑</button>
                  <button type="button" class="btn btn-link llm-del" data-id="${escapeHtml(p.id)}">删除</button>
                </div>
              </li>`,
              )
              .join("")}
          </ul>`;

    const llmPickOpts =
      `<option value="">（未指定）</option>` +
      cfg.providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`).join("");
    const llmPickOptsPageAgent =
      `<option value="">（同全局默认 LLM）</option>` +
      cfg.providers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`).join("");

    const headHtml = embedded
      ? ""
      : `
      <header class="settings-page-head settings-console-head">
        <span class="settings-console-kicker">llm.toml</span>
        <h1 class="settings-page-title">当前模型</h1>
        <p class="settings-console-lead">管理已添加的 Provider、全局默认、翻译与 PageAgent 专用项。删除或默认项变更后请点击保存。</p>
      </header>`;

    container.innerHTML = `
      ${headHtml}
      <section class="llm-section settings-console-block">
        <h2 class="settings-console-block-title">已配置 Provider</h2>
        ${listHtml}
      </section>
      <section class="llm-section settings-console-block">
        <h2 class="settings-console-block-title">默认 LLM</h2>
        <p class="settings-console-block-hint">全局默认 Provider；未单独配置翻译 LLM 时会回退到此项。</p>
        <label class="llm-default-row settings-field-label">默认 LLM（全局）
          <select id="llm-default-provider" class="translate-select llm-default-select">${llmPickOpts}</select>
        </label>
      </section>
      <section class="llm-section settings-console-block">
        <h2 class="settings-console-block-title">翻译 LLM</h2>
        <p class="settings-console-block-hint">仅影响翻译工具页的初始选中。</p>
        <label class="llm-default-row settings-field-label">翻译默认 Provider
          <select id="llm-translation-provider" class="translate-select llm-default-select">${llmPickOpts}</select>
        </label>
      </section>
      <section class="llm-section settings-console-block">
        <h2 class="settings-console-block-title">PageAgent</h2>
        <p class="settings-console-block-hint">首页「页面自动化」与 PageAgent 面板使用；须为 OpenAI 兼容 Provider。未指定 Provider 时与「默认 LLM」相同。</p>
        <label class="llm-default-row settings-field-label">专用 Provider
          <select id="llm-page-agent-provider" class="translate-select llm-default-select">${llmPickOptsPageAgent}</select>
        </label>
        <label class="llm-default-row settings-field-label llm-page-agent-model-label">专用模型（可选）
          <input type="text" id="llm-page-agent-model" class="settings-input llm-page-agent-model-input" placeholder="留空则使用该 Provider 的默认模型" autocomplete="off" />
        </label>
      </section>
      <div class="llm-save-all-row settings-console-foot">
        <button type="button" class="btn btn-primary" id="llm-save-config">保存配置到文件</button>
        <span id="llm-save-config-status" class="settings-save-status"></span>
      </div>
    `;

    const defSel = container.querySelector("#llm-default-provider");
    const transSel = container.querySelector("#llm-translation-provider");
    const pageAgentProvSel = container.querySelector("#llm-page-agent-provider");
    const pageAgentModelInp = container.querySelector("#llm-page-agent-model");
    if (cfg.default_provider_id) defSel.value = cfg.default_provider_id;
    if (cfg.translation_provider_id) transSel.value = cfg.translation_provider_id;
    if (cfg.page_agent_provider_id && pageAgentProvSel) pageAgentProvSel.value = cfg.page_agent_provider_id;
    if (pageAgentModelInp) pageAgentModelInp.value = cfg.page_agent_model || "";

    const openAddBtn = container.querySelector("#llm-open-add-tab");
    if (openAddBtn && onOpenAddTab) {
      openAddBtn.addEventListener("click", () => onOpenAddTab());
    }

    container.querySelectorAll(".llm-edit").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id");
        if (id && typeof options.onEditProvider === "function") {
          options.onEditProvider(id);
        }
      });
    });

    container.querySelectorAll(".llm-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id");
        if (!confirm("删除该 Provider？")) return;
        cfg.providers = cfg.providers.filter((p) => p.id !== id);
        if (cfg.default_provider_id === id) cfg.default_provider_id = null;
        if (cfg.translation_provider_id === id) cfg.translation_provider_id = null;
        if (cfg.page_agent_provider_id === id) cfg.page_agent_provider_id = null;
        paint();
      });
    });

    container.querySelector("#llm-save-config").addEventListener("click", async () => {
      cfg.default_provider_id = container.querySelector("#llm-default-provider").value || null;
      cfg.translation_provider_id = container.querySelector("#llm-translation-provider").value || null;
      cfg.page_agent_provider_id = container.querySelector("#llm-page-agent-provider")?.value || null;
      const pam = container.querySelector("#llm-page-agent-model")?.value?.trim() || "";
      cfg.page_agent_model = pam || null;
      const statusEl = container.querySelector("#llm-save-config-status");
      const btn = container.querySelector("#llm-save-config");
      statusEl.textContent = "";
      btn.disabled = true;
      try {
        await invoke("save_llm_settings", { cfg });
        statusEl.textContent = "已保存";
        statusEl.style.color = "var(--color-success)";
      } catch (e) {
        statusEl.textContent = String(e);
        statusEl.style.color = "var(--color-danger)";
      }
      btn.disabled = false;
    });
  }

  paint();
}

async function renderLlmSettings(container) {
  container.innerHTML = `
    <div class="llm-settings-page settings-page-lab">
      <header class="settings-console-head">
        <span class="settings-console-kicker">llm.toml</span>
        <h1 class="settings-page-title">大模型</h1>
        <p class="settings-console-lead">管理 Provider、全局默认、翻译与 PageAgent 专用模型；在「添加 Provider」中接入新网关或编辑已有项。</p>
      </header>
      <div class="settings-inner-tabs net-tabs llm-settings-net-tabs" role="tablist" aria-label="大模型配置">
        <button type="button" class="net-tab active" role="tab" aria-selected="true" data-llm-tab="models">当前模型</button>
        <button type="button" class="net-tab" role="tab" aria-selected="false" data-llm-tab="add">添加 Provider</button>
      </div>
      <div id="llm-panel-models" class="net-tab-panel llm-settings-tab-panel" role="tabpanel">
        <div id="llm-settings-host-models"></div>
      </div>
      <div id="llm-panel-add" class="net-tab-panel llm-settings-tab-panel net-tab-panel-hidden" role="tabpanel">
        <div id="llm-settings-host-add"></div>
      </div>
    </div>
  `;

  const hostModels = container.querySelector("#llm-settings-host-models");
  const hostAdd = container.querySelector("#llm-settings-host-add");
  const tabBtns = container.querySelectorAll("[data-llm-tab]");
  const panelModels = container.querySelector("#llm-panel-models");
  const panelAdd = container.querySelector("#llm-panel-add");

  let lastLlmTab = "models";

  function switchLlmTab(tab) {
    tabBtns.forEach((btn) => {
      const on = btn.dataset.llmTab === tab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    panelModels.classList.toggle("net-tab-panel-hidden", tab !== "models");
    panelAdd.classList.toggle("net-tab-panel-hidden", tab !== "add");
  }

  async function mountModels() {
    await renderLlmModelListSettings(hostModels, {
      embedded: true,
      onEditProvider(id) {
        lastLlmTab = "add";
        switchLlmTab("add");
        renderLlmProviderAddSettings(hostAdd, { embedded: true, editProviderId: id });
      },
      onOpenAddTab() {
        lastLlmTab = "add";
        switchLlmTab("add");
        renderLlmProviderAddSettings(hostAdd, { embedded: true });
      },
    });
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tab = btn.dataset.llmTab;
      if (!tab) return;
      if (tab === "models") {
        switchLlmTab("models");
        lastLlmTab = "models";
        await mountModels();
        return;
      }
      if (tab === "add") {
        switchLlmTab("add");
        if (lastLlmTab === "models") {
          await renderLlmProviderAddSettings(hostAdd, { embedded: true });
        }
        lastLlmTab = "add";
      }
    });
  });

  await mountModels();
}

async function renderTranslateSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let cfg;
  try {
    cfg = normalizeTranslateSettings(await invoke("get_translate_settings"));
  } catch (e) {
    container.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    return;
  }

  container.innerHTML = `
    <div class="translate-settings-page ts-settings-lab">
      <header class="settings-console-head">
        <span class="settings-console-kicker">translate.toml</span>
        <h1 class="settings-page-title">翻译</h1>
        <p class="settings-console-lead">独立配置文件，与 LLM Provider 分离；基本项与提示词分栏维护。</p>
      </header>

      <div class="ts-settings-tabs net-tabs settings-inner-tabs" role="tablist" aria-label="翻译配置分区">
        <button type="button" class="net-tab active" role="tab" aria-selected="true" data-ts-settings-tab="basics">基本设置</button>
        <button type="button" class="net-tab" role="tab" aria-selected="false" data-ts-settings-tab="prompts">提示词与模式</button>
      </div>

      <div id="ts-panel-basics" class="net-tab-panel ts-settings-panel" role="tabpanel">
        <div class="ts-settings-panel-inner">
          <h2 class="ts-settings-panel-title settings-console-block-title">行为与默认值</h2>
          <div class="translate-settings-base-grid">
            <label class="llm-default-row settings-field-label">自适应源语言识别（翻译页源语言选「自适应」时生效，默认 franc）
              <select id="ts-detect" class="translate-select llm-default-select">
                <option value="llm"${cfg.default_detect_method === "llm" ? " selected" : ""}>大模型检测</option>
                <option value="franc"${cfg.default_detect_method === "franc" ? " selected" : ""}>franc 本地检测</option>
              </select>
            </label>
            <label class="llm-default-row settings-field-label">中日英互译：输入停顿（秒，0.2–5）
              <input type="number" id="ts-debounce" class="translate-input llm-default-select" min="0.2" max="5" step="0.05" />
            </label>
            <label class="llm-default-row settings-field-label">打开翻译页时默认选中的模式
              <select id="ts-default-mode" class="translate-select llm-default-select"></select>
            </label>
          </div>
        </div>
      </div>

      <div id="ts-panel-prompts" class="net-tab-panel ts-settings-panel net-tab-panel-hidden" role="tabpanel">
        <div class="ts-settings-panel-inner">
          <h2 class="ts-settings-panel-title settings-console-block-title">模式与 System 提示词</h2>
          <p class="settings-console-block-hint ts-prompts-intro">每种模式各有两条 system 提示：普通翻译、中日英 JSON。可自行添加模式（内部 id 须唯一，建议英文 slug）。</p>
          <div id="ts-modes-list" class="ts-modes-list"></div>
          <div class="ts-modes-actions">
            <button type="button" class="btn ts-add-mode-btn" id="ts-add-mode">添加模式</button>
          </div>
        </div>
      </div>

      <footer class="ts-settings-footer settings-console-foot">
        <div class="ts-settings-footer-inner">
          <button type="button" class="btn btn-primary" id="ts-save">保存翻译配置</button>
          <span id="ts-save-status" class="settings-save-status"></span>
        </div>
      </footer>
    </div>
  `;

  const tsTabBtns = container.querySelectorAll("[data-ts-settings-tab]");
  const tsPanelBasics = container.querySelector("#ts-panel-basics");
  const tsPanelPrompts = container.querySelector("#ts-panel-prompts");
  tsTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tsSettingsTab;
      tsTabBtns.forEach((b) => {
        const on = b.dataset.tsSettingsTab === tab;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      const isBasics = tab === "basics";
      tsPanelBasics.classList.toggle("net-tab-panel-hidden", !isBasics);
      tsPanelPrompts.classList.toggle("net-tab-panel-hidden", isBasics);
    });
  });

  container.querySelector("#ts-debounce").value = String(cfg.tri_debounce_secs);

  const modesListEl = container.querySelector("#ts-modes-list");
  const defaultModeSelect = container.querySelector("#ts-default-mode");

  function appendModeCard(m) {
    const card = document.createElement("div");
    card.className = "ts-mode-card";
    card.setAttribute("data-ts-mode", "");
    card.innerHTML = `
      <div class="ts-mode-card-head">
        <label>内部 id（唯一）<input type="text" class="translate-input ts-mode-id" spellcheck="false" autocomplete="off" /></label>
        <label>显示名称<input type="text" class="translate-input ts-mode-label" autocomplete="off" /></label>
        <button type="button" class="btn btn-link ts-mode-remove">删除</button>
      </div>
      <label class="ts-mode-prompt-label">普通翻译 · system 提示词
        <textarea class="translate-textarea ts-mode-sys" rows="3"></textarea>
      </label>
      <label class="ts-mode-prompt-label">中日英 · system 提示词（须约束只输出 JSON，含 zh、ja、en）
        <textarea class="translate-textarea ts-mode-tri" rows="4"></textarea>
      </label>
    `;
    card.querySelector(".ts-mode-id").value = m.id;
    card.querySelector(".ts-mode-label").value = m.label;
    card.querySelector(".ts-mode-sys").value = m.system_prompt;
    card.querySelector(".ts-mode-tri").value = m.tri_system_prompt;
    modesListEl.appendChild(card);
  }

  function rebuildDefaultModeOptions() {
    const rows = modesListEl.querySelectorAll("[data-ts-mode]");
    const cur = defaultModeSelect.value;
    const opts = [];
    rows.forEach((row) => {
      const id = row.querySelector(".ts-mode-id")?.value?.trim() || "";
      const label = row.querySelector(".ts-mode-label")?.value?.trim() || id;
      if (id) opts.push({ id, label });
    });
    defaultModeSelect.innerHTML = opts
      .map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.label || o.id)}</option>`)
      .join("");
    if (opts.some((o) => o.id === cur)) defaultModeSelect.value = cur;
    else if (opts.some((o) => o.id === cfg.default_mode_id)) defaultModeSelect.value = cfg.default_mode_id;
    else if (opts.length) defaultModeSelect.value = opts[0].id;
  }

  cfg.modes.forEach((m) => appendModeCard(m));
  rebuildDefaultModeOptions();
  if (cfg.default_mode_id && [...defaultModeSelect.options].some((o) => o.value === cfg.default_mode_id)) {
    defaultModeSelect.value = cfg.default_mode_id;
  }

  container.querySelector("#ts-add-mode").addEventListener("click", () => {
    const seed = defaultTranslateModesSeed()[0];
    const id = `custom_${Date.now().toString(36)}`;
    appendModeCard({
      id,
      label: "自定义模式",
      system_prompt: seed.system_prompt,
      tri_system_prompt: seed.tri_system_prompt,
    });
    rebuildDefaultModeOptions();
    defaultModeSelect.value = id;
  });

  modesListEl.addEventListener("click", (e) => {
    const rm = e.target.closest(".ts-mode-remove");
    if (!rm) return;
    const card = rm.closest("[data-ts-mode]");
    const n = modesListEl.querySelectorAll("[data-ts-mode]").length;
    if (n <= 1) {
      alert("至少保留一个翻译模式。");
      return;
    }
    card.remove();
    rebuildDefaultModeOptions();
  });

  modesListEl.addEventListener("input", (e) => {
    if (e.target?.classList?.contains("ts-mode-id") || e.target?.classList?.contains("ts-mode-label")) {
      rebuildDefaultModeOptions();
    }
  });

  container.querySelector("#ts-save").addEventListener("click", async () => {
    const statusEl = container.querySelector("#ts-save-status");
    const btn = container.querySelector("#ts-save");
    const rows = modesListEl.querySelectorAll("[data-ts-mode]");
    const modes = Array.from(rows).map((row) => ({
      id: row.querySelector(".ts-mode-id")?.value?.trim() || "",
      label: row.querySelector(".ts-mode-label")?.value?.trim() || "",
      system_prompt: row.querySelector(".ts-mode-sys")?.value ?? "",
      tri_system_prompt: row.querySelector(".ts-mode-tri")?.value ?? "",
    }));
    if (modes.some((m) => !m.id)) {
      if (statusEl) {
        statusEl.textContent = "请为每个模式填写内部 id";
        statusEl.style.color = "var(--color-danger)";
      }
      return;
    }
    let debounce = parseFloat(container.querySelector("#ts-debounce").value);
    if (!Number.isFinite(debounce)) debounce = 0.65;
    debounce = Math.min(5, Math.max(0.2, debounce));
    const payload = {
      default_detect_method: container.querySelector("#ts-detect").value === "franc" ? "franc" : "llm",
      tri_debounce_secs: debounce,
      default_mode_id: container.querySelector("#ts-default-mode").value || null,
      modes,
    };
    btn.disabled = true;
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.style.color = "";
    }
    try {
      await invoke("save_translate_settings", { cfg: payload });
      if (statusEl) {
        statusEl.textContent = "已保存";
        statusEl.style.color = "var(--color-success)";
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = String(err);
        statusEl.style.color = "var(--color-danger)";
      }
    }
    btn.disabled = false;
  });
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
  const AGENT_INTEGRATION_SECTION_ID = "agent-integration";
  const LLM_SETTINGS_SECTION_ID = "llm";
  const TRANSLATE_SETTINGS_SECTION_ID = "translate-settings";
  const QUOTATION_SETTINGS_SECTION_ID = "quotation-settings";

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
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="agent" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              Agent 服务
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="agent">
              <button type="button" class="settings-nav-btn" data-section="${MCP_SECTION_ID}">MCP 服务</button>
              <button type="button" class="settings-nav-btn" data-section="${AGENT_INTEGRATION_SECTION_ID}">AI 集成</button>
              <button type="button" class="settings-nav-btn" data-section="${LLM_SETTINGS_SECTION_ID}">大模型</button>
              <button type="button" class="settings-nav-btn" data-section="${TRANSLATE_SETTINGS_SECTION_ID}">翻译</button>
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
          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="quotation" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              报价
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="quotation">
              <button type="button" class="settings-nav-btn" data-section="${QUOTATION_SETTINGS_SECTION_ID}">报价设置</button>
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
    if (sectionId === AGENT_INTEGRATION_SECTION_ID) {
      renderAgentIntegrationSettings(contentEl);
      return;
    }
    if (sectionId === LLM_SETTINGS_SECTION_ID) {
      renderLlmSettings(contentEl);
      return;
    }
    if (sectionId === TRANSLATE_SETTINGS_SECTION_ID) {
      renderTranslateSettings(contentEl);
      return;
    }
    if (sectionId === QUOTATION_SETTINGS_SECTION_ID) {
      renderQuotationSettings(contentEl);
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

  showSection(QUOTATION_SETTINGS_SECTION_ID);
}

async function renderGeneralSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let settings = {
    close_behavior: "to_tray",
    autostart_enabled: false,
    start_minimized: false,
    theme_mode: getThemeMode(),
    webstack_mirror_url: DEFAULT_WEBSTACK_MIRROR_URL,
    webstack_sync_interval_minutes: 0,
  };
  try {
    const cfg = await invoke("get_general_settings");
    if (cfg && typeof cfg === "object") {
      settings = {
        close_behavior: cfg.close_behavior === "exit" ? "exit" : "to_tray",
        autostart_enabled: !!cfg.autostart_enabled,
        start_minimized: !!cfg.start_minimized,
          theme_mode:
            getThemeMode() !== "system"
              ? getThemeMode()
              : typeof cfg.theme_mode === "string" &&
                  (cfg.theme_mode === "light" || cfg.theme_mode === "dark" || cfg.theme_mode === "system")
                ? cfg.theme_mode
                : getThemeMode(),
        webstack_mirror_url:
          typeof cfg.webstack_mirror_url === "string" && cfg.webstack_mirror_url.trim()
            ? cfg.webstack_mirror_url.trim()
            : DEFAULT_WEBSTACK_MIRROR_URL,
        webstack_sync_interval_minutes:
          typeof cfg.webstack_sync_interval_minutes === "number" ? cfg.webstack_sync_interval_minutes : 0,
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
    <header class="settings-console-head general-page-head">
      <span class="settings-console-kicker">general</span>
      <h1 class="settings-page-title">通用</h1>
      <p class="settings-console-lead general-page-hint">关闭行为与自启动，系统级配置。</p>
    </header>

    <div class="general-blocks">
      <section class="general-block" aria-labelledby="general-theme-title">
        <h2 id="general-theme-title" class="general-block-title">${titleWithHint("外观主题", "应用使用亮色、暗色，或跟随系统主题。")}</h2>
        <div class="general-option-list" role="radiogroup" aria-label="外观主题">
          <label class="general-option-row ${settings.theme_mode === "light" ? "is-selected" : ""}">
            <input type="radio" name="general-theme" value="light" ${settings.theme_mode === "light" ? "checked" : ""} class="general-option-radio" />
            <span class="general-option-key">亮色模式</span>
            <span class="general-option-desc">浅色背景，适合白天环境</span>
          </label>
          <label class="general-option-row ${settings.theme_mode === "dark" ? "is-selected" : ""}">
            <input type="radio" name="general-theme" value="dark" ${settings.theme_mode === "dark" ? "checked" : ""} class="general-option-radio" />
            <span class="general-option-key">暗色模式</span>
            <span class="general-option-desc">深色背景，适合夜间或低光环境</span>
          </label>
          <label class="general-option-row ${settings.theme_mode === "system" ? "is-selected" : ""}">
            <input type="radio" name="general-theme" value="system" ${settings.theme_mode === "system" ? "checked" : ""} class="general-option-radio" />
            <span class="general-option-key">跟随系统</span>
            <span class="general-option-desc">随系统外观自动切换亮暗主题</span>
          </label>
        </div>
        <p class="general-block-note">切换后立即生效，并记住当前主题模式。</p>
      </section>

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

      <section class="general-block" aria-labelledby="general-webstack-title">
        <h2 id="general-webstack-title" class="general-block-title">${titleWithHint("在线导航镜像", "从 webstack 风格 YAML 同步「网页导航 → 在线导航镜像」卡片；请填写可直链下载的 raw 地址（不要用 GitHub blob 网页链接）。")}</h2>
        <div class="general-webstack-field">
          <label class="general-webstack-label" for="general-webstack-url">镜像 URL</label>
          <input type="text" id="general-webstack-url" class="general-webstack-input" value="${escapeHtml(settings.webstack_mirror_url)}" spellcheck="false" autocomplete="off" />
        </div>
        <div class="general-webstack-field">
          <label class="general-webstack-label" for="general-webstack-sync">同步间隔（分钟）</label>
          <input type="number" id="general-webstack-sync" class="general-webstack-input general-webstack-input-narrow" min="0" max="10080" step="1" value="${Number(settings.webstack_sync_interval_minutes)}" />
          <span class="general-webstack-suffix">0 表示不自动拉取，需点击下方按钮手动同步</span>
        </div>
        <div class="general-webstack-field general-webstack-sync-row">
          <span class="general-webstack-label">镜像数据</span>
          <div class="general-webstack-sync-actions">
            <button type="button" class="btn btn-outline btn-sm" id="general-webstack-sync-now">立即同步在线导航</button>
            <span id="general-webstack-sync-now-status" class="general-webstack-sync-now-status" aria-live="polite"></span>
          </div>
        </div>
        <p class="general-block-note">与 MCP 等选项保存在同一文件 general.toml；保存本页时会合并当前已有配置，不会清空其他项。</p>
      </section>
    </div>

    <div class="general-save-row settings-console-foot">
      <button type="button" class="btn btn-primary" id="general-save">保存</button>
      <span id="general-save-status" class="settings-save-status"></span>
    </div>
  `;

  const autostartCheckbox = container.querySelector("#general-autostart");
  const startMinCheckbox = container.querySelector("#general-start-minimized");
  const webstackUrlInput = container.querySelector("#general-webstack-url");
  const webstackSyncInput = container.querySelector("#general-webstack-sync");
  const webstackSyncNowBtn = container.querySelector("#general-webstack-sync-now");
  const webstackSyncNowStatus = container.querySelector("#general-webstack-sync-now-status");
  const saveBtn = container.querySelector("#general-save");
  const statusEl = container.querySelector("#general-save-status");
  const themeRadios = Array.from(container.querySelectorAll('input[name="general-theme"]'));

  if (webstackSyncNowBtn) {
    webstackSyncNowBtn.addEventListener("click", async () => {
      webstackSyncNowBtn.disabled = true;
      if (webstackSyncNowStatus) {
        webstackSyncNowStatus.textContent = "同步中…";
        webstackSyncNowStatus.style.color = "";
      }
      try {
        const urlRaw = (webstackUrlInput?.value || "").trim() || DEFAULT_WEBSTACK_MIRROR_URL;
        const syncN = Math.min(10080, Math.max(0, parseInt(webstackSyncInput?.value, 10) || 0));
        const current = await invoke("get_general_settings").catch(() => ({}));
        const merged =
          current && typeof current === "object"
            ? { ...current }
            : {
                close_behavior: "to_tray",
                autostart_enabled: false,
                start_minimized: false,
                theme_mode: getThemeMode(),
                mcp_enabled: false,
                mcp_port: 12806,
                mcp_tool_ids: null,
                mcp_tools_ec2: true,
                mcp_tools_network: true,
                mcp_tools_proxy: true,
                mcp_auth_token: null,
                webstack_mirror_url: DEFAULT_WEBSTACK_MIRROR_URL,
                webstack_sync_interval_minutes: 0,
              };
        merged.webstack_mirror_url = urlRaw;
        merged.webstack_sync_interval_minutes = syncN;
        await invoke("update_general_settings", { cfg: merged });

        await invoke("sync_webstack_mirror");
        if (webstackSyncNowStatus) {
          webstackSyncNowStatus.textContent = "已同步（镜像 URL 与间隔已写入配置）";
          webstackSyncNowStatus.style.color = "var(--color-success)";
        }
        document.dispatchEvent(new CustomEvent(LML_WEBSTACK_MIRROR_UPDATED));
      } catch (e) {
        if (webstackSyncNowStatus) {
          webstackSyncNowStatus.textContent = String(e);
          webstackSyncNowStatus.style.color = "var(--color-danger)";
        }
      } finally {
        webstackSyncNowBtn.disabled = false;
      }
    });
  }

  function updateStartMinEnabled() {
    const enabled = autostartCheckbox.checked;
    startMinCheckbox.disabled = !enabled;
    if (!enabled) startMinCheckbox.checked = false;
  }

  updateStartMinEnabled();
  autostartCheckbox.addEventListener("change", updateStartMinEnabled);

  container.querySelectorAll(".general-option-radio").forEach((radio) => {
    radio.addEventListener("change", () => {
      const group = radio.closest(".general-option-list");
      if (!group) return;
      group.querySelectorAll(".general-option-row").forEach((row) => row.classList.remove("is-selected"));
      const row = radio.closest(".general-option-row");
      if (row) row.classList.add("is-selected");
    });
  });

  themeRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      const resolved = setThemeMode(radio.value);
      document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
    });
  });

  saveBtn.addEventListener("click", async () => {
    const radios = Array.from(container.querySelectorAll('input[name="close-behavior"]'));
    const selected = radios.find((r) => r.checked);
    const close_behavior = selected ? selected.value : "to_tray";
    const autostart_enabled = !!autostartCheckbox.checked;
    const start_minimized = !!startMinCheckbox.checked;
    const themeChecked = themeRadios.find((r) => r.checked);
    const theme_mode = themeChecked?.value === "light" || themeChecked?.value === "dark" ? themeChecked.value : "system";
    const resolved = setThemeMode(theme_mode);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));

    saveBtn.disabled = true;
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.style.color = "";
    }

    try {
      const current = await invoke("get_general_settings").catch(() => ({}));
      const merged =
        current && typeof current === "object"
          ? { ...current }
          : {
              close_behavior: "to_tray",
              autostart_enabled: false,
              start_minimized: false,
                  theme_mode: getThemeMode(),
              mcp_enabled: false,
              mcp_port: 12806,
              mcp_tool_ids: null,
              mcp_tools_ec2: true,
              mcp_tools_network: true,
              mcp_tools_proxy: true,
              mcp_auth_token: null,
              webstack_mirror_url: DEFAULT_WEBSTACK_MIRROR_URL,
              webstack_sync_interval_minutes: 0,
            };
      merged.close_behavior = close_behavior;
      merged.autostart_enabled = autostart_enabled;
      merged.start_minimized = start_minimized;
      merged.theme_mode = theme_mode;
      const urlRaw = (webstackUrlInput?.value || "").trim();
      merged.webstack_mirror_url = urlRaw || DEFAULT_WEBSTACK_MIRROR_URL;
      const syncN = Math.min(10080, Math.max(0, parseInt(webstackSyncInput?.value, 10) || 0));
      merged.webstack_sync_interval_minutes = syncN;

      await invoke("update_general_settings", { cfg: merged });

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
    <header class="settings-console-head mcp-page-head">
      <span class="settings-console-kicker">mcp</span>
      <h1 class="settings-page-title">MCP 服务</h1>
      <p class="settings-console-lead mcp-page-hint">对外提供 Model Context Protocol，供 Cursor、Claude 等通过 JSON-RPC 调用本机能力。勾选要暴露的工具。</p>
    </header>

    <div class="mcp-tabs net-tabs settings-inner-tabs" role="tablist" aria-label="MCP 配置">
      ${tabs.map((t, i) => `<button type="button" class="net-tab mcp-tab ${i === 0 ? "active" : ""}" role="tab" aria-selected="${i === 0}" data-mcp-tab="${escapeHtml(t.id)}">${escapeHtml(t.label)}</button>`).join("")}
    </div>

    <div class="mcp-panels">
      ${panelsHtml}
    </div>

    <div class="mcp-footer settings-console-foot">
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

async function loadSkillIntegrationList(containerEl) {
  const listEl = containerEl?.querySelector("#skill-integration-list");
  if (!listEl) return;
  try {
    const targets = await invoke("get_skill_integration_targets");
    if (!targets || targets.length === 0) {
      listEl.innerHTML = "<p class=\"empty\">当前平台暂无预设 Skill 集成目标。</p>";
      return;
    }
    listEl.innerHTML = targets
      .map(
        (t) => `
    <div class="mcp-integration-row">
      <div class="mcp-integration-info">
        <strong>${escapeHtml(t.name)}</strong>
        <span class="mcp-integration-path">${escapeHtml(t.skill_path)}</span>
        <span class="mcp-integration-status ${t.integrated ? "is-integrated" : ""}">${t.integrated ? "已集成" : "未集成"}</span>
      </div>
      <div class="mcp-integration-actions">
        ${t.integrated ? `<button type="button" class="btn btn-outline btn-sm skill-integration-btn" data-agent-id="${escapeHtml(t.id)}" data-action="remove">移除 Skill</button>` : `<button type="button" class="btn btn-primary btn-sm skill-integration-btn" data-agent-id="${escapeHtml(t.id)}" data-action="apply">集成 Skill</button>`}
      </div>
    </div>`
      )
      .join("");
    listEl.querySelectorAll(".skill-integration-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const agentId = btn.dataset.agentId;
        const action = btn.dataset.action;
        btn.disabled = true;
        try {
          if (action === "apply") await invoke("skill_integration_apply", { agentId });
          else await invoke("skill_integration_remove", { agentId });
          await loadSkillIntegrationList(containerEl);
          const statusEl = containerEl?.querySelector("#skill-integration-status");
          if (statusEl) {
            statusEl.textContent = action === "apply" ? "Skill 已集成" : "Skill 已移除";
            statusEl.style.color = "var(--color-success)";
          }
        } catch (e) {
          const statusEl = containerEl?.querySelector("#skill-integration-status");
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

function renderAgentIntegrationSettings(container) {
  container.innerHTML = `
    <header class="settings-console-head settings-page-head">
      <span class="settings-console-kicker">integration</span>
      <h1 class="settings-page-title">AI 集成</h1>
      <p class="settings-console-lead mcp-integration-hint">集中管理 AI 对 <code>lml-tool</code> 的集成能力。</p>
    </header>

    <div class="net-tabs settings-inner-tabs" role="tablist" aria-label="AI 集成">
      <button type="button" class="net-tab active" role="tab" aria-selected="true" data-ai-tab="skill">Skill 一键集成</button>
      <button type="button" class="net-tab" role="tab" aria-selected="false" data-ai-tab="mcp">MCP 一键集成</button>
    </div>

    <div id="ai-integration-panel-skill" class="net-tab-panel" role="tabpanel">
      <p class="mcp-integration-hint">将 lml CLI Skill 写入各智能体默认技能路径，帮助 AI 优先通过 <code>lml-tool</code> 命令执行任务。</p>
      <div id="skill-integration-list" class="mcp-integration-list"><span class="loading">加载中…</span></div>
      <p id="skill-integration-status" class="settings-save-status" aria-live="polite"></p>
    </div>

    <div id="ai-integration-panel-mcp" class="net-tab-panel net-tab-panel-hidden" role="tabpanel">
      <p class="mcp-integration-hint">将本 MCP 服务写入各智能体配置文件，或从配置中注销。仅修改对应文件中的 lml-tool 条目，不影响其他配置。</p>
      <div id="mcp-integration-list" class="mcp-integration-list"><span class="loading">加载中…</span></div>
      <p id="mcp-integration-status" class="settings-save-status" aria-live="polite"></p>
    </div>
  `;
  const tabBtns = container.querySelectorAll("[data-ai-tab]");
  const panelSkill = container.querySelector("#ai-integration-panel-skill");
  const panelMcp = container.querySelector("#ai-integration-panel-mcp");
  function switchTab(tab) {
    const isSkill = tab === "skill";
    tabBtns.forEach((btn) => {
      const active = btn.dataset.aiTab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    panelSkill?.classList.toggle("net-tab-panel-hidden", !isSkill);
    panelMcp?.classList.toggle("net-tab-panel-hidden", isSkill);
  }
  tabBtns.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.aiTab)));
  loadSkillIntegrationList(container);
  loadIntegrationList(container);
}

function renderFeatureToggle(container, enabledToolIds, onChangeEnabledTools) {
  const allTools = TOOLS.filter((t) => t.id !== "home");
  const defaultEnabled = new Set(allTools.map((t) => t.id));
  const enabledSet = enabledToolIds instanceof Set ? new Set(enabledToolIds) : new Set(defaultEnabled);

  const enabledCount = Array.from(enabledSet).filter((id) => defaultEnabled.has(id)).length;
  const totalCount = allTools.length;

  container.innerHTML = `
    <header class="settings-console-head settings-page-head">
      <span class="settings-console-kicker">features</span>
      <div class="settings-page-title-row">
        <h1 class="settings-page-title">功能开关</h1>
        <span class="settings-page-meta"><span class="settings-page-meta-dot"></span>已启用 <strong>${enabledCount}</strong> / ${totalCount}</span>
      </div>
      <p class="settings-console-lead settings-hint">控制左侧导航与首页可见的工具。关闭不会删除任何配置文件。</p>

      <div class="feature-toggle-toolbar settings-console-toolbar">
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
    <header class="settings-console-head config-feature-head">
      <span class="settings-console-kicker">${escapeHtml(file)}</span>
      <h1 class="settings-page-title">${escapeHtml(title)}</h1>
      <p class="settings-console-lead">目录 <code id="config-dir-path">…</code> · 当前文件 <strong>${escapeHtml(file)}</strong></p>
    </header>
    <div class="toolbar config-toolbar settings-console-toolbar">
      <div class="net-tabs config-editor-tabs" role="tablist" aria-label="编辑模式">
        <button type="button" class="net-tab active" data-mode="raw" role="tab" aria-selected="true">Raw</button>
        <button type="button" class="net-tab" data-mode="editor" role="tab" aria-selected="false">Editor</button>
      </div>
    </div>
    <div id="config-raw-panel" class="config-panel config-panel-raw net-tab-panel" role="tabpanel"></div>
    <div id="config-editor-panel" class="config-panel config-panel-editor net-tab-panel net-tab-panel-hidden" role="tabpanel"></div>
    <div class="toolbar config-save-bar settings-console-foot" id="config-save-bar">
      <button
        type="button"
        class="btn btn-link config-save-toggle"
        id="config-save-toggle"
        aria-expanded="true"
        title="折叠底部工具条"
      >
        <span class="config-save-toggle-icon" aria-hidden="true">▾</span>
        <span class="config-save-toggle-text">收起</span>
      </button>
      <div class="config-save-content">
        <div class="config-save-actions">
          <button type="button" class="btn" id="config-use-default">用默认模板创建</button>
          <button type="button" class="btn btn-link" id="config-reset" title="重置为上次加载的版本">重置</button>
        </div>
        <div class="config-save-actions">
          <button type="button" class="btn btn-primary" id="config-save">保存</button>
          <span id="config-save-status" class="settings-save-status"></span>
        </div>
      </div>
    </div>
  `;

  const dirEl = container.querySelector("#config-dir-path");
  const useDefaultBtn = container.querySelector("#config-use-default");
  const resetBtn = container.querySelector("#config-reset");
  const saveBtn = container.querySelector("#config-save");
  const statusEl = container.querySelector("#config-save-status");
  const saveBarEl = container.querySelector("#config-save-bar");
  const saveToggleBtn = container.querySelector("#config-save-toggle");
  const saveToggleTextEl = container.querySelector(".config-save-toggle-text");
  const rawPanel = container.querySelector("#config-raw-panel");
  const editorPanel = container.querySelector("#config-editor-panel");
  const modeBtns = container.querySelectorAll(".net-tab[data-mode]");
  const CONFIG_SAVE_BAR_COLLAPSED_KEY = "lml_config_save_bar_collapsed";

  invoke("get_config_dir").then((path) => {
    dirEl.textContent = path;
  });

  function setSaveBarCollapsed(collapsed) {
    if (!saveBarEl) return;
    saveBarEl.classList.toggle("is-collapsed", !!collapsed);
    if (saveToggleBtn) saveToggleBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    if (saveToggleTextEl) saveToggleTextEl.textContent = collapsed ? "展开" : "收起";
    if (saveToggleBtn) saveToggleBtn.title = collapsed ? "展开底部工具条" : "折叠底部工具条";
    try {
      localStorage.setItem(CONFIG_SAVE_BAR_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch (_) {}
  }

  try {
    const stored = localStorage.getItem(CONFIG_SAVE_BAR_COLLAPSED_KEY);
    const collapsed = stored == null ? true : stored === "1";
    setSaveBarCollapsed(collapsed);
  } catch (_) {
    setSaveBarCollapsed(true);
  }

  saveToggleBtn?.addEventListener("click", () => {
    const collapsed = saveBarEl?.classList.contains("is-collapsed");
    setSaveBarCollapsed(!collapsed);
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

function formatQuoteNumber(n, digits = 3) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0";
  return v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatQuoteDate(ts) {
  const d = new Date(ts || Date.now());
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function renderQuotation(container, modals = {}) {
  const { showAlert, showConfirm } = modals;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let settings;
  let list;
  try {
    [settings, list] = await Promise.all([invoke("quote_get_settings"), invoke("quote_list")]);
  } catch (e) {
    container.innerHTML = `<div class="translate-page"><h1>报价</h1><p class="error">${escapeHtml(String(e))}</p></div>`;
    return;
  }
  let rows = Array.isArray(list) ? [...list] : [];
  const templates = Array.isArray(settings?.price_templates) ? settings.price_templates : [];
  const templateMap = new Map(templates.map((t) => [t.id, t.name]));

  container.innerHTML = `
    <div class="quotation-page">
      <header class="settings-console-head">
        <span class="settings-console-kicker">quotation</span>
        <h1 class="settings-page-title">报价</h1>
        <p class="settings-console-lead">查看报价履历、创建新报价或导入模板。</p>
      </header>
      <div class="quotation-toolbar">
        <input id="quote-search" class="settings-input" placeholder="搜索项目名 / 客户名 / 版本" />
        <select id="quote-template-filter" class="settings-select">
          <option value="">全部模板</option>
          ${templates.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join("")}
        </select>
        <select id="quote-jhc-filter" class="settings-select">
          <option value="">JHC：全部</option>
          <option value="1">仅考虑JHC</option>
          <option value="0">仅不考虑JHC</option>
        </select>
        <select id="quote-sort" class="settings-select">
          <option value="created_desc">发起时间（新→旧）</option>
          <option value="created_asc">发起时间（旧→新）</option>
          <option value="price_desc">总价（高→低）</option>
          <option value="person_months_desc">总人月（高→低）</option>
        </select>
        <button type="button" id="quote-new" class="btn btn-primary">新建报价</button>
        <button type="button" id="quote-import" class="btn btn-outline">按模板导入</button>
      </div>
      <div id="quotation-table-wrap"></div>
    </div>
  `;

  const searchInput = container.querySelector("#quote-search");
  const templateFilter = container.querySelector("#quote-template-filter");
  const jhcFilter = container.querySelector("#quote-jhc-filter");
  const sortSelect = container.querySelector("#quote-sort");
  const wrap = container.querySelector("#quotation-table-wrap");

  function getFilteredRows() {
    const q = (searchInput.value || "").trim().toLowerCase();
    const tf = templateFilter.value;
    const jv = jhcFilter.value;
    const sorted = rows.filter((r) => {
      if (tf && r.template_id !== tf) return false;
      if (jv && String(r.include_jhc ? 1 : 0) !== jv) return false;
      if (!q) return true;
      return [r.project_name, r.customer_name, r.version].some((s) => String(s || "").toLowerCase().includes(q));
    });
    const mode = sortSelect.value;
    sorted.sort((a, b) => {
      if (mode === "created_asc") return (a.created_at || "").localeCompare(b.created_at || "");
      if (mode === "price_desc") return (b.total_price_with_jhc || b.total_price || 0) - (a.total_price_with_jhc || a.total_price || 0);
      if (mode === "person_months_desc") return (b.total_person_months || 0) - (a.total_person_months || 0);
      return (b.created_at || "").localeCompare(a.created_at || "");
    });
    return sorted;
  }

  function renderTable() {
    const filtered = getFilteredRows();
    if (!filtered.length) {
      wrap.innerHTML = `<p class="empty">暂无报价记录</p>`;
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>项目名</th>
              <th>客户名</th>
              <th>版本</th>
              <th>发起时间</th>
              <th>总人月</th>
              <th>总价（万円）</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map(
                (r) => `
              <tr>
                <td>${escapeHtml(r.project_name || "-")}</td>
                <td>${escapeHtml(r.customer_name || "-")}</td>
                <td>${escapeHtml(r.version || "-")}</td>
                <td>${escapeHtml(formatQuoteDate(r.created_at))}</td>
                <td class="tabular-nums">${escapeHtml(formatQuoteNumber(r.total_person_months || 0))}</td>
                <td class="tabular-nums">${escapeHtml(formatQuoteNumber(r.include_jhc ? r.total_price_with_jhc : r.total_price, 3))}</td>
                <td>
                  <button type="button" class="btn btn-sm btn-outline quote-edit" data-id="${escapeHtml(r.id)}">编辑</button>
                  <button type="button" class="btn btn-sm btn-outline quote-export-zh" data-id="${escapeHtml(r.id)}">导出中文</button>
                  <button type="button" class="btn btn-sm btn-outline quote-export-ja" data-id="${escapeHtml(r.id)}">导出日文</button>
                  <button type="button" class="btn btn-sm btn-danger quote-delete" data-id="${escapeHtml(r.id)}">删除</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll(".quote-edit").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        await renderQuotationEditor(container, id, modals);
      });
    });
    wrap.querySelectorAll(".quote-delete").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        if (!id) return;
        const ok = await showConfirm?.("删除报价", "确认删除该报价？此操作不可撤销。", { danger: true });
        if (!ok) return;
        try {
          await invoke("quote_delete", { quoteId: id });
          rows = rows.filter((x) => x.id !== id);
          renderTable();
        } catch (e) {
          await showAlert?.("删除失败", String(e));
        }
      });
    });
    wrap.querySelectorAll(".quote-export-zh").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const id = btn.getAttribute("data-id");
          await invoke("quote_export_excel", { quoteId: id, language: "zh", targetPath: null });
          await showAlert?.("导出完成", "中文 Excel 已导出到默认目录。");
        } catch (e) {
          await showAlert?.("导出失败", String(e));
        }
      });
    });
    wrap.querySelectorAll(".quote-export-ja").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const id = btn.getAttribute("data-id");
          await invoke("quote_export_excel", { quoteId: id, language: "ja", targetPath: null });
          await showAlert?.("导出完成", "日文 Excel 已导出到默认目录。");
        } catch (e) {
          await showAlert?.("导出失败", String(e));
        }
      });
    });
  }

  [searchInput, templateFilter, jhcFilter, sortSelect].forEach((el) => el.addEventListener("input", renderTable));
  [templateFilter, jhcFilter, sortSelect].forEach((el) => el.addEventListener("change", renderTable));

  container.querySelector("#quote-new").addEventListener("click", async () => {
    if (!templates.length) {
      await showAlert?.("无法新建", "请先在 设置 → 报价设置 中新增至少一个人员价格模板。");
      return;
    }
    const defaultTemplateId = templates[0].id;
    const projectName = await modals.showPrompt?.("新建报价", "请输入项目名", { placeholder: "项目名" });
    if (!projectName) return;
    const customerName = await modals.showPrompt?.("新建报价", "请输入客户名", { placeholder: "客户名" });
    if (!customerName) return;
    const version = await modals.showPrompt?.("新建报价", "请输入报价版本", { placeholder: "v1" });
    if (!version) return;
    try {
      const detail = await invoke("quote_create", {
        input: {
          project_name: projectName,
          customer_name: customerName,
          version,
          template_id: defaultTemplateId,
          category_depth: 1,
          include_jhc: false,
        },
      });
      await renderQuotationEditor(container, detail.meta.id, modals);
    } catch (e) {
      await showAlert?.("创建失败", String(e));
    }
  });

  container.querySelector("#quote-import").addEventListener("click", async () => {
    try {
      const file = await openDialog({
        multiple: false,
        directory: false,
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      });
      if (!file) return;
      const projectName = await modals.showPrompt?.("模板导入", "请输入项目名", { placeholder: "项目名" });
      if (!projectName) return;
      const customerName = await modals.showPrompt?.("模板导入", "请输入客户名", { placeholder: "客户名" });
      if (!customerName) return;
      const version = await modals.showPrompt?.("模板导入", "请输入报价版本", { placeholder: "v1" });
      if (!version) return;
      const detail = await invoke("quote_import_from_excel", {
        path: file,
        meta: { project_name: projectName, customer_name: customerName, version },
      });
      await renderQuotationEditor(container, detail.meta.id, modals);
    } catch (e) {
      await showAlert?.("导入失败", String(e));
    }
  });

  renderTable();
}

async function renderQuotationEditor(container, quoteId, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let detail;
  let settings;
  try {
    [detail, settings] = await Promise.all([invoke("quote_get", { quoteId }), invoke("quote_get_settings")]);
  } catch (e) {
    container.innerHTML = `<div class="translate-page"><h1>报价编辑</h1><p class="error">${escapeHtml(String(e))}</p></div>`;
    return;
  }
  const template = (settings.price_templates || []).find((t) => t.id === detail.meta.template_id);
  const currentTemplate = detail.override_template || template;
  let rows = Array.isArray(detail.rows) ? [...detail.rows] : [];
  const visibility = { work_detail: true, remark: true, ...(detail.column_visibility || {}) };
  const depth = Number(detail.meta.category_depth || 1);
  const includeJhc = !!detail.meta.include_jhc;

  container.innerHTML = `
    <div class="quotation-editor">
      <header class="settings-console-head">
        <span class="settings-console-kicker">quotation-editor</span>
        <h1 class="settings-page-title">${escapeHtml(detail.meta.project_name)} / ${escapeHtml(detail.meta.customer_name)} / ${escapeHtml(detail.meta.version)}</h1>
      </header>
      <div class="quotation-editor-toolbar">
        <button type="button" class="btn btn-outline" id="quote-back">返回列表</button>
        <button type="button" class="btn btn-outline" id="quote-add-row">新增工作项</button>
        <button type="button" class="btn btn-outline" id="quote-toggle-detail">切换工作项详细列</button>
        <button type="button" class="btn btn-outline" id="quote-toggle-remark">切换备注列</button>
        <button type="button" class="btn btn-outline" id="quote-adjust-template">临时调价</button>
        <button type="button" class="btn btn-primary" id="quote-save">保存</button>
        <button type="button" class="btn btn-outline" id="quote-export-zh">导出中文</button>
        <button type="button" class="btn btn-outline" id="quote-export-ja">导出日文</button>
      </div>
      <div id="quote-editor-table-wrap"></div>
    </div>
  `;

  const wrap = container.querySelector("#quote-editor-table-wrap");
  const personTypeOptions = (currentTemplate?.person_types || []).map((p) => p.type_name);
  const personTypeMap = new Map((currentTemplate?.person_types || []).map((p) => [p.type_name, Number(p.unit_price_man_yen || 0)]));

  function recalc(row) {
    const pm = Number(row.person_months || 0);
    const unit = Number(personTypeMap.get(row.person_type) || 0);
    row.unit_price = unit;
    row.unit_price_with_jhc = Math.ceil(unit / 0.92);
    row.total_price = Number((unit * pm).toFixed(3));
    row.total_price_with_jhc = Number((row.unit_price_with_jhc * pm).toFixed(3));
  }

  function addRow() {
    const categories = Array.from({ length: Math.max(0, depth - 1) }, () => "");
    rows.push({
      seq: rows.length + 1,
      categories,
      work_item: "",
      work_detail: "",
      person_months: 0,
      person_type: personTypeOptions[0] || "",
      unit_price: 0,
      unit_price_with_jhc: 0,
      total_price: 0,
      total_price_with_jhc: 0,
      remark: "",
    });
    recalc(rows[rows.length - 1]);
    renderTable();
  }

  function renderTable() {
    rows.forEach((r, idx) => {
      r.seq = idx + 1;
      recalc(r);
    });
    const categoryHeaders = Array.from({ length: Math.max(0, depth - 1) }, (_, i) => `<th>${i + 1}级分类</th>`).join("");
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="quotation-table">
          <thead>
            <tr>
              <th>序号</th>
              ${categoryHeaders}
              <th>工作项</th>
              ${visibility.work_detail ? "<th>工作项详细</th>" : ""}
              <th>工数（人月）</th>
              <th>人员类型</th>
              <th>单价（万円）</th>
              ${includeJhc ? "<th>单价+JHC（万円）</th>" : ""}
              <th>总价（万円）</th>
              ${includeJhc ? "<th>总价+JHC（万円）</th>" : ""}
              ${visibility.remark ? "<th>备注</th>" : ""}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r, idx) => {
                const categoryCells = (r.categories || [])
                  .map(
                    (c, ci) => `<td><input class="settings-input quote-cell-input" data-field="cat-${ci}" data-row="${idx}" value="${escapeHtml(c || "")}" /></td>`
                  )
                  .join("");
                return `
                <tr>
                  <td class="tabular-nums">${idx + 1}</td>
                  ${categoryCells}
                  <td><input class="settings-input quote-cell-input" data-field="work_item" data-row="${idx}" value="${escapeHtml(r.work_item || "")}" /></td>
                  ${visibility.work_detail ? `<td><input class="settings-input quote-cell-input" data-field="work_detail" data-row="${idx}" value="${escapeHtml(r.work_detail || "")}" /></td>` : ""}
                  <td><input class="settings-input quote-cell-input" data-field="person_months" data-row="${idx}" type="number" step="0.001" value="${escapeHtml(String(r.person_months ?? 0))}" /></td>
                  <td>
                    <select class="settings-select quote-cell-input" data-field="person_type" data-row="${idx}">
                      ${personTypeOptions.map((p) => `<option value="${escapeHtml(p)}" ${p === r.person_type ? "selected" : ""}>${escapeHtml(p)}</option>`).join("")}
                    </select>
                  </td>
                  <td class="tabular-nums">${escapeHtml(String(r.unit_price || 0))}</td>
                  ${includeJhc ? `<td class="tabular-nums">${escapeHtml(String(r.unit_price_with_jhc || 0))}</td>` : ""}
                  <td class="tabular-nums">${escapeHtml(formatQuoteNumber(r.total_price || 0))}</td>
                  ${includeJhc ? `<td class="tabular-nums">${escapeHtml(formatQuoteNumber(r.total_price_with_jhc || 0))}</td>` : ""}
                  ${visibility.remark ? `<td><input class="settings-input quote-cell-input" data-field="remark" data-row="${idx}" value="${escapeHtml(r.remark || "")}" /></td>` : ""}
                  <td><button type="button" class="btn btn-sm btn-danger quote-row-del" data-row="${idx}">删除</button></td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll(".quote-cell-input").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = Number(el.getAttribute("data-row"));
        const field = el.getAttribute("data-field");
        if (!rows[idx]) return;
        const value = el.value;
        if (field?.startsWith("cat-")) {
          const ci = Number(field.split("-")[1] || 0);
          const cats = Array.isArray(rows[idx].categories) ? rows[idx].categories : [];
          cats[ci] = value;
          rows[idx].categories = cats;
        } else if (field === "person_months") {
          rows[idx].person_months = Number(value || 0);
        } else {
          rows[idx][field] = value;
        }
        recalc(rows[idx]);
      });
    });
    wrap.querySelectorAll(".quote-row-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-row"));
        rows.splice(i, 1);
        renderTable();
      });
    });
  }

  container.querySelector("#quote-back").addEventListener("click", () => renderQuotation(container, modals));
  container.querySelector("#quote-add-row").addEventListener("click", addRow);
  container.querySelector("#quote-toggle-detail").addEventListener("click", () => {
    visibility.work_detail = !visibility.work_detail;
    renderTable();
  });
  container.querySelector("#quote-toggle-remark").addEventListener("click", () => {
    visibility.remark = !visibility.remark;
    renderTable();
  });
  container.querySelector("#quote-adjust-template").addEventListener("click", async () => {
    if (!currentTemplate?.person_types?.length) {
      await showAlert?.("提示", "当前模板没有可调整的人员类型。");
      return;
    }
    const copy = JSON.parse(JSON.stringify(currentTemplate));
    for (const p of copy.person_types) {
      const nextVal = await modals.showPrompt?.("临时调价", `请输入 ${p.type_name} 的单价（万円）`, {
        value: String(p.unit_price_man_yen || 0),
      });
      if (nextVal == null) continue;
      p.unit_price_man_yen = Math.max(0, parseInt(nextVal, 10) || 0);
    }
    detail.override_template = copy;
    await invoke("quote_save_sheet", {
      input: {
        quote_id: quoteId,
        rows,
        column_visibility: visibility,
        override_template: copy,
      },
    });
    await renderQuotationEditor(container, quoteId, modals);
  });
  container.querySelector("#quote-save").addEventListener("click", async () => {
    try {
      await invoke("quote_save_sheet", {
        input: {
          quote_id: quoteId,
          rows,
          column_visibility: visibility,
          override_template: detail.override_template || null,
        },
      });
      await showAlert?.("保存成功", "报价已保存。");
    } catch (e) {
      await showAlert?.("保存失败", String(e));
    }
  });
  container.querySelector("#quote-export-zh").addEventListener("click", async () => {
    try {
      await invoke("quote_export_excel", { quoteId, language: "zh", targetPath: null });
      await showAlert?.("导出完成", "中文 Excel 已导出。");
    } catch (e) {
      await showAlert?.("导出失败", String(e));
    }
  });
  container.querySelector("#quote-export-ja").addEventListener("click", async () => {
    try {
      await invoke("quote_export_excel", { quoteId, language: "ja", targetPath: null });
      await showAlert?.("导出完成", "日文 Excel 已导出。");
    } catch (e) {
      await showAlert?.("导出失败", String(e));
    }
  });

  if (!rows.length) addRow();
  else renderTable();
}

async function renderQuotationSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let settings;
  try {
    settings = await invoke("quote_get_settings");
  } catch (e) {
    container.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    return;
  }
  let templates = Array.isArray(settings.price_templates) ? [...settings.price_templates] : [];
  let activeTemplateId = templates[0]?.id || "";

  container.innerHTML = `
    <div class="quotation-settings-page">
      <header class="settings-console-head">
        <span class="settings-console-kicker">quotation-settings</span>
        <h1 class="settings-page-title">报价设置</h1>
        <p class="settings-console-lead">管理人员价格体系模板，可增删人员类型与价格。</p>
      </header>
      <div class="quotation-settings-layout">
        <aside class="quotation-template-list" id="quotation-template-list"></aside>
        <section class="quotation-template-editor" id="quotation-template-editor"></section>
      </div>
      <div class="settings-console-foot">
        <button class="btn btn-primary" id="quote-settings-save">保存设置</button>
        <span class="settings-save-status" id="quote-settings-status"></span>
      </div>
    </div>
  `;
  const listEl = container.querySelector("#quotation-template-list");
  const editorEl = container.querySelector("#quotation-template-editor");
  const statusEl = container.querySelector("#quote-settings-status");

  function ensureActive() {
    if (!templates.length) {
      activeTemplateId = "";
      return;
    }
    if (!templates.some((t) => t.id === activeTemplateId)) activeTemplateId = templates[0].id;
  }

  function renderList() {
    ensureActive();
    listEl.innerHTML = `
      <div class="quotation-template-list-head">
        <button type="button" class="btn btn-outline btn-sm" id="quote-template-add">新增模板</button>
      </div>
      <div class="quotation-template-items">
        ${templates
          .map(
            (t) => `<button type="button" class="settings-nav-btn ${t.id === activeTemplateId ? "active" : ""}" data-tpl-id="${escapeHtml(t.id)}">${escapeHtml(t.name)}</button>`
          )
          .join("")}
      </div>
    `;
    listEl.querySelectorAll("[data-tpl-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTemplateId = btn.getAttribute("data-tpl-id");
        renderList();
        renderEditor();
      });
    });
    listEl.querySelector("#quote-template-add")?.addEventListener("click", () => {
      const id = `tpl-${Date.now()}`;
      templates.push({ id, name: `模板 ${templates.length + 1}`, person_types: [] });
      activeTemplateId = id;
      renderList();
      renderEditor();
    });
  }

  function renderEditor() {
    ensureActive();
    const tpl = templates.find((t) => t.id === activeTemplateId);
    if (!tpl) {
      editorEl.innerHTML = `<p class="empty">暂无模板</p>`;
      return;
    }
    editorEl.innerHTML = `
      <div class="general-block">
        <label class="settings-field-label">模板名称
          <input id="quote-template-name" class="settings-input" value="${escapeHtml(tpl.name || "")}" />
        </label>
        <div class="quotation-template-type-actions">
          <button type="button" class="btn btn-outline btn-sm" id="quote-type-add">新增人员类型</button>
          <button type="button" class="btn btn-danger btn-sm" id="quote-template-del">删除模板</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>人员类型</th><th>价格（万円）</th><th>操作</th></tr></thead>
            <tbody>
              ${(tpl.person_types || [])
                .map(
                  (p, idx) => `
                <tr>
                  <td><input class="settings-input quote-type-input" data-field="type_name" data-idx="${idx}" value="${escapeHtml(p.type_name || "")}" /></td>
                  <td><input class="settings-input quote-type-input" data-field="unit_price_man_yen" data-idx="${idx}" type="number" min="0" step="1" value="${escapeHtml(String(p.unit_price_man_yen || 0))}" /></td>
                  <td><button type="button" class="btn btn-danger btn-sm quote-type-del" data-idx="${idx}">删除</button></td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
    editorEl.querySelector("#quote-template-name").addEventListener("input", (e) => {
      tpl.name = e.target.value;
      renderList();
    });
    editorEl.querySelector("#quote-type-add")?.addEventListener("click", () => {
      tpl.person_types = Array.isArray(tpl.person_types) ? tpl.person_types : [];
      tpl.person_types.push({ type_name: "新类型", unit_price_man_yen: 0 });
      renderEditor();
    });
    editorEl.querySelector("#quote-template-del")?.addEventListener("click", () => {
      templates = templates.filter((t) => t.id !== tpl.id);
      ensureActive();
      renderList();
      renderEditor();
    });
    editorEl.querySelectorAll(".quote-type-input").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = Number(el.getAttribute("data-idx"));
        const field = el.getAttribute("data-field");
        const item = tpl.person_types?.[idx];
        if (!item) return;
        if (field === "unit_price_man_yen") item.unit_price_man_yen = Math.max(0, parseInt(el.value, 10) || 0);
        else item.type_name = el.value;
      });
    });
    editorEl.querySelectorAll(".quote-type-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-idx"));
        tpl.person_types.splice(idx, 1);
        renderEditor();
      });
    });
  }

  renderList();
  renderEditor();

  container.querySelector("#quote-settings-save").addEventListener("click", async () => {
    try {
      await invoke("quote_save_settings", { cfg: { price_templates: templates } });
      statusEl.textContent = "已保存";
      statusEl.style.color = "var(--color-success)";
    } catch (e) {
      statusEl.textContent = String(e);
      statusEl.style.color = "var(--color-danger)";
    }
  });
}

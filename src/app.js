/**
 * lml-tool 桌面端：应用壳（布局、导航、模态框、工具切换）。
 */
import { invoke } from "@tauri-apps/api/core";
import {
  applyTheme,
  applyUiSkin,
  getTheme,
  getThemeMode,
  getUiSkin,
  setThemeMode,
  setUiSkin,
  SKIN_KEY,
  loadEnabledTools,
  saveEnabledTools,
  isTauriRuntime,
  escapeHtml,
  TOOLS,
  NAV_ICONS,
  ICON_SETTINGS,
  ICON_PAGE_AGENT,
  LML_CONFIG_CHANGED_EVENT,
  CONFIG_FEATURE_TO_TOOL_IDS,
} from "./app/meta.js";
import { setupTray } from "./app/tray.js";
import {
  setPageAgentToggleBtnRef,
  syncPageAgentToggleButton,
  ensureHomePageAgentFromSettings,
  isHomePageAgentDisposed,
  getHomePageAgentPanelVisible,
  setHomePageAgentPanelVisible,
} from "./app/page-agent.js";
import {
  clearWebstackMirrorSyncTimer,
  getRefreshWebstackMirrorView,
  setRefreshWebstackMirrorView,
  LML_WEBSTACK_MIRROR_UPDATED,
} from "./app/webstack.js";
import { renderHome } from "./app/pages/home.js";
import { renderEc2 } from "./app/pages/ec2.js";
import { renderNav } from "./app/pages/nav.js";
import { renderNet } from "./app/pages/net.js";
import { renderEnv } from "./app/pages/env.js";
import { renderPdfViewer } from "./app/pages/pdf.js";
import { renderSettings } from "./app/pages/settings.js";

const SIDEBAR_EXPANDED_KEY = "lml-tool-sidebar-expanded";

export function initApp(root) {
  applyTheme(getTheme());
  applyUiSkin(getUiSkin());

  // 桌面端：优先使用后端持久化的主题模式（避免 localStorage 丢失导致“回到默认”）
  if (isTauriRuntime()) {
    invoke("get_general_settings")
      .then((cfg) => {
        // 如果用户本地已经明确指定了 light/dark，就优先保留本地选择（兼容老版本未持久化的情况）
        if (getThemeMode() === "system") {
          const mode = cfg?.theme_mode;
          if (mode === "light" || mode === "dark" || mode === "system") {
            const resolved = setThemeMode(mode);
            document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
          }
        }
        const skin = cfg?.ui_skin;
        if (typeof skin === "string" && skin && !localStorage.getItem(SKIN_KEY)) {
          const applied = setUiSkin(skin);
          document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: applied } }));
        }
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
  if (!enabledToolIds || enabledToolIds.size === 0) {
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
              <input class="modal-input" id="modal-input" value="${escapeHtml(options.value || "")}" placeholder="${escapeHtml(options.placeholder || "")}" />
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
    setPageAgentToggleBtnRef(btnPageAgent);
    syncPageAgentToggleButton();
    btnPageAgent.addEventListener("click", async () => {
      if (isHomePageAgentDisposed()) setHomePageAgentPanelVisible(false);
      btnPageAgent.disabled = true;
      try {
        const res = await ensureHomePageAgentFromSettings();
        if (!res.ok) {
          await showAlert("页面自动化", res.message);
          return;
        }
        const { agent } = res;
        if (getHomePageAgentPanelVisible()) {
          agent.panel?.hide?.();
          setHomePageAgentPanelVisible(false);
        } else {
          agent.panel?.show?.();
          setHomePageAgentPanelVisible(true);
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
    toolRegistry.set("nav", {
      initialized: false,
      init: (panel) => renderNav(panel),
    });
    toolRegistry.set("net", {
      initialized: false,
      init: (panel, modals) => renderNet(panel, modals),
    });
    toolRegistry.set("env", {
      initialized: false,
      init: (panel, modals) => renderEnv(panel, modals),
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

  document.addEventListener(LML_WEBSTACK_MIRROR_UPDATED, () => {
    getRefreshWebstackMirrorView()?.();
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
      setRefreshWebstackMirrorView(null);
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

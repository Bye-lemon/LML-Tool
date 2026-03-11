/**
 * lml-tool 桌面端：多工具布局（EC2、网络、网页导航、PDF 注释查看器），深浅色主题。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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
  { id: "model-download", label: "模型下载", tags: ["AI", "模型"], desc: "从 Hugging Face / Ollama 下载模型与数据集，支持 hf_transfer、xet" },
];

const NAV_ICONS = {
  home: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  ec2: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6v.01M6 18v.01"/></svg>',
  net: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  nav: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  "pdf-viewer": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8"/><path d="M16 17H8"/><polyline points="10 9 9 9 8 9"/></svg>',
  "model-download": '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
};

const ICON_SETTINGS = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-1.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h1.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v1.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-1.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

const SUN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const MOON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

export function initApp(root) {
  applyTheme(getTheme());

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
    toolRegistry.set("model-download", {
      initialized: false,
      init: (panel, modals) => renderModelDownload(panel, modals),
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

    const modals = { showConfirm, showAlert };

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
  const { showConfirm, showAlert } = modals;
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
  let cfg = null;
  let interfaces = [];
  let proxyCfg = null;
  let proxyState = null;
  try {
    const [netCfg, ifs, pxCfg, pxState] = await Promise.all([
      invoke("load_network_config"),
      invoke("list_network_interfaces").catch(() => []),
      invoke("load_proxy_config").catch(() => ({ default_profile: "", profiles: [] })),
      invoke("get_current_proxy_state").catch(() => null),
    ]);
    cfg = netCfg;
    interfaces = ifs;
    proxyCfg = pxCfg;
    proxyState = pxState;
  } catch (e) {
    container.innerHTML = `
      <h1>网络</h1>
      <p class="error">${escapeHtml(String(e))}</p>
      <p class="empty">请确保 <code>~/.lml-tool/network.toml</code> 格式正确（参见配置规范）</p>
    `;
    return;
  }
  const profiles = cfg?.profiles || [];
  const proxyProfiles = proxyCfg?.profiles || [];
  const ifaceOptions =
    interfaces.length > 0
      ? `<option value="">请选择网卡</option>` + interfaces.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join("")
      : `<option value="">无可用网卡</option>`;

  const proxyStateHtml =
    proxyState == null
      ? `<p class="nav-hint">当前系统代理状态不可用（仅 Windows 可读取）。</p>`
      : proxyState.enabled
        ? `<p class="proxy-state proxy-state-on">当前代理：<strong>${escapeHtml(proxyState.server)}</strong>${proxyState.proxy_override ? `，排除：${escapeHtml(proxyState.proxy_override)}` : ""}</p>`
        : `<p class="proxy-state proxy-state-off">当前未启用本地代理。</p>`;

  container.innerHTML = `
    <h1>网络</h1>
    <div class="net-tabs" role="tablist" aria-label="网络与代理">
      <button type="button" class="net-tab active" role="tab" aria-selected="true" data-net-tab="ip">网络 IP</button>
      <button type="button" class="net-tab" role="tab" aria-selected="false" data-net-tab="proxy">本地代理</button>
    </div>
    <div id="net-tab-ip" class="net-tab-panel" role="tabpanel">
      <div class="toolbar net-toolbar">
        <label class="net-iface-label">选择网卡：</label>
        <select id="net-interface-select">${ifaceOptions}</select>
        <span id="net-admin-status" class="net-admin-status" title="当前进程是否以管理员/root 运行">权限：检测中…</span>
      </div>
      <p class="nav-hint">应用 profile 时将使用上方所选网卡。点击「应用」会请求管理员权限（若当前非管理员）。</p>
      <div id="net-profiles"></div>
    </div>
    <div id="net-tab-proxy" class="net-tab-panel net-tab-panel-hidden" role="tabpanel">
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
      <div class="proxy-actions">
        <button type="button" class="btn btn-outline" id="net-proxy-disable">关闭代理</button>
      </div>
      <p class="nav-hint">应用下方某一配置将启用对应代理；配置来自 <code>~/.lml-tool/proxy.toml</code>，可在设置中编辑。</p>
      <div id="net-proxy-profiles"></div>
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
  const btnDisableProxy = container.querySelector("#net-proxy-disable");
  const proxyStateWrap = container.querySelector("#net-proxy-state-wrap");
  const btnProxyRefresh = container.querySelector("#net-proxy-refresh");

  function updateProxyStateDisplay(state) {
    if (!proxyStateWrap) return;
    if (state == null) {
      proxyStateWrap.innerHTML = `<p class="proxy-state nav-hint">当前系统代理状态不可用（仅 Windows 可读取）。</p>`;
      return;
    }
    if (state.enabled) {
      proxyStateWrap.innerHTML = `<p class="proxy-state proxy-state-on">当前代理：<strong>${escapeHtml(state.server)}</strong>${state.proxy_override ? `，排除：${escapeHtml(state.proxy_override)}` : ""}</p>`;
    } else {
      proxyStateWrap.innerHTML = `<p class="proxy-state proxy-state-off">当前未启用本地代理。</p>`;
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

  function switchNetTab(tab) {
    const isIp = tab === "ip";
    tabIp.classList.toggle("active", isIp);
    tabProxy.classList.toggle("active", !isIp);
    tabIp.setAttribute("aria-selected", isIp ? "true" : "false");
    tabProxy.setAttribute("aria-selected", !isIp ? "true" : "false");
    panelIp.classList.toggle("net-tab-panel-hidden", !isIp);
    panelProxy.classList.toggle("net-tab-panel-hidden", isIp);
  }
  tabIp.addEventListener("click", () => switchNetTab("ip"));
  tabProxy.addEventListener("click", () => switchNetTab("proxy"));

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

  if (profiles.length === 0) {
    wrap.innerHTML = `<p class="empty">未配置 profile。在 设置 → 网络 中用默认模板创建 <code>network.toml</code>。</p>`;
  } else {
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
        const iface = (ifaceSelect.value || "").trim();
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

  btnDisableProxy.addEventListener("click", async () => {
    const origText = btnDisableProxy.textContent;
    btnDisableProxy.disabled = true;
    btnDisableProxy.textContent = "关闭中…";
    try {
      const msg = await invoke("disable_proxy");
      showAlert("已关闭代理", msg);
      await refreshProxyState();
    } catch (err) {
      showAlert("关闭代理失败", String(err));
    } finally {
      btnDisableProxy.disabled = false;
      btnDisableProxy.textContent = origText;
    }
  });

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

async function renderModelDownload(container, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;

  let modelConfig = {
    default_save_path: "",
    huggingface_token: "",
    use_hf_mirror: false,
  };
  try {
    modelConfig = await invoke("load_model_download_config");
  } catch (_) {}

  const getSavePath = () => modelConfig.default_save_path || "";

  container.innerHTML = `
    <header class="page-header page-header-immersive">
      <h1 class="model-download-title">模型下载</h1>
      <p class="model-download-desc">从 Hugging Face / 数据集 或 Ollama 注册表下载模型，支持 hf_transfer、xet 加速。保存路径可在设置中配置，此处可覆盖。</p>
    </header>
    <div class="net-tabs model-download-tabs" role="tablist" aria-label="下载来源">
      <button type="button" class="net-tab active" data-tab="hf" role="tab" aria-selected="true">Hugging Face</button>
      <button type="button" class="net-tab" data-tab="ollama" role="tab" aria-selected="false">Ollama</button>
    </div>
    <div id="model-download-panels" class="model-download-panels">
      <section id="panel-hf" class="model-download-panel net-tab-panel" role="tabpanel" aria-hidden="false">
        <label class="model-download-label">模型 / 数据集 ID 或链接</label>
        <input type="text" id="hf-repo-input" class="model-download-input" placeholder="例如：username/repo-name 或 https://huggingface.co/username/repo" />
        <label class="model-download-label">保存路径（留空使用设置中的默认路径）</label>
        <div class="model-download-path-row">
          <input type="text" id="hf-path-input" class="model-download-input model-download-path-input" placeholder="${escapeHtml(getSavePath()) || "选择或输入保存目录"}" value="${escapeHtml(getSavePath())}" />
          <button type="button" class="btn" id="hf-pick-dir">选择目录</button>
        </div>
        <p class="model-download-hint">需认证的模型将使用设置中的 Hugging Face Token。支持断点续传，可暂停后继续。</p>
        <div id="hf-progress-wrap" class="model-download-progress-wrap" hidden>
          <div class="model-download-progress-bar-wrap">
            <div id="hf-progress-bar" class="model-download-progress-bar" role="progressbar" aria-valuenow="0" aria-valuemin="0" aria-valuemax="100" style="width: 0%"></div>
          </div>
          <p id="hf-progress-text" class="model-download-progress-text">0 / 0</p>
        </div>
        <div id="hf-log-wrap" class="model-download-log-wrap" hidden>
          <pre id="hf-log-content" class="model-download-log-content"></pre>
        </div>
        <div class="model-download-actions">
          <button type="button" class="btn btn-primary" id="hf-download-btn">下载</button>
          <button type="button" class="btn" id="hf-pause-btn" hidden>暂停</button>
        </div>
      </section>
      <section id="panel-ollama" class="model-download-panel net-tab-panel net-tab-panel-hidden" role="tabpanel" aria-hidden="true">
        <label class="model-download-label">模型名（可带 tag）</label>
        <input type="text" id="ollama-model-input" class="model-download-input" placeholder="例如：llama2 或 llama2:13b" />
        <label class="model-download-label">保存路径（留空使用设置中的默认路径）</label>
        <div class="model-download-path-row">
          <input type="text" id="ollama-path-input" class="model-download-input model-download-path-input" placeholder="${escapeHtml(getSavePath()) || "选择或输入保存目录"}" value="${escapeHtml(getSavePath())}" />
          <button type="button" class="btn" id="ollama-pick-dir">选择目录</button>
        </div>
        <p class="model-download-hint">直接从 Ollama 注册表拉取模型包，无需本地安装 Ollama。</p>
        <button type="button" class="btn btn-primary" id="ollama-download-btn">下载</button>
      </section>
    </div>
    <div id="model-download-log" class="model-download-log" aria-live="polite"></div>
  `;

  const tabs = container.querySelectorAll(".model-download-tabs .net-tab");
  const panels = container.querySelectorAll(".model-download-panel");
  const logEl = container.querySelector("#model-download-log");

  function setLog(msg, isError = false) {
    if (!logEl) return;
    logEl.textContent = msg;
    logEl.className = "model-download-log" + (isError ? " model-download-log-error" : "");
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const t = tab.dataset.tab;
      tabs.forEach((tb) => {
        const isActive = tb.dataset.tab === t;
        tb.classList.toggle("active", isActive);
        tb.setAttribute("aria-selected", isActive ? "true" : "false");
      });
      panels.forEach((p) => {
        const id = p.id;
        const visible = (id === "panel-hf" && t === "hf") || (id === "panel-ollama" && t === "ollama");
        p.classList.toggle("net-tab-panel-hidden", !visible);
        p.classList.toggle("active", visible);
        p.setAttribute("aria-hidden", !visible);
      });
    });
  });

  async function pickDir(currentInputId) {
    if (!isTauriRuntime()) {
      showAlert("无法选择目录", "当前不在桌面端环境，请手动输入路径。");
      return;
    }
    try {
      const dir = await openDialog({ multiple: false, directory: true });
      if (dir && container.querySelector(`#${currentInputId}`)) {
        container.querySelector(`#${currentInputId}`).value = dir;
      }
    } catch (e) {
      showAlert("选择目录失败", String(e));
    }
  }

  container.querySelector("#hf-pick-dir")?.addEventListener("click", () => pickDir("hf-path-input"));
  container.querySelector("#ollama-pick-dir")?.addEventListener("click", () => pickDir("ollama-path-input"));

  const PAUSED_MSG = "__PAUSED__";
  function formatBytes(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + " GB";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + " MB";
    if (n >= 1e3) return (n / 1e3).toFixed(2) + " KB";
    return n + " B";
  }

  let unlistenHfProgress = null;
  async function runHfDownload() {
    const repoInput = container.querySelector("#hf-repo-input");
    const pathInput = container.querySelector("#hf-path-input");
    const repo = (repoInput?.value || "").trim();
    const localDir = (pathInput?.value || "").trim() || modelConfig.default_save_path || "";
    if (!repo) {
      showAlert("请输入模型/数据集 ID 或链接", "例如：username/repo-name");
      return;
    }
    if (!localDir) {
      showAlert("请选择或输入保存路径", "可在设置中配置默认保存路径，或在此处点击「选择目录」。");
      return;
    }
    const token = modelConfig.huggingface_token || undefined;
    const progressWrap = container.querySelector("#hf-progress-wrap");
    const progressBar = container.querySelector("#hf-progress-bar");
    const progressText = container.querySelector("#hf-progress-text");
    const logWrap = container.querySelector("#hf-log-wrap");
    const logContent = container.querySelector("#hf-log-content");
    const btn = container.querySelector("#hf-download-btn");
    const pauseBtn = container.querySelector("#hf-pause-btn");

    progressWrap?.removeAttribute("hidden");
    logWrap?.removeAttribute("hidden");
    if (logContent) logContent.textContent = "";
    if (progressBar) {
      progressBar.style.width = "0%";
      progressBar.setAttribute("aria-valuenow", 0);
    }
    if (progressText) progressText.textContent = "0 / 0";
    btn.disabled = true;
    if (pauseBtn) {
      pauseBtn.hidden = false;
      pauseBtn.disabled = false;
    }
    setLog("正在获取文件列表…");

    if (unlistenHfProgress) {
      unlistenHfProgress();
      unlistenHfProgress = null;
    }
    unlistenHfProgress = await listen("hf-download-progress", (ev) => {
      const p = ev.payload || {};
      const totalSize = p.total_size || 1;
      const totalDone = p.total_done || 0;
      const pct = totalSize > 0 ? Math.round((100 * totalDone) / totalSize) : 0;
      if (progressBar) {
        progressBar.style.width = pct + "%";
        progressBar.setAttribute("aria-valuenow", pct);
      }
      if (progressText) progressText.textContent = formatBytes(totalDone) + " / " + formatBytes(totalSize) + " (" + pct + "%)";
      if (logContent && p.log) {
        logContent.textContent += (logContent.textContent ? "\n" : "") + p.log;
        logContent.scrollTop = logContent.scrollHeight;
      }
    });

    try {
      const result = await invoke("download_hf_repo", {
        repoId: repo,
        localDir,
        token: token || null,
        useHfMirror: modelConfig.use_hf_mirror ?? false,
      });
      setLog("下载完成：" + result);
      if (progressBar) {
        progressBar.style.width = "100%";
        progressBar.setAttribute("aria-valuenow", 100);
      }
    } catch (e) {
      const msg = String(e);
      if (msg === PAUSED_MSG) {
        setLog("已暂停，可点击「继续」从断点续传");
      } else {
        setLog(msg, true);
        showAlert("下载失败", msg);
      }
    } finally {
      btn.disabled = false;
      if (pauseBtn) pauseBtn.hidden = true;
      if (unlistenHfProgress) {
        unlistenHfProgress();
        unlistenHfProgress = null;
      }
    }
  }

  container.querySelector("#hf-download-btn")?.addEventListener("click", runHfDownload);
  container.querySelector("#hf-pause-btn")?.addEventListener("click", () => {
    invoke("request_hf_download_cancel").catch(() => {});
  });

  container.querySelector("#ollama-download-btn")?.addEventListener("click", async () => {
    const modelInput = container.querySelector("#ollama-model-input");
    const pathInput = container.querySelector("#ollama-path-input");
    const modelRef = (modelInput?.value || "").trim();
    const localDir = (pathInput?.value || "").trim() || modelConfig.default_save_path || "";
    if (!modelRef) {
      showAlert("请输入模型名", "例如：llama2 或 codellama:34b");
      return;
    }
    if (!localDir) {
      showAlert("请选择或输入保存路径", "可在设置中配置默认保存路径，或在此处点击「选择目录」。");
      return;
    }
    const btn = container.querySelector("#ollama-download-btn");
    btn.disabled = true;
    setLog("正在下载…");
    try {
      const result = await invoke("download_ollama_model", { modelRef, localDir });
      setLog("下载完成：" + result);
    } catch (e) {
      setLog(String(e), true);
      showAlert("下载失败", String(e));
    }
    btn.disabled = false;
  });
}

async function renderModelDownloadSettings(container) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;
  let cfg = {
    default_save_path: "",
    huggingface_token: "",
    use_hf_mirror: false,
  };
  try {
    cfg = await invoke("load_model_download_config");
  } catch (_) {}

  container.innerHTML = `
    <header class="settings-page-head">
      <h1 class="settings-page-title">模型下载</h1>
      <p class="settings-hint">配置模型/数据集的默认保存路径与 Hugging Face Token（下载需认证的模型时使用）。可选择使用 hf-mirror.com 镜像源。</p>
    </header>
    <div class="net-tabs settings-section-tabs" role="tablist" aria-label="模型下载">
      <button type="button" class="net-tab active" role="tab" aria-selected="true" data-model-tab="path">保存路径与 Token</button>
    </div>
    <div class="net-tab-panel settings-section-panel" role="tabpanel">
    <div class="settings-form model-download-settings-form">
      <div class="settings-form-row">
        <label class="settings-form-label">默认保存路径</label>
        <div class="settings-form-path-row">
          <input type="text" id="model-default-path" class="settings-form-input" value="${escapeHtml(cfg.default_save_path)}" placeholder="选择或输入默认保存目录" />
          <button type="button" class="btn" id="model-pick-dir">选择目录</button>
        </div>
      </div>
      <div class="settings-form-row">
        <label class="settings-form-label">Hugging Face Token</label>
        <input type="password" id="model-hf-token" class="settings-form-input" value="${escapeHtml(cfg.huggingface_token)}" placeholder="hf_xxx（可选，私有模型需填）" autocomplete="off" />
      </div>
      <div class="settings-form-row settings-form-checks">
        <label class="model-download-check"><input type="checkbox" id="model-use-hf-mirror" ${cfg.use_hf_mirror ? "checked" : ""} /> 使用 HF 镜像（hf-mirror.com）下载</label>
      </div>
      <div class="settings-form-row">
        <button type="button" class="btn btn-primary" id="model-save-config">保存</button>
        <span id="model-save-status" class="settings-save-status"></span>
      </div>
    </div>
    </div>
  `;

  const statusEl = container.querySelector("#model-save-status");
  container.querySelector("#model-pick-dir")?.addEventListener("click", async () => {
    if (!isTauriRuntime()) return;
    try {
      const dir = await openDialog({ multiple: false, directory: true });
      if (dir && container.querySelector("#model-default-path")) {
        container.querySelector("#model-default-path").value = dir;
      }
    } catch (_) {}
  });

  container.querySelector("#model-save-config")?.addEventListener("click", async () => {
    const default_save_path = (container.querySelector("#model-default-path")?.value || "").trim();
    const huggingface_token = (container.querySelector("#model-hf-token")?.value || "").trim();
    const use_hf_mirror = container.querySelector("#model-use-hf-mirror")?.checked ?? false;
    const btn = container.querySelector("#model-save-config");
    btn.disabled = true;
    if (statusEl) statusEl.textContent = "";
    try {
      await invoke("save_model_download_config", {
        cfg: {
          default_save_path,
          huggingface_token,
          use_hf_mirror,
        },
      });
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
  const MODEL_DOWNLOAD_SECTION_ID = "model-download";

  container.innerHTML = `
    <div class="settings-view">
      <aside class="settings-sidebar">
        <h2 class="settings-sidebar-title">设置</h2>
        <nav class="settings-nav">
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
            <button type="button" class="settings-nav-group-title" data-settings-group-toggle="model" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              模型下载
            </button>
            <div class="settings-nav-group-children" data-settings-group-children="model">
              <button type="button" class="settings-nav-btn" data-section="${MODEL_DOWNLOAD_SECTION_ID}">保存路径与 Token</button>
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
    if (sectionId === FEATURE_TOGGLE_SECTION_ID) {
      renderFeatureToggle(contentEl, enabledToolIds, onChangeEnabledTools);
      return;
    }
    if (sectionId === MODEL_DOWNLOAD_SECTION_ID) {
      renderModelDownloadSettings(contentEl);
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

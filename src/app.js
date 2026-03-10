/**
 * lml-tool 桌面端：多工具布局（EC2、网络、网页导航），深浅色主题。
 */
import { invoke } from "@tauri-apps/api/core";
import {
  createRawEditor,
  parseTomlSafe,
  stringifyToml,
  renderFormEditor,
  RAW_MODE,
  EDITOR_MODE,
} from "./config-editor.js";

const THEME_KEY = "lml-tool-theme";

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
];

const NAV_ICONS = {
  home: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  ec2: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6v.01M6 18v.01"/></svg>',
  net: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  nav: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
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

  TOOLS.forEach((t) => {
    const btn = document.createElement("button");
    btn.innerHTML = (NAV_ICONS[t.id] || "") + `<span class="sidebar-nav-label">${t.label}</span>`;
    btn.dataset.tool = t.id;
    btn.title = t.label;
    btn.setAttribute("aria-label", t.label);
    if (t.disabled) btn.disabled = true;
    btn.addEventListener("click", () => switchTool(t.id));
    navEl.appendChild(btn);
  });

  let currentTool = "home";
  let settingsOpen = false;
  updateNavActive();

  btnSettings.addEventListener("click", () => {
    settingsOpen = true;
    root.querySelector("#nav")?.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
    btnSettings.classList.add("active");
    renderSettings(mainEl);
  });

  function switchTool(id) {
    settingsOpen = false;
    btnSettings?.classList.remove("active");
    currentTool = id;
    updateNavActive();
    const modals = { showConfirm, showAlert };
    if (id === "home") renderHome(mainEl, (toolId) => switchTool(toolId));
    else if (id === "ec2") renderEc2(mainEl, modals);
    else if (id === "nav") renderNav(mainEl);
    else if (id === "net") renderNet(mainEl, modals);
    else mainEl.innerHTML = `<p class="empty">${id} 功能待实现</p>`;
  }

  function updateNavActive() {
    if (settingsOpen) return;
    navEl.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b.dataset.tool === currentTool);
    });
  }

  const modals = { showConfirm, showAlert };
  renderHome(mainEl, (toolId) => switchTool(toolId));
}

function renderHome(container, onOpenTool) {
  const toolList = TOOLS.filter((t) => t.id !== "home");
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
  try {
    [cfg, interfaces] = await Promise.all([
      invoke("load_network_config"),
      invoke("list_network_interfaces").catch(() => []),
    ]);
  } catch (e) {
    container.innerHTML = `
      <h1>网络</h1>
      <p class="error">${escapeHtml(String(e))}</p>
      <p class="empty">请确保 <code>~/.lml-tool/network.toml</code> 格式正确（参见配置规范）</p>
    `;
    return;
  }
  const profiles = cfg?.profiles || [];
  const ifaceOptions =
    interfaces.length > 0
      ? `<option value="">请选择网卡</option>` + interfaces.map((i) => `<option value="${escapeHtml(i)}">${escapeHtml(i)}</option>`).join("")
      : `<option value="">无可用网卡</option>`;
  container.innerHTML = `
    <h1>网络</h1>
    <div class="toolbar net-toolbar">
      <label class="net-iface-label">选择网卡：</label>
      <select id="net-interface-select">${ifaceOptions}</select>
      <span id="net-admin-status" class="net-admin-status" title="当前进程是否以管理员/root 运行">权限：检测中…</span>
    </div>
    <p class="nav-hint">应用 profile 时将使用上方所选网卡。点击「应用」会请求管理员权限（若当前非管理员）。</p>
    <div id="net-profiles"></div>
  `;
  const wrap = container.querySelector("#net-profiles");
  const ifaceSelect = container.querySelector("#net-interface-select");
  const adminStatusEl = container.querySelector("#net-admin-status");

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
    return;
  }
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

function renderSettings(container) {
  const FEATURES = [
    { id: "ec2", label: "EC2", file: "ec2.toml", defaultSampleId: "ec2-minimal" },
    { id: "nav", label: "网页导航", file: "nav.toml", defaultSampleId: "nav-links" },
    { id: "network", label: "网络", file: "network.toml", defaultSampleId: "network-full" },
  ];

  container.innerHTML = `
    <div class="settings-view">
      <aside class="settings-sidebar">
        <h2 class="settings-sidebar-title">设置</h2>
        <nav class="settings-nav">
          <div class="settings-nav-group settings-nav-group-expandable">
            <button type="button" class="settings-nav-group-title" id="settings-config-toggle" aria-expanded="true">
              <span class="settings-nav-group-icon">▼</span>
              配置文件管理
            </button>
            <div class="settings-nav-group-children" id="settings-config-children">
              ${FEATURES.map((f) => `<button type="button" class="settings-nav-btn" data-section="${f.id}">${f.label}</button>`).join("")}
            </div>
          </div>
        </nav>
      </aside>
      <section class="settings-content" id="settings-content"></section>
    </div>
  `;
  const contentEl = container.querySelector("#settings-content");
  const navBtns = container.querySelectorAll(".settings-nav-btn");
  const configToggle = container.querySelector("#settings-config-toggle");
  const configChildren = container.querySelector("#settings-config-children");

  configToggle.addEventListener("click", () => {
    const expanded = configToggle.getAttribute("aria-expanded") !== "true";
    configToggle.setAttribute("aria-expanded", expanded);
    configChildren.classList.toggle("settings-nav-group-collapsed", !expanded);
    configToggle.querySelector(".settings-nav-group-icon").textContent = expanded ? "▼" : "▶";
  });

  function showSection(sectionId) {
    navBtns.forEach((b) => b.classList.toggle("active", b.dataset.section === sectionId));
    const feature = FEATURES.find((f) => f.id === sectionId);
    if (feature) renderConfigByFeature(contentEl, feature);
  }

  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => showSection(btn.dataset.section));
  });

  showSection(FEATURES[0].id);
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
      <div class="config-mode-toggle" role="tablist">
        <button type="button" class="btn config-mode-btn active" data-mode="raw" role="tab" aria-selected="true">Raw</button>
        <button type="button" class="btn config-mode-btn btn-link" data-mode="editor" role="tab" aria-selected="false">Editor</button>
      </div>
      <button type="button" class="btn" id="config-use-default">用默认模板创建</button>
      <button type="button" class="btn btn-link" id="config-reset" title="重置为上次加载的版本">重置</button>
    </div>
    <div id="config-raw-panel" class="config-panel config-panel-raw" role="tabpanel"></div>
    <div id="config-editor-panel" class="config-panel config-panel-editor" role="tabpanel" hidden></div>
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
  const modeBtns = container.querySelectorAll(".config-mode-btn");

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
      b.classList.toggle("btn-link", !isActive);
      b.setAttribute("aria-selected", isActive);
    });

    if (mode === RAW_MODE) {
      const content = prevMode === EDITOR_MODE && formGetValue ? stringifyToml(formGetValue()) : getContentFromCurrentMode();
      setRawContent(content);
      rawPanel.hidden = false;
      editorPanel.hidden = true;
    } else {
      const rawContent = rawEditorInstance ? rawEditorInstance.getValue() : "";
      const data = parseTomlSafe(rawContent);
      editorPanel.hidden = false;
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
    btn.addEventListener("click", () => switchMode(btn.dataset.mode));
  });

  function loadContent() {
    invoke("read_config_file", { name: file })
      .then((content) => {
        lastLoadedContent = content ?? "";
        statusEl.textContent = "";
        setRawContent(lastLoadedContent);
        rawPanel.hidden = false;
        editorPanel.hidden = true;
        currentMode = RAW_MODE;
        modeBtns.forEach((b) => {
          const isRaw = b.dataset.mode === RAW_MODE;
          b.classList.toggle("active", isRaw);
          b.classList.toggle("btn-link", !isRaw);
          b.setAttribute("aria-selected", isRaw);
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

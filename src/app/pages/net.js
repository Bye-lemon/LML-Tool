import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, renderToolPageHead } from "../meta.js";

export async function renderNet(container, modals = {}) {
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
      ${renderToolPageHead({ kicker: "Network", title: "网络", lead: "切换本地代理 profile，或为网卡应用 DHCP / 固定 IP。" })}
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
    ${renderToolPageHead({
      kicker: "Network",
      title: "网络",
      lead: "切换本地代理 profile，或为网卡应用 DHCP / 固定 IP 配置。",
    })}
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
      <p class="nav-hint">应用下方某一配置将启用对应代理；配置来自 <code>~/.lml-tool/config.toml</code> 的 [proxy] 段，可在设置中编辑。</p>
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
          wrap.innerHTML = `<p class="empty">未配置 profile。在 设置 → 配置文件管理 → 网络 中用默认模板写入 <code>config.toml</code> 的 [network] 段。</p>`;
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
    proxyWrap.innerHTML = `<p class="empty">未配置代理 profile。在 设置 → 配置文件管理 → 代理 中用默认模板写入 <code>config.toml</code> 的 [proxy] 段。</p>`;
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

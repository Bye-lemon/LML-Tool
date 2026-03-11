/**
 * 配置编辑器：Raw（TOML 高亮）与 Editor（表单）两种模式。
 * 依赖：codemirror、@iarna/toml
 */
import CodeMirror from "codemirror";
import "codemirror/mode/toml/toml";
import "codemirror/lib/codemirror.css";
import "codemirror/theme/dracula.css";
import * as TOML from "@iarna/toml";

const RAW_MODE = "raw";
const EDITOR_MODE = "editor";

/** 创建 Raw 编辑器（CodeMirror + TOML 高亮） */
export function createRawEditor(container, options = {}) {
  const wrap = document.createElement("div");
  wrap.className = "config-raw-wrap";
  container.appendChild(wrap);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const editor = CodeMirror(wrap, {
    mode: "text/x-toml",
    lineNumbers: true,
    lineWrapping: true,
    indentUnit: 2,
    tabSize: 2,
    theme: isDark ? "dracula" : "default",
    value: options.initialValue || "",
    ...options.cmOptions,
  });

  return {
    getValue: () => editor.getValue(),
    setValue: (v) => editor.setValue(v || ""),
    focus: () => editor.focus(),
    setTheme: (theme) => {
      editor.setOption("theme", theme === "dark" ? "dracula" : "default");
    },
    destroy: () => {
      editor.toTextArea?.();
      wrap.remove();
    },
  };
}

/** 从 TOML 字符串解析为 JS 对象，失败返回 null */
export function parseTomlSafe(str) {
  if (!str || !str.trim()) return {};
  try {
    return TOML.parse(str);
  } catch {
    return null;
  }
}

/** 将 JS 对象序列化为 TOML 字符串 */
export function stringifyToml(obj) {
  try {
    return TOML.stringify(obj);
  } catch (e) {
    throw new Error("序列化 TOML 失败: " + String(e));
  }
}

/** 转义 HTML */
function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

const EYE_OFF_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
const EYE_ON_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;

/** 构建 EC2 表单：tenants[tenantId].aws + tenants[tenantId].machines */
export function renderEc2Form(container, data) {
  const raw = data?.tenants || {};
  const tenantIds = Object.keys(raw);
  if (tenantIds.length === 0) tenantIds.push("default");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">租户与实例</h3>
      <p class="config-form-hint">每个租户对应一套 AWS 凭证与一批机器。</p>
      <div id="config-ec2-tenants"></div>
      <button type="button" class="btn btn-link" id="config-ec2-add-tenant">+ 添加租户</button>
    </div>
  `;
  const tenantsEl = container.querySelector("#config-ec2-tenants");
  const addBtn = container.querySelector("#config-ec2-add-tenant");

  function addTenantBlock(tenantId, tenantData = {}) {
    const aws = tenantData.aws || {};
    const machines = tenantData.machines || {};
    const machineEntries = Object.entries(machines).map(([k, v]) => ({ key: k, id: v?.id ?? "", alias: v?.alias ?? "" }));
    if (machineEntries.length === 0) machineEntries.push({ key: "", id: "", alias: "" });

    const block = document.createElement("div");
    block.className = "config-form-block config-ec2-tenant";
    block.dataset.tenantId = tenantId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-tenant-id" value="${esc(tenantId)}" placeholder="租户 ID" data-original="${esc(tenantId)}" />
        <button type="button" class="btn btn-link config-remove-tenant" title="删除租户">删除</button>
      </div>
      <div class="config-form-sub">
        <label>AWS 凭证</label>
        <input type="text" class="config-input" name="alias" placeholder="显示名" value="${esc(aws.alias)}" />
        <input type="text" class="config-input" name="region" placeholder="region (如 us-east-1)" value="${esc(aws.region)}" />
        <input type="text" class="config-input" name="access_key_id" placeholder="access_key_id" value="${esc(aws.access_key_id)}" />
        <div class="config-secret-wrap">
          <input type="password" class="config-input" name="secret_access_key" placeholder="secret_access_key" value="${esc(aws.secret_access_key)}" autocomplete="off" />
          <span class="config-secret-actions">
            <button type="button" class="config-secret-toggle" title="显示/隐藏" aria-label="显示密钥">${EYE_OFF_ICON}</button>
          </span>
        </div>
        <div class="config-secret-wrap">
          <input type="password" class="config-input" name="session_token" placeholder="session_token (可选)" value="${esc(aws.session_token)}" autocomplete="off" />
          <span class="config-secret-actions">
            <button type="button" class="config-secret-toggle" title="显示/隐藏" aria-label="显示令牌">${EYE_OFF_ICON}</button>
          </span>
        </div>
      </div>
      <div class="config-form-sub">
        <label>机器列表</label>
        <div class="config-ec2-machines" data-tenant-id="${esc(tenantId)}"></div>
        <button type="button" class="btn btn-link config-ec2-add-machine">+ 添加机器</button>
      </div>
    `;
    const machinesWrap = block.querySelector(".config-ec2-machines");
    machineEntries.forEach((m) => {
      const row = document.createElement("div");
      row.className = "config-form-row config-ec2-machine-row";
      row.innerHTML = `
        <input type="text" class="config-input config-machine-key" placeholder="标识" value="${esc(m.key)}" />
        <input type="text" class="config-input config-machine-id" placeholder="实例 ID" value="${esc(m.id)}" />
        <input type="text" class="config-input config-machine-alias" placeholder="别名" value="${esc(m.alias)}" />
        <button type="button" class="btn btn-link config-remove-machine">删除</button>
      `;
      machinesWrap.appendChild(row);
    });
    block.querySelector(".config-ec2-add-machine").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "config-form-row config-ec2-machine-row";
      row.innerHTML = `
        <input type="text" class="config-input config-machine-key" placeholder="标识" />
        <input type="text" class="config-input config-machine-id" placeholder="实例 ID" />
        <input type="text" class="config-input config-machine-alias" placeholder="别名" />
        <button type="button" class="btn btn-link config-remove-machine">删除</button>
      `;
      row.querySelector(".config-remove-machine").addEventListener("click", () => row.remove());
      machinesWrap.appendChild(row);
    });
    block.querySelectorAll(".config-remove-machine").forEach((btn) => {
      btn.addEventListener("click", () => btn.closest(".config-ec2-machine-row")?.remove());
    });
    block.querySelector(".config-remove-tenant").addEventListener("click", () => block.remove());

    block.querySelectorAll(".config-secret-wrap").forEach((wrap) => {
      const input = wrap.querySelector("input");
      const toggleBtn = wrap.querySelector(".config-secret-toggle");
      if (toggleBtn && input) {
        toggleBtn.addEventListener("click", () => {
          const isPass = input.type === "password";
          input.type = isPass ? "text" : "password";
          toggleBtn.innerHTML = isPass ? EYE_ON_ICON : EYE_OFF_ICON;
          toggleBtn.setAttribute("aria-label", isPass ? "隐藏" : "显示");
        });
      }
    });

    tenantsEl.appendChild(block);
  }

  tenantIds.forEach((tid) => addTenantBlock(tid, raw[tid]));
  addBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-ec2-tenant[data-tenant-id="tenant_${n}"]`)) n++;
    addTenantBlock(`tenant_${n}`, {});
  });

  return {
    getValue: () => {
      const tenants = {};
      container.querySelectorAll(".config-ec2-tenant").forEach((block) => {
        const tenantId = (block.querySelector(".config-tenant-id")?.value || "").trim() || "default";
        const alias = block.querySelector('input[name="alias"]')?.value ?? "";
        const region = block.querySelector('input[name="region"]')?.value ?? "us-east-1";
        const access_key_id = block.querySelector('input[name="access_key_id"]')?.value ?? "";
        const secret_access_key = block.querySelector('input[name="secret_access_key"]')?.value ?? "";
        const session_token = block.querySelector('input[name="session_token"]')?.value ?? "";
        const machines = {};
        block.querySelectorAll(".config-ec2-machine-row").forEach((row) => {
          const key = (row.querySelector(".config-machine-key")?.value ?? "").trim();
          const id = (row.querySelector(".config-machine-id")?.value ?? "").trim();
          const aliasM = (row.querySelector(".config-machine-alias")?.value ?? "").trim();
          if (key && id && aliasM) machines[key] = { id, alias: aliasM };
        });
        tenants[tenantId] = {
          aws: { alias: alias || undefined, region, access_key_id, secret_access_key, session_token: session_token || undefined },
          machines: Object.keys(machines).length ? machines : undefined,
        };
      });
      return { tenants };
    },
  };
}

/** 构建 Nav 表单：groups[].name + groups[].links[] */
export function renderNavForm(container, data) {
  const groups = Array.isArray(data?.groups) ? data.groups : [{ name: "", links: [{ label: "", url: "" }] }];

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">分组与链接</h3>
      <p class="config-form-hint">每个分组下可添加多条链接。</p>
      <div id="config-nav-groups"></div>
      <button type="button" class="btn btn-link" id="config-nav-add-group">+ 添加分组</button>
    </div>
  `;
  const groupsEl = container.querySelector("#config-nav-groups");
  const addGroupBtn = container.querySelector("#config-nav-add-group");

  function addGroup(group = { name: "", links: [{ label: "", url: "" }] }) {
    const links = Array.isArray(group.links) && group.links.length ? group.links : [{ label: "", url: "" }];
    const block = document.createElement("div");
    block.className = "config-form-block config-nav-group";
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-group-name" placeholder="分组名" value="${esc(group.name)}" />
        <button type="button" class="btn btn-link config-remove-group">删除分组</button>
      </div>
      <div class="config-nav-links"></div>
      <button type="button" class="btn btn-link config-nav-add-link">+ 添加链接</button>
    `;
    const linksWrap = block.querySelector(".config-nav-links");
    links.forEach((link) => {
      const row = document.createElement("div");
      row.className = "config-form-row config-nav-link-row";
      row.innerHTML = `
        <input type="text" class="config-input config-link-label" placeholder="显示名" value="${esc(link.label)}" />
        <input type="text" class="config-input config-link-url" placeholder="https://..." value="${esc(link.url)}" />
        <button type="button" class="btn btn-link config-remove-link">删除</button>
      `;
      row.querySelector(".config-remove-link").addEventListener("click", () => row.remove());
      linksWrap.appendChild(row);
    });
    block.querySelector(".config-nav-add-link").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "config-form-row config-nav-link-row";
      row.innerHTML = `
        <input type="text" class="config-input config-link-label" placeholder="显示名" />
        <input type="text" class="config-input config-link-url" placeholder="https://..." />
        <button type="button" class="btn btn-link config-remove-link">删除</button>
      `;
      row.querySelector(".config-remove-link").addEventListener("click", () => row.remove());
      linksWrap.appendChild(row);
    });
    block.querySelector(".config-remove-group").addEventListener("click", () => block.remove());
    groupsEl.appendChild(block);
  }

  groups.forEach((g) => addGroup(g));
  addGroupBtn.addEventListener("click", () => addGroup({ name: "", links: [{ label: "", url: "" }] }));

  return {
    getValue: () => {
      const groupsOut = [];
      container.querySelectorAll(".config-nav-group").forEach((block) => {
        const name = (block.querySelector(".config-group-name")?.value ?? "").trim();
        const links = [];
        block.querySelectorAll(".config-nav-link-row").forEach((row) => {
          const label = (row.querySelector(".config-link-label")?.value ?? "").trim();
          const url = (row.querySelector(".config-link-url")?.value ?? "").trim();
          if (url) links.push({ label: label || url, url });
        });
        if (name || links.length) groupsOut.push({ name: name || "未命名", links });
      });
      return { groups: groupsOut };
    },
  };
}

/** 构建 Network 表单：network.profiles（已去掉默认网卡配置） */
export function renderNetworkForm(container, data) {
  const net = data?.network || {};
  const profiles = net.profiles || {};
  const profileIds = Object.keys(profiles);
  if (profileIds.length === 0) profileIds.push("dhcp");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">配置剖面 (profiles)</h3>
      <p class="config-form-hint">每个 profile 可设为 dhcp 或 static；static 需填写 IP、掩码、网关。</p>
      <div id="config-network-profiles"></div>
      <button type="button" class="btn btn-link" id="config-network-add-profile">+ 添加剖面</button>
    </div>
  `;
  const profilesEl = container.querySelector("#config-network-profiles");
  const addProfileBtn = container.querySelector("#config-network-add-profile");

  function addProfileBlock(profileId, profile = {}) {
    const mode = profile.mode ?? "dhcp";
    const block = document.createElement("div");
    block.className = "config-form-block config-network-profile";
    block.dataset.profileId = profileId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-profile-id" placeholder="剖面 ID (如 dhcp)" value="${esc(profileId)}" data-original="${esc(profileId)}" />
        <button type="button" class="btn btn-link config-remove-profile">删除</button>
      </div>
      <div class="config-form-sub">
        <input type="text" class="config-input" name="name" placeholder="显示名称" value="${esc(profile.name)}" />
        <select class="config-input" name="mode">
          <option value="dhcp" ${mode === "dhcp" ? "selected" : ""}>DHCP</option>
          <option value="static" ${mode === "static" ? "selected" : ""}>静态 IP</option>
        </select>
      </div>
      <div class="config-form-sub config-network-static" style="${mode === "static" ? "" : "display:none"}">
        <input type="text" class="config-input" name="ip" placeholder="IP" value="${esc(profile.ip)}" />
        <input type="text" class="config-input" name="mask" placeholder="掩码" value="${esc(profile.mask)}" />
        <input type="text" class="config-input" name="gateway" placeholder="网关" value="${esc(profile.gateway)}" />
      </div>
      <div class="config-form-sub config-form-dns">
        <label>DNS</label>
        <select class="config-input config-dns-mode" name="dns_mode">
          <option value="auto" ${isDnsAuto(profile.dns) ? "selected" : ""}>自动 (auto)</option>
          <option value="manual" ${!isDnsAuto(profile.dns) ? "selected" : ""}>手动填写</option>
        </select>
        <div class="config-dns-manual" style="${isDnsAuto(profile.dns) ? "display:none" : ""}">
          <input type="text" class="config-input config-dns-item" name="dns1" placeholder="主 DNS" value="${esc(parseDnsList(profile.dns)[0] || "")}" />
          <input type="text" class="config-input config-dns-item" name="dns2" placeholder="备 DNS（可选）" value="${esc(parseDnsList(profile.dns)[1] || "")}" />
        </div>
      </div>
    `;
    block.querySelector('select[name="mode"]').addEventListener("change", (e) => {
      block.querySelector(".config-network-static").style.display = e.target.value === "static" ? "" : "none";
    });
    block.querySelector(".config-dns-mode").addEventListener("change", (e) => {
      block.querySelector(".config-dns-manual").style.display = e.target.value === "manual" ? "" : "none";
    });
    block.querySelector(".config-remove-profile").addEventListener("click", () => block.remove());
    profilesEl.appendChild(block);
  }

  function isDnsAuto(dns) {
    if (dns == null) return true;
    if (typeof dns === "string") return dns.toLowerCase() === "auto" || !dns.trim();
    if (Array.isArray(dns)) return dns.length === 0;
    return true;
  }

  function parseDnsList(dns) {
    if (dns == null) return [];
    if (typeof dns === "string") return dns.toLowerCase() === "auto" ? [] : dns.split(",").map((s) => s.trim()).filter(Boolean);
    if (Array.isArray(dns)) return dns.slice(0, 2);
    return [];
  }

  profileIds.forEach((pid) => addProfileBlock(pid, profiles[pid]));
  addProfileBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-network-profile[data-profile-id="profile_${n}"]`)) n++;
    addProfileBlock(`profile_${n}`, { name: "", mode: "dhcp", dns: "auto" });
  });

  return {
    getValue: () => {
      const profilesOut = {};
      container.querySelectorAll(".config-network-profile").forEach((block) => {
        const profileId = (block.querySelector(".config-profile-id")?.value ?? "").trim() || "unnamed";
        const name = (block.querySelector('input[name="name"]')?.value ?? "").trim();
        const mode = block.querySelector('select[name="mode"]')?.value ?? "dhcp";
        const dnsMode = block.querySelector(".config-dns-mode")?.value ?? "auto";
        const dns1 = (block.querySelector('input[name="dns1"]')?.value ?? "").trim();
        const dns2 = (block.querySelector('input[name="dns2"]')?.value ?? "").trim();
        const dns = dnsMode === "auto" ? "auto" : [dns1, dns2].filter(Boolean).slice(0, 2);
        const p = { name: name || profileId, mode };
        if (mode === "static") {
          p.ip = (block.querySelector('input[name="ip"]')?.value ?? "").trim();
          p.mask = (block.querySelector('input[name="mask"]')?.value ?? "").trim();
          p.gateway = (block.querySelector('input[name="gateway"]')?.value ?? "").trim();
        }
        p.dns = dns;
        profilesOut[profileId] = p;
      });
      return { network: { profiles: profilesOut } };
    },
  };
}

/** 构建 Proxy 表单：proxy.profiles（name, server, bypass, bypass_local） */
export function renderProxyForm(container, data) {
  const proxy = data?.proxy || {};
  const profiles = proxy.profiles || {};
  const profileIds = Object.keys(profiles);
  if (profileIds.length === 0) profileIds.push("clash");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">代理剖面 (profiles)</h3>
      <p class="config-form-hint">server 为 host:port；bypass 为分号分隔的排除地址；bypass_local 表示本地地址不走代理。</p>
      <div id="config-proxy-profiles"></div>
      <button type="button" class="btn btn-link" id="config-proxy-add-profile">+ 添加剖面</button>
    </div>
  `;
  const profilesEl = container.querySelector("#config-proxy-profiles");
  const addProfileBtn = container.querySelector("#config-proxy-add-profile");

  function addProfileBlock(profileId, profile = {}) {
    const block = document.createElement("div");
    block.className = "config-form-block config-proxy-profile";
    block.dataset.profileId = profileId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-profile-id" placeholder="剖面 ID (如 clash)" value="${esc(profileId)}" data-original="${esc(profileId)}" />
        <button type="button" class="btn btn-link config-remove-profile">删除</button>
      </div>
      <div class="config-form-sub">
        <input type="text" class="config-input" name="name" placeholder="显示名称" value="${esc(profile.name)}" />
        <input type="text" class="config-input" name="server" placeholder="server (host:port)" value="${esc(profile.server)}" />
        <input type="text" class="config-input" name="bypass" placeholder="bypass 排除列表，分号分隔" value="${esc(profile.bypass)}" />
        <label class="config-form-check-label config-toggle">
          <input type="checkbox" class="config-form-checkbox" name="bypass_local" ${profile.bypass_local ? "checked" : ""} />
          <span class="config-toggle-track" aria-hidden="true"></span>
          <span class="config-toggle-text">本地(Intranet)地址不走代理</span>
        </label>
      </div>
    `;
    block.querySelector(".config-remove-profile").addEventListener("click", () => block.remove());
    profilesEl.appendChild(block);
  }

  profileIds.forEach((pid) => addProfileBlock(pid, profiles[pid]));
  addProfileBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-proxy-profile[data-profile-id="profile_${n}"]`)) n++;
    addProfileBlock(`profile_${n}`, { name: "", server: "", bypass: "", bypass_local: true });
  });

  return {
    getValue: () => {
      const profilesOut = {};
      container.querySelectorAll(".config-proxy-profile").forEach((block) => {
        const profileId = (block.querySelector(".config-profile-id")?.value ?? "").trim() || "unnamed";
        const name = (block.querySelector('input[name="name"]')?.value ?? "").trim();
        const server = (block.querySelector('input[name="server"]')?.value ?? "").trim();
        const bypass = (block.querySelector('input[name="bypass"]')?.value ?? "").trim();
        const bypass_local = block.querySelector('input[name="bypass_local"]')?.checked ?? true;
        profilesOut[profileId] = { name: name || profileId, server, bypass, bypass_local };
      });
      return { proxy: { profiles: profilesOut } };
    },
  };
}

/** 根据 featureId 渲染表单并返回 getValue */
export function renderFormEditor(container, featureId, data) {
  container.innerHTML = "";
  if (featureId === "ec2") return renderEc2Form(container, data);
  if (featureId === "nav") return renderNavForm(container, data);
  if (featureId === "network") return renderNetworkForm(container, data);
  if (featureId === "proxy") return renderProxyForm(container, data);
  return { getValue: () => ({}) };
}

export { RAW_MODE, EDITOR_MODE };

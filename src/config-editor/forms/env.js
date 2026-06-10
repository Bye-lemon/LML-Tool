import { esc, EYE_OFF_ICON, EYE_ON_ICON } from "../shared.js";

function readStr(obj, key) {
  const v = obj?.[key];
  return v == null ? "" : String(v);
}

const ENV_MANAGER_FIELDS = [
  { id: "npm", label: "NPM" },
  { id: "pip", label: "PIP" },
  { id: "uv", label: "UV" },
  { id: "rustup", label: "Rustup" },
  { id: "openai", label: "OpenAI" },
];

function envFieldRow(fieldKey, envVarName, { type = "text", value = "", hint = "", autocomplete } = {}) {
  const hintHtml = hint ? `<span class="config-env-field-hint">${esc(hint)}</span>` : "";
  const auto = autocomplete != null ? ` autocomplete="${esc(autocomplete)}"` : "";
  return `
    <div class="config-env-field-row">
      <label class="config-env-field-label">${esc(fieldKey)}（${esc(envVarName)}）${hintHtml}</label>
      <input type="${esc(type)}" class="config-input" name="${esc(fieldKey)}" value="${esc(value)}"${auto} />
    </div>
  `;
}

function envManagerFieldsHtml(managerId, data = {}) {
  if (managerId === "npm") {
    return envFieldRow("registry", "NPM_CONFIG_REGISTRY", {
      type: "url",
      value: readStr(data, "registry"),
      hint: "留空=官方",
    });
  }
  if (managerId === "pip") {
    return (
      envFieldRow("index_url", "PIP_INDEX_URL", { type: "url", value: readStr(data, "index_url") }) +
      envFieldRow("trusted_host", "PIP_TRUSTED_HOST", {
        type: "text",
        value: readStr(data, "trusted_host"),
        hint: "可选",
      })
    );
  }
  if (managerId === "uv") {
    return envFieldRow("index_url", "UV_DEFAULT_INDEX / UV_INDEX_URL", {
      type: "url",
      value: readStr(data, "index_url"),
      hint: "留空=官方 PyPI",
    });
  }
  if (managerId === "rustup") {
    return (
      envFieldRow("dist_server", "RUSTUP_DIST_SERVER", { type: "url", value: readStr(data, "dist_server") }) +
      envFieldRow("update_root", "RUSTUP_UPDATE_ROOT", {
        type: "url",
        value: readStr(data, "update_root"),
        hint: "可选，默认可推导",
      })
    );
  }
  if (managerId === "openai") {
    return (
      envFieldRow("api_key", "OPENAI_API_KEY", {
        type: "password",
        value: readStr(data, "api_key"),
        autocomplete: "off",
      }) +
      envFieldRow("base_url", "OPENAI_BASE_URL / OPENAI_API_BASE", {
        type: "url",
        value: readStr(data, "base_url"),
      }) +
      envFieldRow("org_id", "OPENAI_ORG_ID", { type: "text", value: readStr(data, "org_id"), hint: "可选" })
    );
  }
  return "";
}

function collectEnvManagerValues(block, managerId) {
  if (!block) return {};
  const val = (name) => (block.querySelector(`[name="${name}"]`)?.value ?? "").trim();
  if (managerId === "npm") return { registry: val("registry") };
  if (managerId === "pip") return { index_url: val("index_url"), trusted_host: val("trusted_host") };
  if (managerId === "uv") return { index_url: val("index_url") };
  if (managerId === "rustup") return { dist_server: val("dist_server"), update_root: val("update_root") };
  if (managerId === "openai") return { api_key: val("api_key"), base_url: val("base_url"), org_id: val("org_id") };
  return {};
}

/** 构建 env.toml 表单：一级类别 → 二级 profile */
export function renderEnvForm(container, data) {
  const envRoot = data?.env || {};

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">环境变量 Profile</h3>
      <p class="config-form-hint">按类别维护 profile，应用时写入 Windows 用户环境变量。留空字段表示清除对应 env。</p>
      <div class="config-mirror-editor-tabs net-tabs" role="tablist" aria-label="环境变量类别">
        ${ENV_MANAGER_FIELDS.map(
          (m, i) =>
            `<button type="button" class="net-tab${i === 0 ? " active" : ""}" role="tab" data-mirror-editor-tab="${m.id}" aria-selected="${i === 0 ? "true" : "false"}">${esc(m.label)}</button>`
        ).join("")}
      </div>
      <div id="config-mirror-editor-panels"></div>
    </div>
  `;

  const panelsEl = container.querySelector("#config-mirror-editor-panels");
  let activeEditorTab = ENV_MANAGER_FIELDS[0].id;

  function getManagerData(managerId) {
    const section = envRoot[managerId] || {};
    const profiles = section.profiles || {};
    return { active: section.active || "", profiles };
  }

  function profileIdOptions(managerId, selected, profilesEl) {
    const ids = [];
    profilesEl.querySelectorAll(".config-mirror-profile").forEach((block) => {
      const id = (block.querySelector(".config-profile-id")?.value ?? "").trim();
      if (id) ids.push(id);
    });
    if (ids.length === 0) ids.push("official");
    return ids
      .map((id) => `<option value="${esc(id)}" ${id === selected ? "selected" : ""}>${esc(id)}</option>`)
      .join("");
  }

  function addProfileBlock(profilesEl, managerId, profileId, profile = {}) {
    const block = document.createElement("div");
    block.className = "config-form-block config-mirror-profile";
    block.dataset.profileId = profileId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-profile-id" placeholder="Profile ID (如 official)" value="${esc(profileId)}" />
        <button type="button" class="btn btn-link config-remove-profile">删除</button>
      </div>
      <div class="config-form-sub">
        <div class="config-env-field-row">
          <label class="config-env-field-label">显示名称</label>
          <input type="text" class="config-input" name="name" placeholder="可选" value="${esc(profile.name)}" />
        </div>
      </div>
      <div class="config-form-sub config-mirror-manager-fields" data-manager="${managerId}">
        ${envManagerFieldsHtml(managerId, profile)}
      </div>
    `;
    block.querySelector(".config-remove-profile").addEventListener("click", () => {
      block.remove();
      const panel = block.closest(".config-mirror-editor-panel");
      const activeSel = panel?.querySelector(".config-mirror-active-select");
      if (activeSel) {
        const cur = activeSel.value;
        activeSel.innerHTML = `<option value="">（未记录）</option>${profileIdOptions(managerId, cur, profilesEl)}`;
        activeSel.value = cur;
      }
    });
    block.querySelector(".config-profile-id")?.addEventListener("input", () => {
      const panel = block.closest(".config-mirror-editor-panel");
      const activeSel = panel?.querySelector(".config-mirror-active-select");
      if (activeSel) {
        const cur = activeSel.value;
        activeSel.innerHTML = `<option value="">（未记录）</option>${profileIdOptions(managerId, cur, profilesEl)}`;
        activeSel.value = cur;
      }
    });
    profilesEl.appendChild(block);
  }

  function renderManagerPanel(managerMeta) {
    const managerId = managerMeta.id;
    const { active, profiles } = getManagerData(managerId);
    const profileIds = Object.keys(profiles);
    if (profileIds.length === 0) profileIds.push("official");

    const panel = document.createElement("div");
    panel.className = `config-mirror-editor-panel net-tab-panel${managerId === activeEditorTab ? "" : " net-tab-panel-hidden"}`;
    panel.dataset.manager = managerId;
    panel.hidden = managerId !== activeEditorTab;
    panel.innerHTML = `
      <div class="config-form-row config-mirror-active-row">
        <label class="config-mirror-active-label">当前激活 profile</label>
        <select class="config-input config-mirror-active-select" name="active_${managerId}">
          <option value="">（未记录）</option>
        </select>
      </div>
      <div class="config-mirror-profiles-list"></div>
      <button type="button" class="btn btn-link config-mirror-add-profile">+ 添加 Profile</button>
    `;

    const profilesEl = panel.querySelector(".config-mirror-profiles-list");
    const activeSel = panel.querySelector(".config-mirror-active-select");
    const addBtn = panel.querySelector(".config-mirror-add-profile");

    profileIds.forEach((pid) => addProfileBlock(profilesEl, managerId, pid, profiles[pid] || {}));

    activeSel.innerHTML = `<option value="">（未记录）</option>${profileIdOptions(managerId, active, profilesEl)}`;
    if (active) activeSel.value = active;

    addBtn.addEventListener("click", () => {
      let n = 0;
      while (profilesEl.querySelector(`.config-profile-id[value="env_${n}"]`)) n++;
      const defaults =
        managerId === "openai"
          ? { base_url: "https://api.openai.com/v1" }
          : managerId === "rustup" || managerId === "npm"
            ? { dist_server: "", registry: "" }
            : { index_url: "" };
      addProfileBlock(profilesEl, managerId, `env_${n}`, defaults);
      activeSel.innerHTML = `<option value="">（未记录）</option>${profileIdOptions(managerId, activeSel.value, profilesEl)}`;
    });

    panelsEl.appendChild(panel);
  }

  ENV_MANAGER_FIELDS.forEach((m) => renderManagerPanel(m));

  container.querySelectorAll("[data-mirror-editor-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeEditorTab = tab.getAttribute("data-mirror-editor-tab");
      container.querySelectorAll("[data-mirror-editor-tab]").forEach((t) => {
        const on = t.getAttribute("data-mirror-editor-tab") === activeEditorTab;
        t.classList.toggle("active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
      });
      panelsEl.querySelectorAll(".config-mirror-editor-panel").forEach((p) => {
        const show = p.dataset.manager === activeEditorTab;
        p.classList.toggle("net-tab-panel-hidden", !show);
        p.hidden = !show;
      });
    });
  });

  return {
    getValue: () => {
      const envOut = {};
      ENV_MANAGER_FIELDS.forEach((m) => {
        const panel = panelsEl.querySelector(`.config-mirror-editor-panel[data-manager="${m.id}"]`);
        if (!panel) return;
        const profilesOut = {};
        panel.querySelectorAll(".config-mirror-profile").forEach((block) => {
          const profileId = (block.querySelector(".config-profile-id")?.value ?? "").trim() || "unnamed";
          const name = (block.querySelector('input[name="name"]')?.value ?? "").trim();
          const fields = block.querySelector(`.config-mirror-manager-fields[data-manager="${m.id}"]`);
          const entry = collectEnvManagerValues(fields, m.id);
          if (name) entry.name = name;
          profilesOut[profileId] = entry;
        });
        const active = (panel.querySelector(".config-mirror-active-select")?.value ?? "").trim();
        const section = { profiles: profilesOut };
        if (active) section.active = active;
        envOut[m.id] = section;
      });
      return { env: envOut };
    },
  };
}
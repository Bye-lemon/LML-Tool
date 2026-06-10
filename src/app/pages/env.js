import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, renderToolPageHead } from "../meta.js";

const ENV_MANAGERS = [
  { id: "npm", label: "NPM", color: "#cb3837", vars: ["NPM_CONFIG_REGISTRY"] },
  { id: "pip", label: "PIP", color: "#3776ab", vars: ["PIP_INDEX_URL", "PIP_TRUSTED_HOST"] },
  { id: "uv", label: "UV", color: "#7c3aed", vars: ["UV_DEFAULT_INDEX", "UV_INDEX_URL"] },
  { id: "rustup", label: "Rustup", color: "#f74c00", vars: ["RUSTUP_DIST_SERVER", "RUSTUP_UPDATE_ROOT"] },
  {
    id: "openai",
    label: "OpenAI",
    color: "#10a37f",
    vars: ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_ORG_ID"],
  },
];

const ENV_MANAGERS_SORTED = [...ENV_MANAGERS].sort((a, b) =>
  a.label.localeCompare(b.label, "en", { sensitivity: "base" })
);

function getManagerEnvConfig(envConfig, manager) {
  return (envConfig.managers || []).find((m) => m.manager === manager) || { active: "", profiles: [] };
}

function renderEnvVarRows(managerMeta, state) {
  const fromState = state?.env_vars || [];
  const byName = new Map(fromState.map((ev) => [ev.name, ev]));
  const names = managerMeta.vars.length ? managerMeta.vars : fromState.map((ev) => ev.name);
  if (names.length === 0) {
    return `<p class="env-vars-empty">暂无关联环境变量</p>`;
  }
  return names
    .map((name) => {
      const ev = byName.get(name);
      const value = ev?.value?.trim() ? ev.value : "未设置";
      const empty = !ev?.value?.trim();
      const persisted = ev?.persisted ? '<span class="env-var-badge">持久</span>' : "";
      return `
        <div class="env-var-row${empty ? " is-empty" : ""}">
          <code class="env-var-name">${escapeHtml(name)}</code>
          ${persisted}
          <span class="env-var-value" title="${escapeHtml(value)}">${escapeHtml(value)}</span>
        </div>
      `;
    })
    .join("");
}

function renderProfileCards(managerMeta, managerCfg, state) {
  const profiles = managerCfg.profiles || [];
  if (profiles.length === 0) {
    return `<p class="env-profiles-empty">尚未配置 profile · 请在<strong>设置 → 环境变量</strong>中添加</p>`;
  }
  return `<div class="env-profile-grid">${profiles
    .map((p) => {
      const isActive =
        (state?.active_profile_id && state.active_profile_id === p.profile_id) ||
        managerCfg.active === p.profile_id;
      const label = p.name || p.profile_id;
      const summary = p.summary || "—";
      return `
        <button type="button" class="env-profile-card${isActive ? " is-active" : ""}" style="--env-accent:${managerMeta.color}" data-env-manager="${escapeHtml(managerMeta.id)}" data-env-profile="${escapeHtml(p.profile_id)}">
          <span class="env-profile-card-head">
            <span class="env-profile-name">${escapeHtml(label)}</span>
            ${isActive ? '<span class="env-profile-active-tag">当前</span>' : ""}
          </span>
          <code class="env-profile-id">${escapeHtml(p.profile_id)}</code>
          <span class="env-profile-summary" title="${escapeHtml(summary)}">${escapeHtml(summary)}</span>
          <span class="env-profile-action">${isActive ? "重新应用" : "应用"}</span>
        </button>
      `;
    })
    .join("")}</div>`;
}

function renderEnvSection(managerMeta, envConfig, envStates) {
  const state = envStates.find((s) => s.manager === managerMeta.id);
  const managerCfg = getManagerEnvConfig(envConfig, managerMeta.id);
  const hasEnv = state?.effective_source === "env";
  return `
    <section class="env-section" style="--env-accent:${managerMeta.color}" aria-labelledby="env-section-${managerMeta.id}">
      <header class="env-section-head">
        <div class="env-section-title-wrap">
          <h2 class="env-section-title" id="env-section-${managerMeta.id}">${escapeHtml(managerMeta.label)}</h2>
          <span class="env-section-status${hasEnv ? " is-set" : ""}">${hasEnv ? "已设置" : "未设置"}</span>
        </div>
        ${
          state?.active_profile_id
            ? `<span class="env-section-active">上次应用 <code>${escapeHtml(state.active_profile_id)}</code></span>`
            : ""
        }
      </header>
      <div class="env-section-body">
        <div class="env-section-panel env-section-vars">
          <h3 class="env-section-subtitle">当前环境变量</h3>
          <div class="env-vars-list">${renderEnvVarRows(managerMeta, state)}</div>
        </div>
        <div class="env-section-panel env-section-profiles">
          <h3 class="env-section-subtitle">选择 Profile</h3>
          ${renderProfileCards(managerMeta, managerCfg, state)}
        </div>
      </div>
    </section>
  `;
}

function bindEnvProfileCards(root, { loadData, renderBoard, showAlert }) {
  root.querySelectorAll("[data-env-profile]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const manager = btn.getAttribute("data-env-manager");
      const profileId = btn.getAttribute("data-env-profile");
      const actionEl = btn.querySelector(".env-profile-action");
      const origText = actionEl?.textContent || "应用";
      btn.disabled = true;
      btn.classList.add("is-loading");
      if (actionEl) actionEl.textContent = "应用中…";
      try {
        const msg = await invoke("apply_env_profile", { manager, profileId });
        showAlert?.("应用结果", msg);
        await loadData();
        renderBoard();
      } catch (err) {
        showAlert?.("应用失败", String(err));
        if (actionEl) actionEl.textContent = origText;
      } finally {
        btn.disabled = false;
        btn.classList.remove("is-loading");
      }
    });
  });
}

export async function renderEnv(container, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `
    <div class="env-page">
      ${renderToolPageHead({
        kicker: "Environment",
        title: "环境变量",
        lead: `按类别查看当前 env 并选择 profile 写入 Windows 用户环境变量；配置在 <code>~/.lml-tool/config.toml</code> 的 [env] 段。应用后请<strong>新开终端</strong>生效。`,
        className: "env-page-head",
        actionsHtml: `
          <button type="button" class="btn btn-outline btn-sm env-refresh-btn" id="env-refresh" title="重新查询环境变量状态">
            <span class="env-refresh-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
                <polyline points="21 3 21 9 15 9"/>
              </svg>
            </span>
            刷新
          </button>
        `,
      })}
      <div id="env-board" class="env-board" aria-live="polite"></div>
    </div>
  `;

  const board = container.querySelector("#env-board");
  const refreshBtn = container.querySelector("#env-refresh");
  let envConfig = { managers: [] };
  let envStates = [];

  async function loadData() {
    refreshBtn.disabled = true;
    refreshBtn.classList.add("is-loading");
    try {
      const [cfg, states] = await Promise.all([
        invoke("load_env_config").catch(() => ({ managers: [] })),
        invoke("get_env_states").catch(() => []),
      ]);
      envConfig = cfg;
      envStates = states;
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove("is-loading");
    }
  }

  function renderBoard() {
    board.innerHTML = ENV_MANAGERS_SORTED.map((m) => renderEnvSection(m, envConfig, envStates)).join("");
    bindEnvProfileCards(board, { loadData, renderBoard, showAlert });
  }

  refreshBtn?.addEventListener("click", async () => {
    await loadData();
    renderBoard();
  });

  board.innerHTML = '<p class="loading env-loading"><span class="spinner"></span>加载中…</p>';
  try {
    await loadData();
    renderBoard();
  } catch (e) {
    board.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
  }
}

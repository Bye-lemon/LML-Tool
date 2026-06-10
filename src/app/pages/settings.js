import { invoke } from "@tauri-apps/api/core";
import { enable as enableAutostart, disable as disableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import {
  createRawEditor,
  parseTomlSafe,
  stringifyToml,
  renderFormEditor,
  RAW_MODE,
  EDITOR_MODE,
} from "../../config-editor.js";
import {
  escapeHtml,
  getThemeMode,
  getUiSkin,
  setThemeMode,
  setUiSkin,
  UI_SKINS,
  isTauriRuntime,
  titleWithHint,
  TOOLS,
  NAV_ICONS,
  LML_CONFIG_CHANGED_EVENT,
} from "../meta.js";
import { DEFAULT_WEBSTACK_MIRROR_URL, LML_WEBSTACK_MIRROR_UPDATED } from "../webstack.js";
import { disposeHomePageAgent, normalizeLlmSettings } from "../page-agent.js";

function llmMaskKey(k) {
  const s = String(k || "");
  if (!s.length) return "（未设置）";
  if (s.length <= 8) return "••••";
  return `••••${s.slice(-4)}`;
}

function readLlmFormFromGeneral(container) {
  return normalizeLlmSettings({
    base_url: container.querySelector("#general-llm-base-url")?.value.trim() || "",
    api_key: container.querySelector("#general-llm-api-key")?.value.trim() || "",
    model: container.querySelector("#general-llm-model")?.value.trim() || "",
  });
}

function wireGeneralLlmSettings(container) {
  const testBtn = container.querySelector("#general-llm-test");
  const testDetailEl = container.querySelector("#general-llm-test-detail");
  if (!testBtn || !testDetailEl) return;

  testBtn.addEventListener("click", async () => {
    const payload = readLlmFormFromGeneral(container);
    testBtn.disabled = true;
    testDetailEl.textContent = "测试中…";
    testDetailEl.style.color = "";
    try {
      const res = await invoke("llm_test_connection", { cfg: payload });
      testDetailEl.textContent = res.detail || (res.success ? "连接成功" : "连接失败");
      testDetailEl.style.color = res.success ? "var(--color-success)" : "var(--color-danger)";
    } catch (e) {
      testDetailEl.textContent = String(e);
      testDetailEl.style.color = "var(--color-danger)";
    }
    testBtn.disabled = false;
  });
}

export function renderSettings(container, options = {}) {
  const { enabledToolIds = new Set(), onChangeEnabledTools } = options;
  const FEATURES = [
    { id: "ec2", label: "EC2", file: "ec2.toml", defaultSampleId: "ec2-minimal" },
    { id: "nav", label: "网页导航", file: "nav.toml", defaultSampleId: "nav-links" },
    { id: "network", label: "网络", file: "network.toml", defaultSampleId: "network-full" },
    { id: "proxy", label: "代理", file: "proxy.toml", defaultSampleId: "proxy-full" },
    { id: "env", label: "环境变量", file: "env.toml", defaultSampleId: "env-full" },
    { id: "full", label: "完整配置", file: "config.toml", defaultSampleId: "config-full" },
  ];
  const FEATURE_TOGGLE_SECTION_ID = "feature-toggle";
  const GENERAL_SECTION_ID = "general";
  const MCP_SECTION_ID = "mcp";
  const AGENT_INTEGRATION_SECTION_ID = "agent-integration";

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
    if (sectionId === AGENT_INTEGRATION_SECTION_ID) {
      renderAgentIntegrationSettings(contentEl);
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
    theme_mode: getThemeMode(),
    ui_skin: getUiSkin(),
    webstack_mirror_url: DEFAULT_WEBSTACK_MIRROR_URL,
    webstack_sync_interval_minutes: 0,
  };
  let llmCfg = normalizeLlmSettings({});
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
        ui_skin: getUiSkin(),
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
  try {
    llmCfg = normalizeLlmSettings(await invoke("get_llm_settings"));
  } catch {
    // keep empty llm defaults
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

      <section class="general-block" aria-labelledby="general-skin-title">
        <h2 id="general-skin-title" class="general-block-title">${titleWithHint("界面皮肤", "工业默认、终端神社、Dracula 三套可选。NEON SHRINE 与 Dracula 推荐搭配暗色模式。")}</h2>
        <div class="general-option-list" role="radiogroup" aria-label="界面皮肤">
          ${UI_SKINS.map(
            (skin) => `
          <label class="general-option-row ${settings.ui_skin === skin.id ? "is-selected" : ""}">
            <input type="radio" name="general-skin" value="${escapeHtml(skin.id)}" ${settings.ui_skin === skin.id ? "checked" : ""} class="general-option-radio" />
            <span class="skin-preview-row">
              <span class="skin-preview skin-preview-${escapeHtml(skin.id)}" aria-hidden="true"></span>
              <span class="skin-option-text">
                <span class="general-option-key">${escapeHtml(skin.label)}</span>
                <span class="skin-option-subtitle">${escapeHtml(skin.subtitle)}</span>
                <span class="general-option-desc">${escapeHtml(skin.desc)}</span>
              </span>
            </span>
          </label>`
          ).join("")}
        </div>
        <p class="general-block-note">切换后立即预览；点击「保存」写入 config.toml 的 ui_skin 字段。</p>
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

      <section class="general-block" aria-labelledby="general-llm-title">
        <h2 id="general-llm-title" class="general-block-title">${titleWithHint("页面自动化 LLM", "OpenAI 兼容接口，供侧栏「页面自动化」使用；保存后写入 config.toml 的 [llm] 段。")}</h2>
        <div class="general-webstack-field">
          <label class="general-webstack-label" for="general-llm-base-url">接口地址</label>
          <input type="url" id="general-llm-base-url" class="general-webstack-input" placeholder="https://api.deepseek.com/v1" value="${escapeHtml(llmCfg.base_url || "")}" spellcheck="false" autocomplete="off" />
        </div>
        <div class="general-webstack-field">
          <label class="general-webstack-label" for="general-llm-api-key">API Key</label>
          <div class="general-llm-input-col">
            <input type="password" id="general-llm-api-key" class="general-webstack-input" placeholder="sk-..." value="${escapeHtml(llmCfg.api_key || "")}" autocomplete="off" />
            <span class="general-webstack-suffix">${llmCfg.api_key ? `已保存 ${escapeHtml(llmMaskKey(llmCfg.api_key))}` : "未配置"}</span>
          </div>
        </div>
        <div class="general-webstack-field">
          <label class="general-webstack-label" for="general-llm-model">模型</label>
          <input type="text" id="general-llm-model" class="general-webstack-input" placeholder="deepseek-chat" value="${escapeHtml(llmCfg.model || "")}" spellcheck="false" autocomplete="off" />
        </div>
        <div class="general-webstack-field general-webstack-sync-row">
          <span class="general-webstack-label">连接测试</span>
          <div class="general-webstack-sync-actions">
            <button type="button" class="btn btn-outline btn-sm" id="general-llm-test">测试连接</button>
            <span id="general-llm-test-detail" class="general-webstack-sync-now-status" aria-live="polite"></span>
          </div>
        </div>
        <p class="settings-console-note">API Key 以明文写入 <code>config.toml</code> 的 <code>[llm]</code> 段，请勿共享配置文件或提交到版本库；本机请限制对 <code>%USERPROFILE%\\.lml-tool</code> 的访问权限。</p>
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
        <p class="general-block-note">与 MCP 等选项保存在 config.toml 的 [general] 段；保存本页时会合并当前已有配置，不会清空其他段。</p>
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
  const skinRadios = Array.from(container.querySelectorAll('input[name="general-skin"]'));

  wireGeneralLlmSettings(container);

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

  skinRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      const applied = setUiSkin(radio.value);
      document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: applied } }));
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
    const skinChecked = skinRadios.find((r) => r.checked);
    const ui_skin = skinChecked?.value && UI_SKINS.some((s) => s.id === skinChecked.value) ? skinChecked.value : "industrial";
    const resolved = setThemeMode(theme_mode);
    const appliedSkin = setUiSkin(ui_skin);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
    document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: appliedSkin } }));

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
      merged.ui_skin = ui_skin;
      const urlRaw = (webstackUrlInput?.value || "").trim();
      merged.webstack_mirror_url = urlRaw || DEFAULT_WEBSTACK_MIRROR_URL;
      const syncN = Math.min(10080, Math.max(0, parseInt(webstackSyncInput?.value, 10) || 0));
      merged.webstack_sync_interval_minutes = syncN;

      await invoke("update_general_settings", { cfg: merged });
      await invoke("save_llm_settings", { cfg: readLlmFormFromGeneral(container) });
      disposeHomePageAgent();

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
      <p class="settings-console-note">服务默认仅监听 <code>127.0.0.1</code>；鉴权 Token 写入 <code>config.toml</code>，一键集成时也会写入第三方客户端配置。共享机器或生产环境请务必启用 Token，并避免泄露配置文件。</p>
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
      <p class="mcp-integration-hint">将 lml CLI Skill 写入 Cursor、Codex、Hermes、Claude Code 的默认技能路径，帮助 AI 优先通过 <code>lml-tool</code> 命令执行任务。</p>
      <div id="skill-integration-list" class="mcp-integration-list"><span class="loading">加载中…</span></div>
      <p id="skill-integration-status" class="settings-save-status" aria-live="polite"></p>
    </div>

    <div id="ai-integration-panel-mcp" class="net-tab-panel net-tab-panel-hidden" role="tabpanel">
      <p class="mcp-integration-hint">将本 MCP 服务写入 Cursor、Codex、Hermes、Claude Code、Claude Desktop 的配置文件，或从配置中注销。仅修改 <code>lml-tool</code> 条目。Codex 集成后可在会话中运行 <code>/mcp</code> 验证；Hermes 集成后运行 <code>/reload-mcp</code>。</p>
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
  const isFullConfig = feature.id === "full";
  let rawEditorInstance = null;
  let formGetValue = null;
  let currentMode = RAW_MODE;
  let themeListener = null;
  let lastLoadedContent = "";

  const configNote =
    feature.id === "ec2"
      ? "AWS 凭证以明文保存在 config.toml，请勿共享该目录或提交到版本库。"
      : "";
  const leadText = isFullConfig
    ? `目录 <code id="config-dir-path">…</code> · 编辑完整 <strong>${escapeHtml(file)}</strong>（保存将覆盖全部配置段，建议优先使用分模块编辑器）`
    : `目录 <code id="config-dir-path">…</code> · 编辑 <strong>${escapeHtml(file)}</strong> 对应片段（合并写入 config.toml）`;

  container.innerHTML = `
    <header class="settings-console-head config-feature-head">
      <span class="settings-console-kicker">${escapeHtml(file)}</span>
      <h1 class="settings-page-title">${escapeHtml(title)}</h1>
      <p class="settings-console-lead">${leadText}</p>
      ${configNote ? `<p class="settings-console-note">${escapeHtml(configNote)}</p>` : ""}
    </header>
    </header>
    <div class="toolbar config-toolbar settings-console-toolbar">
      <div class="net-tabs config-editor-tabs" role="tablist" aria-label="编辑模式">
        <button type="button" class="net-tab active" data-mode="raw" role="tab" aria-selected="true">Raw</button>
        ${isFullConfig ? "" : '<button type="button" class="net-tab" data-mode="editor" role="tab" aria-selected="false">Editor</button>'}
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
        themeListener = () => {
          const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
          rawEditorInstance?.setTheme?.(theme);
        };
        document.addEventListener("lml-theme-change", themeListener);
        document.addEventListener("lml-skin-change", themeListener);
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
    if (isFullConfig) {
      const ok = window.confirm("保存将覆盖整个 config.toml（包含 EC2、网络、代理等所有段）。确定继续？");
      if (!ok) return;
    }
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

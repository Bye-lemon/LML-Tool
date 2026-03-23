import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { escapeHtml } from "../app/meta.js";
import { estimateTokensLocal } from "./token-estimator.js";
import { renderMessageHtml } from "./components/message-renderer.js";
import { normalizeMessages, repairSelectedMessageId } from "./history-guards.js";
import {
  adoptBranchResult,
  clearTopicMessages,
  createAssistant,
  createTopic,
  deleteAssistant,
  deleteTopic,
  estimateTokensRemote,
  exportTopic,
  forkFromMessage,
  getChatSettings,
  getMessages,
  listAssistants,
  listBranches,
  listMcpTools,
  listTopics,
  loadSnapshot,
  regenerate,
  renameTopic,
  saveChatSettings,
  saveSnapshot,
  sendMessageStreamStart,
  stopStream,
  updateAssistant,
} from "./chat-store.js";

const state = {
  assistants: [],
  allTopics: [],
  topics: [],
  rootTopics: [],
  rootTopicId: "",
  activeAssistantId: "",
  llm: { providers: [], default_provider_id: null },
  settings: null,
  draft: "",
  attachments: [],
  sendMode: "broadcast", // broadcast | selected
  flags: {
    webSearch: false,
    mcp: false,
  },
  highlightedPanelId: "",
  expandedPanelId: "",
  collapsedPanelId: "",
  panelAutoFollow: {},
  modalAutoFollow: true,
  panels: [],
  streamUnsubs: [],
  leftTab: "topics",
};

function formatTime(ts) {
  if (!ts) return "";
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

async function showConfirmDialog(modals, title, message, opts = {}) {
  if (modals?.showConfirm) {
    return await modals.showConfirm(title, message, opts);
  }
  return window.confirm(message || title || "确认继续？");
}

async function showAlertDialog(modals, title, message) {
  if (modals?.showAlert) {
    await modals.showAlert(title, message);
    return;
  }
  window.alert(message || title || "提示");
}

async function showPromptDialog(modals, opts = {}) {
  if (modals?.showPrompt) {
    return await modals.showPrompt(opts.title || "输入", opts.message || "", opts);
  }
  return window.prompt(opts.message || opts.title || "请输入", opts.value || "");
}

async function showAssistantFormDialog(options = {}) {
  const mode = options.mode === "edit" ? "edit" : "create";
  const initialName = String(options.name || "");
  const initialPrompt = String(options.prompt || "");
  const title = mode === "edit" ? "编辑助手" : "新建助手";
  const submitText = mode === "edit" ? "保存助手" : "创建助手";
  const host = document.createElement("div");
  host.className = "chat-assistant-modal";
  host.innerHTML = `
    <div class="chat-assistant-modal-overlay">
      <section class="chat-assistant-modal-card" role="dialog" aria-modal="true" aria-labelledby="assistant-create-title">
        <header class="chat-assistant-modal-head">
          <h3 id="assistant-create-title">${title}</h3>
          <button type="button" class="btn" data-assistant-modal-cancel="1">取消</button>
        </header>
        <div class="chat-assistant-modal-body">
          <label>
            助手名称
            <input class="translate-input" data-assistant-modal-name="1" placeholder="例如：代码助手" value="${escapeHtml(initialName)}" />
          </label>
          <label>
            系统提示词
            <textarea class="chat-input" data-assistant-modal-prompt="1" rows="6" placeholder="可留空，例如：你是一个专业助手，回答简洁且准确。">${escapeHtml(initialPrompt)}</textarea>
          </label>
        </div>
        <footer class="chat-assistant-modal-foot">
          <button type="button" class="btn" data-assistant-modal-cancel="1">取消</button>
          <button type="button" class="btn btn-primary" data-assistant-modal-submit="1">${submitText}</button>
        </footer>
      </section>
    </div>
  `;
  document.body.appendChild(host);
  return await new Promise((resolve) => {
    const cleanup = (result) => {
      host.remove();
      resolve(result);
    };
    const nameInput = host.querySelector("[data-assistant-modal-name]");
    const promptInput = host.querySelector("[data-assistant-modal-prompt]");
    const submit = () => {
      const name = String(nameInput?.value || "").trim();
      if (!name) {
        nameInput?.focus();
        return;
      }
      cleanup({
        name,
        prompt: String(promptInput?.value || "").trim(),
      });
    };
    host.addEventListener("click", (e) => {
      if (e.target.closest("[data-assistant-modal-submit]")) {
        submit();
        return;
      }
      if (e.target.closest("[data-assistant-modal-cancel]") || e.target.classList.contains("chat-assistant-modal-overlay")) {
        cleanup(null);
      }
    });
    host.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        cleanup(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        submit();
      }
    });
    setTimeout(() => nameInput?.focus(), 0);
  });
}

function sortByUpdatedDesc(a, b) {
  return (b.updated_at || 0) - (a.updated_at || 0);
}

function normalizeSettings(raw) {
  const defaults = {
    message_style: "bubble",
    code_line_numbers: true,
    code_collapsible: true,
    code_wrap: true,
    auto_collapse_thinking: true,
    show_token_estimate: true,
    markdown_input: true,
    target_language: "en",
  };
  return { ...defaults, ...(raw || {}) };
}

function activeAssistant() {
  return state.assistants.find((a) => a.id === state.activeAssistantId) || null;
}

function highlightedPanel() {
  return state.panels.find((p) => p.id === state.highlightedPanelId) || null;
}

function findPanelByTopic(topicId) {
  return state.panels.find((p) => p.topic_id === topicId) || null;
}

function panelAutoFollowEnabled(panelId) {
  if (typeof state.panelAutoFollow[panelId] !== "boolean") {
    state.panelAutoFollow[panelId] = true;
  }
  return !!state.panelAutoFollow[panelId];
}

function resetPanelStreamingState(panel, options = {}) {
  if (!panel?.streaming) return;
  const keepText = !!options.keepText;
  panel.streaming.stream_id = "";
  panel.streaming.busy = false;
  if (!keepText) {
    panel.streaming.text = "";
  }
}

function repairPanelSelectedMessage(panel) {
  const msgs = normalizeMessages(panel.messages);
  const out = repairSelectedMessageId(msgs, panel.selected_message_id);
  panel.selected_message_id = out.selectedMessageId;
  return out.repaired;
}

function repairPanelReferences() {
  let repaired = 0;
  for (const p of state.panels) {
    p.messages = normalizeMessages(p.messages);
    if (repairPanelSelectedMessage(p)) {
      repaired += 1;
    }
  }
  if (state.highlightedPanelId && !state.panels.some((p) => p.id === state.highlightedPanelId)) {
    state.highlightedPanelId = state.panels[0]?.id || "";
    repaired += 1;
  }
  if (state.expandedPanelId && !state.panels.some((p) => p.id === state.expandedPanelId)) {
    state.expandedPanelId = "";
    repaired += 1;
  }
  return repaired;
}

function ensureRootTopic() {
  if (!state.rootTopicId && state.rootTopics.length) {
    state.rootTopicId = state.rootTopics[0].id;
  }
}

function panelDisplayName(panel) {
  return panel.branch_label || panel.title || "会话";
}

function assistantColorClass(assistantId = "") {
  let n = 0;
  for (const ch of assistantId) n += ch.charCodeAt(0);
  return `tone-${n % 6}`;
}

function lastUserMessage(messages) {
  const users = messages.filter((m) => m.role === "user");
  return users.length ? users[users.length - 1] : null;
}

function lastAssistantMessage(messages) {
  const list = messages.filter((m) => m.role === "assistant");
  return list.length ? list[list.length - 1] : null;
}

function sendIconSvg() {
  return `<svg class="chat-icon-svg" viewBox="0 0 24 24" fill="none"><path d="M4 12l16-8-4 8 4 8-16-8z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
}

function stopIconSvg() {
  return `<svg class="chat-icon-svg" viewBox="0 0 24 24" fill="none"><rect x="7" y="7" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.8"/></svg>`;
}

async function bootstrap() {
  state.settings = normalizeSettings(await getChatSettings());
  state.llm = await invoke("get_llm_settings");
  state.assistants = await listAssistants();
  if (!state.assistants.length) {
    await createAssistant({
      name: "系统默认助手",
      prompt: "",
      default_provider_id: state.llm.default_provider_id || null,
      default_model: null,
      temperature: null,
      top_p: null,
      max_tokens: null,
      context_window: 20,
    });
    state.assistants = await listAssistants();
  }
  state.assistants.sort(sortByUpdatedDesc);
  if (!state.activeAssistantId) {
    state.activeAssistantId = state.assistants[0]?.id || "";
  }
  await refreshTopicList();
  await ensurePanelsForRoot();
}

async function refreshTopicList() {
  state.allTopics = await listTopics(null, false);
  state.topics = state.allTopics.filter((t) => t.assistant_id === state.activeAssistantId);
  state.topics.sort(sortByUpdatedDesc);
  state.rootTopics = state.topics.filter((t) => !t.forked_from_topic_id);
  ensureRootTopic();
}

async function ensurePanelsForRoot() {
  if (!state.rootTopicId) {
    if (!state.rootTopics.length) return;
    state.rootTopicId = state.rootTopics[0].id;
  }
  const prevByTopic = new Map(state.panels.map((p) => [p.topic_id, p]));
  let branches = await listBranches(state.rootTopicId);
  branches.sort((a, b) => {
    const ac = Number(a.created_at || 0);
    const bc = Number(b.created_at || 0);
    if (ac !== bc) return ac - bc;
    const au = Number(a.updated_at || 0);
    const bu = Number(b.updated_at || 0);
    if (au !== bu) return au - bu;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });
  state.panels = branches.map((b) => ({
    id: `panel-${b.id}`,
    topic_id: b.id,
    title: b.title,
    branch_label: b.branch_label || null,
    selected: true,
    model_override: b.model_override || "",
    messages: [],
    draft: prevByTopic.get(b.id)?.draft || "",
    attachments: prevByTopic.get(b.id)?.attachments || [],
    selected_message_id: null,
    streaming: {
      stream_id: "",
      text: "",
      busy: false,
    },
  }));
  if (!state.panels.length) {
    const created = await createTopic({
      assistant_id: state.activeAssistantId,
      title: "新话题",
      model_override: null,
    });
    state.rootTopicId = created.id;
    branches = [created];
    state.panels = [
      {
        id: `panel-${created.id}`,
        topic_id: created.id,
        title: created.title,
        branch_label: null,
        selected: true,
        model_override: created.model_override || "",
        messages: [],
        draft: "",
        attachments: [],
        selected_message_id: null,
        streaming: { stream_id: "", text: "", busy: false },
      },
    ];
    await refreshTopicList();
  }
  if (state.collapsedPanelId) {
    state.panels = state.panels.filter((p) => p.id === state.collapsedPanelId);
    if (!state.panels.length) {
      state.collapsedPanelId = "";
      state.panels = branches.map((b) => ({
        id: `panel-${b.id}`,
        topic_id: b.id,
        title: b.title,
        branch_label: b.branch_label || null,
        selected: true,
        model_override: b.model_override || "",
        messages: [],
        draft: prevByTopic.get(b.id)?.draft || "",
        attachments: prevByTopic.get(b.id)?.attachments || [],
        selected_message_id: null,
        streaming: {
          stream_id: "",
          text: "",
          busy: false,
        },
      }));
    }
  }
  if (!state.highlightedPanelId || !state.panels.some((p) => p.id === state.highlightedPanelId)) {
    state.highlightedPanelId = state.panels[0]?.id || "";
  }
  if (state.expandedPanelId && !state.panels.some((p) => p.id === state.expandedPanelId)) {
    state.expandedPanelId = "";
  }
  const liveIds = new Set(state.panels.map((p) => p.id));
  const nextAutoFollow = {};
  for (const id of liveIds) {
    nextAutoFollow[id] = typeof state.panelAutoFollow[id] === "boolean" ? state.panelAutoFollow[id] : true;
  }
  state.panelAutoFollow = nextAutoFollow;
  state.modalAutoFollow = true;
  const results = await Promise.allSettled(state.panels.map(async (p) => getMessages(p.topic_id)));
  results.forEach((res, idx) => {
    if (res.status === "fulfilled") {
      state.panels[idx].messages = normalizeMessages(res.value);
    } else {
      state.panels[idx].messages = [];
      resetPanelStreamingState(state.panels[idx]);
    }
  });
  repairPanelReferences();
}

function shellHtml() {
  return `
    <div class="chat-shell chat-shell-branch">
      <aside class="chat-left">
        <div class="chat-left-head">
          <h1>Chat</h1>
          <button class="btn btn-primary" id="chat-new-topic">+ 新会话</button>
        </div>
        <div class="chat-left-tabs" id="chat-left-tabs">
          <button class="chat-left-tab active" data-left-tab="assistants">Assistants</button>
          <button class="chat-left-tab" data-left-tab="topics">Topics</button>
          <button class="chat-left-tab" data-left-tab="settings">Settings</button>
        </div>
        <div class="chat-left-panels">
          <section class="chat-left-panel" id="chat-left-assistants">
            <div class="chat-assistant-row">
              <label for="chat-assistant-select">助手列表</label>
              <select id="chat-assistant-select" class="translate-select hidden"></select>
              <div class="chat-assistant-list" id="chat-assistant-list"></div>
              <div class="chat-assistant-actions">
                <button class="btn" id="chat-new-assistant">+ 新建</button>
                <button class="btn" id="chat-edit-assistant">编辑</button>
                <button class="btn btn-danger" id="chat-delete-assistant">删除</button>
              </div>
            </div>
          </section>
          <section class="chat-left-panel hidden" id="chat-left-topics">
            <div class="chat-topic-list" id="chat-topic-list"></div>
          </section>
          <section class="chat-left-panel hidden" id="chat-left-settings">
            <div class="chat-local-settings">
              <label>消息样式
                <select id="chat-setting-message-style" class="translate-select">
                  <option value="bubble">气泡</option>
                  <option value="list">列表</option>
                </select>
              </label>
              <label class="chat-setting-check"><input type="checkbox" id="chat-setting-markdown" /> 输入渲染 Markdown</label>
              <label class="chat-setting-check"><input type="checkbox" id="chat-setting-code-wrap" /> 代码自动换行</label>
              <label class="chat-setting-check"><input type="checkbox" id="chat-setting-use-mcp" /> 发送时启用 MCP</label>
              <button class="btn" id="chat-settings-mcp-tools">查看 MCP 工具</button>
            </div>
          </section>
        </div>
      </aside>
      <section class="chat-main">
        <header class="chat-main-head chat-main-head-branch">
          <div class="chat-head-title">
            <span class="chat-head-pill" id="chat-head-assistant">${escapeHtml(activeAssistant()?.name || "默认助手")}</span>
            <span class="chat-head-topic" id="chat-head-topic">${escapeHtml(state.rootTopics.find((x) => x.id === state.rootTopicId)?.title || "新会话")}</span>
          </div>
        </header>
        <div class="chat-send-mode-row"><span class="settings-save-status" id="chat-status"></span></div>
        <div class="chat-panels" id="chat-panels"></div>
        <footer class="chat-input-wrap">
          <div class="chat-scope-head">
            <span class="chat-scope-badge global">Global</span>
            <span class="chat-scope-text" id="chat-global-scope-text">发送到全部会话</span>
          </div>
          <textarea class="chat-input" id="chat-input" rows="4" placeholder="输入消息，Ctrl/Cmd+Enter 发送"></textarea>
          <div class="chat-attachments" id="chat-attachments"></div>
          <div class="chat-input-row">
            <div class="chat-input-tools">
              <button class="chat-icon-btn" id="chat-attach" title="上传附件" aria-label="上传附件">
                <svg class="chat-icon-svg" viewBox="0 0 24 24" fill="none"><path d="M8 12.5L14.6 5.9a3.2 3.2 0 114.5 4.5l-8.2 8.2a5 5 0 11-7.1-7.1l8.5-8.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <button class="chat-icon-btn" id="chat-toggle-search" title="联网搜索" aria-label="联网搜索">
                <svg class="chat-icon-svg" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
              </button>
            </div>
            <input type="file" id="chat-attach-input" multiple hidden />
            <span class="chat-token" id="chat-token">预计 Token: 0</span>
            <div class="chat-mode-segment chat-mode-segment-bottom">
              <label><input type="radio" name="chat-send-mode" value="broadcast" checked /> 全部会话</label>
              <label><input type="radio" name="chat-send-mode" value="selected" /> 选中会话</label>
            </div>
            <button class="btn btn-primary chat-send-icon-btn" id="chat-send" aria-label="发送">${sendIconSvg()}</button>
          </div>
        </footer>
      </section>
      <div class="chat-panel-modal hidden" id="chat-panel-modal"></div>
    </div>
  `;
}

function renderAssistants(container) {
  const sel = container.querySelector("#chat-assistant-select");
  sel.innerHTML = state.assistants.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name || a.id)}</option>`).join("");
  sel.value = state.activeAssistantId || "";
  const list = container.querySelector("#chat-assistant-list");
  if (!list) return;
  list.innerHTML = state.assistants.map((a) => {
    const active = a.id === state.activeAssistantId ? "active" : "";
    const topicCount = state.allTopics.filter((t) => t.assistant_id === a.id).length;
    const initials = (a.name || a.id || "A").trim().slice(0, 1).toUpperCase();
    const tone = assistantColorClass(a.id || a.name || "");
    return `
      <button class="chat-assistant-card ${active}" data-assistant-pick="${escapeHtml(a.id)}">
        <span class="chat-assistant-avatar ${tone}">${escapeHtml(initials)}</span>
        <span class="chat-assistant-name">${escapeHtml(a.name || a.id)}</span>
        <span class="chat-assistant-count">${topicCount}</span>
      </button>
    `;
  }).join("");
}

function renderTopics(container) {
  const list = container.querySelector("#chat-topic-list");
  if (!state.rootTopics.length) {
    list.innerHTML = `<p class="chat-empty-hint">暂无会话</p>`;
    return;
  }
  list.innerHTML = state.rootTopics.map((t) => {
    const active = t.id === state.rootTopicId ? "active" : "";
    return `
      <div class="chat-topic-row ${active}">
        <button class="chat-topic-item" data-root-topic-open="${escapeHtml(t.id)}">${escapeHtml(t.title || "新会话")}</button>
        <div class="chat-topic-actions">
          <button class="chat-topic-op" data-root-topic-export-md="${escapeHtml(t.id)}">导出MD</button>
          <button class="chat-topic-op" data-root-topic-export-json="${escapeHtml(t.id)}">导出JSON</button>
          <button class="chat-topic-op" data-root-topic-rename="${escapeHtml(t.id)}">重命名</button>
          <button class="chat-topic-op danger" data-root-topic-delete="${escapeHtml(t.id)}">删除</button>
        </div>
      </div>
    `;
  }).join("");
}

function renderAttachments(container) {
  const root = container.querySelector("#chat-attachments");
  if (!state.attachments.length) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = state.attachments.map((a, i) => `
    <span class="chat-attachment-chip">${escapeHtml(a.name)}<button data-attachment-remove="${i}">x</button></span>
  `).join("");
}

function renderHeadMeta(container) {
  const asst = container.querySelector("#chat-head-assistant");
  const topic = container.querySelector("#chat-head-topic");
  if (asst) asst.textContent = activeAssistant()?.name || "默认助手";
  if (topic) {
    topic.textContent = state.rootTopics.find((x) => x.id === state.rootTopicId)?.title || "新会话";
  }
}

function renderLeftTab(container) {
  const tabs = container.querySelectorAll("[data-left-tab]");
  tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.getAttribute("data-left-tab") === state.leftTab);
  });
  container.querySelector("#chat-left-assistants")?.classList.toggle("hidden", state.leftTab !== "assistants");
  container.querySelector("#chat-left-topics")?.classList.toggle("hidden", state.leftTab !== "topics");
  container.querySelector("#chat-left-settings")?.classList.toggle("hidden", state.leftTab !== "settings");
}

function renderSettingsPanel(container) {
  const styleSel = container.querySelector("#chat-setting-message-style");
  const markdown = container.querySelector("#chat-setting-markdown");
  const codeWrap = container.querySelector("#chat-setting-code-wrap");
  const useMcp = container.querySelector("#chat-setting-use-mcp");
  if (styleSel) styleSel.value = state.settings?.message_style || "bubble";
  if (markdown) markdown.checked = !!state.settings?.markdown_input;
  if (codeWrap) codeWrap.checked = !!state.settings?.code_wrap;
  if (useMcp) useMcp.checked = !!state.flags.mcp;
}

function renderPanelMessages(panel) {
  const msgs = panel.messages || [];
  const assistantVariantsByUser = new Map();
  for (const m of msgs) {
    if (m.role !== "assistant" || !m.parent_id) continue;
    if (!assistantVariantsByUser.has(m.parent_id)) assistantVariantsByUser.set(m.parent_id, []);
    assistantVariantsByUser.get(m.parent_id).push(m);
  }
  for (const list of assistantVariantsByUser.values()) {
    list.sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
  }
  const selectedVariantByUser = new Map();
  for (const [userId, variants] of assistantVariantsByUser.entries()) {
    const selected = variants.find((x) => x.id === panel.selected_message_id);
    selectedVariantByUser.set(userId, (selected || variants[variants.length - 1] || null)?.id || "");
  }
  const list = [];
  for (const m of msgs) {
    if (m.role === "assistant" && m.parent_id) {
      const visibleId = selectedVariantByUser.get(m.parent_id) || "";
      if (visibleId && visibleId !== m.id) {
        continue;
      }
    }
    const cls = m.role === "user" ? "chat-msg-user" : "chat-msg-assistant";
    const selected = panel.selected_message_id === m.id ? "selected" : "";
    const modelLabel = m.role === "assistant" ? (panel.model_override || "default-model") : "you";
    let ops = "";
    if (m.role === "assistant") {
      const parentId = m.parent_id || "";
      const variants = assistantVariantsByUser.get(parentId) || [];
      const idx = variants.findIndex((x) => x.id === m.id);
      ops = `
        <div class="chat-msg-actions">
          <button class="chat-msg-op" data-msg-fork="${escapeHtml(m.id)}">分叉</button>
          <button class="chat-msg-op" data-msg-retry="${escapeHtml(parentId)}">重试</button>
          <button class="chat-msg-op" data-msg-copy="${escapeHtml(m.id)}">复制</button>
          ${
            variants.length > 1
              ? `<button class="chat-msg-op" data-msg-variant-prev="${escapeHtml(m.id)}">◀</button>
                 <span class="chat-msg-variant-index">${idx + 1}/${variants.length}</span>
                 <button class="chat-msg-op" data-msg-variant-next="${escapeHtml(m.id)}">▶</button>`
              : ""
          }
        </div>
      `;
    } else if (m.role === "user") {
      ops = `<div class="chat-msg-actions"><button class="chat-msg-op" data-msg-edit="${escapeHtml(m.id)}">编辑重发</button></div>`;
    }
    list.push(`
      <article class="chat-msg ${cls} ${selected}" data-panel-msg-id="${escapeHtml(m.id)}">
        <header class="chat-msg-head">
          <span>${m.role === "user" ? "你" : "助手"}</span>
          <span class="chat-msg-meta">${escapeHtml(modelLabel)} · ${escapeHtml(formatTime(m.created_at))}</span>
        </header>
        <div class="chat-msg-body">${renderMessageHtml(m.content || "", state.settings)}</div>
        ${ops}
      </article>
    `);
  }
  const streaming = panel.streaming?.busy
    ? `<article class="chat-msg chat-msg-assistant">
         <header>助手（流式）</header>
         <div class="chat-msg-body">${renderMessageHtml(panel.streaming.text || "", state.settings)}</div>
       </article>`
    : "";
  return list.join("") + streaming;
}

function renderPanelAttachmentChips(panel) {
  const items = Array.isArray(panel.attachments) ? panel.attachments : [];
  if (!items.length) return "";
  return items
    .map(
      (a, idx) =>
        `<span class="chat-attachment-chip">${escapeHtml(a.name)}<button data-panel-attachment-remove="${escapeHtml(
          panel.id,
        )}:${idx}">x</button></span>`,
    )
    .join("");
}

function renderPanels(container) {
  const root = container.querySelector("#chat-panels");
  if (root) {
    root.classList.toggle("single-panel", state.panels.length === 1);
  }
  root.innerHTML = state.panels.map((p) => {
    const focused = p.id === state.highlightedPanelId ? "focused" : "";
    const providers = [{ id: "", name: "默认Provider" }].concat((state.llm.providers || []).map((x) => ({ id: x.id, name: x.name || x.id })));
    const providerOptions = providers
      .map((pr) => `<option value="${escapeHtml(pr.id)}" ${((p.provider_id || "") === pr.id) ? "selected" : ""}>${escapeHtml(pr.name)}</option>`)
      .join("");
    return `
      <section class="chat-branch-panel ${focused}" data-panel-id="${escapeHtml(p.id)}">
        <header class="chat-branch-head">
          <label><input type="checkbox" data-panel-select="${escapeHtml(p.id)}" ${p.selected ? "checked" : ""} />参与发送</label>
          <strong>${escapeHtml(panelDisplayName(p))}</strong>
          ${p.topic_id === state.rootTopicId ? '<span class="chat-main-topic-badge">当前</span>' : ""}
          <span class="chat-branch-topic-id">${escapeHtml(p.topic_id)}</span>
          <button class="chat-topic-op danger" data-panel-remove="${escapeHtml(p.id)}">移除</button>
          <button class="chat-topic-op" data-panel-adopt="${escapeHtml(p.id)}">设为当前</button>
          <button class="chat-topic-op" data-panel-expand="${escapeHtml(p.id)}">展开</button>
        </header>
        <div class="chat-branch-model-row">
          <label>Provider
            <select class="translate-select" data-panel-provider="${escapeHtml(p.id)}">${providerOptions}</select>
          </label>
          <label>模型
            <input class="translate-input chat-model-input" data-panel-model="${escapeHtml(p.id)}" value="${escapeHtml(p.model_override || "")}" placeholder="该会话模型（可空）" />
          </label>
        </div>
        <div class="chat-branch-messages" data-panel-messages="${escapeHtml(p.id)}">${renderPanelMessages(p)}</div>
        <div class="chat-panel-composer">
          <div class="chat-panel-quick-row">
            <textarea class="chat-panel-input chat-panel-quick-input" data-panel-input="${escapeHtml(p.id)}" rows="1" placeholder="会话快捷输入（Ctrl/Cmd+Enter）">${escapeHtml(p.draft || "")}</textarea>
            <button class="btn btn-primary chat-panel-quick-send chat-send-icon-btn" data-panel-send="${escapeHtml(p.id)}" data-panel-stop="${escapeHtml(p.id)}" aria-label="发送或停止">${p.streaming?.busy ? stopIconSvg() : sendIconSvg()}</button>
          </div>
        </div>
      </section>
    `;
  }).join("");
}

function renderExpandedModal(container) {
  const modal = container.querySelector("#chat-panel-modal");
  if (!modal) return;
  const panel = state.panels.find((p) => p.id === state.expandedPanelId);
  if (!panel) {
    modal.classList.add("hidden");
    modal.innerHTML = "";
    return;
  }
  modal.classList.remove("hidden");
  modal.innerHTML = `
    <div class="chat-panel-modal-overlay" data-panel-modal-close="1">
      <section class="chat-panel-modal-card" data-panel-id="${escapeHtml(panel.id)}">
        <header class="chat-panel-modal-head">
          <div>
            <strong>${escapeHtml(panelDisplayName(panel))}</strong>
            <span class="chat-branch-topic-id">${escapeHtml(panel.topic_id)}</span>
          </div>
          <button class="btn" data-panel-modal-close="1">关闭</button>
        </header>
        <div class="chat-panel-modal-messages">${renderPanelMessages(panel)}</div>
        <div class="chat-panel-modal-composer">
          <div class="chat-scope-head compact">
            <span class="chat-scope-badge branch">会话</span>
            <span class="chat-scope-text">${escapeHtml(panelDisplayName(panel))}</span>
          </div>
          <div class="chat-panel-attachments">${renderPanelAttachmentChips(panel)}</div>
          <div class="chat-panel-modal-row">
            <div class="chat-panel-tools">
              <button class="chat-icon-btn" id="chat-modal-panel-attach" title="上传该会话附件">📎</button>
              <input type="file" id="chat-modal-panel-attach-input" multiple hidden />
            </div>
            <textarea id="chat-modal-panel-input" class="chat-panel-input" rows="3" placeholder="在该会话继续对话（Ctrl/Cmd+Enter 发送）">${escapeHtml(panel.draft || "")}</textarea>
            <button class="btn btn-primary chat-send-icon-btn" id="chat-modal-panel-send" data-panel-stop="${escapeHtml(panel.id)}" aria-label="发送或停止">${panel.streaming?.busy ? stopIconSvg() : sendIconSvg()}</button>
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderPanelAreas(container, options = {}) {
  const scrollState = capturePanelScrollState(container);
  renderPanels(container);
  renderExpandedModal(container);
  restorePanelScrollState(container, scrollState, options);
  bindPanelScrollTracking(container);
}

function capturePanelScrollState(container) {
  const panelState = new Map();
  container.querySelectorAll("[data-panel-messages]").forEach((el) => {
    const id = el.getAttribute("data-panel-messages") || "";
    if (!id) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    panelState.set(id, {
      top: el.scrollTop,
      nearBottom: maxTop - el.scrollTop <= 20,
    });
  });
  const modalEl = container.querySelector(".chat-panel-modal-messages");
  const modalState = modalEl
    ? {
        top: modalEl.scrollTop,
        nearBottom: Math.max(0, modalEl.scrollHeight - modalEl.clientHeight) - modalEl.scrollTop <= 20,
      }
    : null;
  return { panelState, modalState };
}

function restorePanelScrollState(container, snapshot, options = {}) {
  if (!snapshot) return;
  const forceBottomSet = new Set(options.forceBottomPanelIds || []);
  container.querySelectorAll("[data-panel-messages]").forEach((el) => {
    const id = el.getAttribute("data-panel-messages") || "";
    const prev = snapshot.panelState.get(id);
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    if (forceBottomSet.has(id) && panelAutoFollowEnabled(id)) {
      el.scrollTop = maxTop;
      return;
    }
    if (!prev) return;
    el.scrollTop = prev.nearBottom ? maxTop : Math.min(prev.top, maxTop);
  });
  const modalEl = container.querySelector(".chat-panel-modal-messages");
  if (modalEl && options.forceBottomModal && state.modalAutoFollow) {
    modalEl.scrollTop = Math.max(0, modalEl.scrollHeight - modalEl.clientHeight);
    return;
  }
  if (modalEl && snapshot.modalState) {
    const maxTop = Math.max(0, modalEl.scrollHeight - modalEl.clientHeight);
    modalEl.scrollTop = snapshot.modalState.nearBottom
      ? maxTop
      : Math.min(snapshot.modalState.top, maxTop);
  }
}

function bindPanelScrollTracking(container) {
  container.querySelectorAll("[data-panel-messages]").forEach((el) => {
    if (el.dataset.scrollTrackBound === "1") return;
    el.dataset.scrollTrackBound = "1";
    el.addEventListener("scroll", () => {
      const id = el.getAttribute("data-panel-messages") || "";
      if (!id) return;
      const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
      state.panelAutoFollow[id] = maxTop - el.scrollTop <= 24;
    });
  });
  const modalEl = container.querySelector(".chat-panel-modal-messages");
  if (modalEl && modalEl.dataset.scrollTrackBound !== "1") {
    modalEl.dataset.scrollTrackBound = "1";
    modalEl.addEventListener("scroll", () => {
      const maxTop = Math.max(0, modalEl.scrollHeight - modalEl.clientHeight);
      state.modalAutoFollow = maxTop - modalEl.scrollTop <= 24;
    });
  }
}

function scrollPanelsToBottom(container) {
  container.querySelectorAll("[data-panel-messages]").forEach((el) => {
    const id = el.getAttribute("data-panel-messages") || "";
    if (id) state.panelAutoFollow[id] = true;
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  });
  const modalEl = container.querySelector(".chat-panel-modal-messages");
  if (modalEl) {
    state.modalAutoFollow = true;
    modalEl.scrollTop = Math.max(0, modalEl.scrollHeight - modalEl.clientHeight);
  }
}

function renderFlags(container) {
  container.querySelector("#chat-toggle-search").classList.toggle("active", state.flags.webSearch);
  const modeInputs = container.querySelectorAll('input[name="chat-send-mode"]');
  modeInputs.forEach((el) => {
    el.checked = el.value === state.sendMode;
  });
  const globalBusy = state.panels.some((p) => p.streaming?.busy);
  const sendBtn = container.querySelector("#chat-send");
  if (sendBtn) {
    sendBtn.innerHTML = globalBusy ? stopIconSvg() : sendIconSvg();
  }
  const textEl = container.querySelector("#chat-global-scope-text");
  if (textEl) {
    if (state.sendMode === "broadcast") {
      textEl.textContent = `发送到全部会话（${state.panels.length}）`;
    } else {
      const n = state.panels.filter((p) => p.selected).length;
      textEl.textContent = n > 0 ? `发送到已勾选会话（${n}）` : "未勾选会话";
    }
  }
}

async function renderAll(container) {
  renderHeadMeta(container);
  renderLeftTab(container);
  renderAssistants(container);
  renderTopics(container);
  renderSettingsPanel(container);
  renderPanelAreas(container);
  renderAttachments(container);
  renderFlags(container);
}

async function updateToken(container) {
  const inputEl = container.querySelector("#chat-input");
  let n = estimateTokensLocal(inputEl.value || "");
  try {
    n = await estimateTokensRemote(inputEl.value || "");
  } catch {
    // ignore
  }
  container.querySelector("#chat-token").textContent = `预计 Token: ${n}`;
}

async function readAttachment(file) {
  const out = {
    name: file.name,
    mime: file.type || "application/octet-stream",
    text: null,
  };
  const lower = file.name.toLowerCase();
  const textLike = [".txt", ".md", ".json", ".csv", ".yaml", ".yml", ".xml", ".log"].some((x) => lower.endsWith(x))
    || (file.type || "").startsWith("text/");
  if (textLike) {
    const text = await file.text();
    out.text = text.slice(0, 12000);
  }
  return out;
}

function snapshotPayload(container) {
  return {
    active_assistant_id: state.activeAssistantId || null,
    active_topic_id: state.rootTopicId || null,
    draft_text: container.querySelector("#chat-input")?.value || "",
    provider_id: null,
    model: JSON.stringify({
      sendMode: state.sendMode,
      highlightedPanelId: state.highlightedPanelId,
      expandedPanelId: state.expandedPanelId,
      collapsedPanelId: state.collapsedPanelId,
      leftTab: state.leftTab,
      panels: state.panels.map((p) => ({
        id: p.id,
        topic_id: p.topic_id,
        selected: !!p.selected,
        model_override: p.model_override || "",
        draft: p.draft || "",
        attachments: Array.isArray(p.attachments) ? p.attachments : [],
        selected_message_id: p.selected_message_id || null,
      })),
    }),
    use_web_search: state.flags.webSearch,
    use_mcp: state.flags.mcp,
    attachments: state.attachments,
    saved_at: Math.floor(Date.now() / 1000),
  };
}

async function persistSnapshot(container) {
  try {
    await saveSnapshot(snapshotPayload(container));
  } catch {
    // ignore
  }
}

async function reloadBranchesAndRepairSelection(container, options = {}) {
  await ensurePanelsForRoot();
  if (options.highlightTopicId) {
    const target = state.panels.find((p) => p.topic_id === options.highlightTopicId);
    if (target) {
      state.highlightedPanelId = target.id;
      if (options.placeHighlightAtEnd && state.panels.length > 1) {
        state.panels = state.panels.filter((p) => p.id !== target.id).concat(target);
      }
    }
  }
  if (repairPanelReferences() > 0 && options.warnOnRepair) {
    const status = container.querySelector("#chat-status");
    if (status) {
      status.textContent = "已自动修复会话引用状态";
      status.style.color = "var(--color-warning)";
    }
  }
  await renderAll(container);
}

async function restoreSnapshot(container) {
  const snap = await loadSnapshot();
  if (!snap) return;
  let repairedSnapshot = false;
  if (snap.active_assistant_id && state.assistants.some((a) => a.id === snap.active_assistant_id)) {
    state.activeAssistantId = snap.active_assistant_id;
    await refreshTopicList();
  } else if (snap.active_assistant_id) {
    repairedSnapshot = true;
  }
  if (snap.active_topic_id && state.rootTopics.some((t) => t.id === snap.active_topic_id)) {
    state.rootTopicId = snap.active_topic_id;
    await ensurePanelsForRoot();
  } else if (snap.active_topic_id) {
    repairedSnapshot = true;
    state.rootTopicId = state.rootTopics[0]?.id || "";
    await ensurePanelsForRoot();
  }
  state.flags.webSearch = !!snap.use_web_search;
  state.flags.mcp = !!snap.use_mcp;
  state.attachments = Array.isArray(snap.attachments) ? snap.attachments : [];
  if (snap.model) {
    try {
      const meta = JSON.parse(snap.model);
      state.sendMode = ["broadcast", "selected"].includes(meta.sendMode) ? meta.sendMode : "broadcast";
      state.highlightedPanelId = meta.highlightedPanelId || meta.focusedPanelId || state.highlightedPanelId;
      state.expandedPanelId = meta.expandedPanelId || "";
      state.collapsedPanelId = meta.collapsedPanelId || "";
      state.leftTab = ["assistants", "topics", "settings"].includes(meta.leftTab) ? meta.leftTab : state.leftTab;
      if (Array.isArray(meta.panels)) {
        for (const m of meta.panels) {
          const p = findPanelByTopic(m.topic_id);
          if (!p) continue;
          p.selected = !!m.selected;
          p.model_override = m.model_override || "";
          p.draft = m.draft || "";
          p.attachments = Array.isArray(m.attachments) ? m.attachments : [];
          p.selected_message_id = m.selected_message_id || null;
        }
      }
    } catch {
      // ignore old snapshot format
      repairedSnapshot = true;
    }
  }
  if (repairPanelReferences() > 0) {
    repairedSnapshot = true;
  }
  await renderAll(container);
  const input = container.querySelector("#chat-input");
  if (input) {
    input.value = snap.draft_text || "";
  }
  if (repairedSnapshot) {
    const status = container.querySelector("#chat-status");
    if (status) {
      status.textContent = "已自动修复部分失效会话引用";
      status.style.color = "var(--color-warning)";
    }
  }
}

function targetPanels() {
  if (state.sendMode === "selected") return state.panels.filter((p) => p.selected);
  return state.panels;
}

async function handleSend(container) {
  const status = container.querySelector("#chat-status");
  const busyPanels = state.panels.filter((p) => p.streaming?.busy);
  if (busyPanels.length) {
    const stopResults = await Promise.allSettled(
      busyPanels
        .filter((p) => p.streaming.stream_id)
        .map((p) => stopStream(p.streaming.stream_id)),
    );
    busyPanels.forEach((p) => {
      resetPanelStreamingState(p);
    });
    renderPanelAreas(container);
    renderFlags(container);
    const failedStops = stopResults.filter((r) => r.status === "rejected").length;
    status.textContent = failedStops
      ? `已本地停止，但有 ${failedStops} 个远端流停止失败`
      : "已停止全部进行中的生成";
    status.style.color = "var(--color-warning)";
    await persistSnapshot(container);
    return;
  }
  const text = String(container.querySelector("#chat-input").value || "").trim();
  if (!text) return;
  const targets = targetPanels();
  if (!targets.length) {
    status.textContent = "当前模式无可发送目标";
    status.style.color = "var(--color-warning)";
    return;
  }
  try {
    await sendToPanels(container, targets, text, state.attachments);
    container.querySelector("#chat-input").value = "";
    state.attachments = [];
    await renderAll(container);
    await updateToken(container);
    await persistSnapshot(container);
  } catch (e) {
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

async function sendToPanels(container, panels, text, attachments = []) {
  const status = container.querySelector("#chat-status");
  status.textContent = `并行发送到 ${panels.length} 个会话...`;
  status.style.color = "";
  const nowTs = Math.floor(Date.now() / 1000);
  const jobs = panels.map(async (panel) => {
    panel.messages = normalizeMessages(panel.messages);
    const optimisticUserId = `local-user-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    panel.messages.push({
      id: optimisticUserId,
      topic_id: panel.topic_id,
      role: "user",
      content: text,
      attachments: Array.isArray(attachments) ? attachments : [],
      created_at: nowTs,
    });
    panel.messages = normalizeMessages(panel.messages);
    if (panel.selected_message_id) {
      const selected = panel.messages.find((m) => m.id === panel.selected_message_id && m.role === "assistant");
      if (selected?.parent_id) {
        const variants = panel.messages
          .filter((m) => m.role === "assistant" && m.parent_id === selected.parent_id)
          .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
        const latest = variants[variants.length - 1];
        if (latest && latest.id !== selected.id) {
          try {
            await adoptBranchResult({
              target_topic_id: panel.topic_id,
              source_message_id: selected.id,
            });
            panel.messages = normalizeMessages(await getMessages(panel.topic_id));
          } catch {
            // best-effort: 上下文补齐失败时继续发送
          }
        }
      }
    }
    panel.streaming.busy = true;
    panel.streaming.text = "";
    try {
      const started = await sendMessageStreamStart({
        topic_id: panel.topic_id,
        content: text,
        provider_id: panel.provider_id || null,
        model: panel.model_override || null,
        attachments,
        temperature: null,
        top_p: null,
        max_tokens: null,
        context_window: activeAssistant()?.context_window ?? null,
        use_web_search: state.flags.webSearch,
        use_knowledge_base: false,
        use_mcp: state.flags.mcp,
      });
      panel.streaming.stream_id = started.stream_id;
      return { ok: true, panelId: panel.id };
    } catch (err) {
      panel.messages = normalizeMessages(panel.messages).filter((m) => m.id !== optimisticUserId);
      resetPanelStreamingState(panel);
      throw new Error(`[${panelDisplayName(panel)}] ${String(err)}`);
    }
  });
  const results = await Promise.allSettled(jobs);
  const failed = results
    .filter((r) => r.status === "rejected")
    .map((r) => r.reason?.message || String(r.reason));
  const startedCount = results.filter((r) => r.status === "fulfilled").length;
  if (failed.length) {
    status.textContent = startedCount > 0
      ? `部分会话发送失败：${failed.slice(0, 2).join("；")}`
      : `发送失败：${failed.slice(0, 2).join("；")}`;
    status.style.color = "var(--color-warning)";
  }
  if (startedCount === 0) {
    throw new Error(failed[0] || "发送失败");
  }
  renderPanelAreas(container, {
    forceBottomPanelIds: panels.map((p) => p.id),
    forceBottomModal: panels.some((p) => p.id === state.expandedPanelId),
  });
  renderFlags(container);
}

async function handlePanelSend(container, panelId, options = {}) {
  const panel = state.panels.find((p) => p.id === panelId);
  if (!panel) return;
  if (panel.streaming?.busy && panel.streaming.stream_id) {
    try {
      await stopStream(panel.streaming.stream_id);
    } catch {
      // best-effort: 即使远端停止失败，也要复位本地状态避免 UI 卡死
    }
    resetPanelStreamingState(panel);
    renderPanelAreas(container);
    renderFlags(container);
    await persistSnapshot(container);
    return;
  }
  const text = String(panel.draft || "").trim();
  if (!text) return;
  try {
    const useAttachments = !!options.useAttachments;
    await sendToPanels(container, [panel], text, useAttachments ? (panel.attachments || []) : []);
    panel.draft = "";
    if (useAttachments) {
      panel.attachments = [];
    }
    await renderAll(container);
    await persistSnapshot(container);
  } catch (e) {
    const status = container.querySelector("#chat-status");
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

async function handleClearContext(container, modals) {
  const panel = highlightedPanel();
  if (!panel) return;
  const ok = await showConfirmDialog(modals, "清上下文", "仅保留当前会话最近 2 条消息，继续吗？");
  if (!ok) return;
  await clearTopicMessages(panel.topic_id, 2);
  panel.messages = normalizeMessages(await getMessages(panel.topic_id));
  repairPanelSelectedMessage(panel);
  renderPanels(container);
  await persistSnapshot(container);
}

async function handleFork(container, modals) {
  const panel = highlightedPanel();
  if (!panel) return;
  const anchorId = panel.selected_message_id || panel.messages[panel.messages.length - 1]?.id;
  if (!anchorId) return;
  const label = await showPromptDialog(modals, {
    title: "分叉会话",
    message: "输入会话名称（可留空自动）",
    placeholder: "例如：方案 A",
    value: "",
  });
  const status = container.querySelector("#chat-status");
  try {
    const created = await forkFromMessage({
      source_topic_id: panel.topic_id,
      anchor_message_id: anchorId,
      branch_label: label || null,
    });
    state.collapsedPanelId = "";
    await reloadBranchesAndRepairSelection(container, {
      highlightTopicId: created.id,
      placeHighlightAtEnd: true,
      warnOnRepair: true,
    });
    status.textContent = "已创建会话分叉";
    status.style.color = "var(--color-success)";
    await persistSnapshot(container);
  } catch (e) {
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

async function handleForkFromMessage(container, modals, panel, anchorId) {
  if (!panel || !anchorId) return;
  const label = await showPromptDialog(modals, {
    title: "分叉会话",
    message: "输入会话名称（可留空自动）",
    placeholder: "例如：方案 A",
    value: "",
  });
  const status = container.querySelector("#chat-status");
  try {
    const created = await forkFromMessage({
      source_topic_id: panel.topic_id,
      anchor_message_id: anchorId,
      branch_label: label || null,
    });
    state.collapsedPanelId = "";
    await reloadBranchesAndRepairSelection(container, {
      highlightTopicId: created.id,
      placeHighlightAtEnd: true,
      warnOnRepair: true,
    });
    status.textContent = "已从该回复创建新会话分叉";
    status.style.color = "var(--color-success)";
    await persistSnapshot(container);
  } catch (e) {
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

async function handleAdopt(container) {
  const panel = highlightedPanel();
  if (!panel) return;
  const srcId = panel.selected_message_id || lastAssistantMessage(panel.messages)?.id;
  if (!srcId) return;
  const status = container.querySelector("#chat-status");
  try {
    await adoptBranchResult({
      target_topic_id: state.rootTopicId,
      source_message_id: srcId,
    });
    const toDeletePanels = state.panels.filter((p) => p.topic_id !== panel.topic_id);
    if (toDeletePanels.length) {
      const results = await Promise.allSettled(toDeletePanels.map((p) => deleteTopic(p.topic_id)));
      const failedNames = [];
      results.forEach((res, idx) => {
        if (res.status === "rejected") {
          failedNames.push(panelDisplayName(toDeletePanels[idx]));
        }
      });
      if (failedNames.length) {
        status.textContent = `已设为当前，但以下会话删除失败：${failedNames.join("、")}`;
        status.style.color = "var(--color-warning)";
      }
    }
    state.rootTopicId = panel.topic_id;
    state.collapsedPanelId = panel.id;
    await refreshTopicList();
    await ensurePanelsForRoot();
    state.panels = state.panels.filter((x) => x.topic_id === panel.topic_id);
    state.highlightedPanelId = state.panels[0]?.id || "";
    state.expandedPanelId = "";
    await reloadBranchesAndRepairSelection(container, { warnOnRepair: true });
    if (!status.textContent || !status.textContent.includes("删除失败")) {
      status.textContent = "已设为当前路线，并清理其它会话";
      status.style.color = "var(--color-success)";
    }
    await persistSnapshot(container);
  } catch (e) {
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

async function handleRemovePanel(container, modals, panelId) {
  const panel = state.panels.find((p) => p.id === panelId);
  if (!panel) return;
  const status = container.querySelector("#chat-status");
  if (panel.topic_id === state.rootTopicId) {
    status.textContent = "当前路线会话请在 Topics 中删除，这里仅支持移除其它会话";
    status.style.color = "var(--color-warning)";
    return;
  }
  const ok = await showConfirmDialog(
    modals,
    "移除会话",
    `移除会话「${panelDisplayName(panel)}」？此操作不可恢复。`,
    { danger: true, confirmText: "移除" },
  );
  if (!ok) return;
  try {
    state.panels = state.panels.filter((p) => p.id !== panel.id);
    if (state.highlightedPanelId === panel.id) {
      state.highlightedPanelId = state.panels[0]?.id || "";
    }
    if (state.expandedPanelId === panel.id) {
      state.expandedPanelId = "";
    }
    if (state.collapsedPanelId === panel.id) {
      state.collapsedPanelId = "";
    }
    renderPanelAreas(container);
    renderFlags(container);
    await deleteTopic(panel.topic_id);
    await reloadBranchesAndRepairSelection(container, { warnOnRepair: true });
    status.textContent = "会话已移除";
    status.style.color = "var(--color-success)";
    await persistSnapshot(container);
  } catch (e) {
    status.textContent = String(e);
    status.style.color = "var(--color-danger)";
  }
}

function pickVariantMessage(panel, currentId, step) {
  const current = panel.messages.find((m) => m.id === currentId);
  if (!current || current.role !== "assistant" || !current.parent_id) return null;
  const variants = panel.messages
    .filter((m) => m.role === "assistant" && m.parent_id === current.parent_id)
    .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
  const idx = variants.findIndex((m) => m.id === currentId);
  if (idx < 0) return null;
  const nextIdx = Math.min(Math.max(0, idx + step), variants.length - 1);
  return variants[nextIdx] || null;
}

async function bindStreamEvents(container) {
  for (const un of state.streamUnsubs) {
    try {
      un();
    } catch {
      // ignore
    }
  }
  state.streamUnsubs = [];
  const status = container.querySelector("#chat-status");
  const onDelta = await listen("chat_stream_delta", async (evt) => {
    const payload = evt.payload || {};
    const p = state.panels.find((x) => x.streaming.stream_id === payload.stream_id);
    if (!p) return;
    p.streaming.text += payload.delta || "";
    p.streaming.busy = true;
    renderPanelAreas(container, {
      forceBottomPanelIds: [p.id],
      forceBottomModal: p.id === state.expandedPanelId,
    });
    renderFlags(container);
  });
  const onDone = await listen("chat_stream_done", async (evt) => {
    const payload = evt.payload || {};
    const p = state.panels.find((x) => x.streaming.stream_id === payload.stream_id);
    if (!p) return;
    resetPanelStreamingState(p);
    try {
      p.messages = normalizeMessages(await getMessages(p.topic_id));
      repairPanelSelectedMessage(p);
    } catch {
      p.messages = normalizeMessages(p.messages);
    }
    renderPanelAreas(container, {
      forceBottomPanelIds: [p.id],
      forceBottomModal: p.id === state.expandedPanelId,
    });
    renderFlags(container);
    status.textContent = `会话 ${panelDisplayName(p)} 生成完成`;
    status.style.color = "var(--color-success)";
    await persistSnapshot(container);
  });
  const onErr = await listen("chat_stream_error", async (evt) => {
    const payload = evt.payload || {};
    const p = state.panels.find((x) => x.streaming.stream_id === payload.stream_id);
    if (!p) return;
    resetPanelStreamingState(p);
    renderPanelAreas(container, {
      forceBottomPanelIds: [p.id],
      forceBottomModal: p.id === state.expandedPanelId,
    });
    renderFlags(container);
    status.textContent = payload.error || "流式生成失败";
    status.style.color = "var(--color-danger)";
    await persistSnapshot(container);
  });
  const onStopped = await listen("chat_stream_stopped", async (evt) => {
    const payload = evt.payload || {};
    const p = state.panels.find((x) => x.streaming.stream_id === payload.stream_id);
    if (!p) return;
    resetPanelStreamingState(p);
    renderPanelAreas(container, {
      forceBottomPanelIds: [p.id],
      forceBottomModal: p.id === state.expandedPanelId,
    });
    renderFlags(container);
    status.textContent = "已停止生成";
    status.style.color = "var(--color-warning)";
    await persistSnapshot(container);
  });
  state.streamUnsubs = [onDelta, onDone, onErr, onStopped];
}

async function bindUi(container, modals) {
  container.querySelector("#chat-left-tabs").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-left-tab]");
    if (!btn) return;
    state.leftTab = btn.getAttribute("data-left-tab") || "topics";
    renderLeftTab(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-assistant-select").addEventListener("change", async (e) => {
    state.activeAssistantId = e.target.value;
    state.rootTopicId = "";
    state.collapsedPanelId = "";
    await refreshTopicList();
    await ensurePanelsForRoot();
    await renderAll(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-assistant-list").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-assistant-pick]");
    if (!btn) return;
    state.activeAssistantId = btn.getAttribute("data-assistant-pick");
    state.rootTopicId = "";
    state.collapsedPanelId = "";
    await refreshTopicList();
    await ensurePanelsForRoot();
    await renderAll(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-new-assistant").addEventListener("click", async () => {
    const payload = await showAssistantFormDialog({ mode: "create" });
    if (!payload) return;
    await createAssistant({
      name: payload.name,
      prompt: payload.prompt,
      default_provider_id: state.llm.default_provider_id || null,
      default_model: null,
      temperature: null,
      top_p: null,
      max_tokens: null,
      context_window: 20,
    });
    await bootstrap();
    await renderAll(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-edit-assistant").addEventListener("click", async () => {
    const a = activeAssistant();
    if (!a) return;
    const payload = await showAssistantFormDialog({
      mode: "edit",
      name: a.name || "",
      prompt: a.prompt || "",
    });
    if (!payload) return;
    await updateAssistant({ ...a, name: payload.name, prompt: payload.prompt });
    await bootstrap();
    await renderAll(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-new-topic").addEventListener("click", async () => {
    const title = await showPromptDialog(modals, {
      title: "新建会话",
      message: "请输入会话标题",
      value: "新会话",
    });
    if (title == null) return;
    const t = await createTopic({
      assistant_id: state.activeAssistantId,
      title: title.trim() || "新会话",
      model_override: null,
    });
    state.rootTopicId = t.id;
    state.collapsedPanelId = "";
    await refreshTopicList();
    await ensurePanelsForRoot();
    await renderAll(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-topic-list").addEventListener("click", async (e) => {
    const status = container.querySelector("#chat-status");
    const exportMdBtn = e.target.closest("[data-root-topic-export-md]");
    if (exportMdBtn) {
      const id = exportMdBtn.getAttribute("data-root-topic-export-md");
      try {
        const path = await exportTopic(id, "markdown");
        status.textContent = `已导出 MD: ${path}`;
        status.style.color = "var(--color-success)";
      } catch (e3) {
        status.textContent = String(e3);
        status.style.color = "var(--color-danger)";
      }
      return;
    }
    const exportJsonBtn = e.target.closest("[data-root-topic-export-json]");
    if (exportJsonBtn) {
      const id = exportJsonBtn.getAttribute("data-root-topic-export-json");
      try {
        const path = await exportTopic(id, "json");
        status.textContent = `已导出 JSON: ${path}`;
        status.style.color = "var(--color-success)";
      } catch (e4) {
        status.textContent = String(e4);
        status.style.color = "var(--color-danger)";
      }
      return;
    }
    const openBtn = e.target.closest("[data-root-topic-open]");
    if (openBtn) {
      state.rootTopicId = openBtn.getAttribute("data-root-topic-open");
      state.collapsedPanelId = "";
      await ensurePanelsForRoot();
      await renderAll(container);
      await persistSnapshot(container);
      return;
    }
    const renameBtn = e.target.closest("[data-root-topic-rename]");
    if (renameBtn) {
      const id = renameBtn.getAttribute("data-root-topic-rename");
      const t = state.rootTopics.find((x) => x.id === id);
      if (!t) return;
      const title = await showPromptDialog(modals, {
        title: "重命名会话",
        message: "请输入新标题",
        value: t.title || "",
      });
      if (title == null) return;
      await renameTopic(id, title.trim() || "新会话");
      await refreshTopicList();
      await ensurePanelsForRoot();
      await renderAll(container);
      await persistSnapshot(container);
      return;
    }
    const delBtn = e.target.closest("[data-root-topic-delete]");
    if (delBtn) {
      const id = delBtn.getAttribute("data-root-topic-delete");
      const ok = await showConfirmDialog(modals, "删除会话", "删除后不可恢复，继续吗？", { danger: true });
      if (!ok) return;
      state.panels = state.panels.filter((p) => p.topic_id !== id);
      if (state.highlightedPanelId && !state.panels.some((p) => p.id === state.highlightedPanelId)) {
        state.highlightedPanelId = state.panels[0]?.id || "";
      }
      if (state.expandedPanelId && !state.panels.some((p) => p.id === state.expandedPanelId)) {
        state.expandedPanelId = "";
      }
      if (state.collapsedPanelId && !state.panels.some((p) => p.id === state.collapsedPanelId)) {
        state.collapsedPanelId = "";
      }
      renderPanelAreas(container);
      renderFlags(container);
      await deleteTopic(id);
      if (state.rootTopicId === id) state.rootTopicId = "";
      await refreshTopicList();
      await ensurePanelsForRoot();
      await renderAll(container);
      await persistSnapshot(container);
    }
  });

  container.querySelector("#chat-panels").addEventListener("click", async (e) => {
    const status = container.querySelector("#chat-status");
    const panelEl = e.target.closest("[data-panel-id]");
    const panelIdFromDom = panelEl?.getAttribute("data-panel-id") || "";
    const panelFromDom = state.panels.find((p) => p.id === panelIdFromDom) || null;
    if (panelFromDom) {
      state.highlightedPanelId = panelFromDom.id;
    }
    const retryBtn = e.target.closest("[data-msg-retry]");
    if (retryBtn && panelFromDom) {
      const parentUserId = retryBtn.getAttribute("data-msg-retry");
      panelFromDom.streaming.busy = true;
      panelFromDom.streaming.text = "";
      try {
        const started = await regenerate({
          topic_id: panelFromDom.topic_id,
          parent_user_message_id: parentUserId,
          provider_id: panelFromDom.provider_id || null,
          model: panelFromDom.model_override || null,
          use_web_search: state.flags.webSearch,
          use_mcp: state.flags.mcp,
        });
        panelFromDom.streaming.stream_id = started.stream_id;
      } catch (err) {
        resetPanelStreamingState(panelFromDom);
        status.textContent = `重试失败：${String(err)}`;
        status.style.color = "var(--color-danger)";
      } finally {
        renderPanelAreas(container);
        renderFlags(container);
        await persistSnapshot(container);
      }
      return;
    }
    const msgForkBtn = e.target.closest("[data-msg-fork]");
    if (msgForkBtn && panelFromDom) {
      await handleForkFromMessage(container, modals, panelFromDom, msgForkBtn.getAttribute("data-msg-fork"));
      return;
    }
    const copyBtn = e.target.closest("[data-msg-copy]");
    if (copyBtn && panelFromDom) {
      const msg = panelFromDom.messages.find((m) => m.id === copyBtn.getAttribute("data-msg-copy"));
      if (msg) {
        await navigator.clipboard.writeText(msg.content || "");
        status.textContent = "已复制消息";
        status.style.color = "var(--color-success)";
      }
      return;
    }
    const editBtn = e.target.closest("[data-msg-edit]");
    if (editBtn && panelFromDom) {
      const userMsg = panelFromDom.messages.find((m) => m.id === editBtn.getAttribute("data-msg-edit"));
      if (!userMsg) return;
      if (panelFromDom.streaming?.busy && panelFromDom.streaming.stream_id) {
        await stopStream(panelFromDom.streaming.stream_id);
        panelFromDom.streaming.stream_id = "";
        panelFromDom.streaming.busy = false;
        panelFromDom.streaming.text = "";
      }
      panelFromDom.draft = userMsg.content || "";
      state.highlightedPanelId = panelFromDom.id;
      renderPanelAreas(container);
      await persistSnapshot(container);
      return;
    }
    const prevBtn = e.target.closest("[data-msg-variant-prev]");
    if (prevBtn && panelFromDom) {
      const target = pickVariantMessage(panelFromDom, prevBtn.getAttribute("data-msg-variant-prev"), -1);
      if (target) panelFromDom.selected_message_id = target.id;
      renderPanelAreas(container);
      await persistSnapshot(container);
      return;
    }
    const nextBtn = e.target.closest("[data-msg-variant-next]");
    if (nextBtn && panelFromDom) {
      const target = pickVariantMessage(panelFromDom, nextBtn.getAttribute("data-msg-variant-next"), 1);
      if (target) panelFromDom.selected_message_id = target.id;
      renderPanelAreas(container);
      await persistSnapshot(container);
      return;
    }
    const expandBtn = e.target.closest("[data-panel-expand]");
    if (expandBtn) {
      state.expandedPanelId = expandBtn.getAttribute("data-panel-expand") || "";
      state.modalAutoFollow = true;
      renderPanelAreas(container, { forceBottomModal: true });
      await persistSnapshot(container);
      return;
    }
    const sendBtn = e.target.closest("[data-panel-send]");
    if (sendBtn) {
      await handlePanelSend(container, sendBtn.getAttribute("data-panel-send"));
      return;
    }
    const stopBtn = e.target.closest("[data-panel-stop]");
    if (stopBtn) {
      await handlePanelSend(container, stopBtn.getAttribute("data-panel-stop"));
      return;
    }
    const adoptBtn = e.target.closest("[data-panel-adopt]");
    if (adoptBtn) {
      state.highlightedPanelId = adoptBtn.getAttribute("data-panel-adopt") || state.highlightedPanelId;
      await handleAdopt(container);
      return;
    }
    const removeBtn = e.target.closest("[data-panel-remove]");
    if (removeBtn) {
      await handleRemovePanel(container, modals, removeBtn.getAttribute("data-panel-remove"));
      return;
    }
    const msgEl = e.target.closest("[data-panel-msg-id]");
    if (msgEl) {
      if (!panelEl) return;
      const panelId = panelEl.getAttribute("data-panel-id");
      const panel = state.panels.find((p) => p.id === panelId);
      if (!panel) return;
      panel.selected_message_id = msgEl.getAttribute("data-panel-msg-id");
      state.highlightedPanelId = panelId;
      renderPanelAreas(container);
      await persistSnapshot(container);
    }
  });

  container.querySelector("#chat-panels").addEventListener("change", async (e) => {
    const check = e.target.closest("[data-panel-select]");
    if (check) {
      const panel = state.panels.find((p) => p.id === check.getAttribute("data-panel-select"));
      if (!panel) return;
      panel.selected = !!check.checked;
      renderFlags(container);
      await persistSnapshot(container);
      return;
    }
    const modelInput = e.target.closest("[data-panel-model]");
    if (modelInput) {
      const panel = state.panels.find((p) => p.id === modelInput.getAttribute("data-panel-model"));
      if (!panel) return;
      panel.model_override = modelInput.value.trim();
      await persistSnapshot(container);
      return;
    }
    const providerSel = e.target.closest("[data-panel-provider]");
    if (providerSel) {
      const panel = state.panels.find((p) => p.id === providerSel.getAttribute("data-panel-provider"));
      if (!panel) return;
      panel.provider_id = providerSel.value || null;
      await persistSnapshot(container);
    }
  });
  container.querySelector("#chat-panels").addEventListener("input", async (e) => {
    const inputEl = e.target.closest("[data-panel-input]");
    if (!inputEl) return;
    const panel = state.panels.find((p) => p.id === inputEl.getAttribute("data-panel-input"));
    if (!panel) return;
    panel.draft = inputEl.value || "";
    await persistSnapshot(container);
  });
  container.querySelector("#chat-panels").addEventListener("keydown", (e) => {
    const inputEl = e.target.closest("[data-panel-input]");
    if (!inputEl) return;
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handlePanelSend(container, inputEl.getAttribute("data-panel-input")).catch(() => {});
    }
  });

  container.querySelector("#chat-panel-modal").addEventListener("click", async (e) => {
    const closeBtn = e.target.closest("button[data-panel-modal-close]");
    const isOverlayBlank = e.target.matches(".chat-panel-modal-overlay[data-panel-modal-close]");
    if (closeBtn || isOverlayBlank) {
      state.expandedPanelId = "";
      renderExpandedModal(container);
      await persistSnapshot(container);
      return;
    }
    const sendBtn = e.target.closest("#chat-modal-panel-send");
    if (sendBtn) {
      await handlePanelSend(container, state.expandedPanelId, { useAttachments: true });
      return;
    }
    const attachBtn = e.target.closest("#chat-modal-panel-attach");
    if (attachBtn) {
      const input = container.querySelector("#chat-modal-panel-attach-input");
      if (input) input.click();
      return;
    }
    const removeAttachBtn = e.target.closest("[data-panel-attachment-remove]");
    if (removeAttachBtn && state.expandedPanelId) {
      const raw = removeAttachBtn.getAttribute("data-panel-attachment-remove") || "";
      const [panelId, idxText] = raw.split(":");
      const idx = Number.parseInt(idxText || "", 10);
      const panel = state.panels.find((p) => p.id === panelId);
      if (!panel || Number.isNaN(idx)) return;
      panel.attachments.splice(idx, 1);
      renderPanelAreas(container);
      await persistSnapshot(container);
    }
  });
  container.querySelector("#chat-panel-modal").addEventListener("change", async (e) => {
    const inputEl = e.target.closest("#chat-modal-panel-attach-input");
    if (!inputEl || !state.expandedPanelId) return;
    const panel = state.panels.find((p) => p.id === state.expandedPanelId);
    if (!panel) return;
    const files = Array.from(inputEl.files || []).slice(0, 6);
    const built = [];
    for (const f of files) {
      built.push(await readAttachment(f));
    }
    panel.attachments = built;
    renderPanelAreas(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-panel-modal").addEventListener("input", async (e) => {
    const inputEl = e.target.closest("#chat-modal-panel-input");
    if (!inputEl || !state.expandedPanelId) return;
    const panel = state.panels.find((p) => p.id === state.expandedPanelId);
    if (!panel) return;
    panel.draft = inputEl.value || "";
    await persistSnapshot(container);
  });
  container.querySelector("#chat-panel-modal").addEventListener("keydown", (e) => {
    const inputEl = e.target.closest("#chat-modal-panel-input");
    if (!inputEl || !state.expandedPanelId) return;
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handlePanelSend(container, state.expandedPanelId, { useAttachments: true }).catch(() => {});
    }
  });
  document.addEventListener("keydown", async (e) => {
    if (e.key !== "Escape" || !state.expandedPanelId) return;
    state.expandedPanelId = "";
    renderExpandedModal(container);
    await persistSnapshot(container);
  });

  container.querySelectorAll('input[name="chat-send-mode"]').forEach((el) => {
    el.addEventListener("change", async () => {
      state.sendMode = ["broadcast", "selected"].includes(el.value) ? el.value : "broadcast";
      renderFlags(container);
      await persistSnapshot(container);
    });
  });

  container.querySelector("#chat-toggle-search").addEventListener("click", async () => {
    state.flags.webSearch = !state.flags.webSearch;
    renderFlags(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-settings-mcp-tools").addEventListener("click", async () => {
    const status = container.querySelector("#chat-status");
    try {
      const tools = await listMcpTools();
      const names = tools.map((t) => `- ${t.name || "(unknown)"}`).join("\n");
      await showAlertDialog(modals, "MCP 工具", names || "当前无可用工具");
    } catch (e2) {
      status.textContent = String(e2);
      status.style.color = "var(--color-danger)";
    }
  });

  container.querySelector("#chat-setting-message-style").addEventListener("change", async (e) => {
    state.settings.message_style = e.target.value === "list" ? "list" : "bubble";
    await saveChatSettings(state.settings);
    renderPanelAreas(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-setting-markdown").addEventListener("change", async (e) => {
    state.settings.markdown_input = !!e.target.checked;
    await saveChatSettings(state.settings);
    renderPanelAreas(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-setting-code-wrap").addEventListener("change", async (e) => {
    state.settings.code_wrap = !!e.target.checked;
    await saveChatSettings(state.settings);
    renderPanelAreas(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-setting-use-mcp").addEventListener("change", async (e) => {
    state.flags.mcp = !!e.target.checked;
    renderFlags(container);
    await persistSnapshot(container);
  });

  container.querySelector("#chat-delete-assistant").addEventListener("click", async () => {
    const a = activeAssistant();
    if (!a) return;
    const ok = await showConfirmDialog(
      modals,
      "删除助手",
      `删除助手「${a.name}」及全部会话？`,
      { danger: true },
    );
    if (!ok) return;
    await deleteAssistant(a.id);
    await bootstrap();
    await renderAll(container);
    await persistSnapshot(container);
  });

  const attachInput = container.querySelector("#chat-attach-input");
  container.querySelector("#chat-attach").addEventListener("click", () => attachInput.click());
  attachInput.addEventListener("change", async () => {
    const files = Array.from(attachInput.files || []).slice(0, 8);
    const items = [];
    for (const file of files) {
      items.push(await readAttachment(file));
    }
    state.attachments = items;
    renderAttachments(container);
    await persistSnapshot(container);
  });
  container.querySelector("#chat-attachments").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-attachment-remove]");
    if (!btn) return;
    const idx = Number.parseInt(btn.getAttribute("data-attachment-remove"), 10);
    if (Number.isNaN(idx)) return;
    state.attachments.splice(idx, 1);
    renderAttachments(container);
    await persistSnapshot(container);
  });

  const input = container.querySelector("#chat-input");
  input.addEventListener("input", () => {
    state.draft = input.value || "";
    updateToken(container).catch(() => {});
    persistSnapshot(container);
  });
  input.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSend(container).catch(() => {});
    }
  });
  container.querySelector("#chat-send").addEventListener("click", () => handleSend(container));
}

export async function renderChat(container, modals = {}) {
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载 Chat…</p>`;
  try {
    await bootstrap();
    container.innerHTML = shellHtml();
    await renderAll(container);
    await bindStreamEvents(container);
    await restoreSnapshot(container);
    await renderAll(container);
    scrollPanelsToBottom(container);
    await bindUi(container, modals);
    await updateToken(container);
    await persistSnapshot(container);
  } catch (e) {
    container.innerHTML = `<div class="chat-empty"><p>${escapeHtml(String(e))}</p></div>`;
  }
}

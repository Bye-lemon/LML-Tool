import { invoke } from "@tauri-apps/api/core";
import { PageAgent } from "page-agent";

/** PageAgent 实例（面板挂在 document.body，离开应用时释放） */
let homePageAgentRef = null;
let homePageAgentKey = "";
let homePageAgentUnloadRegistered = false;
let homePageAgentPanelVisible = false;
/** @type {HTMLButtonElement | null} */
let pageAgentToggleBtnRef = null;

export function setPageAgentToggleBtnRef(btn) {
  pageAgentToggleBtnRef = btn;
}

export function syncPageAgentToggleButton() {
  const btn = pageAgentToggleBtnRef;
  if (!btn) return;
  btn.title = homePageAgentPanelVisible ? "隐藏页面自动化" : "页面自动化";
  btn.setAttribute("aria-pressed", homePageAgentPanelVisible ? "true" : "false");
  btn.setAttribute("aria-label", homePageAgentPanelVisible ? "隐藏页面自动化面板" : "显示页面自动化面板");
  btn.classList.toggle("active", homePageAgentPanelVisible);
}

export function isHomePageAgentDisposed() {
  return !!homePageAgentRef?.disposed;
}

export function getHomePageAgentPanelVisible() {
  return homePageAgentPanelVisible;
}

export function setHomePageAgentPanelVisible(visible) {
  homePageAgentPanelVisible = visible;
}

export function disposeHomePageAgent() {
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

export function normalizeLlmSettings(cfg) {
  const out = cfg && typeof cfg === "object" ? cfg : {};
  if (typeof out.base_url !== "string") out.base_url = "";
  if (typeof out.api_key !== "string") out.api_key = "";
  if (typeof out.model !== "string") out.model = "";
  return out;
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
  const c = normalizeLlmSettings(cfg);
  const baseURL = normalizeOpenAiBaseUrlForPageAgent(c.base_url);
  const model = String(c.model || "").trim();
  if (!baseURL) {
    return { ok: false, message: "请先在设置 → 通用 中填写页面自动化 LLM 的接口地址（Base URL）。" };
  }
  if (!model) {
    return { ok: false, message: "请先在设置 → 通用 中填写页面自动化 LLM 的模型名称。" };
  }
  if (!String(c.api_key || "").trim()) {
    return { ok: false, message: "请先在设置 → 通用 中填写页面自动化 LLM 的 API Key。" };
  }
  return { ok: true, baseURL, model, apiKey: c.api_key };
}

function makeHomePageAgentCacheKey(info) {
  const key = String(info.apiKey || "");
  const suffix = key.length <= 4 ? key : key.slice(-4);
  return `${info.baseURL}|${info.model}|${suffix}`;
}

export async function ensureHomePageAgentFromSettings() {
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
    apiKey: info.apiKey,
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

import { getLlmSettings } from "@/lib/tauri-commands";
import { createOpenAiFetch, normalizeLlmSettings, normalizeOpenAiBaseUrlForPageAgent } from "@/lib/llm-settings";

export { normalizeLlmSettings, type LlmSettingsShape } from "@/lib/llm-settings";

interface PageAgentReadyOk {
  ok: true;
  baseURL: string;
  model: string;
  apiKey: string;
  endpointInput: string;
}

interface PageAgentReadyFail {
  ok: false;
  message: string;
}

type PageAgentReady = PageAgentReadyOk | PageAgentReadyFail;

type PageAgentInstance = {
  disposed?: boolean;
  panel?: { show?: () => void; hide?: () => void; dispose?: () => void };
  dispose?: () => void;
  addEventListener: (type: "dispose", listener: () => void) => void;
};

let homePageAgentRef: PageAgentInstance | null = null;
let homePageAgentKey = "";
let homePageAgentUnloadRegistered = false;
let homePageAgentPanelVisible = false;
let pageAgentToggleBtnRef: HTMLButtonElement | null = null;
let pageAgentModulePromise: Promise<typeof import("page-agent")> | null = null;

async function loadPageAgentModule() {
  if (!pageAgentModulePromise) {
    pageAgentModulePromise = import("page-agent");
  }
  return pageAgentModulePromise;
}

export function setPageAgentToggleBtnRef(btn: HTMLButtonElement | null): void {
  pageAgentToggleBtnRef = btn;
}

export function syncPageAgentToggleButton(): void {
  const btn = pageAgentToggleBtnRef;
  if (!btn) return;
  btn.title = homePageAgentPanelVisible ? "隐藏页面自动化" : "页面自动化";
  btn.setAttribute("aria-pressed", homePageAgentPanelVisible ? "true" : "false");
  btn.setAttribute("aria-label", homePageAgentPanelVisible ? "隐藏页面自动化面板" : "显示页面自动化面板");
  btn.classList.toggle("active", homePageAgentPanelVisible);
}

export function isHomePageAgentDisposed(): boolean {
  return !!homePageAgentRef?.disposed;
}

export function getHomePageAgentPanelVisible(): boolean {
  return homePageAgentPanelVisible;
}

export function setHomePageAgentPanelVisible(visible: boolean): void {
  homePageAgentPanelVisible = visible;
}

export function disposeHomePageAgent(): void {
  if (!homePageAgentRef) return;
  try {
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

function registerHomePageAgentUnloadOnce(): void {
  if (homePageAgentUnloadRegistered || typeof window === "undefined") return;
  homePageAgentUnloadRegistered = true;
  window.addEventListener("beforeunload", () => disposeHomePageAgent());
}

function getPageAgentReadyFromLlmCfg(cfg: unknown): PageAgentReady {
  const c = normalizeLlmSettings(cfg);
  const baseURL = normalizeOpenAiBaseUrlForPageAgent(c.base_url ?? "");
  const model = String(c.model || "").trim();
  if (!baseURL) {
    return { ok: false, message: "请先在设置 → AI 与集成 → 页面自动化 中填写页面自动化 LLM 的接口地址（Base URL）。" };
  }
  if (!model) {
    return { ok: false, message: "请先在设置 → AI 与集成 → 页面自动化 中填写页面自动化 LLM 的模型名称。" };
  }
  if (!String(c.api_key || "").trim()) {
    return { ok: false, message: "请先在设置 → AI 与集成 → 页面自动化 中填写页面自动化 LLM 的 API Key。" };
  }
  return { ok: true, baseURL, model, apiKey: c.api_key!, endpointInput: c.base_url! };
}

function makeHomePageAgentCacheKey(info: PageAgentReadyOk): string {
  const key = String(info.apiKey || "");
  return JSON.stringify([info.endpointInput, info.model, key]);
}

export async function ensureHomePageAgentFromSettings(): Promise<
  PageAgentReadyFail | { ok: true; agent: PageAgentInstance } | (PageAgentReadyOk & { agent: PageAgentInstance })
> {
  let llmCfg: unknown;
  try {
    llmCfg = await getLlmSettings();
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
  const { PageAgent } = await loadPageAgentModule();
  const agent = new PageAgent({
    baseURL: info.baseURL,
    model: info.model,
    apiKey: info.apiKey,
    customFetch: createOpenAiFetch(info.endpointInput),
    language: "zh-CN",
    experimentalScriptExecutionTool: false,
    instructions: {
      system:
        "你是「英平的工具箱」桌面应用内的页面自动化助手，通过页面上标注的交互元素索引完成点击、输入、选择、滚动等操作。界面包含左侧工具导航与主内容区。用简短中文说明进展；不确定时先观察再操作。",
    },
  }) as PageAgentInstance;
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

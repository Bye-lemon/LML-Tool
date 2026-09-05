export interface LlmSettingsShape {
  base_url?: string;
  api_key?: string;
  model?: string;
}

export function normalizeLlmSettings(cfg: unknown): LlmSettingsShape {
  const out = cfg && typeof cfg === "object" ? ({ ...(cfg as LlmSettingsShape) } as LlmSettingsShape) : {};
  if (typeof out.base_url !== "string") out.base_url = "";
  if (typeof out.api_key !== "string") out.api_key = "";
  if (typeof out.model !== "string") out.model = "";
  return out;
}

export function normalizeOpenAiEndpoint(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  let s = raw.trim();
  const exact = s.endsWith("#");
  if (exact) s = s.replace(/#+$/, "").trim();
  s = s.replace(/\/+$/, "");
  if (!s) return "";
  if (exact || s.endsWith("/chat/completions")) return s;
  return `${s.endsWith("/v1") ? s : `${s}/v1`}/chat/completions`;
}

export function normalizeOpenAiBaseUrlForPageAgent(raw: string): string {
  const endpoint = normalizeOpenAiEndpoint(raw);
  const suf = "/chat/completions";
  return endpoint.endsWith(suf) ? endpoint.slice(0, -suf.length) : endpoint;
}

/** PageAgent appends /chat/completions itself; exact endpoints use this adapter. */
export function createOpenAiFetch(raw: string, send: typeof fetch = globalThis.fetch): typeof fetch {
  const endpoint = normalizeOpenAiEndpoint(raw);
  return (_input, init) => send(endpoint, init);
}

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

export function normalizeOpenAiBaseUrlForPageAgent(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  let s = raw.trim();
  if (s.endsWith("#")) s = s.slice(0, -1).trim();
  s = s.replace(/\/+$/, "");
  const suf = "/chat/completions";
  if (s.endsWith(suf)) s = s.slice(0, -suf.length).replace(/\/+$/, "");
  if (!s.endsWith("/v1")) s = `${s}/v1`;
  return s;
}

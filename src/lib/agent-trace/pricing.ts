import type { TracePrice } from "@/lib/generated/ipc-types";

export const LITELLM_SOURCE = "https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json";
export function priceLabel(p: TracePrice) {
  if (p.source === "binding") return "目录绑定";
  return p.source === "custom" ? (p.snapshot ? "固定价目快照" : "自定义价格") : "LiteLLM";
}

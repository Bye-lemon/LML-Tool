import type { TracePriceBinding, TracePricePolicy } from "@/lib/generated/ipc-types";

export type PriceContext = { application: string; sourceId: string };
export const emptyPricePolicy: TracePricePolicy = { providerOrder: [], bindings: [] };
export function bindingKey(b: TracePriceBinding) {
  return JSON.stringify([b.model.trim(), b.provider.trim().toLowerCase(), b.application, b.sourceId]);
}

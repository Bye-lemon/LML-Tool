import type { TracePrice, TracePriceBinding, TracePricePolicy } from "@/lib/generated/ipc-types";

export type PriceContext = { application: string; sourceId: string };
export type ResolvedPrice = TracePrice & {
  binding?: TracePriceBinding;
  missingTarget?: boolean;
  preferenceRank?: number;
};
export const emptyPricePolicy: TracePricePolicy = { providerOrder: [], bindings: [] };
export function bindingKey(b: TracePriceBinding) {
  return JSON.stringify([b.model.trim(), b.provider.trim().toLowerCase(), b.application, b.sourceId]);
}
export function bindingScope(b: TracePriceBinding) {
  return b.sourceId ? 2 : b.application ? 1 : 0;
}

// Resolve references afresh for each catalog version. Never copy a rate into the saved policy.
export function resolvePrices(prices: TracePrice[], policy: TracePricePolicy, context?: PriceContext): ResolvedPrice[] {
  const catalog = prices.filter((p) => p.source !== "custom" && p.source !== "binding");
  const result: ResolvedPrice[] = prices.map((p) => {
    const rank = policy.providerOrder.findIndex((v) => v.toLowerCase() === p.provider.toLowerCase());
    return { ...p, preferenceRank: rank < 0 ? undefined : rank };
  });
  for (const binding of policy.bindings) {
    if (binding.application && binding.application !== context?.application) continue;
    if (binding.sourceId && binding.sourceId !== context?.sourceId) continue;
    const target = catalog.find(
      (p) => p.provider.toLowerCase() === binding.targetProvider.toLowerCase() && p.model === binding.targetModel,
    );
    result.push({
      ...(target ?? {
        model: binding.targetModel,
        provider: binding.targetProvider,
        input: 0,
        cached: 0,
        output: 0,
        cacheWrite: null,
        longThreshold: null,
        longInputMultiplier: 1,
        longOutputMultiplier: 1,
        checkedAt: "",
        snapshot: "",
        rates: [],
        warnings: [],
        aliases: [],
        cacheWriteAmbiguous: false,
      }),
      source: "binding",
      binding,
      missingTarget: !target,
    });
  }
  return result;
}

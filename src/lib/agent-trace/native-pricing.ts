import { invokeCommand } from "@/lib/command-error";
import type { TraceSummary, TracePrice, TraceModelUsage, TracePriceBinding } from "@/lib/generated/ipc-types";

export type NativePrice = TracePrice & {
  binding: TracePriceBinding | null;
  missingTarget: boolean;
  preferenceRank: number | null;
};
export type NativeCost = {
  rows: {
    usage: TraceModelUsage;
    price: (TracePrice & { binding?: TracePriceBinding | null; missingTarget?: boolean }) | null;
    usd: number | null;
    reason: string;
    long: boolean;
    pricedTokens: number;
    matchNote: string;
  }[];
  usd: number | null;
  complete: boolean;
  coverage: number | null;
};
export const emptyNativeCost: NativeCost = { rows: [], usd: null, complete: false, coverage: null };
export function calculateTracePricing(
  summary: TraceSummary,
  context?: { application: string; sourceId: string },
): Promise<NativeCost> {
  return invokeCommand("agent_trace_pricing", { summary, context: context ?? null });
}

export function matchTracePrice(
  model: string,
  provider: string,
  context?: { application: string; sourceId: string },
): Promise<NativePrice | null> {
  return invokeCommand("agent_trace_match_price", { model, provider, context: context ?? null });
}

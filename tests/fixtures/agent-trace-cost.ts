import type { NativeCost } from "@/lib/agent-trace/native-pricing";
import { analysis } from "./agent-trace-data";

/** Presentation fixture. Valuation behavior is covered by the Rust oracle cases. */
export const unknownFixtureCost: NativeCost = {
  rows: analysis.summary.models.map((usage) => ({
    usage,
    price: null,
    usd: null,
    reason: "未匹配唯一价目",
    long: false,
    pricedTokens: 0,
    matchNote: "",
  })),
  usd: null,
  complete: false,
  coverage: 0,
};

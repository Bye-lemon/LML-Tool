import type { TracePrice, TracePriceStatus } from "@/lib/generated/ipc-types";
export const fixturePrice: TracePrice = {
  model: "gpt-5.3-codex",
  provider: "openai",
  input: 1.75,
  cached: 0.175,
  cacheWrite: null,
  output: 14,
  longThreshold: null,
  longInputMultiplier: 1,
  longOutputMultiplier: 1,
  source: "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
  checkedAt: "2026-09-21",
  snapshot: "fixture-price-version",
  aliases: [],
  warnings: [],
  cacheWriteAmbiguous: false,
  rates: [
    { kind: "input", tier: "standard", aboveTokens: 0, upToTokens: null, usdPerMillion: 1.75 },
    { kind: "cached", tier: "standard", aboveTokens: 0, upToTokens: null, usdPerMillion: 0.175 },
    { kind: "output", tier: "standard", aboveTokens: 0, upToTokens: null, usdPerMillion: 14 },
  ],
};
export const fixturePriceStatus: TracePriceStatus = {
  source: fixturePrice.source,
  checkedAt: fixturePrice.checkedAt,
  snapshot: fixturePrice.snapshot,
  models: 1,
  providers: 1,
  skipped: 0,
  bundled: true,
};

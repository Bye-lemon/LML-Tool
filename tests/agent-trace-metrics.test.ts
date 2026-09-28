import { expect, it } from "vitest";
import { costRows, tokenParts } from "@/lib/agent-trace/metrics";
import type { TraceModelUsage } from "@/lib/generated/ipc-types";
import { fixturePrice } from "./fixtures/agent-trace-pricing";

const usage: TraceModelUsage = {
  model: "gpt-5.3-codex",
  provider: "openai",
  serviceTier: "default",
  contextBand: "short",
  contextKnown: true,
  sessionLongContext: false,
  pricingBuckets: [],
  maxContextTokens: 1000,
  points: 1,
  tokens: { input: 1000, cached: 400, cacheWrite: 0, output: 200, reasoning: 100 },
};
it("counts cached input and reasoning as subsets when pricing and charting", () => {
  expect(costRows([usage], [fixturePrice])[0].usd).toBeCloseTo((600 * 1.75 + 400 * 0.175 + 200 * 14) / 1e6);
  expect(tokenParts(usage.tokens).reduce((n, p) => n + p.value, 0)).toBe(1200);
});
it("keeps missing prices and inconsistent counters unknown", () => {
  expect(costRows([{ ...usage, provider: "private" }], [])[0].usd).toBeNull();
  expect(costRows([{ ...usage, model: "unknown" }], [])[0].usd).toBeNull();
  expect(costRows([{ ...usage, tokens: { ...usage.tokens, cached: 1001 } }], [])[0].usd).toBeNull();
});
it("does not invent a universal multiplier for an unpriced service tier", () => {
  const result = costRows([{ ...usage, serviceTier: "priority" }], [fixturePrice])[0];
  expect(result.usd).toBeNull();
  expect(result.reason).toContain("服务等级");
});

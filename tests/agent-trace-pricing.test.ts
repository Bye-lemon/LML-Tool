import { resolvePrices, emptyPricePolicy } from "@/lib/agent-trace/price-policy";
import { expect, it } from "vitest";
import { costRows, matchPrice } from "@/lib/agent-trace/pricing";
import { costTotal } from "@/lib/agent-trace/metrics";
import { renderTraceReport } from "@/lib/agent-trace/report";
import { fixturePrice } from "./fixtures/agent-trace-pricing";
import { analysis } from "./fixtures/agent-trace-data";
import type { TraceModelUsage, TracePriceRate } from "@/lib/generated/ipc-types";
const tokens = { input: 100, cached: 20, cacheWrite: 0, output: 10, reasoning: 4 };
const usage: TraceModelUsage = {
  model: fixturePrice.model,
  provider: "openai",
  serviceTier: "standard",
  contextBand: "short",
  contextKnown: true,
  sessionLongContext: false,
  maxContextTokens: 100,
  points: 1,
  tokens,
  pricingBuckets: [{ contextTokens: 100, tokens }],
};
const rate = (kind: string, value: number, aboveTokens = 0, tier = "standard"): TracePriceRate => ({
  kind,
  tier,
  usdPerMillion: value,
  aboveTokens,
  upToTokens: null,
});
it("resolves scoped live bindings for Codex, WorkBuddy and DSH and keeps explicit providers isolated", () => {
  const target = { ...fixturePrice, model: "canonical" };
  const binding = {
    model: "deployment",
    provider: "",
    application: "",
    sourceId: "",
    targetProvider: target.provider,
    targetModel: target.model,
  };
  const u = { ...usage, model: "deployment", provider: "" };
  for (const application of ["codex", "workbuddy", "dsh", "deepseek-harness"]) {
    const scoped = { ...binding, application, sourceId: "source-1", targetModel: "scoped" };
    const policy = { providerOrder: [], bindings: [binding, { ...binding, application, targetModel: "app" }, scoped] };
    const cards = [target, { ...target, model: "app" }, { ...target, model: "scoped" }];
    expect(matchPrice(u, resolvePrices(cards, policy, { application, sourceId: "source-1" }))?.model).toBe("scoped");
    expect(matchPrice(u, resolvePrices(cards, policy, { application, sourceId: "other" }))?.model).toBe("app");
    expect(matchPrice(u, resolvePrices(cards, policy, { application: "unrelated", sourceId: "source-1" }))?.model).toBe(
      "canonical",
    );
    expect(
      matchPrice({ ...u, provider: "explicit" }, resolvePrices(cards, policy, { application, sourceId: "source-1" })),
    ).toBeNull();
  }
});
it("follows refreshed catalog prices, keeps frozen overrides unchanged, and fails closed on a removed target", () => {
  const binding = {
    model: "deployment",
    provider: "gateway",
    application: "",
    sourceId: "",
    targetProvider: fixturePrice.provider,
    targetModel: fixturePrice.model,
  };
  const policy = { providerOrder: [], bindings: [binding] };
  const u = { ...usage, model: binding.model, provider: binding.provider };
  const frozen = { ...fixturePrice, model: "frozen", provider: "gateway", source: "custom" };
  const refreshed = {
    ...fixturePrice,
    rates: [rate("input", 10), rate("cached", 0), rate("output", 20)],
    snapshot: "new",
  };
  const rows = resolvePrices([refreshed, frozen], policy);
  expect(costRows([u], rows)[0].usd).toBeCloseTo(1000 / 1e6);
  expect(matchPrice(u, rows)?.snapshot).toBe("new");
  expect(matchPrice({ ...u, model: "frozen" }, rows)?.snapshot).toBe(frozen.snapshot);
  const removed = costRows([u], resolvePrices([{ ...refreshed, model: u.model, provider: u.provider }], policy))[0];
  expect(removed.usd).toBeNull();
  expect(removed.reason).toContain("不存在");
});
it("learns new provider namespaces from catalog data without a model-family table", () => {
  const card = { ...fixturePrice, provider: "new-lab", model: "new-lab/novel-9000" };
  expect(matchPrice({ provider: "", model: "novel-9000" }, [card])).toBe(card);
  expect(matchPrice({ provider: "", model: "novel-9000:fast" }, [card])).toBeNull();
});
it("exports resolved rate evidence without disclosing source IDs or deployment aliases", () => {
  const binding = {
    model: "private-deployment",
    provider: "private-gateway",
    application: "dsh",
    sourceId: "private-source-id",
    targetProvider: fixturePrice.provider,
    targetModel: fixturePrice.model,
  };
  const u = { ...usage, model: binding.model, provider: binding.provider };
  const prices = resolvePrices(
    [fixturePrice],
    { providerOrder: [], bindings: [binding] },
    { application: "dsh", sourceId: binding.sourceId },
  );
  const html = renderTraceReport({ ...analysis, summary: { ...analysis.summary, models: [u] } }, prices, "会话");
  expect(html).toContain(fixturePrice.snapshot);
  expect(html).toContain(fixturePrice.model);
  expect(html).toContain("usdPerMillion");
  expect(html).not.toContain(binding.model);
  expect(html).not.toContain(binding.provider);
  expect(html).not.toContain(binding.sourceId);
});
it("scopes custom overrides and explicit aliases to the logged provider", () => {
  const other = { ...fixturePrice, provider: "private", source: "custom", input: 100 };
  expect(matchPrice(usage, [fixturePrice, other])).toBe(fixturePrice);
  const aliased = { ...fixturePrice, model: "openai/canonical", aliases: [fixturePrice.model] };
  expect(matchPrice(usage, [aliased])).toBe(aliased);
  expect(matchPrice({ ...usage, provider: "" }, [fixturePrice])).toBe(fixturePrice);
  expect(matchPrice(usage, [aliased, { ...aliased, model: "another" }])).toBeNull();
  expect(matchPrice(usage, [{ ...fixturePrice, source: "custom", provider: "" }])).toBeNull();
});
it("uses configured provider priority only when the logged provider is missing", () => {
  const relay = { ...fixturePrice, provider: "aaa-relay" };
  const missing = { ...usage, provider: " " };
  const prices = resolvePrices([relay, fixturePrice], { ...emptyPricePolicy, providerOrder: ["openai"] });
  expect(matchPrice(missing, prices)?.provider).toBe("openai");
  expect(costRows([missing], prices)[0]).toMatchObject({ reason: "", price: expect.objectContaining(fixturePrice) });
  expect(costRows([missing], prices)[0].usd).not.toBeNull();
  expect(costRows([missing], prices)[0].matchNote).toContain("配置优先级");
  expect(matchPrice({ ...usage, provider: "missing-provider" }, [fixturePrice])).toBeNull();
});
it("uses deterministic provider order when there is no official candidate", () => {
  const a = { ...fixturePrice, provider: "alpha", model: "shared-model" };
  const b = { ...a, provider: "beta" };
  const missing = { ...usage, provider: "", model: "shared-model" };
  expect(matchPrice(missing, [b, a])).toBe(a);
  expect(matchPrice(missing, [a, b])).toBe(a);
  expect(costRows([missing], [b, a])[0].matchNote).toContain("排序回退");
  expect(matchPrice({ ...missing, model: "shared-model-new" }, [a, b])).toBeNull();
  expect(matchPrice(missing, [])).toBeNull();
});
it("matches qualified names and explicit aliases without conflating model variants", () => {
  const official = { ...fixturePrice, model: "deepseek-chat", provider: "deepseek" };
  const relay = { ...official, provider: "openrouter", model: "deepseek/deepseek-chat" };
  expect(matchPrice({ model: "deepseek/deepseek-chat", provider: "" }, [relay, official])).toBe(relay);
  expect(matchPrice({ model: "deepseek-chat", provider: "" }, [relay])).toBeNull();
  expect(matchPrice({ model: "deepseek-chat", provider: "" }, [relay, official])).toBe(official);
  expect(matchPrice({ model: "deepseek-chat-v2", provider: "" }, [relay, official])).toBeNull();
  const alias = { ...fixturePrice, model: "canonical", aliases: [usage.model] };
  expect(matchPrice({ ...usage, provider: "" }, [alias])).toBe(alias);
});
it("retains custom priority within the chosen provider and ignores unbound legacy prices", () => {
  const custom = { ...fixturePrice, source: "custom" };
  const legacy = { ...custom, provider: "" };
  expect(matchPrice({ ...usage, provider: "" }, [fixturePrice, custom, legacy])).toBe(custom);
});
it("prices each context bucket instead of charging the aggregate maximum", () => {
  const p = {
    ...fixturePrice,
    rates: [
      rate("input", 1),
      rate("cached", 0.1),
      rate("output", 2),
      rate("input", 3, 200000),
      rate("cached", 0.3, 200000),
      rate("output", 4, 200000),
    ],
  };
  const u = {
    ...usage,
    points: 2,
    tokens: { input: 200, cached: 40, cacheWrite: 0, output: 20, reasoning: 8 },
    pricingBuckets: [
      { contextTokens: 200000, tokens },
      { contextTokens: 200001, tokens },
    ],
  };
  expect(costRows([u], [p])[0].usd).toBeCloseTo((80 + 2 + 20 + 240 + 6 + 40) / 1e6);
  expect(costRows([{ ...u, pricingBuckets: [] }], [p])[0].usd).toBeNull();
});
it("keeps missing cache prices unknown but accepts explicitly free cache reads", () => {
  const p = { ...fixturePrice, rates: [rate("input", 1), rate("output", 2)] };
  expect(costRows([usage], [p])[0].reason).toContain("缓存读取");
  expect(costRows([usage], [{ ...p, rates: [...p.rates, rate("cached", 0)] }])[0].usd).toBeCloseTo(100 / 1e6);
});
it("uses reasoning price as a replacement, not an additional output charge", () => {
  const p = { ...fixturePrice, rates: [rate("input", 1), rate("cached", 0), rate("output", 2), rate("reasoning", 3)] };
  expect(costRows([usage], [p])[0].usd).toBeCloseTo((80 + 6 * 2 + 4 * 3) / 1e6);
});
it("does not combine standard long prices with an unrelated priority price", () => {
  const p = {
    ...fixturePrice,
    rates: [
      ...fixturePrice.rates,
      rate("input", 3, 200000),
      rate("input", 2, 0, "priority"),
      rate("cached", 0.2, 0, "priority"),
      rate("output", 4, 0, "priority"),
    ],
  };
  const u = { ...usage, serviceTier: "priority", pricingBuckets: [{ contextTokens: 200001, tokens }] };
  expect(costRows([u], [p])[0].reason).toContain("长上下文");
  expect(costRows([u], [{ ...p, rates: [...p.rates, rate("input", 5, 200000, "priority")] }])[0].usd).toBeCloseTo(
    (80 * 5 + 20 * 0.2 + 10 * 4) / 1e6,
  );
});
it("reports partial bucket coverage without treating missing contexts as zero", () => {
  const p = { ...fixturePrice, rates: [...fixturePrice.rates, rate("input", 3, 200000)] };
  const u = {
    ...usage,
    points: 2,
    tokens: { input: 200, cached: 40, cacheWrite: 0, output: 20, reasoning: 8 },
    pricingBuckets: [
      { contextTokens: 100, tokens },
      { contextTokens: null, tokens },
    ],
  };
  const result = costTotal({ ...analysis.summary, models: [u], tokens: u.tokens }, [p]);
  expect(result.coverage).toBe(0.5);
  expect(result.complete).toBe(false);
  expect(result.usd).toBeGreaterThan(0);
});
it("does not choose a cache write duration or unsupported condition silently", () => {
  const t = { ...tokens, cacheWrite: 5 };
  const u = { ...usage, tokens: t, pricingBuckets: [{ contextTokens: 100, tokens: t }] };
  expect(costRows([u], [{ ...fixturePrice, cacheWriteAmbiguous: true }])[0].reason).toContain("时长");
  expect(costRows([usage], [{ ...fixturePrice, warnings: ["未支持的价格条件：分时价格"] }])[0].usd).toBeNull();
});

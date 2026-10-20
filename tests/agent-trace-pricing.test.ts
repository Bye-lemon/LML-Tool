import { afterEach, expect, it, vi } from "vitest";
import { calculateTracePricing, matchTracePrice, type NativeCost } from "@/lib/agent-trace/native-pricing";
import { renderTraceReport } from "@/lib/agent-trace/report";
import { fixturePrice } from "./fixtures/agent-trace-pricing";
import { analysis } from "./fixtures/agent-trace-data";
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
afterEach(() => vi.resetAllMocks());
it("uses the native price store without sending the catalogue back across IPC", async () => {
  const result = { rows: [], usd: null, complete: false, coverage: null };
  native.invoke.mockResolvedValue(result);
  const context = { application: "codex", sourceId: "source" };
  expect(await calculateTracePricing(analysis.summary, context)).toBe(result);
  expect(native.invoke).toHaveBeenCalledWith("agent_trace_pricing", { summary: analysis.summary, context });
  await matchTracePrice("deployment", "gateway", context);
  expect(native.invoke).toHaveBeenLastCalledWith("agent_trace_match_price", {
    model: "deployment",
    provider: "gateway",
    context,
  });
});
it("surfaces native pricing failures instead of producing a zero cost", async () => {
  native.invoke.mockRejectedValue({ code: "store", message: "价格库不可读", retryable: true });
  await expect(calculateTracePricing(analysis.summary)).rejects.toMatchObject({
    code: "store",
    message: "价格库不可读",
  });
});
it("exports native rate evidence without disclosing source IDs or deployment aliases", () => {
  const binding = {
    model: "private-deployment",
    provider: "private-gateway",
    application: "dsh",
    sourceId: "private-source-id",
    targetProvider: fixturePrice.provider,
    targetModel: fixturePrice.model,
  };
  const usage = { ...analysis.summary.models[0], model: binding.model, provider: binding.provider };
  const cost: NativeCost = {
    rows: [
      {
        usage,
        price: { ...fixturePrice, binding, source: "binding" },
        usd: 0.01,
        reason: "",
        long: false,
        pricedTokens: 100,
        matchNote: "目录绑定",
      },
    ],
    usd: 0.01,
    complete: true,
    coverage: 1,
  };
  const html = renderTraceReport({ ...analysis, summary: { ...analysis.summary, models: [usage] } }, "会话", cost);
  expect(html).toContain(fixturePrice.snapshot);
  expect(html).toContain(fixturePrice.model);
  expect(html).toContain("usdPerMillion");
  expect(html).not.toContain(binding.model);
  expect(html).not.toContain(binding.provider);
  expect(html).not.toContain(binding.sourceId);
});

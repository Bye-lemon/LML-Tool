import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PriceSettings } from "@/components/agent-trace/TracePriceSettings";
import { traceApi } from "@/lib/agent-trace/api";
import { analysis } from "./fixtures/agent-trace-data";
import { fixturePrice } from "./fixtures/agent-trace-pricing";
import * as nativePricing from "@/lib/agent-trace/native-pricing";
import { beforeEach } from "vitest";
beforeEach(() => {
  vi.spyOn(nativePricing, "matchTracePrice").mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show() {
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings: [] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PriceSettings
        prices={[fixturePrice, { ...fixturePrice, model: "other", source: "custom", provider: "private" }]}
        models={[{ ...analysis.summary.models[0], model: "deployment", provider: "gateway" }]}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
}
it("freezes a catalog rate card to an explicit provider and deployment without saving the whole catalog", async () => {
  const save = vi.spyOn(traceApi, "savePrices").mockResolvedValue();
  show();
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "LiteLLM 价目" }));
  await user.click(screen.getByRole("option", { name: `openai / ${fixturePrice.model}` }));
  await user.click(screen.getByRole("button", { name: "保存当前价目快照（固定）" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const rows = save.mock.calls[0][0];
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({
    model: "deployment",
    provider: "gateway",
    source: "custom",
    rates: fixturePrice.rates,
    snapshot: fixturePrice.snapshot,
  });
  expect(rows[0].provider).toBe("private");
});
it("saves missing cache rates as unknown and scopes a fixed override to the selected service tier", async () => {
  const save = vi.spyOn(traceApi, "savePrices").mockResolvedValue();
  show();
  const user = userEvent.setup();
  await user.click(screen.getByText("自定义固定单价"));
  await user.type(screen.getByRole("spinbutton", { name: "未缓存输入单价" }), "1");
  await user.type(screen.getByRole("spinbutton", { name: "输出（含推理）单价" }), "2");
  await user.click(screen.getByRole("combobox", { name: "自定义服务等级" }));
  await user.click(screen.getByRole("option", { name: "priority" }));
  await user.click(screen.getByRole("button", { name: "保存自定义价格" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const p = save.mock.calls[0][0][1];
  expect(p.rates.map((r) => r.kind)).toEqual(["input", "output"]);
  expect(p.rates.every((r) => r.tier === "priority")).toBe(true);
  expect(p.cacheWrite).toBeNull();
});

it("makes a long selected price card keyboard-scrollable with table semantics", async () => {
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings: [] });
  const prices = [
    {
      ...fixturePrice,
      rates: Array.from({ length: 20 }, (_, index) => ({
        kind: `input-${index}`,
        tier: index % 2 ? "standard" : "priority",
        aboveTokens: index * 1000,
        upToTokens: (index + 1) * 1000,
        usdPerMillion: index + 1,
      })),
    },
  ];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PriceSettings
        prices={prices}
        models={[{ ...analysis.summary.models[0], model: "deployment", provider: "gateway" }]}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "LiteLLM 价目" }));
  await user.click(screen.getByRole("option", { name: `openai / ${fixturePrice.model}` }));
  const region = screen.getByRole("region", { name: "LiteLLM 价目规则，可键盘滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", "overflow-auto", "max-h-40");
  const table = within(region).getByRole("table", { name: "LiteLLM 价目分档规则" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(4);
  expect(within(table).getAllByRole("rowheader")).toHaveLength(20);
});

it("prevents saving when native price matching fails", async () => {
  vi.mocked(nativePricing.matchTracePrice).mockRejectedValue(new Error("价格配置不可读"));
  const save = vi.spyOn(traceApi, "savePrices").mockResolvedValue();
  show();
  expect(await screen.findByText(/价格配置不可读/)).toBeInTheDocument();
  await userEvent.setup().click(screen.getByText("自定义固定单价"));
  expect(screen.getByRole("button", { name: "保存自定义价格" })).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});

import { unknownFixtureCost } from "./fixtures/agent-trace-cost";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { traceApi } from "@/lib/agent-trace/api";
import { analysis } from "./fixtures/agent-trace-data";
import { fixturePrice, fixturePriceStatus } from "./fixtures/agent-trace-pricing";
import * as nativePricing from "@/lib/agent-trace/native-pricing";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("updates only on request, retains the old status on failure, and invalidates prices after success", async () => {
  vi.spyOn(traceApi, "usage").mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(traceApi, "priceStatus").mockResolvedValue(fixturePriceStatus);
  const update = vi
    .spyOn(traceApi, "updatePrices")
    .mockRejectedValueOnce(new Error("更新失败"))
    .mockResolvedValueOnce({ ...fixturePriceStatus, bundled: false, snapshot: "new-version" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TraceTokens
          analysis={analysis}
          cost={unknownFixtureCost}
          turnId={null}
          prices={[fixturePrice]}
          onEvidence={() => {}}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await screen.findByText(/fixture-pric/);
  expect(update).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "更新 LiteLLM 价格" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("已保存价格未被替换");
  expect(screen.getByText(/fixture-pric/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "更新 LiteLLM 价格" }));
  await screen.findByText(/new-version/);
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-trace", "prices"] }));
});

it("exposes paged Token usage evidence as a keyboard-scrollable semantic table", async () => {
  vi.spyOn(traceApi, "usage").mockResolvedValue({
    total: 2,
    items: [1, 2].map((line) => ({
      line: 20 + line,
      turnId: "turn-a",
      timestamp: null,
      model: "test-model",
      provider: "test-provider",
      serviceTier: "",
      tokens: { input: 100, cached: 20, cacheWrite: 5, output: 30, reasoning: 10 },
      contextTokens: null,
      contextWindow: null,
      attributed: true,
    })),
  });
  vi.spyOn(traceApi, "priceStatus").mockResolvedValue(fixturePriceStatus);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceTokens
          analysis={analysis}
          cost={unknownFixtureCost}
          turnId={null}
          prices={[fixturePrice]}
          onEvidence={vi.fn()}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await userEvent.setup().click(await screen.findByText("用量证据（当前页 2 条）"));
  const region = screen.getByRole("region", { name: "Token 用量证据，可横向和纵向滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", "overflow-auto", "max-h-72");
  const table = within(region).getByRole("table", { name: "Token 用量证据" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(table).getAllByRole("rowheader")).toHaveLength(2);
});

it("loads the full price catalogue only when its settings are opened", async () => {
  const prices = vi.spyOn(traceApi, "prices").mockResolvedValue([fixturePrice]);
  vi.spyOn(traceApi, "usage").mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(traceApi, "priceStatus").mockResolvedValue(fixturePriceStatus);
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings: [] });
  vi.spyOn(nativePricing, "matchTracePrice").mockResolvedValue(null);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceTokens analysis={analysis} cost={unknownFixtureCost} turnId={null} onEvidence={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await screen.findByText(/fixture-pric/);
  expect(prices).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole("button", { name: "价格与映射" }));
  expect(await screen.findByRole("dialog", { name: "价格与映射" })).toBeInTheDocument();
  expect(prices).toHaveBeenCalledOnce();
});

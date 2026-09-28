import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { traceApi } from "@/lib/agent-trace/api";
import { analysis } from "./fixtures/agent-trace-data";
import { fixturePrice, fixturePriceStatus } from "./fixtures/agent-trace-pricing";
vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  Area: () => null,
  AreaChart: () => null,
  CartesianGrid: () => null,
  Line: () => null,
  LineChart: () => null,
  ReferenceLine: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));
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
        <TraceTokens analysis={analysis} turnId={null} prices={[fixturePrice]} onEvidence={() => {}} />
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

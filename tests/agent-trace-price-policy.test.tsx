import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TracePricePolicySettings } from "@/components/agent-trace/TracePricePolicySettings";
import { traceApi } from "@/lib/agent-trace/api";
import { fixturePrice } from "./fixtures/agent-trace-pricing";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TracePricePolicySettings
        model="deployment"
        provider=""
        selected={fixturePrice}
        context={{ application: "workbuddy", sourceId: "buddy-source" }}
      />
    </QueryClientProvider>,
  );
}
it("persists an unknown-provider source binding as a reference, without copying prices", async () => {
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: ["existing"], bindings: [] });
  const save = vi.spyOn(traceApi, "savePricePolicy").mockResolvedValue();
  show();
  await userEvent.click(await screen.findByRole("button", { name: "保存目录绑定（跟随更新）" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0]).toEqual({
    providerOrder: ["existing"],
    bindings: [
      {
        model: "deployment",
        provider: "",
        application: "workbuddy",
        sourceId: "buddy-source",
        targetModel: fixturePrice.model,
        targetProvider: fixturePrice.provider,
      },
    ],
  });
});
it("persists provider preference and preserves existing bindings", async () => {
  const bindings = [
    { model: "m", provider: "p", application: "", sourceId: "", targetModel: "m", targetProvider: "p" },
  ];
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings });
  const save = vi.spyOn(traceApi, "savePricePolicy").mockResolvedValue();
  show();
  const user = userEvent.setup();
  await user.click(await screen.findByText("自动匹配优先级与已有绑定"));
  const bindingsRegion = screen.getByRole("region", { name: "目录价目绑定列表，可键盘滚动" });
  expect(bindingsRegion).toHaveAttribute("tabindex", "0");
  expect(bindingsRegion).toHaveClass("focus-windows", "overflow-auto", "max-h-48");
  expect(within(bindingsRegion).getByRole("listitem")).toHaveTextContent("所有应用 · p / m → p / m");
  await user.type(screen.getByRole("textbox", { name: "供应商优先级" }), "OpenAI, anthropic");
  await user.click(screen.getByRole("button", { name: "保存供应商优先级" }));
  await waitFor(() => expect(save.mock.calls[0]?.[0]).toEqual({ providerOrder: ["openai", "anthropic"], bindings }));
});
it("does not overwrite unreadable policy with an empty default", async () => {
  vi.spyOn(traceApi, "pricePolicy").mockRejectedValue(new Error("读取失败"));
  const save = vi.spyOn(traceApi, "savePricePolicy").mockResolvedValue();
  show();
  expect(await screen.findByText(/读取匹配策略失败/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "保存目录绑定（跟随更新）" })).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

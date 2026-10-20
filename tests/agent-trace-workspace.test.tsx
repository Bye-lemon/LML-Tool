import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import AgentTracePage from "@/pages/agent-trace/AgentTracePage";
import { traceApi } from "@/lib/agent-trace/api";
import { analysis, begin } from "./fixtures/agent-trace-data";

vi.mock("@/lib/tools", async (original) => ({
  ...(await original<typeof import("@/lib/tools")>()),
  isTauriRuntime: () => true,
}));
vi.mock("@/components/agent-trace/TraceOverview", () => ({
  TraceOverview: ({ onTurn }: { onTurn: (id: string) => void }) => (
    <button onClick={() => onTurn("a")}>选择轮次</button>
  ),
}));
vi.mock("@/components/agent-trace/TraceTokens", () => ({ TraceTokens: () => <div>成本读取器</div> }));
vi.mock("@/components/agent-trace/TraceResources", () => ({
  TraceResources: ({
    turnId,
    onLocate,
    onTurn,
  }: {
    turnId: string | null;
    onLocate: (focus: { start: number; end: number; line: number; nonce: number }) => void;
    onTurn: (id: string | null) => void;
  }) => (
    <div>
      资源地图范围：{turnId ?? "全会话"}
      <button onClick={() => onLocate({ start: begin, end: begin + 1000, line: 5, nonce: 1 })}>定位资源调用</button>
      <button onClick={() => onTurn("a")}>仅查看资源 Turn</button>
      <button onClick={() => onTurn(null)}>返回全部资源 Turn</button>
    </div>
  ),
}));
vi.mock("@/components/agent-trace/TraceDiagnostics", () => ({ TraceDiagnostics: () => <div>诊断读取器</div> }));
vi.mock("@/components/agent-trace/TraceTimeline", () => ({
  TraceTimeline: ({ turnId }: { turnId: string | null }) => <div>轨迹范围：{turnId ?? "全会话"}</div>,
  TraceEvents: ({ turnId }: { turnId: string | null }) => <div>事件范围：{turnId ?? "全会话"}</div>,
}));
vi.mock("@/components/agent-trace/TraceAgents", () => ({
  TraceAgents: ({
    onLocate,
  }: {
    onLocate: (id: string, focus: { start: number; end: number; nonce: number }) => void;
  }) => <button onClick={() => onLocate("child", { start: begin, end: begin + 1000, nonce: 1 })}>定位子代理</button>,
}));

function Location() {
  return <output aria-label="当前位置">{useLocation().search}</output>;
}
function show(search = "?session=fixture") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/agent-trace${search}`]}>
        <TooltipProvider>
          <AgentTracePage />
          <Location />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
vi.mock("@/lib/agent-trace/native-pricing", async (original) => ({
  ...(await original<typeof import("@/lib/agent-trace/native-pricing")>()),
  calculateTracePricing: vi.fn().mockResolvedValue({ rows: [], usd: null, complete: false, coverage: null }),
}));
beforeEach(() => {
  vi.spyOn(traceApi, "scan").mockResolvedValue({ sessions: [analysis.session], sources: [], warnings: [] });
  vi.spyOn(traceApi, "analyze").mockResolvedValue(analysis);
  vi.spyOn(traceApi, "prices").mockResolvedValue([]);
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers seven analysis views, mounts readers on demand, and retains visited view state", async () => {
  show("?session=fixture&tab=overview");
  await screen.findByRole("button", { name: "选择轮次" });
  expect(traceApi.prices).not.toHaveBeenCalled();
  expect(traceApi.pricePolicy).not.toHaveBeenCalled();
  expect(screen.getAllByRole("tab")).toHaveLength(7);
  expect(screen.getByRole("region", { name: "诊断摘要" })).toHaveTextContent("同参数重试");
  expect(screen.queryByText("成本读取器")).not.toBeInTheDocument();
  expect(screen.queryByText("诊断读取器")).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "Token 与成本" }));
  expect(await screen.findByText("成本读取器")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "概览" }));
  const retainedCostPanel = screen.getByText("成本读取器").closest('[role="tabpanel"]');
  await waitFor(() => expect(retainedCostPanel).toHaveAttribute("data-state", "inactive"));
  expect(retainedCostPanel).toHaveClass("data-[state=inactive]:hidden");
});

it.each([
  ["tokens", "Token 与成本", "成本读取器"],
  ["diagnostics", "诊断", "诊断读取器"],
  ["agents", "Agent 关系", "定位子代理"],
  ["resources", "资源地图", "资源地图范围：全会话"],
])("keeps the existing %s URL on its dedicated analysis view", async (tab, workspace, content) => {
  show(`?session=fixture&tab=${tab}`);
  expect(await screen.findByText(content)).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: workspace })).toHaveAttribute("aria-selected", "true");
});

it("preserves the selected Turn across workspace changes", async () => {
  show("?session=fixture&tab=overview");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "选择轮次" }));
  expect(await screen.findByText("轨迹范围：a")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "原始事件" }));
  expect(await screen.findByText("事件范围：a")).toBeInTheDocument();
  expect(screen.getByLabelText("当前位置")).toHaveTextContent("turn=a");
});

it("clears the old Turn when locating a different agent session", async () => {
  show("?session=fixture&turn=a&tab=agents");
  await userEvent.setup().click(await screen.findByRole("button", { name: "定位子代理" }));
  await waitFor(() => expect(traceApi.analyze).toHaveBeenCalledWith("child", null));
  expect(screen.getByLabelText("当前位置")).toHaveTextContent("session=child&tab=timeline");
  expect(screen.getByLabelText("当前位置")).not.toHaveTextContent("turn=");
});

it("returns from a resource call to the same map and Turn", async () => {
  show("?session=fixture&turn=a&tab=resources");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "定位资源调用" }));
  expect(await screen.findByText("轨迹范围：a")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "返回资源地图" }));
  expect(await screen.findByText("资源地图范围：a")).toBeInTheDocument();
  expect(screen.getByLabelText("当前位置")).toHaveTextContent("turn=a");
  expect(screen.getByRole("tab", { name: "资源地图" })).toHaveAttribute("aria-selected", "true");
});

it("scopes a resource Turn without leaving the resource map", async () => {
  show("?session=fixture&tab=resources");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "仅查看资源 Turn" }));
  expect(await screen.findByText("资源地图范围：a")).toBeInTheDocument();
  expect(screen.getByLabelText("当前位置")).toHaveTextContent("turn=a");
  expect(screen.getByRole("tab", { name: "资源地图" })).toHaveAttribute("aria-selected", "true");
  await user.click(screen.getByRole("button", { name: "返回全部资源 Turn" }));
  expect(await screen.findByText("资源地图范围：全会话")).toBeInTheDocument();
  expect(screen.getByLabelText("当前位置")).not.toHaveTextContent("turn=");
});

import { unknownFixtureCost } from "./fixtures/agent-trace-cost";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceEvents } from "@/components/agent-trace/TraceTimeline";
import { traceApi } from "@/lib/agent-trace/api";
import { TraceExplorer } from "@/components/agent-trace/TraceExplorer";
import { TraceInspector } from "@/components/agent-trace/TraceInspector";
import { TraceAgents } from "@/components/agent-trace/TraceAgents";
import { TraceInsightsPanel } from "@/components/agent-trace/TraceInsights";
import { TraceEvidenceDialog } from "@/components/agent-trace/TraceEvidenceDialog";
import { TraceOverview } from "@/components/agent-trace/TraceOverview";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { analysis, explorer, family, insights, begin, calls } from "./fixtures/agent-trace-data";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show(onEvidence = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TraceEvents sessionId="session-a" turnId="turn-b" revision="1" onEvidence={onEvidence} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return onEvidence;
}
it("exposes the full tool statistics as a keyboard-scrollable semantic table", async () => {
  render(
    <TooltipProvider>
      <TraceOverview
        analysis={analysis}
        sessions={[analysis.session]}
        onTurn={vi.fn()}
        onSession={vi.fn()}
        onEvidence={vi.fn()}
      />
    </TooltipProvider>,
  );
  await userEvent.setup().click(screen.getByText(/^全部工具统计/));
  const region = screen.getByRole("region", { name: "全部工具统计，可横向和纵向滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("focus-windows", "overflow-auto", "max-h-60");
  const table = within(region).getByRole("table", { name: "Agent 工具调用统计" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(4);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((header) => header.textContent),
  ).toEqual(["exec_command", "apply_patch"]);
});
it("makes model and provider costing a named keyboard-scrollable table", () => {
  vi.spyOn(traceApi, "usage").mockResolvedValue({ total: 0, items: [] });
  vi.spyOn(traceApi, "priceStatus").mockResolvedValue({
    source: "fixture",
    checkedAt: "fixture",
    snapshot: "fixture",
    models: 1,
    providers: 1,
    skipped: 0,
    bundled: true,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TraceTokens analysis={analysis} cost={unknownFixtureCost} turnId={null} prices={[]} onEvidence={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const region = screen.getByRole("region", { name: "模型与服务商用量计价，可横向滚动" });
  const table = screen.getByRole("table", { name: "模型与服务商用量计价" });
  expect(table.parentElement).toBe(region);
  expect(region).toHaveAttribute("tabindex", "0");
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((head) => head.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(table).getByRole("rowheader", { name: /gpt-5.4.*openai/ })).toBeInTheDocument();
});
it("keeps the selected Turn while filtering and opens the original source line", async () => {
  const events = vi.spyOn(traceApi, "events").mockResolvedValue({
    total: 1,
    items: [
      {
        line: 42,
        turnId: "turn-b",
        timestamp: null,
        kind: "user",
        eventType: "event_msg/user_message",
        text: "查找边界条件",
        toolId: null,
        duplicate: false,
        truncated: false,
      },
    ],
  });
  const evidence = show();
  await screen.findByText("查找边界条件");
  const eventList = screen.getByRole("region", { name: "事件列表" });
  expect(eventList).toHaveAttribute("tabindex", "0");
  expect(eventList).toHaveClass("focus-windows");
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "检索事件预览" }), "边界");
  await user.click(screen.getByRole("button", { name: /^搜索$/ }));
  await waitFor(() =>
    expect(events).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: "session-a", turnId: "turn-b", query: "边界", offset: 0 }),
    ),
  );
  await user.click(screen.getByRole("button", { name: /L42/ }));
  expect(evidence).toHaveBeenCalledWith(42);
});
it("shows native read failures instead of an empty success state", async () => {
  vi.spyOn(traceApi, "events").mockRejectedValue(new Error("来源文件不可访问"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("来源文件不可访问");
  expect(screen.queryByText("没有匹配的事件。")).not.toBeInTheDocument();
});

it("locates a diagnostic interval in the unified timeline and opens its source evidence", async () => {
  vi.spyOn(traceApi, "tool").mockResolvedValue(calls[1]);
  const api = vi.spyOn(traceApi, "explorer").mockResolvedValue(explorer);
  const evidence = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TraceExplorer
          analysis={analysis}
          turnId="a"
          focus={{ start: begin + 4000, end: begin + 9000, line: 5, nonce: 1 }}
          onEvidence={evidence}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ turnId: "a", start: begin + 1500, end: begin + 11500 })),
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /^原始 L5$/ }));
  expect(evidence).toHaveBeenCalledWith(5);
});

it("marks long tool output as a named, visibly focusable scroll region", async () => {
  vi.spyOn(traceApi, "tool").mockResolvedValue(calls[1]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TraceInspector
        sessionId="session-a"
        revision="1"
        selected={explorer.entries[0]!}
        onEvidence={vi.fn()}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const output = await screen.findByRole("region", { name: "工具结果" });
  expect(output).toHaveAttribute("tabindex", "0");
  expect(output).toHaveClass("focus-windows");
});

it("announces filtered event counts and marks keyboard focusable timeline controls", async () => {
  vi.spyOn(traceApi, "explorer").mockResolvedValue(explorer);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceExplorer analysis={analysis} turnId="a" onEvidence={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  const chart = await screen.findByRole("group", { name: "工具、Token、上下文与异常的统一时间轴" });
  const keyboardTool = within(chart).getByRole("button", { name: "exec_command L5" });
  expect(keyboardTool).toHaveClass("trace-chart-control");
  expect(screen.getByText(/当前页筛选后 14 条/)).toHaveAttribute("role", "status");

  const table = await screen.findByRole("table", { name: "时间轴事件列表" });
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent),
  ).toEqual(["相对时间", "工具 / 事件", "状态", "耗时", "源行"]);
  expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
  expect(within(table).getAllByRole("button", { name: /^选择事件/ }).length).toBe(14);

  await user.type(screen.getByRole("textbox", { name: "筛选当前页时间轴事件" }), "does-not-match");

  expect(screen.getByText(/当前页筛选后 0 条/)).toHaveAttribute("role", "status");
  expect(screen.getByText("当前页没有匹配事件")).toBeVisible();
});

it("keeps cross-agent evidence attached to the originating session", async () => {
  vi.spyOn(traceApi, "family").mockResolvedValue(family);
  const evidence = vi.fn();
  const locate = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TraceAgents sessionId="fixture" revision="1" onSession={vi.fn()} onEvidence={evidence} onLocate={locate} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  const currentNode = await screen.findByRole("button", { name: "选择 Agent 验证日志解析与结果展示" });
  const childNode = screen.getByRole("button", { name: "选择 Agent 子任务" });
  const graphRegion = screen.getByRole("region", { name: "Agent 执行关系图，可键盘滚动" });
  const alignmentRegion = screen.getByRole("region", { name: "跨 Agent 时间对齐，可键盘滚动" });
  expect(graphRegion).toHaveAttribute("tabindex", "0");
  expect(graphRegion).toHaveClass("focus-windows", "overflow-auto");
  expect(alignmentRegion).toHaveAttribute("tabindex", "0");
  expect(alignmentRegion).toHaveClass("focus-windows", "overflow-auto");
  expect(currentNode).toHaveAttribute("aria-pressed", "true");
  expect(childNode).toHaveAttribute("aria-pressed", "false");
  expect(childNode).toHaveClass("fluent-svg-control");
  const childTurn = screen.getByRole("button", { name: "Agent 2 Turn b" });
  expect(childTurn).toHaveClass("fluent-svg-control");
  childTurn.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText("家族游标")).toHaveValue(String(begin + 5000));
  childNode.focus();
  await user.keyboard("{Enter}");
  expect(childNode).toHaveAttribute("aria-pressed", "true");
  expect(currentNode).toHaveAttribute("aria-pressed", "false");
  const edgeRegion = screen.getByRole("region", { name: "该 Agent 的调用与等待关联，可键盘滚动" });
  expect(edgeRegion).toHaveAttribute("tabindex", "0");
  expect(edgeRegion).toHaveClass("focus-windows", "overflow-auto", "max-h-64");
  expect(within(edgeRegion).getAllByRole("listitem").length).toBeGreaterThan(0);
  await user.click(await screen.findByRole("button", { name: "证据 L5" }));
  expect(evidence).toHaveBeenCalledWith("fixture", 5);
  await user.click(screen.getByRole("button", { name: "定位该 Agent 的执行轨迹" }));
  expect(locate).toHaveBeenCalledWith("child", expect.objectContaining({ start: begin + 5000, end: begin + 30000 }));
});

it("keeps diagnostic chart points visibly focusable and keyboard activatable", async () => {
  vi.spyOn(traceApi, "insights").mockResolvedValue(insights);
  const locate = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceInsightsPanel analysis={analysis} turnId="a" onEvidence={vi.fn()} onLocate={locate} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const point = await screen.findByRole("button", { name: /exec_command.*L5/ });
  expect(point).toHaveClass("fluent-svg-control");
  const matrixRegion = screen.getByRole("region", { name: "工具耗时分布与结果矩阵，可横向滚动" });
  expect(matrixRegion).toHaveAttribute("tabindex", "0");
  expect(matrixRegion).toHaveClass("focus-windows", "overflow-x-auto");
  const matrix = within(matrixRegion).getByRole("table", { name: "工具耗时分布与结果矩阵" });
  expect(within(matrix).getAllByRole("columnheader")).toHaveLength(10);
  expect(
    within(matrix)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(matrix).getAllByRole("rowheader")).toHaveLength(insights.durations.length);
  point.focus();
  await userEvent.setup().keyboard("{Enter}");
  expect(locate).toHaveBeenCalledWith(expect.objectContaining({ line: 5 }));
});

it("preserves the committed window and selected call when a new window fails, then retries", async () => {
  let fail!: (reason: Error) => void;
  const api = vi
    .spyOn(traceApi, "explorer")
    .mockResolvedValueOnce(explorer)
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValue(explorer);
  vi.spyOn(traceApi, "tool").mockResolvedValue(calls[1]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceExplorer analysis={analysis} turnId="a" onEvidence={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "exec_command L5" }));
  await screen.findByText("Process exited with code 1");
  await user.click(screen.getByRole("button", { name: "放大时间轴" }));
  expect(await screen.findByText("正在更新时间窗口，保留上次结果…")).toBeVisible();
  expect(screen.getByText("Process exited with code 1")).toBeVisible();
  await act(async () => fail(new Error("读取窗口失败")));
  expect(await screen.findByRole("alert")).toHaveTextContent("仍显示上次已读取的时间窗口");
  expect(screen.getByText("Process exited with code 1")).toBeVisible();
  expect(screen.queryByText("当前时间窗口没有事件")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(api).toHaveBeenCalledTimes(3);
});

it("retries failed evidence without losing its session and source line", async () => {
  const evidence = vi
    .spyOn(traceApi, "evidence")
    .mockRejectedValueOnce(new Error("文件暂不可读"))
    .mockResolvedValue({ line: 42, offset: 0, text: "source recovered", totalBytes: 16, truncated: false });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TraceEvidenceDialog
        sessionId="source-session"
        sessionLabel="修复导航 · Codex · lml-tool"
        line={42}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText("来源会话：修复导航 · Codex · lml-tool")).toBeVisible();
  await userEvent.setup().click(await screen.findByRole("button", { name: "重试读取证据" }));
  expect(await screen.findByText("source recovered")).toBeVisible();
  const evidenceRegion = screen.getByRole("region", { name: "原始事件内容 L42" });
  expect(evidenceRegion).toHaveAttribute("tabindex", "0");
  expect(evidenceRegion).toHaveClass("focus-windows");
  expect(evidence).toHaveBeenLastCalledWith("source-session", 42, 0);
});

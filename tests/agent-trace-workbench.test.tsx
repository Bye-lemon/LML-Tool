import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import AgentTracePage from "@/pages/agent-trace/AgentTracePage";
import { TraceInspector } from "@/components/agent-trace/TraceInspector";
import { traceApi } from "@/lib/agent-trace/api";
import { analysis, calls, explorer, insights } from "./fixtures/agent-trace-data";

vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(traceApi, "scan").mockResolvedValue({ sessions: [analysis.session], sources: [], warnings: [] });
  vi.spyOn(traceApi, "prices").mockResolvedValue([]);
  vi.spyOn(traceApi, "pricePolicy").mockResolvedValue({ providerOrder: [], bindings: [] });
  vi.spyOn(traceApi, "analyze").mockResolvedValue(analysis);
  vi.spyOn(traceApi, "explorer").mockResolvedValue(explorer);
  vi.spyOn(traceApi, "tool").mockResolvedValue(calls[1]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show(content = <AgentTracePage />, path = "/agent-trace/codex?session=fixture&turn=a") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>{content}</TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it("defaults to the timeline and remembers a collapsed library across mounts", async () => {
  const first = show();
  expect(await screen.findByRole("tab", { name: "执行轨迹" })).toHaveAttribute("aria-selected", "true");
  const scope = await screen.findByLabelText("当前分析范围");
  expect(scope).toHaveTextContent("验证日志解析与结果展示");
  expect(scope).toHaveTextContent("Turn 1 · 验证日志解析与结果展示");
  expect(scope).toHaveTextContent(/索引覆盖 100(?:\.0)?%/);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "会话库" }));
  expect(screen.getByRole("button", { name: "会话库" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("complementary", { name: "Agent 会话库" })).not.toBeInTheDocument();
  first.unmount();
  show();
  expect(screen.getByRole("button", { name: "会话库" })).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "会话库" }));
  expect(screen.getByRole("complementary", { name: "Agent 会话库" })).toBeVisible();
});
it("resolves an inspector call by session and line and preserves evidence identity", async () => {
  const evidence = vi.fn();
  show(
    <TraceInspector
      sessionId="other-session"
      revision="2"
      selected={explorer.entries[1]}
      onEvidence={evidence}
      onClose={vi.fn()}
    />,
  );
  expect(await screen.findByText("Process exited with code 1")).toBeVisible();
  expect(traceApi.tool).toHaveBeenCalledWith("other-session", 5);
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "参数" }));
  expect(await screen.findByText("npm run typecheck")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "结果 L6" }));
  expect(evidence).toHaveBeenCalledWith(6);
});
it("shows a scan failure with recovery instead of a successful empty library", async () => {
  vi.mocked(traceApi.scan).mockRejectedValue(new Error("日志目录不可访问"));
  show(<AgentTracePage />, "/agent-trace/codex");
  expect(await screen.findByRole("button", { name: "重试扫描" })).toBeVisible();
  expect(screen.getByText(/日志目录不可访问/)).toBeVisible();
  expect(screen.queryByText("尚未发现会话，可扫描本机日志或导入文件。")).not.toBeInTheDocument();
});

it("filters applications, clears the old Turn and restores the application preference", async () => {
  const buddy = { ...analysis.session, application: "workbuddy", id: "buddy", title: "WorkBuddy 会话" };
  const harness = { ...analysis.session, application: "deepseek-harness", id: "harness", title: "AI4SE 会话" };
  vi.mocked(traceApi.scan).mockResolvedValue({
    sessions: [analysis.session, buddy, harness],
    sources: [],
    warnings: [],
  });
  vi.mocked(traceApi.analyze).mockImplementation(async (id) => ({
    ...analysis,
    session: id === "buddy" ? buddy : id === "harness" ? harness : analysis.session,
  }));
  const first = show();
  const library = within(await screen.findByRole("complementary", { name: "Agent 会话库" }));
  expect(await library.findByText("3 条匹配 / 共 3 条")).toBeVisible();
  const user = userEvent.setup();
  await screen.findByRole("tab", { name: "执行轨迹" });
  await user.click(screen.getByRole("combobox", { name: "筛选应用" }));
  await user.click(screen.getByRole("option", { name: "WorkBuddy" }));
  await waitFor(() => expect(traceApi.analyze).toHaveBeenCalledWith("buddy", null));
  expect(screen.queryByRole("button", { name: /AI4SE 会话/ })).not.toBeInTheDocument();
  expect(screen.getByRole("note")).toHaveTextContent("按用户消息推导");
  first.unmount();
  show(<AgentTracePage />, "/agent-trace");
  expect(screen.getByRole("combobox", { name: "筛选应用" })).toHaveTextContent("WorkBuddy");
  await user.click(screen.getByRole("combobox", { name: "筛选应用" }));
  await user.click(screen.getByRole("option", { name: "全部应用" }));
  expect(await screen.findByRole("button", { name: /AI4SE 会话/ })).toBeVisible();
});

it("announces the number of sessions matching the library filters", async () => {
  vi.mocked(traceApi.scan).mockResolvedValue({
    sessions: [
      analysis.session,
      { ...analysis.session, id: "other", title: "Other run" },
      { ...analysis.session, id: "third", title: "Third run" },
    ],
    sources: [],
    warnings: [],
  });
  show(<AgentTracePage />, "/agent-trace?app=all");
  const library = within(await screen.findByRole("complementary", { name: "Agent 会话库" }));
  expect(await library.findByText("3 条匹配 / 共 3 条")).toBeVisible();
  const status = library.getByRole("status");
  await userEvent.setup().type(screen.getByRole("textbox", { name: "搜索会话" }), "Other");
  await waitFor(() => expect(status).toHaveTextContent("1 条匹配 / 共 3 条"));
});
it("assigns a selected directory to its explicit application", async () => {
  const pick = vi.spyOn(traceApi, "pick").mockResolvedValue(null);
  show(<AgentTracePage />, "/agent-trace");
  const user = userEvent.setup();
  await screen.findByRole("tab", { name: "执行轨迹" });
  await user.click(screen.getByText("来源目录", { exact: true }));
  await user.click(screen.getByRole("combobox", { name: "目录所属应用" }));
  await user.click(screen.getByRole("option", { name: "AI4SE" }));
  await user.click(screen.getByRole("button", { name: "添加会话目录" }));
  await waitFor(() => expect(pick).toHaveBeenCalledWith("directory", "deepseek-harness"));
});

it("returns from a located timeline event to the source view with its local state intact", async () => {
  vi.spyOn(traceApi, "insights").mockResolvedValue(insights);
  vi.spyOn(traceApi, "tools").mockResolvedValue({ items: calls, total: calls.length });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  show(<AgentTracePage />, "/agent-trace?session=fixture&turn=a&tab=diagnostics");
  const user = userEvent.setup();
  const category = await screen.findByRole("combobox", { name: "诊断类别" });
  await user.click(category);
  await user.click(await screen.findByRole("option", { name: "重复调用" }));
  await waitFor(() => expect(category).toHaveTextContent("重复调用"));
  const locateButton = await screen.findByRole("button", { name: "定位时间轴" });
  await user.click(locateButton);
  expect(await screen.findByRole("button", { name: "返回诊断" })).toBeVisible();
  expect(screen.getByText(/从 诊断 定位/)).toHaveTextContent("L5");
  expect(screen.getByRole("tab", { name: "执行轨迹" })).toHaveAttribute("aria-selected", "true");
  await user.click(screen.getByRole("button", { name: "返回诊断" }));
  expect(screen.getByRole("tab", { name: "诊断" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("combobox", { name: "诊断类别" })).toHaveTextContent("重复调用");
  await waitFor(() => expect(locateButton).toHaveFocus());
});

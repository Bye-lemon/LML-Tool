import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import CodexTracePage from "@/pages/agent-trace/CodexTracePage";
import { TraceInspector } from "@/components/agent-trace/TraceInspector";
import { traceApi } from "@/lib/agent-trace/api";
import { openTraceWorkbench, workbenchContext } from "@/lib/agent-trace/workbench";
import { analysis, calls, explorer } from "./fixtures/agent-trace-data";

vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/agent-trace/workbench", async (original) => ({
  ...(await original<object>()),
  openTraceWorkbench: vi.fn().mockResolvedValue(undefined),
}));
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(traceApi, "scan").mockResolvedValue({ sessions: [analysis.session], sources: [], warnings: [] });
  vi.spyOn(traceApi, "prices").mockResolvedValue([]);
  vi.spyOn(traceApi, "analyze").mockResolvedValue(analysis);
  vi.spyOn(traceApi, "explorer").mockResolvedValue(explorer);
  vi.spyOn(traceApi, "tool").mockResolvedValue(calls[1]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show(content = <CodexTracePage />, path = "/agent-trace/codex?session=fixture&turn=a") {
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
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "会话库" }));
  expect(screen.getByRole("button", { name: "会话库" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("complementary", { name: "Codex 会话库" })).not.toBeInTheDocument();
  first.unmount();
  show();
  expect(screen.getByRole("button", { name: "会话库" })).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "会话库" }));
  expect(screen.getByRole("complementary", { name: "Codex 会话库" })).toBeVisible();
});
it("passes the current session, Turn and view to the independent workbench", async () => {
  show();
  await screen.findByRole("tab", { name: "执行轨迹" });
  await userEvent.setup().click(screen.getByRole("button", { name: "独立工作台" }));
  await waitFor(() => expect(openTraceWorkbench).toHaveBeenCalled());
  const params = vi.mocked(openTraceWorkbench).mock.calls.at(-1)![0];
  expect(workbenchContext(params)).toBe("session=fixture&turn=a&tab=timeline");
});
it("shows window failures and releases the open button for retry", async () => {
  vi.mocked(openTraceWorkbench).mockRejectedValueOnce(new Error("显示工作台窗口失败"));
  show();
  const open = await screen.findByRole("button", { name: "独立工作台" });
  await userEvent.setup().click(open);
  expect(await screen.findByRole("alert")).toHaveTextContent("显示工作台窗口失败");
  expect(open).toBeEnabled();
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
it("does not forward arbitrary window navigation parameters", () => {
  expect(workbenchContext(new URLSearchParams("session=a%26b&turn=x%23y&tab=agents&url=https://evil.test"))).toBe(
    "session=a%26b&turn=x%23y&tab=agents",
  );
  expect(workbenchContext(new URLSearchParams("tab=not-a-view"))).toBe("tab=timeline");
});

it("shows a scan failure with recovery instead of a successful empty library", async () => {
  vi.mocked(traceApi.scan).mockRejectedValue(new Error("日志目录不可访问"));
  show(<CodexTracePage />, "/agent-trace/codex");
  expect(await screen.findByRole("button", { name: "重试扫描" })).toBeVisible();
  expect(screen.getByText(/日志目录不可访问/)).toBeVisible();
  expect(screen.queryByText("尚未发现会话，可扫描本机日志或导入文件。")).not.toBeInTheDocument();
});

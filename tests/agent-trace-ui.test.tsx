import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceEvents } from "@/components/agent-trace/TraceTimeline";
import { traceApi } from "@/lib/agent-trace/api";
import { TraceExplorer } from "@/components/agent-trace/TraceExplorer";
import { TraceAgents } from "@/components/agent-trace/TraceAgents";
import { analysis, explorer, family, begin } from "./fixtures/agent-trace-data";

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
  await user.click(await screen.findByRole("button", { name: "证据 L5" }));
  expect(evidence).toHaveBeenCalledWith("fixture", 5);
  await user.click(screen.getByRole("button", { name: "定位该 Agent 的执行轨迹" }));
  expect(locate).toHaveBeenCalledWith("fixture", expect.objectContaining({ start: begin, end: begin + 60000 }));
});

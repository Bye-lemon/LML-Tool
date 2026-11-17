vi.mock("@/components/agent-trace/TraceResourceG6Map", async () => ({
  default: (await import("./fixtures/resource-map-test-renderer")).ResourceMapTestRenderer,
}));
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceResources } from "@/components/agent-trace/TraceResources";
import { traceApi } from "@/lib/agent-trace/api";
import { replayPoints, replayTurnBands, replayTurnMarks, replayTurnStatus } from "@/lib/agent-trace/resource-replay";
import { begin } from "./fixtures/agent-trace-data";
import { resourceTurns, turnAnalysis, turnResourceSnapshot } from "./fixtures/agent-trace-turns";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("does not reveal Turn completion before its end record", () => {
  const entries = turnResourceSnapshot("b").replay.entries;
  const points = replayPoints(entries, "time");
  const band = replayTurnBands(resourceTurns, points, "time", "b")[0];
  expect(replayTurnStatus(band, points, null, points.at(-1)!.time!)).toBe("completed");
  expect(replayTurnStatus(band, points, { axis: "time", value: begin + 6000 }, begin + 6000)).toBe("running");
  expect(replayTurnStatus(band, points, { axis: "time", value: begin + 12000, line: 14 }, begin + 12000)).toBe(
    "running",
  );
  expect(replayTurnStatus(band, points, { axis: "time", value: begin + 12000, line: 17 }, begin + 12000)).toBe(
    "completed",
  );
  const steps = replayPoints(entries, "step");
  expect(replayTurnStatus(band, steps, { axis: "step", value: 16 }, steps.length - 2)).toBe("running");
  expect(replayTurnStatus(band, steps, { axis: "step", value: 17 }, steps.length - 1)).toBe("completed");
});

it("keeps native Turn IDs and global numbers when scoped to one Turn", () => {
  const points = replayPoints(turnResourceSnapshot("b").replay.entries, "step");
  const bands = replayTurnBands(resourceTurns, points, "step", "b");
  expect(bands).toHaveLength(1);
  expect(bands[0]).toMatchObject({ number: 2, start: 0, end: points.length - 1, pointIndex: 0, turn: { id: "b" } });
});

it("preserves idle gaps and includes result points in their native Turn", () => {
  const points = replayPoints(turnResourceSnapshot(null).replay.entries, "time");
  const bands = replayTurnBands(resourceTurns, points, "time", null);
  expect(bands[0].end).toBe(begin + 4000);
  expect(bands[1].start).toBe(begin + 6000);
  expect(bands[2].end).toBe(begin + 19000);
  const steps = replayPoints(turnResourceSnapshot(null).replay.entries, "step");
  const stepBands = replayTurnBands(resourceTurns, steps, "step", null);
  expect(stepBands[0].end).toBeLessThan(stepBands[1].start!);
  expect(steps.slice(stepBands[1].start!, stepBands[1].end! + 1).every((p) => p.moment.turnId === "b")).toBe(true);
});

it("does not invent time for an untimed Turn and retains its step navigation", () => {
  const turn = { ...resourceTurns[1], startedAt: null, endedAt: null };
  const entries = turnResourceSnapshot("b").replay.entries.map((e) => ({ ...e, start: null, end: null }));
  expect(replayTurnBands([resourceTurns[0], turn], replayPoints(entries, "time"), "time", "b")[0]).toMatchObject({
    number: 2,
    start: null,
    end: null,
    pointIndex: null,
  });
  expect(replayTurnBands([resourceTurns[0], turn], replayPoints(entries, "step"), "step", "b")[0].pointIndex).toBe(0);
});

it("bounds dense Turn rendering without losing the underlying Turn count", () => {
  const bands = Array.from({ length: 2000 }, (_, i) => ({
    turn: { ...resourceTurns[0], id: String(i) },
    number: i + 1,
    start: i,
    end: i + 1,
    pointIndex: i,
  }));
  const marks = replayTurnMarks(bands, 0, 2000);
  expect(marks.length).toBeLessThanOrEqual(151);
  expect(marks.reduce((n, mark) => n + mark.count, 0)).toBe(2000);
});

function show(turnId: string | null = null) {
  vi.spyOn(traceApi, "resources").mockImplementation(async (_id, scope) => turnResourceSnapshot(scope));
  const onTurn = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceResources
          analysis={turnAnalysis}
          turnId={turnId}
          onTurn={onTurn}
          onEvidence={vi.fn()}
          onLocate={vi.fn()}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return onTurn;
}

it("jumps between Turns and delegates scoping to the real workbench", async () => {
  const onTurn = show();
  const user = userEvent.setup();
  await screen.findByRole("group", { name: "Turn 分段" }, { timeout: 5000 });
  await user.click(screen.getByRole("button", { name: "下一轮 Turn" }));
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("Turn 1 / 3");
  await user.click(screen.getByRole("button", { name: "下一轮 Turn" }));
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("Turn 2 / 3");
  expect(screen.getByText(resourceTurns[1].title)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "仅查看此 Turn" }));
  expect(onTurn).toHaveBeenCalledWith("b");
  await user.click(screen.getByRole("button", { name: "上一轮 Turn" }));
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("Turn 1 / 3");
});

it("supports keyboard Turn selection and identifies the gap between Turns", async () => {
  show();
  const user = userEvent.setup();
  const bands = within(await screen.findByRole("group", { name: "Turn 分段" }));
  const third = bands.getByRole("button", { name: `定位 Turn 3：${resourceTurns[2].title}` });
  third.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("Turn 3 / 3");
  fireEvent.change(screen.getByRole("slider", { name: "资源重放位置" }), { target: { value: begin + 5000 } });
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("轮次间空档");
});

it("keeps the original Turn number in a scoped map and returns to all Turns", async () => {
  const onTurn = show("b");
  const user = userEvent.setup();
  const bands = within(await screen.findByRole("group", { name: "Turn 分段" }));
  expect(bands.getAllByRole("button")).toHaveLength(1);
  expect(screen.getByLabelText("当前 Turn")).toHaveTextContent("Turn 2 / 3");
  expect(screen.getByRole("button", { name: "上一轮 Turn" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "下一轮 Turn" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "返回全部 Turn" }));
  expect(onTurn).toHaveBeenCalledWith(null);
});

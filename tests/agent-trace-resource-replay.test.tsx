import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useResourceReplay } from "@/hooks/useResourceReplay";
import {
  loadResourceReplay,
  replayPoints,
  resourcesAtCursor,
  replayLaneMarks,
} from "@/lib/agent-trace/resource-replay";
import { resourceBranchCounts, resourceTree } from "@/lib/agent-trace/resources";
import { traceApi } from "@/lib/agent-trace/api";
import { resourceFixture, resourceReplayFixture } from "./fixtures/agent-trace-resources";
import { begin } from "./fixtures/agent-trace-data";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("steps through equal timestamps by event identity and keeps the map at that event", async () => {
  const first = {
    ...resourceReplayFixture.entries[0],
    id: "first",
    kind: "tool",
    line: 10,
    resultLine: 11,
    start: begin,
    end: begin,
    label: "first",
  };
  const second = { ...first, id: "second", line: 12, resultLine: 13, label: "second" };
  const snapshot = { ...resourceFixture, replay: { ...resourceReplayFixture, entries: [first, second], total: 2 } };
  const request = vi.spyOn(traceApi, "resources");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(
    () => useResourceReplay("same-time", null, snapshot.revision, true, true, snapshot),
    { wrapper },
  );
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  expect(request).not.toHaveBeenCalled();
  act(() => result.current.step(1));
  expect(result.current.current?.moment.id).toBe("first");
  expect(result.current.current?.result).toBe(false);
  const resources = [
    {
      ...resourceFixture.resources[0],
      calls: 2,
      touches: [10, 12].map((line) => ({ ...resourceFixture.resources[0].touches[0], line, start: begin, end: begin })),
    },
  ];
  let frame = resourcesAtCursor(resources, result.current.cursor, snapshot.replay.entries);
  expect(frame[0].calls).toBe(1);
  expect(frame[0].touches[0].status).toBe("running");
  act(() => result.current.step(1));
  expect(result.current.current?.result).toBe(true);
  frame = resourcesAtCursor(resources, result.current.cursor, snapshot.replay.entries);
  expect(frame[0].touches[0].status).toBe(resources[0].touches[0].status);
  act(() => result.current.step(1));
  expect(result.current.current?.moment.id).toBe("second");
  act(() => result.current.step(-1));
  expect(result.current.current?.moment.id).toBe("first");
  expect(result.current.current?.result).toBe(true);
  act(() => result.current.changeAxis("step"));
  expect(result.current.current?.moment.id).toBe("first");
  expect(result.current.current?.result).toBe(true);
  unmount();
  client.clear();
});

it("counts all accesses past the former 200-detail boundary", () => {
  const resource = {
    ...resourceFixture.resources[0],
    calls: 205,
    touches: Array.from({ length: 205 }, (_, i) => ({
      ...resourceFixture.resources[0].touches[0],
      line: i + 1,
      start: begin + i,
      end: begin + i,
    })),
  };
  expect(resourcesAtCursor([resource], { axis: "time", value: begin + 204 }, [])[0].calls).toBe(205);
});
it("bounds dense lane markers without dropping the underlying event count", () => {
  const entry = resourceReplayFixture.entries[0];
  const entries = Array.from({ length: 2000 }, (_, i) => ({
    ...entry,
    id: `dense-${i}`,
    line: i,
    start: begin + i * 100,
    end: begin + i * 100 + 50,
  }));
  const marks = replayLaneMarks(entries, "time", begin, begin + 200000, new Map());
  expect(marks.length).toBeLessThanOrEqual(151);
  expect(marks.reduce((n, m) => n + m.count, 0)).toBe(2000);
});
it("preserves the full layout but only counts accesses reached by the cursor", () => {
  const frame = resourcesAtCursor(
    resourceFixture.resources,
    { axis: "time", value: begin + 1100 },
    resourceReplayFixture.entries,
  );
  const write = frame.find((r) => r.id === "file-1")!;
  expect(write.touches[0].status).toBe("running");
  expect(resourceFixture.resources[1].touches[0].status).toBe("failed");
  const later = resourcesAtCursor(
    resourceFixture.resources,
    { axis: "time", value: begin + 2000 },
    resourceReplayFixture.entries,
  );
  expect(later.find((r) => r.id === "file-1")!.touches[0].status).toBe("failed");
  expect(frame.find((r) => r.id === "file-10")!.calls).toBe(0);
  const tree = resourceTree(resourceFixture.resources, "D:/fixture");
  expect(resourceBranchCounts(tree, frame).get("root")).toBeLessThan(tree.count);
  expect(resourcesAtCursor(resourceFixture.resources, null, resourceReplayFixture.entries)).toBe(
    resourceFixture.resources,
  );
});
it("keeps missing timestamps on the step axis without inventing a time", () => {
  expect(replayPoints(resourceReplayFixture.entries, "time").some((p) => p.line === 34)).toBe(false);
  expect(replayPoints(resourceReplayFixture.entries, "step").some((p) => p.line === 34 && p.time === null)).toBe(true);
  const before = resourcesAtCursor(
    resourceFixture.resources,
    { axis: "step", value: 33 },
    resourceReplayFixture.entries,
  );
  const during = resourcesAtCursor(
    resourceFixture.resources,
    { axis: "step", value: 34 },
    resourceReplayFixture.entries,
  );
  expect(before.find((r) => r.id === "web-1")!.calls).toBe(0);
  expect(during.find((r) => r.id === "web-1")!.touches[0].status).toBe("running");
});

it("distinguishes a failure result from another event on the same source line", () => {
  const failed = resourceReplayFixture.entries.find((e) => e.status === "failed")!;
  const points = replayPoints(resourceReplayFixture.entries, "step");
  const indexes = new Map(points.map((p, i) => [`${p.moment.id}:${p.result}`, i]));
  const failure = {
    ...failed,
    kind: "failure",
    line: failed.resultLine!,
    start: failed.end,
    end: failed.end,
    resultLine: null,
  };
  const marks = replayLaneMarks([failure], "step", 0, points.length - 1, indexes);
  expect(marks[0].start).toBe(points.findIndex((p) => p.moment.id === failed.id && p.result));
});
it("loads one atomic snapshot and rejects a different revision even with identical time bounds", async () => {
  const spy = vi.spyOn(traceApi, "resources").mockResolvedValue(resourceFixture);
  const explorer = vi.spyOn(traceApi, "explorer");
  expect(await loadResourceReplay("fixture", "a", new AbortController().signal, resourceFixture.revision)).toBe(
    resourceFixture.replay,
  );
  expect(spy).toHaveBeenCalledTimes(1);
  expect(explorer).not.toHaveBeenCalled();
  await expect(loadResourceReplay("fixture", "a", new AbortController().signal, "older")).rejects.toThrow(
    "日志版本已变化",
  );
});
it("advances by elapsed wall time and stops while hidden or after a revision change", async () => {
  vi.spyOn(traceApi, "resources").mockImplementation(async () => ({ ...resourceFixture, revision: "one" }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ active, revision }) => useResourceReplay("fixture", null, revision, true, active),
    { wrapper, initialProps: { active: true, revision: "one" } },
  );
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  act(() => result.current.step(1));
  expect(result.current.value).toBe(result.current.start);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  act(() => {
    result.current.setSpeed(1);
    result.current.seek(result.current.start);
  });
  act(() => result.current.toggle());
  const start = result.current.value;
  act(() => {
    now += 1000;
    vi.advanceTimersByTime(1000);
  });
  expect(result.current.value).toBe(start + 1000);
  act(() => result.current.pause());
  act(() => {
    now += 1000;
    vi.advanceTimersByTime(1000);
  });
  expect(result.current.value).toBe(start + 1000);
  act(() => result.current.toggle());
  rerender({ active: false, revision: "one" });
  expect(result.current.playing).toBe(false);
  act(() => {
    now += 1000;
    vi.advanceTimersByTime(1000);
  });
  expect(result.current.value).toBe(start + 1000);
  rerender({ active: true, revision: "two" });
  expect(result.current.cursor).toBe(null);
  expect(result.current.playing).toBe(false);
  unmount();
  client.clear();
});

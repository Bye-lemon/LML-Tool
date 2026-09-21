import { afterEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { traceApi } from "@/lib/agent-trace/api";
import { collectTraceWorkbook, renderTraceWorkbook, type TraceWorkbook } from "@/lib/agent-trace/report-workbook";
import { packLanes, fitWindow, bucketAt, neighboringEntries } from "@/lib/agent-trace/timeline";
import { activeAgents, familyLayout } from "@/lib/agent-trace/family";
import { analysis, explorer, insights, family, calls, begin } from "./fixtures/agent-trace-data";

// jsdom is already the Vitest environment dependency. Describe only the API
// exercised here, without adding a production dependency for report tests.
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (
    html: string,
    options: { runScripts: "dangerously"; pretendToBeVisual?: boolean },
  ) => {
    window: { document: Document; Event: typeof Event; close: () => void };
  };
};

afterEach(() => vi.restoreAllMocks());
const options = { includeFamily: true, includePreviews: false };
const bundle = (): TraceWorkbook =>
  structuredClone({ analysis, explorer, insights, family, previews: calls, warnings: [] });

it("packs overlapping tools separately and excludes unknown timestamps from temporal inference", () => {
  const entries = [...explorer.entries, { ...explorer.entries[0], id: "unknown", start: null, end: null }];
  const lanes = packLanes(entries);
  expect(lanes.flatMap((l) => l.entries).some((e) => e.id === "unknown")).toBe(false);
  for (const lane of lanes)
    for (let i = 1; i < lane.entries.length; i++)
      expect(lane.entries[i].start!).toBeGreaterThanOrEqual(lane.entries[i - 1].end!);
  expect(neighboringEntries(entries, begin + 10000).some((e) => e.id === "unknown")).toBe(false);
  expect(fitWindow(begin - 10000, begin + 10000, { start: begin, end: begin + 60000 })).toEqual({
    start: begin,
    end: begin + 20000,
  });
  expect(bucketAt(explorer.buckets, begin + 10000)).toBe(explorer.buckets[2]);
  expect(bucketAt(explorer.buckets, begin + 60000)).toBe(explorer.buckets[11]);
});

it("keeps cyclic family metadata finite and treats adjacent turn endpoints as non-overlapping", () => {
  const f = structuredClone(family);
  f.edges.push({ ...f.edges[0], from: "child", to: "fixture" });
  expect(familyLayout(f).every((n) => n.depth < f.nodes.length)).toBe(true);
  expect(activeAgents(f, begin + 20000)).toHaveLength(2);
  expect(activeAgents(f, begin + 30000).map((n) => n.session.id)).toEqual(["fixture"]);
});

it("executes the offline report and preserves filtering, zoom, evidence, and private defaults", () => {
  const html = renderTraceWorkbook(bundle(), [], "整个会话", options);
  for (const privateValue of [
    analysis.session.path,
    analysis.session.title,
    "native-child",
    "npm run typecheck",
    "exec_command",
    "call-1",
  ])
    expect(html).not.toContain(privateValue);
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true });
  const doc = dom.window.document;
  expect(doc.querySelectorAll("#trace-events button")).toHaveLength(14);
  (doc.querySelector("#trace-events button") as HTMLButtonElement).click();
  expect(doc.getElementById("trace-detail")!.textContent).toContain("原始行：L3");
  expect(doc.getElementById("trace-detail")!.textContent).toContain("\n");
  const filter = doc.getElementById("trace-filter") as HTMLSelectElement;
  filter.value = "failed";
  filter.dispatchEvent(new dom.window.Event("change"));
  expect(doc.querySelectorAll("#trace-events button")).toHaveLength(1);
  const slider = doc.getElementById("trace-cursor") as HTMLInputElement;
  const width = Number(slider.max) - Number(slider.min);
  (doc.getElementById("trace-in") as HTMLButtonElement).click();
  expect(Number(slider.max) - Number(slider.min)).toBeLessThan(width);
  expect(doc.querySelectorAll("#trace-family-content svg").length).toBeGreaterThanOrEqual(1);
  dom.window.close();
});

it("opt-in previews are inert text even when containing closing script tags", () => {
  const b = bundle();
  const hostile = '</script><img src=x onerror="window.compromised=1">';
  b.previews[0].arguments = hostile;
  const html = renderTraceWorkbook(b, [], "整个会话", { ...options, includePreviews: true });
  expect(html).not.toContain(hostile);
  const dom = new JSDOM(html, { runScripts: "dangerously" });
  (dom.window.document.querySelector("#trace-events button") as HTMLButtonElement).click();
  expect(dom.window.document.getElementById("trace-detail")!.textContent).toContain(hostile);
  expect(dom.window.document.querySelector("img")).toBeNull();
  dom.window.close();
});

function mockCollection() {
  vi.spyOn(traceApi, "analyze").mockResolvedValue(structuredClone(analysis));
  vi.spyOn(traceApi, "family").mockResolvedValue(structuredClone(family));
  vi.spyOn(traceApi, "insights").mockResolvedValue(structuredClone(insights));
  return vi.spyOn(traceApi, "explorer").mockImplementation(async (r) => ({
    ...structuredClone(explorer),
    entries: explorer.entries.slice(r.offset, r.offset + 3),
  }));
}
it("collects every page and keeps aggregate counters while rejecting changed snapshots", async () => {
  const spy = mockCollection();
  const result = await collectTraceWorkbook(analysis, "a", options, () => {});
  expect(result.explorer.entries).toHaveLength(14);
  expect(spy).toHaveBeenCalledTimes(5);
  expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 12, turnId: "a" }));
  vi.mocked(traceApi.analyze)
    .mockResolvedValueOnce(analysis)
    .mockResolvedValueOnce({ ...analysis, revision: "changed" });
  await expect(collectTraceWorkbook(analysis, null, options, () => {})).rejects.toThrow("源日志已更新");
});
it("honors cancellation before any native request", async () => {
  const spy = mockCollection();
  const controller = new AbortController();
  controller.abort();
  await expect(collectTraceWorkbook(analysis, null, options, () => {}, controller.signal)).rejects.toThrow("已取消");
  expect(spy).not.toHaveBeenCalled();
});

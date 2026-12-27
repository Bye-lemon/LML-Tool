import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
const api = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke, isTauri: () => true }));
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  api.invoke.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
it("hydrates saved controls while retaining only fields edited during loading", async () => {
  const store = await import("@/lib/nlp-embedding-experiments");
  const saved = structuredClone(store.getEmbeddingExperiments());
  saved.draft.name = "持久库名";
  saved.draft.topK = "25";
  let finish!: (value: unknown) => void;
  api.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const load = store.loadEmbeddingExperiments();
  store.setLabDraft("tab", "search");
  finish(saved);
  await load;
  expect(store.getEmbeddingExperiments().draft).toMatchObject({ tab: "search", name: "持久库名", topK: "25" });
});
it("does not overwrite unreadable records and allows a successful retry", async () => {
  const store = await import("@/lib/nlp-embedding-experiments");
  api.invoke.mockRejectedValueOnce(new Error("locked"));
  await store.loadEmbeddingExperiments();
  store.setLabDraft("name", "当前编辑");
  await store.flushEmbeddingExperiments();
  expect(api.invoke.mock.calls.some(([command]) => command === "nlp_vector_state_save")).toBe(false);
  await store.loadEmbeddingExperiments(true);
  await store.flushEmbeddingExperiments();
  expect(api.invoke).toHaveBeenCalledWith(
    "nlp_vector_state_save",
    expect.objectContaining({
      value: expect.objectContaining({ draft: expect.objectContaining({ name: "当前编辑" }) }),
    }),
    undefined,
  );
});
it("persists full-candidate hub statistics without duplicating source text", async () => {
  const store = await import("@/lib/nlp-embedding-experiments");
  await store.loadEmbeddingExperiments();
  const report = {
    collection: { id: "c" },
    projection: {
      points: [],
      allPoints: [
        {
          line: 99,
          x: 1,
          y: 2,
          z: 3,
          text: "完整文本",
          label: "主题",
          density: null,
          hub: 17,
          outlier: false,
          metadata: { source: "file" },
        },
      ],
    },
  } as unknown as VectorAnalysis;
  store.saveAnalysisReport("report", report);
  await store.flushEmbeddingExperiments();
  const saved = api.invoke.mock.calls.find(([command]) => command === "nlp_vector_state_save")![1].value;
  expect(saved.reports.report.projection.allPoints[0]).toMatchObject({ line: 99, text: "", hub: 17, z: 3 });
  expect(saved.reports.report.projection.allPoints[0].metadata).toBeUndefined();
  expect(store.getEmbeddingExperiments().reports.report.projection.allPoints?.[0].text).toBe("完整文本");
});
it("serializes analysis requests and refuses late reports from removed collections", async () => {
  const analysis = await import("@/lib/nlp-embedding-analysis");
  const store = await import("@/lib/nlp-embedding-experiments");
  await store.loadEmbeddingExperiments();
  const settings = { sampleSize: 20, seed: 42, groupField: "label", stratified: false, neighborScope: "full" as const };
  let finish!: (value: unknown) => void;
  api.invoke.mockImplementation((command) =>
    command === "nlp_vector_analyze"
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(null),
  );
  const first = analysis.requestVectorAnalysis("removed", settings);
  const second = analysis.requestVectorAnalysis("queued", settings);
  await vi.advanceTimersByTimeAsync(0);
  expect(api.invoke.mock.calls.filter(([command]) => command === "nlp_vector_analyze")).toHaveLength(1);
  analysis.invalidateVectorAnalysis("removed");
  const firstCheck = expect(first).rejects.toThrow("已删除");
  finish({ collection: { id: "removed" }, projection: { points: [] } });
  await firstCheck;
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getEmbeddingExperiments().reports[analysis.analysisKey("removed", settings)]).toBeUndefined();
  expect(api.invoke.mock.calls.filter(([command]) => command === "nlp_vector_analyze")).toHaveLength(2);
  finish({ collection: { id: "queued" }, projection: { points: [] } });
  await second;
});

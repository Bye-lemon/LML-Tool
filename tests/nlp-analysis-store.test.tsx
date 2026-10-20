import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { analysisKey, requestVectorAnalysis, useVectorAnalysisStatus } from "@/lib/nlp-embedding-analysis";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";

const api = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("@/lib/nlp-embedding-experiments", () => ({
  getEmbeddingExperiments: () => ({ reports: {} }),
  saveAnalysisReport: api.save,
}));
afterEach(cleanup);

it("isolates task subscriptions while preserving deduplication and completion", async () => {
  const settings = { sampleSize: 10, seed: 42, groupField: "", stratified: false, neighborScope: "full" as const };
  let finish!: (report: VectorAnalysis) => void;
  api.invoke.mockImplementationOnce(
    () =>
      new Promise<VectorAnalysis>((resolve) => {
        finish = resolve;
      }),
  );
  let otherRenders = 0;
  const active = renderHook(() => useVectorAnalysisStatus(analysisKey("active", settings)));
  const other = renderHook(() => {
    otherRenders++;
    return useVectorAnalysisStatus(analysisKey("other", settings));
  });
  const before = otherRenders;
  let task!: Promise<VectorAnalysis>;
  act(() => {
    task = requestVectorAnalysis("active", settings);
  });
  expect(active.result.current.running).toBe(true);
  expect(requestVectorAnalysis("active", settings)).toBe(task);
  expect(otherRenders).toBe(before);
  await act(async () => {
    await vi.waitFor(() => expect(api.invoke).toHaveBeenCalledTimes(1));
    finish({} as VectorAnalysis);
    await task;
  });
  expect(active.result.current.running).toBe(false);
  expect(other.result.current).toEqual({ running: false, error: "" });
  expect(otherRenders).toBe(before);
  expect(api.invoke).toHaveBeenCalledTimes(1);
  expect(api.save).toHaveBeenCalledWith(analysisKey("active", settings), {});
});

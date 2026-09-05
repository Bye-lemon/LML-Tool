import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runTextMetrics } from "@/lib/nlp-text-metrics-client";
import { DEFAULT_METRIC_OPTIONS, type TextMetricReport } from "@/lib/nlp-text-metrics";

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
}
const request = { mode: "distance" as const, before: "CA", after: "ABC", options: DEFAULT_METRIC_OPTIONS };
beforeEach(() => {
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("runs in a dedicated worker and terminates after a report", async () => {
  const pending = runTextMetrics(request);
  const worker = TestWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(request);
  const report = { schemaVersion: "nlp-text-metrics/v1" } as TextMetricReport;
  worker.onmessage!({ data: { report } });
  await expect(pending).resolves.toEqual(report);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("cancels a running worker and ignores a late message", async () => {
  const abort = new AbortController();
  const pending = runTextMetrics(request, abort.signal);
  const assertion = expect(pending).rejects.toThrow("已取消");
  abort.abort();
  TestWorker.instances[0].onmessage!({ data: { report: {} } });
  await assertion;
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
});

it("hard-stops a worker even when its algorithm never responds", async () => {
  vi.useFakeTimers();
  const pending = runTextMetrics(request, undefined, 20);
  const assertion = expect(pending).rejects.toThrow("已终止后台 Worker");
  await vi.advanceTimersByTimeAsync(20);
  await assertion;
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
});

it("rejects oversized source and pre-aborted work before creating a worker", async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(runTextMetrics(request, abort.signal)).rejects.toThrow("已取消");
  await expect(runTextMetrics({ ...request, before: "a".repeat(65537) })).rejects.toThrow("64 KiB");
  expect(TestWorker.instances).toHaveLength(0);
});

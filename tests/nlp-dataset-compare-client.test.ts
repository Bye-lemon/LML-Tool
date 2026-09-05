import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runDatasetComparison } from "@/lib/nlp-dataset-compare-client";
import {
  analyzeDatasetComparison,
  DEFAULT_DATASET_COMPARISON,
  type DatasetComparisonRequest,
} from "@/lib/nlp-dataset-compare";

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
  reply(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
const request: DatasetComparisonRequest = {
  a: { records: [], manifest: {} },
  b: { records: [], manifest: {} },
  config: { ...DEFAULT_DATASET_COMPARISON },
};
beforeEach(() => {
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("runs the requested snapshot in a Worker and releases the thread after a valid report", async () => {
  const pending = runDatasetComparison(request);
  const worker = TestWorker.instances[0],
    report = analyzeDatasetComparison(request);
  expect(worker.postMessage).toHaveBeenCalledWith(request);
  worker.reply({ report });
  await expect(pending).resolves.toEqual(report);
  expect(worker.terminate).toHaveBeenCalledOnce();
});
it("cancels immediately and ignores late worker output", async () => {
  const abort = new AbortController(),
    pending = runDatasetComparison(request, abort.signal);
  const rejected = expect(pending).rejects.toThrow("已取消");
  const worker = TestWorker.instances[0];
  abort.abort();
  worker.reply({ report: analyzeDatasetComparison(request) });
  await rejected;
  expect(worker.terminate).toHaveBeenCalledOnce();
});
it("enforces a hard deadline independently of algorithm progress", async () => {
  vi.useFakeTimers();
  const pending = runDatasetComparison(request);
  const rejected = expect(pending).rejects.toThrow("9 秒");
  await vi.advanceTimersByTimeAsync(9000);
  await rejected;
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
});
it("rejects invalid parameters and pre-canceled tasks before allocating a Worker", async () => {
  await expect(runDatasetComparison({ ...request, config: { ...request.config, pairBudget: 0 } })).rejects.toThrow(
    "参数无效",
  );
  const abort = new AbortController();
  abort.abort();
  await expect(runDatasetComparison(request, abort.signal)).rejects.toThrow("已取消");
  expect(TestWorker.instances).toHaveLength(0);
});

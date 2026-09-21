import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runWorkerTask } from "@/lib/worker-task";

function createWorker() {
  return {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    terminate: vi.fn(),
    postMessage: vi.fn(),
  };
}
const options = { timeoutMs: 100, cancelled: "cancelled", timedOut: "timeout", failed: "worker failed" };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("keeps progress messages nonterminal, accepts zero results and ignores late messages", async () => {
  const worker = createWorker(),
    onProgress = vi.fn();
  const pending = runWorkerTask<number>(() => worker as unknown as Worker, {}, { ...options, onProgress });
  worker.onmessage!({ data: { done: 0 } });
  expect(onProgress).toHaveBeenCalledWith(0);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.onmessage!({ data: { result: 0 } });
  await expect(pending).resolves.toBe(0);
  worker.onmessage!({ data: { done: 1 } });
  expect(onProgress).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("releases the worker and abort listener when structured cloning fails", async () => {
  const worker = createWorker(),
    controller = new AbortController();
  const failure = new DOMException("cannot clone", "DataCloneError");
  worker.postMessage.mockImplementation(() => {
    throw failure;
  });
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  await expect(
    runWorkerTask(() => worker as unknown as Worker, {}, { ...options, signal: controller.signal }),
  ).rejects.toBe(failure);
  controller.abort();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves AbortError identity for generation tasks", async () => {
  const worker = createWorker(),
    controller = new AbortController();
  const pending = runWorkerTask(
    () => worker as unknown as Worker,
    {},
    {
      ...options,
      signal: controller.signal,
      cancelled: () => new DOMException("已取消", "AbortError"),
    },
  );
  const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await rejected;
  expect(worker.terminate).toHaveBeenCalledOnce();
});

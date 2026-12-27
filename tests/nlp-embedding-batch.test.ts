import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encodeEmbeddingBatch } from "@/lib/nlp-embedding-batch";
import { acquireEmbeddingLease, unloadEmbeddingSession, refreshEmbeddingCache } from "@/lib/nlp-embedding-models";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
  Channel: class {
    onmessage?: unknown;
  },
}));
class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
  emit(value: unknown) {
    this.onmessage?.({ data: value } as MessageEvent);
  }
}
beforeEach(() => {
  unloadEmbeddingSession();
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
  mocks.invoke
    .mockReset()
    .mockImplementation(async (command: string) =>
      command === "nlp_embedding_cache_list"
        ? [{ model: "model", ready: true }]
        : command === "nlp_embedding_begin"
          ? 7
          : undefined,
    );
});
afterEach(() => {
  unloadEmbeddingSession();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("encodes batches with offline shared model files and keeps the successful model warm", async () => {
  const abort = new AbortController();
  const items = Array.from({ length: 40 }, (_, index) => ({ text: "sentence", index: index * 2 }));
  const task = encodeEmbeddingBatch(items, "model", "passage", false, abort.signal, vi.fn());
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  const worker = TestWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "encode",
      role: "passage",
      items,
      config: expect.objectContaining({ offline: true, mode: "retrieval" }),
    }),
  );
  const buffer = new ArrayBuffer(4);
  mocks.invoke.mockResolvedValueOnce(buffer);
  worker.emit({ type: "file", model: "model", id: 1, file: "config.json" });
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "file-result", id: 1, buffer }, [buffer]),
  );
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_embedding_file",
    expect.objectContaining({
      job: 7,
      model: "model",
      source: "hf-mirror",
      file: "config.json",
      offline: true,
    }),
    undefined,
  );
  worker.emit({ type: "encoded", units: [], revision: "revision", inferenceMs: 1 });
  await expect(task).resolves.toMatchObject({ revision: "revision" });
  expect(worker.terminate).not.toHaveBeenCalled();
  const release = acquireEmbeddingLease("next task");
  release();
});
it("cancels a running worker and does not accept late results", async () => {
  const abort = new AbortController();
  const task = encodeEmbeddingBatch([{ text: "a", index: 0 }], "model", "query", false, abort.signal, vi.fn());
  const rejected = expect(task).rejects.toThrow("已取消");
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  expect(() => acquireEmbeddingLease("competing comparison")).toThrow("Query 向量化");
  abort.abort();
  TestWorker.instances[0].emit({ type: "encoded", units: [], revision: "late", inferenceMs: 1 });
  await rejected;
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 7 }, undefined);
  const release = acquireEmbeddingLease("after cancel");
  release();
});
it("rejects incomplete shared cache before allocating inference resources", async () => {
  mocks.invoke.mockResolvedValueOnce([{ model: "model", ready: false }]);
  await expect(
    encodeEmbeddingBatch([{ text: "a", index: 0 }], "model", "passage", false, new AbortController().signal, vi.fn()),
  ).rejects.toThrow("缓存不完整");
  expect(TestWorker.instances).toHaveLength(0);
  expect(mocks.invoke).not.toHaveBeenCalledWith("nlp_embedding_begin");
});

it("reuses one resident worker for consecutive passage and query tasks and releases it after idle timeout", async () => {
  vi.useFakeTimers();
  const run = (role: "passage" | "query") =>
    encodeEmbeddingBatch(
      [{ text: "same text", index: 0 }],
      "model",
      role,
      false,
      new AbortController().signal,
      vi.fn(),
    );
  const first = run("passage");
  await vi.advanceTimersByTimeAsync(0);
  const worker = TestWorker.instances[0];
  worker.emit({
    type: "encoded",
    units: [],
    revision: "r",
    inferenceMs: 2,
    timings: { loadMs: 100, tokenizeMs: 3, inferenceMs: 2, warm: false },
  });
  await expect(first).resolves.toMatchObject({ timings: { warm: false, loadMs: 100, tokenizeMs: 3, inferenceMs: 2 } });
  const second = run("query");
  await vi.advanceTimersByTimeAsync(0);
  expect(TestWorker.instances).toHaveLength(1);
  worker.emit({
    type: "encoded",
    units: [],
    revision: "r",
    inferenceMs: 1,
    timings: { loadMs: 0, tokenizeMs: 1, inferenceMs: 1, warm: true },
  });
  await expect(second).resolves.toMatchObject({ timings: { warm: true, loadMs: 0 } });
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300001);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("releases a resident model after completion if a refresh invalidated it during inference", async () => {
  let fingerprint = "v1";
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "nlp_embedding_cache_list"
      ? [{ model: "model", ready: true, fingerprint }]
      : command === "nlp_embedding_begin"
        ? 9
        : undefined,
  );
  const task = encodeEmbeddingBatch(
    [{ text: "a", index: 0 }],
    "model",
    "query",
    false,
    new AbortController().signal,
    vi.fn(),
  );
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  const worker = TestWorker.instances[0];
  fingerprint = "v2";
  await refreshEmbeddingCache();
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.emit({ type: "encoded", units: [], revision: "r", inferenceMs: 1 });
  await task;
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("invalidates a warm model when its cache fingerprint changes", async () => {
  let fingerprint = "before";
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "nlp_embedding_cache_list"
      ? [{ model: "model", ready: true, fingerprint }]
      : command === "nlp_embedding_begin"
        ? 9
        : undefined,
  );
  const first = encodeEmbeddingBatch(
    [{ text: "a", index: 0 }],
    "model",
    "passage",
    false,
    new AbortController().signal,
    vi.fn(),
  );
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  TestWorker.instances[0].emit({ type: "encoded", units: [], revision: "r", inferenceMs: 1 });
  await first;
  fingerprint = "after";
  const second = encodeEmbeddingBatch(
    [{ text: "a", index: 0 }],
    "model",
    "query",
    false,
    new AbortController().signal,
    vi.fn(),
  );
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(2));
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
  TestWorker.instances[1].emit({ type: "encoded", units: [], revision: "r", inferenceMs: 1 });
  await second;
});

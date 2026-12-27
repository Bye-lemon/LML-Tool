import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelEmbedding, startEmbedding, useEmbeddingTask } from "@/lib/nlp-embedding-client";
import { EMBEDDING_MODELS, type EmbeddingConfig } from "@/lib/nlp-embedding";
import { encodeEmbeddingBatch } from "@/lib/nlp-embedding-batch";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  ...mocks,
  Channel: class {
    onmessage?: unknown;
  },
}));
class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Pick<ErrorEvent, "message">) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
const config: EmbeddingConfig = {
  model: EMBEDDING_MODELS[0].id,
  source: "hf-mirror",
  mode: "symmetric",
  units: "document",
  allowTruncation: false,
  offline: true,
};
const report = { marker: "current experiment" };
beforeEach(async () => {
  cancelEmbedding();
  await Promise.resolve();
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
  mocks.isTauri.mockReset().mockReturnValue(false);
  mocks.invoke.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  cleanup();
  cancelEmbedding();
  await Promise.resolve();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("continues in the background when subscribers unmount and restores the current result", async () => {
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("left", "right", config));
  const worker = TestWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: "run", left: "left", right: "right", config, native: false }),
  );
  expect(view.result.current.status).toBe("running");
  view.unmount();
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.emit({ type: "progress", phase: "encoding", completed: 1, total: 2, detail: "encoding 1/2" });
  const nextView = renderHook(useEmbeddingTask);
  expect(nextView.result.current).toMatchObject({ status: "running", progress: 0.5, detail: "encoding 1/2" });
  await act(async () => worker.emit({ type: "result", result: report }));
  expect(nextView.result.current).toMatchObject({ status: "done", result: report, progress: 1 });
  expect(worker.terminate).not.toHaveBeenCalled(); // Completed inference keeps the shared model warm.
});

it("actually terminates canceled work and rejects late progress, result and error events", async () => {
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("old", "right", config));
  const worker = TestWorker.instances[0];
  act(cancelEmbedding);
  expect(worker.terminate).toHaveBeenCalledOnce();
  act(() => {
    worker.emit({ type: "progress", progress: 100, detail: "late" });
    worker.emit({ type: "result", result: report });
    worker.onerror?.({ message: "late worker error" });
  });
  expect(view.result.current.status).toBe("canceled");
  expect(view.result.current.result).toBeNull();
});

it("cannot trigger downloads from comparison even when called with an old online config", async () => {
  await act(() => startEmbedding("left", "right", { ...config, offline: false }));
  expect(TestWorker.instances[0].postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ config: expect.objectContaining({ offline: true }) }),
  );
});

it("isolates a new model task from the previous worker's failure", async () => {
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("old", "right", config));
  const oldWorker = TestWorker.instances[0];
  await act(async () => oldWorker.emit({ type: "error", error: "old download failed" }));
  expect(view.result.current.status).toBe("error");
  const nextConfig = { ...config, model: EMBEDDING_MODELS[1].id };
  await act(() => startEmbedding("new", "right", nextConfig));
  const currentWorker = TestWorker.instances[1];
  act(() => {
    oldWorker.onerror?.({ message: "old failure arriving late" });
    oldWorker.emit({ type: "result", result: { marker: "obsolete" } });
  });
  expect(currentWorker.terminate).not.toHaveBeenCalled();
  expect(view.result.current).toMatchObject({
    status: "running",
    error: "",
    input: { left: "new", config: nextConfig },
  });
  await act(async () => currentWorker.emit({ type: "result", result: report }));
  expect(view.result.current.result).toEqual(report);
});

it("does not replace an active task and rejects oversized input before allocating a worker", async () => {
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("first", "right", config));
  await act(() => startEmbedding("ignored", "right", { ...config, units: "lines" }));
  expect(TestWorker.instances).toHaveLength(1);
  expect(view.result.current.input?.left).toBe("first");
  act(cancelEmbedding);
  await act(() => startEmbedding("a".repeat(65537), "right", config));
  expect(TestWorker.instances).toHaveLength(1);
  expect(view.result.current).toMatchObject({ status: "error", error: expect.stringContaining("64 KiB") });
});

it("terminates inference that stops reporting progress", async () => {
  vi.useFakeTimers();
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("left", "right", config));
  await act(() => vi.advanceTimersByTimeAsync(300_000));
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
  expect(view.result.current).toMatchObject({ status: "error", error: expect.stringContaining("5 分钟") });
});

it("passes proxy-owned native cache parameters and transfers raw model bytes to its worker", async () => {
  mocks.isTauri.mockReturnValue(true);
  const buffer = new ArrayBuffer(4);
  mocks.invoke.mockImplementation((command: string) =>
    Promise.resolve(
      command === "nlp_embedding_cache_list"
        ? EMBEDDING_MODELS.map((model) => ({ model: model.id, ready: true, descriptor: model }))
        : command === "nlp_embedding_begin"
          ? 41
          : command === "nlp_embedding_file"
            ? buffer
            : undefined,
    ),
  );
  const options = { ...config, offline: true, source: "huggingface" as const };
  await act(() => startEmbedding("left", "right", options));
  const worker = TestWorker.instances[0];
  await act(async () => worker.emit({ type: "file", id: 7, model: options.model, file: "tokenizer.json" }));
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_embedding_file",
    expect.objectContaining({
      job: 41,
      model: options.model,
      source: "huggingface",
      file: "tokenizer.json",
      offline: true,
    }),
    undefined,
  );
  expect(worker.postMessage).toHaveBeenCalledWith({ type: "file-result", id: 7, buffer }, [buffer]);
  act(cancelEmbedding);
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 41 }, undefined);
});

it("ignores a stale native download rejection after canceling and starting a new model", async () => {
  mocks.isTauri.mockReturnValue(true);
  let job = 100;
  let failDownload!: (cause: Error) => void;
  mocks.invoke.mockImplementation((command: string) =>
    command === "nlp_embedding_cache_list"
      ? Promise.resolve(EMBEDDING_MODELS.map((model) => ({ model: model.id, ready: true, descriptor: model })))
      : command === "nlp_embedding_begin"
        ? Promise.resolve(++job)
        : command === "nlp_embedding_file"
          ? new Promise((_resolve, reject) => {
              failDownload = reject;
            })
          : Promise.resolve(undefined),
  );
  const view = renderHook(useEmbeddingTask);
  await act(() => startEmbedding("old", "right", config));
  const oldWorker = TestWorker.instances[0];
  act(() => oldWorker.emit({ type: "file", id: 8, model: config.model, file: "onnx/model_quantized.onnx" }));
  act(cancelEmbedding);
  await act(() => startEmbedding("new", "right", { ...config, model: EMBEDDING_MODELS[1].id }));
  await act(async () => failDownload(new Error("old connection reset")));
  expect(oldWorker.postMessage).toHaveBeenCalledTimes(1);
  expect(view.result.current).toMatchObject({ status: "running", error: "", input: { left: "new" } });
  expect(TestWorker.instances[1].terminate).not.toHaveBeenCalled();
});

it("shares the same loaded Worker with the vector laboratory and preserves the complete descriptor", async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "nlp_embedding_cache_list"
      ? EMBEDDING_MODELS.map((model) => ({
          model: model.id,
          ready: true,
          descriptor: model,
          fingerprint: model.fingerprint,
        }))
      : command === "nlp_embedding_begin"
        ? 99
        : undefined,
  );
  await act(() => startEmbedding("left", "right", config));
  const worker = TestWorker.instances[0];
  await act(async () => worker.emit({ type: "result", result: { inferenceMs: 1, modelSpec: EMBEDDING_MODELS[0] } }));
  const query = encodeEmbeddingBatch(
    [{ text: "query", index: 0 }],
    config.model,
    "query",
    false,
    new AbortController().signal,
    vi.fn(),
  );
  await vi.waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "encode", modelSpec: EMBEDDING_MODELS[0] }),
    ),
  );
  expect(TestWorker.instances).toHaveLength(1);
  worker.emit({
    type: "encoded",
    units: [],
    revision: EMBEDDING_MODELS[0].revision,
    inferenceMs: 1,
    timings: { warm: true, loadMs: 0 },
  });
  await expect(query).resolves.toMatchObject({ timings: { warm: true, loadMs: 0 } });
  expect(worker.terminate).not.toHaveBeenCalled();
});

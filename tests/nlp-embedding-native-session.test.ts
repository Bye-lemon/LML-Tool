import { afterEach, expect, it, vi } from "vitest";
import { EMBEDDING_MODELS, type EmbeddingModel } from "@/lib/nlp-embedding";
import { runEmbeddingSession, unloadEmbeddingSession } from "@/lib/nlp-embedding-session";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
  Channel: class {
    onmessage?: (value: unknown) => void;
  },
}));
const descriptor: EmbeddingModel = {
  ...EMBEDDING_MODELS[0],
  id: "local/native",
  local: true,
  protocol: {
    version: 1,
    runtime: "lml-native-1",
    backend: "safetensors",
    files: ["model.safetensors"],
    weightFile: "model.safetensors",
    normalized: true,
    device: "cpu",
    batchSize: 1,
    truncationSide: "right",
  },
};
afterEach(() => {
  unloadEmbeddingSession();
  vi.restoreAllMocks();
  mocks.invoke.mockReset();
});

it("routes native models through local IPC without creating a browser worker", async () => {
  const worker = vi.fn();
  vi.stubGlobal("Worker", worker);
  const progress = vi.fn();
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "nlp_embedding_begin") return 9;
    if (command === "nlp_embedding_native_infer") {
      args.onProgress.onmessage({ detail: "已编码 1 / 1 条" });
      return { inferenceMs: 12, units: [{ vector: [1, 0] }] };
    }
  });
  const result = await runEmbeddingSession({
    model: descriptor.id,
    descriptor,
    message: { type: "encode" },
    signal: new AbortController().signal,
    source: "huggingface",
    progress,
  });
  expect(worker).not.toHaveBeenCalled();
  expect(result.timings).toMatchObject({ warm: false, inferenceMs: 12 });
  expect(progress).toHaveBeenCalledWith({ detail: "已编码 1 / 1 条" });
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 9 }, undefined);
  vi.unstubAllGlobals();
});

it("cancels the native process job and refuses its late result", async () => {
  const abort = new AbortController();
  let finish!: (value: unknown) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "nlp_embedding_begin") return 11;
    if (command === "nlp_embedding_native_infer") {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
  });
  const pending = runEmbeddingSession({
    model: descriptor.id,
    descriptor,
    message: { type: "encode" },
    signal: abort.signal,
    source: "huggingface",
    progress: vi.fn(),
  });
  await ready;
  abort.abort();
  finish({ inferenceMs: 12 });
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 11 }, undefined);
});

it("preserves native warm timings and releases the exact resident session on unload", async () => {
  mocks.invoke.mockImplementation(async (command) =>
    command === "nlp_embedding_begin"
      ? 12
      : command === "nlp_embedding_native_infer"
        ? {
            inferenceMs: 3,
            timings: { loadMs: 0, tokenizeMs: 1, inferenceMs: 3, warm: true },
            runtimeSession: "latest",
          }
        : undefined,
  );
  const result = await runEmbeddingSession({
    model: descriptor.id,
    descriptor,
    message: { type: "encode" },
    signal: new AbortController().signal,
    source: "huggingface",
    progress: vi.fn(),
  });
  expect(result.timings).toMatchObject({ warm: true, loadMs: 0 });
  unloadEmbeddingSession();
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_native_release", { session: "latest" }, undefined);
});

import { beforeEach, expect, it, vi } from "vitest";
import { createEmbeddingCollection } from "@/lib/nlp-embedding-batch";
import { EMBEDDING_MODELS, type EmbeddingModel } from "@/lib/nlp-embedding";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  session: vi.fn(),
  cache: vi.fn(),
  release: vi.fn(),
  model: null as EmbeddingModel | null,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => true }));
vi.mock("@/lib/nlp-embedding-session", () => ({ runEmbeddingSession: mocks.session }));
vi.mock("@/lib/nlp-embedding-models", () => ({
  acquireEmbeddingLease: () => mocks.release,
  refreshEmbeddingCache: mocks.cache,
  getEmbeddingModel: () => mocks.model,
}));
const rows = [{ line: 3, text: "语料", label: "分类", documentId: "doc" }];
const options = () => ({
  rows,
  name: "库",
  source: "file",
  model: "model",
  signal: new AbortController().signal,
  progress: vi.fn(),
  committing: vi.fn(),
  allowTruncation: false,
  executionDevice: "CPU" as const,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.model = {
    ...EMBEDDING_MODELS[0],
    protocol: {
      version: 1,
      runtime: "lml-native-1",
      backend: "pytorch",
      files: [],
      weightFile: "model",
      normalized: true,
      device: "cpu",
      batchSize: 1,
      truncationSide: "right",
    },
  };
  mocks.cache.mockResolvedValue([{ model: "model", ready: true }]);
});
it("native models send corpus metadata once and receive only the saved collection", async () => {
  const collection = { id: "saved" };
  mocks.session.mockImplementation(async (input) => {
    input.progress({ phase: "commit" });
    return { collection, inferenceMs: 1 };
  });
  const input = options();
  expect(await createEmbeddingCollection(input)).toBe(collection);
  expect(mocks.session).toHaveBeenCalledWith(
    expect.objectContaining({ nativeCollection: { rows, name: "库", source: "file" } }),
  );
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(input.committing).toHaveBeenCalledOnce();
  expect(mocks.release).toHaveBeenCalledOnce();
});
it("rejects incomplete cache and releases the lease before inference", async () => {
  mocks.cache.mockResolvedValue([]);
  await expect(createEmbeddingCollection(options())).rejects.toThrow("缓存不完整");
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledOnce();
});
it("keeps the Worker route and commits completed vectors with their source rows", async () => {
  mocks.model = EMBEDDING_MODELS[0];
  mocks.session.mockResolvedValue({
    units: [{ text: "语料", index: 2, vector: [1, 0], tokens: 4, usedTokens: 3 }],
    revision: "revision",
  });
  mocks.invoke.mockResolvedValue({ id: "worker-saved" });
  expect(await createEmbeddingCollection(options())).toEqual({ id: "worker-saved" });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_vector_create",
    {
      input: expect.objectContaining({
        rows: [expect.objectContaining({ line: 3, documentId: "doc", vector: [1, 0] })],
      }),
    },
    undefined,
  );
});

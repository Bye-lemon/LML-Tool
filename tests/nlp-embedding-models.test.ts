import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  importEmbeddingModel,
  refreshEmbeddingCache,
  getEmbeddingModel,
  unloadEmbeddingSession,
  verifyEmbeddingModel,
} from "@/lib/nlp-embedding-models";
import { EMBEDDING_MODELS } from "@/lib/nlp-embedding";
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
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
const descriptor = {
  ...EMBEDDING_MODELS[0],
  id: `local/${"a".repeat(64)}`,
  revision: "a".repeat(64),
  fingerprint: "a".repeat(64),
  local: true,
  label: "local model",
};
let verified = false;
const row = () => ({
  model: descriptor.id,
  revision: descriptor.revision,
  descriptor,
  fingerprint: verified ? "verified-files" : "pending-files",
  ready: verified,
  files: [],
  bytes: 10,
  directory: "cache",
});
beforeEach(() => {
  unloadEmbeddingSession();
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
  verified = false;
  mocks.invoke.mockReset().mockImplementation(async (command: string, args?: { error?: unknown }) => {
    if (command === "nlp_embedding_import") return row();
    if (command === "nlp_embedding_cache_list") return [row()];
    if (command === "nlp_embedding_begin") return 11;
    if (command === "nlp_embedding_validate") {
      verified = args?.error === null;
      return row();
    }
  });
});
afterEach(() => {
  unloadEmbeddingSession();
  vi.unstubAllGlobals();
});
it("uses the native authorized folder picker and verifies imported model inference before enabling it", async () => {
  const pending = importEmbeddingModel();
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  const worker = TestWorker.instances[0];
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_import", undefined, undefined);
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      native: true,
      modelSpec: descriptor,
      config: expect.objectContaining({ offline: true }),
    }),
  );
  worker.emit({ type: "encoded", units: [], revision: descriptor.revision, inferenceMs: 1 });
  await expect(pending).resolves.toMatchObject({ ready: true });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_embedding_validate",
    {
      model: descriptor.id,
      fingerprint: descriptor.fingerprint,
      error: null,
    },
    undefined,
  );
  expect(getEmbeddingModel(descriptor.id)).toEqual(descriptor);
});
it("records failed ONNX validation and does not mark the imported model ready", async () => {
  const pending = importEmbeddingModel();
  const rejected = expect(pending).rejects.toThrow("推理验证失败");
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  TestWorker.instances[0].emit({ type: "error", error: "ONNX output has no last_hidden_state" });
  await rejected;
  expect(verified).toBe(false);
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_embedding_validate",
    expect.objectContaining({ error: expect.stringContaining("last_hidden_state") }),
    undefined,
  );
  expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
});
it("keeps a usable model selectable when another model is unreadable and requests explicit full verification", async () => {
  mocks.invoke.mockResolvedValueOnce([
    { ...row(), ready: true },
    { model: "bad/model", ready: false, error: "access denied", status: "unreadable" },
  ]);
  const models = await refreshEmbeddingCache(true);
  expect(models.filter((model) => model.ready)).toHaveLength(1);
  expect(models[1].error).toBe("access denied");
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cache_list", { verify: true }, undefined);
});

it("retries actual inference for an existing unverified model without opening the import picker", async () => {
  const pending = verifyEmbeddingModel(descriptor.id, new AbortController().signal, vi.fn());
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  expect(mocks.invoke).not.toHaveBeenCalledWith("nlp_embedding_import");
  TestWorker.instances[0].emit({ type: "encoded", units: [], revision: descriptor.revision, inferenceMs: 1 });
  await expect(pending).resolves.toMatchObject({ ready: true });
  expect(verified).toBe(true);
});

it("does not revoke a previously verified model when a new verification is cancelled", async () => {
  verified = true;
  const controller = new AbortController();
  const pending = verifyEmbeddingModel(descriptor.id, controller.signal, vi.fn());
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
  controller.abort();
  await rejected;
  expect(verified).toBe(true);
  expect(mocks.invoke).not.toHaveBeenCalledWith(
    "nlp_embedding_validate",
    expect.objectContaining({ error: expect.any(String) }),
  );
});

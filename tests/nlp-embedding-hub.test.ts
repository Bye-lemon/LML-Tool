import { beforeEach, expect, it, vi } from "vitest";
import { downloadEmbeddingHub, inspectEmbeddingHub } from "@/lib/nlp-embedding-hub";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  release: vi.fn(),
  lease: vi.fn(),
  validate: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
  Channel: class {
    onmessage?: (event: unknown) => void;
  },
}));
vi.mock("@/lib/nlp-embedding-models", () => ({
  acquireEmbeddingLease: mocks.lease,
  validateEmbeddingCache: mocks.validate,
  refreshEmbeddingCache: mocks.refresh,
}));
const request = {
  weightFile: null,
  repository: "team/model",
  revision: "a".repeat(40),
  source: "huggingface",
  maxTokens: 512,
  pooling: "mean",
  queryPrefix: "",
  passagePrefix: "",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.lease.mockReturnValue(mocks.release);
  mocks.refresh.mockResolvedValue([]);
  mocks.invoke.mockReset().mockImplementation(async (command) => (command === "nlp_embedding_begin" ? 17 : undefined));
  mocks.validate.mockReset().mockResolvedValue({ ready: true });
});
it("reports only the active job and preserves the repository inspection result", async () => {
  const progress = vi.fn();
  mocks.invoke.mockImplementation(async (command, args) => {
    if (command === "nlp_embedding_begin") return 17;
    if (command === "nlp_embedding_hub_inspect") {
      args.onProgress.onmessage({ job: 16, file: "stale", downloaded: 0 });
      args.onProgress.onmessage({ job: 17, file: "config.json", downloaded: 1024 });
      return { repository: request.repository, revision: request.revision };
    }
  });
  await expect(
    inspectEmbeddingHub("team/model", "main", "huggingface", new AbortController().signal, progress),
  ).resolves.toMatchObject({ revision: request.revision });
  expect(progress).toHaveBeenCalledOnce();
  expect(progress).toHaveBeenCalledWith(expect.stringContaining("config.json"));
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 17 }, undefined);
  expect(mocks.release).toHaveBeenCalledOnce();
});
it("validates native downloaded bytes offline before returning a usable model", async () => {
  const cache = { model: "local/hash", ready: false };
  mocks.invoke.mockImplementation(async (command) =>
    command === "nlp_embedding_begin" ? 17 : command === "nlp_embedding_hub_download" ? cache : undefined,
  );
  const signal = new AbortController().signal;
  const progress = vi.fn();
  await expect(downloadEmbeddingHub(request, signal, progress)).resolves.toEqual({ ready: true });
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_embedding_hub_download",
    expect.objectContaining({ job: 17, request }),
    undefined,
  );
  expect(mocks.validate).toHaveBeenCalledWith(cache, signal, progress);
  expect(mocks.refresh).toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledOnce();
});
it("releases the lease and refreshes incomplete state after a failed native transfer", async () => {
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "nlp_embedding_begin") return 17;
    if (command === "nlp_embedding_hub_download") throw new Error("SHA-256 mismatch");
  });
  await expect(downloadEmbeddingHub(request, new AbortController().signal, vi.fn())).rejects.toThrow("SHA-256");
  expect(mocks.validate).not.toHaveBeenCalled();
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
it("cancels a job allocated after the user has already aborted without making network requests", async () => {
  const controller = new AbortController();
  let resolve!: (job: number) => void;
  mocks.invoke.mockImplementation((command) =>
    command === "nlp_embedding_begin"
      ? new Promise<number>((done) => {
          resolve = done;
        })
      : Promise.resolve(),
  );
  const pending = inspectEmbeddingHub("team/model", "main", "huggingface", controller.signal, vi.fn());
  const rejected = expect(pending).rejects.toThrow();
  controller.abort();
  resolve(17);
  await rejected;
  expect(mocks.invoke).not.toHaveBeenCalledWith("nlp_embedding_hub_inspect", expect.anything());
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_embedding_cancel", { job: 17 }, undefined);
  expect(mocks.release).toHaveBeenCalledOnce();
});

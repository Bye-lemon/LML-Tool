import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient, queryKeys } from "@/lib/query-client";
import {
  acquireEmbeddingLease,
  refreshEmbeddingCache,
  useEmbeddingModels,
  useEmbeddingOwner,
  type EmbeddingCache,
} from "@/lib/nlp-embedding-models";

const native = vi.hoisted(() => ({ invoke: vi.fn(), invalidate: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke, isTauri: () => true }));
vi.mock("@/lib/nlp-embedding-session", () => ({
  invalidateEmbeddingSession: native.invalidate,
  runEmbeddingSession: vi.fn(),
  useEmbeddingSession: vi.fn(),
  unloadEmbeddingSession: vi.fn(),
}));
const row = (fingerprint = "original"): EmbeddingCache => ({
  model: "local/model",
  revision: "revision",
  directory: "cache",
  bytes: 10,
  ready: true,
  files: [],
  fingerprint,
});
beforeEach(() => {
  queryClient.clear();
  native.invoke.mockReset();
  native.invalidate.mockReset();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

it("deduplicates mounted consumers and imperative refreshes in the same query cache", async () => {
  let finish!: (rows: EmbeddingCache[]) => void;
  native.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = renderHook(useEmbeddingModels);
  const second = renderHook(useEmbeddingModels);
  const refresh = refreshEmbeddingCache();
  expect(native.invoke).toHaveBeenCalledTimes(1);
  first.unmount();
  await act(async () => {
    finish([row()]);
    await refresh;
  });
  await waitFor(() => expect(second.result.current.models).toEqual([row()]));
  expect(queryClient.getQueryData(queryKeys.assets.embeddingModels)).toEqual([row()]);
});

it("retains the last catalogue on a failed refresh and invalidates changed model sessions", async () => {
  native.invoke.mockResolvedValue([row()]);
  await refreshEmbeddingCache();
  native.invoke.mockRejectedValueOnce({ code: "cache_denied", message: "access denied", retryable: false });
  await expect(refreshEmbeddingCache()).rejects.toMatchObject({ code: "cache_denied", message: "access denied" });
  expect(queryClient.getQueryData(queryKeys.assets.embeddingModels)).toEqual([row()]);
  expect(native.invoke).toHaveBeenCalledTimes(2); // Failed native reads are not retried automatically.
  native.invoke.mockResolvedValueOnce([row("changed")]);
  await refreshEmbeddingCache();
  expect(native.invalidate).toHaveBeenCalledWith("local/model");
});

it("queues one explicit verification behind an in-flight ordinary read", async () => {
  let finish!: (rows: EmbeddingCache[]) => void;
  native.invoke
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce([row("verified")]);
  const reading = refreshEmbeddingCache();
  const verifying = refreshEmbeddingCache(true);
  const sameVerification = refreshEmbeddingCache(true);
  expect(sameVerification).toBe(verifying);
  expect(native.invoke).toHaveBeenCalledTimes(1);
  finish([row()]);
  await reading;
  await expect(verifying).resolves.toEqual([row("verified")]);
  expect(native.invoke.mock.calls.map(([, args]) => args)).toEqual([{ verify: false }, { verify: true }]);
  expect(queryClient.getQueryData(queryKeys.assets.embeddingModels)).toEqual([row("verified")]);
  expect(native.invalidate).toHaveBeenCalledWith();
});

it("keeps the model lease exclusive across subscribers and releases only once", () => {
  const first = renderHook(useEmbeddingOwner);
  let release!: () => void;
  act(() => {
    release = acquireEmbeddingLease("download");
  });
  expect(first.result.current).toBe("download");
  first.unmount();
  const second = renderHook(useEmbeddingOwner);
  expect(second.result.current).toBe("download");
  expect(() => acquireEmbeddingLease("inference")).toThrow("download");
  act(() => {
    release();
    release();
  });
  expect(second.result.current).toBe("");
});

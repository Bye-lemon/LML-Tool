import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { cancelNlpDownload, startNlpDownload, useNlpDownload } from "@/lib/nlp-download";
import type { TokenizerDownloadProgress } from "@/lib/tauri-commands";
import type { TokenizerInfo } from "@/types/nlp";

const api = vi.hoisted(() => ({ load: vi.fn(), cancel: vi.fn(async () => true) }));
vi.mock("@/lib/tauri-commands", () => ({
  loadTokenizer: api.load,
  cancelTokenizerLoad: api.cancel,
}));
afterEach(cleanup);

it("keeps module-owned downloads alive across unmount, rejects duplicate starts and ignores late progress", async () => {
  let complete!: (info: TokenizerInfo) => void;
  let progress!: (value: TokenizerDownloadProgress) => void;
  api.load.mockImplementation((_model, _source, onProgress) => {
    progress = onProgress;
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  const first = renderHook(useNlpDownload);
  let pending!: Promise<void>;
  act(() => {
    pending = startNlpDownload("org/model", "huggingface");
  });
  expect(first.result.current.busy).toBe(true);
  first.unmount();
  await startNlpDownload("other/model", "huggingface");
  expect(api.load).toHaveBeenCalledTimes(1);
  const next = renderHook(useNlpDownload);
  act(() =>
    progress({
      model: "org/model",
      source: "huggingface",
      phase: "downloading",
      downloaded: 10,
      total: 20,
      detail: "tokenizer",
    }),
  );
  expect(next.result.current.progress?.downloaded).toBe(10);
  await act(async () => {
    complete({ model: "org/model", algorithm: "BPE", vocab_size: 100, bytes: 20 });
    await pending;
  });
  act(() =>
    progress({
      model: "org/model",
      source: "huggingface",
      phase: "downloading",
      downloaded: 15,
      total: 20,
      detail: "late",
    }),
  );
  expect(next.result.current).toMatchObject({ busy: false, progress: null, info: { model: "org/model" } });
});
it("cancelling marks the download as cancelled instead of failed", async () => {
  let reject!: (error: Error) => void;
  api.load.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const view = renderHook(useNlpDownload);
  let pending!: Promise<void>;
  act(() => {
    pending = startNlpDownload("org/model", "huggingface");
  });
  await act(async () => {
    await cancelNlpDownload();
  });
  expect(api.cancel).toHaveBeenCalledTimes(1);
  expect(view.result.current.progress?.phase).toBe("cancelling");
  await act(async () => {
    reject(new Error("已取消分词器加载"));
    await pending;
  });
  expect(view.result.current).toMatchObject({ busy: false, cancelled: true, error: "" });
});

import { runWorkerTask } from "@/lib/worker-task";
import type { ScanParams } from "./params";

const PREVIEW_TIMEOUT_MS = 60_000;

/** Callers abort obsolete requests; terminating the worker also stops synchronous effects. */
export function processScanImage(
  image: ImageData,
  params: ScanParams,
  seed: string,
  signal: AbortSignal,
): Promise<ImageData> {
  signal.throwIfAborted();
  const pixels = new Uint8ClampedArray(image.data).buffer;
  return runWorkerTask<ImageData, { pixels: ArrayBuffer; width: number; height: number; error?: string }>(
    () => new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" }),
    { kind: "image", pixels, width: image.width, height: image.height, params, seed },
    {
      signal,
      timeoutMs: PREVIEW_TIMEOUT_MS,
      transfer: [pixels],
      cancelled: () => new DOMException("扫描预览已取消", "AbortError"),
      timedOut: "扫描预览超时",
      failed: (event) => event.message || "扫描预览 Worker 失败",
      messageError: "无法读取扫描预览",
      onMessage: (data, finish) => {
        if (data.error) finish(undefined, new Error(data.error));
        else finish(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height));
      },
    },
  );
}

export function hashScanBytes(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const pixels = bytes.slice().buffer;
  return runWorkerTask<string, { seed?: string; error?: string }>(
    () => new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" }),
    { kind: "hash", pixels },
    {
      signal,
      timeoutMs: PREVIEW_TIMEOUT_MS,
      transfer: [pixels],
      cancelled: () => new DOMException("默认种子计算已取消", "AbortError"),
      timedOut: "默认种子计算超时",
      failed: (event) => event.message || "默认种子 Worker 失败",
      messageError: "无法读取默认种子",
      onMessage: (data, finish) => {
        if (data.seed) finish(data.seed);
        else finish(undefined, new Error(data.error || "默认种子计算失败"));
      },
    },
  );
}

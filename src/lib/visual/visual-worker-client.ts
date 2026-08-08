import { wrap, type Remote } from "comlink";
import type { DecodePrepareResult, VisualWorkerApi } from "./visual.worker";

export type LoadedVisualImage = {
  full: ImageData;
  preview: ImageData;
  scale: number;
  label: string;
};

let remote: Remote<VisualWorkerApi> | null = null;
let workerRef: Worker | null = null;

function getWorker(): Remote<VisualWorkerApi> {
  if (remote) return remote;
  workerRef = new Worker(new URL("./visual.worker.ts", import.meta.url), { type: "module" });
  remote = wrap<VisualWorkerApi>(workerRef);
  return remote;
}

function toImageData(width: number, height: number, data: Uint8ClampedArray): ImageData {
  const copy = new Uint8ClampedArray(data);
  return new ImageData(copy, width, height);
}

async function decodeOnMain(bytes: Uint8Array, maxSide: number, label: string): Promise<LoadedVisualImage> {
  const blob = new Blob([Uint8Array.from(bytes)]);
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("无法创建 Canvas 上下文");
    ctx.drawImage(bitmap, 0, 0);
    const full = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= maxSide) {
      return { full, preview: full, scale: 1, label };
    }
    const scale = maxSide / longest;
    const pw = Math.max(1, Math.round(bitmap.width * scale));
    const ph = Math.max(1, Math.round(bitmap.height * scale));
    const previewBitmap = await createImageBitmap(bitmap, {
      resizeWidth: pw,
      resizeHeight: ph,
      resizeQuality: "high",
    });
    try {
      const pc = document.createElement("canvas");
      pc.width = pw;
      pc.height = ph;
      const pctx = pc.getContext("2d", { willReadFrequently: true });
      if (!pctx) throw new Error("无法创建预览 Canvas");
      pctx.drawImage(previewBitmap, 0, 0);
      return { full, preview: pctx.getImageData(0, 0, pw, ph), scale, label };
    } finally {
      previewBitmap.close();
    }
  } finally {
    bitmap.close();
  }
}

/** Decode full-res pixels + preview downscale off the UI thread when Workers work. */
export async function loadVisualImage(
  bytes: Uint8Array,
  label = "image",
  maxPreviewSide = 960,
): Promise<LoadedVisualImage> {
  const canWorker =
    typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap === "function";
  if (!canWorker) return decodeOnMain(bytes, maxPreviewSide, label);

  try {
    const api = getWorker();
    // Copy into a fresh ArrayBuffer for transferable postMessage.
    const copy =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer).slice(0)
        : bytes.slice().buffer;
    const result: DecodePrepareResult = await api.decodeAndPrepare(copy, maxPreviewSide);
    return {
      full: toImageData(result.width, result.height, result.data),
      preview: toImageData(result.previewWidth, result.previewHeight, result.previewData),
      scale: result.scale,
      label,
    };
  } catch {
    // Worker failed (jsdom/tests/CSP) — fall back.
    return decodeOnMain(bytes, maxPreviewSide, label);
  }
}

export function terminateVisualWorker() {
  workerRef?.terminate();
  workerRef = null;
  remote = null;
}

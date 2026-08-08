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

async function bitmapFromBlob(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(blob);
  }
  // jsdom / older engines: HTMLImageElement fallback
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawToImageData(
  source: CanvasImageSource,
  width: number,
  height: number,
): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 Canvas 上下文");
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

async function decodeOnMain(bytes: Uint8Array, maxSide: number, label: string): Promise<LoadedVisualImage> {
  const blob = new Blob([Uint8Array.from(bytes)]);
  const bitmap = await bitmapFromBlob(blob);
  try {
    const width = "width" in bitmap ? Number(bitmap.width) : 0;
    const height = "height" in bitmap ? Number(bitmap.height) : 0;
    const full = drawToImageData(bitmap as CanvasImageSource, width, height);
    const longest = Math.max(width, height);
    if (longest <= maxSide) {
      return { full, preview: full, scale: 1, label };
    }
    const scale = maxSide / longest;
    const pw = Math.max(1, Math.round(width * scale));
    const ph = Math.max(1, Math.round(height * scale));
    if (typeof createImageBitmap === "function" && "close" in bitmap) {
      const previewBitmap = await createImageBitmap(bitmap as ImageBitmap, {
        resizeWidth: pw,
        resizeHeight: ph,
        resizeQuality: "high",
      });
      try {
        return { full, preview: drawToImageData(previewBitmap, pw, ph), scale, label };
      } finally {
        previewBitmap.close();
      }
    }
    return { full, preview: drawToImageData(bitmap as CanvasImageSource, pw, ph), scale, label };
  } finally {
    if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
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

import { expose, transfer } from "comlink";

export interface DecodePrepareResult {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  previewWidth: number;
  previewHeight: number;
  previewData: Uint8ClampedArray;
  scale: number;
}

function readPixels(bitmap: ImageBitmap, w: number, h: number): ImageData {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.drawImage(bitmap, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

async function decodeAndPrepare(buffer: ArrayBuffer, maxSide = 960): Promise<DecodePrepareResult> {
  const blob = new Blob([buffer]);
  const bitmap = await createImageBitmap(blob);
  try {
    const full = readPixels(bitmap, bitmap.width, bitmap.height);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= maxSide) {
      // Same buffer for full + preview — clone preview to allow dual transfer ownership.
      const previewData = new Uint8ClampedArray(full.data);
      return transfer(
        {
          width: full.width,
          height: full.height,
          data: full.data,
          previewWidth: full.width,
          previewHeight: full.height,
          previewData,
          scale: 1,
        },
        [full.data.buffer, previewData.buffer],
      );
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
      const preview = readPixels(previewBitmap, pw, ph);
      return transfer(
        {
          width: full.width,
          height: full.height,
          data: full.data,
          previewWidth: preview.width,
          previewHeight: preview.height,
          previewData: preview.data,
          scale,
        },
        [full.data.buffer, preview.data.buffer],
      );
    } finally {
      previewBitmap.close();
    }
  } finally {
    bitmap.close();
  }
}

const api = { decodeAndPrepare };
export type VisualWorkerApi = typeof api;
expose(api);

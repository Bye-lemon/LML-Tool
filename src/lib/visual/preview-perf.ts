/** Preview performance helpers for visual toolbox pages. */

/** Sync downscale fallback (prefer loadVisualImage / createImageBitmap path). */
export function downscaleImageData(src: ImageData, maxSide = 960): { image: ImageData; scale: number } {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxSide) return { image: src, scale: 1 };
  const scale = maxSide / longest;
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { image: src, scale: 1 };
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = src.width;
  srcCanvas.height = src.height;
  srcCanvas.getContext("2d")?.putImageData(src, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  return { image: ctx.getImageData(0, 0, w, h), scale };
}

/** Async downscale via createImageBitmap resize (faster than putImageData round-trip). */
export async function downscaleImageDataAsync(
  src: ImageData,
  maxSide = 960,
): Promise<{ image: ImageData; scale: number }> {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxSide) return { image: src, scale: 1 };
  const scale = maxSide / longest;
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  if (typeof createImageBitmap !== "function") return downscaleImageData(src, maxSide);
  try {
    const bitmap = await createImageBitmap(src, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: "high",
    });
    try {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return downscaleImageData(src, maxSide);
      ctx.drawImage(bitmap, 0, 0);
      return { image: ctx.getImageData(0, 0, w, h), scale };
    } finally {
      bitmap.close();
    }
  } catch {
    return downscaleImageData(src, maxSide);
  }
}

/** Draw ImageData onto a display canvas, capped to maxCssSide for DOM size. */
export async function blitImageDataToCanvas(
  canvas: HTMLCanvasElement,
  imageData: ImageData,
  maxCssSide = 1400,
): Promise<void> {
  const longest = Math.max(imageData.width, imageData.height);
  const scale = longest > maxCssSide ? maxCssSide / longest : 1;
  const w = Math.max(1, Math.round(imageData.width * scale));
  const h = Math.max(1, Math.round(imageData.height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (scale === 1) {
    ctx.putImageData(imageData, 0, 0);
    return;
  }
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(imageData, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: "medium",
      });
      try {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0);
        return;
      } finally {
        bitmap.close();
      }
    } catch {
      // fall through
    }
  }
  const off = document.createElement("canvas");
  off.width = imageData.width;
  off.height = imageData.height;
  off.getContext("2d")?.putImageData(imageData, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, 0, 0, w, h);
}

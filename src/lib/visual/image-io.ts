/** Shared image load/save helpers for visual toolbox tools. */

export const VISUAL_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp"] as const;

/** Soft cap when loading a folder or multi-select batch into memory. */
export const MAX_VISUAL_BATCH_IMAGES = 200;

export function basenameFromPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "file";
}

export function classifyImageName(name: string): boolean {
  return /\.(png|jpe?g|webp|bmp)$/i.test(name);
}

/** Keep image names only, sorted for stable carousel order. */
export function filterAndSortImageNames(names: ReadonlyArray<string>): string[] {
  return names
    .filter((name) => classifyImageName(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

export function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
}

function getCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 Canvas 上下文");
  return { canvas, ctx };
}

export async function decodeImageBytes(
  bytes: Uint8Array,
  label = "image",
): Promise<{ imageData: ImageData; label: string }> {
  const blob = new Blob([Uint8Array.from(bytes)]);
  const bitmap = await createImageBitmap(blob);
  try {
    const { ctx } = getCanvas(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    return { imageData: ctx.getImageData(0, 0, bitmap.width, bitmap.height), label };
  } finally {
    bitmap.close();
  }
}

export function imageDataToCanvas(img: ImageData): HTMLCanvasElement {
  const { canvas, ctx } = getCanvas(img.width, img.height);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("图片编码失败"));
        else resolve(blob);
      },
      type,
      quality,
    );
  });
}

export async function imageDataToPngBytes(img: ImageData): Promise<Uint8Array> {
  const canvas = imageDataToCanvas(img);
  const blob = await canvasToBlob(canvas, "image/png");
  return new Uint8Array(await blob.arrayBuffer());
}

export async function imageDataToJpegBytes(img: ImageData, quality = 92): Promise<Uint8Array> {
  const canvas = imageDataToCanvas(img);
  const blob = await canvasToBlob(canvas, "image/jpeg", Math.min(1, Math.max(0.01, quality / 100)));
  return new Uint8Array(await blob.arrayBuffer());
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function downloadBytes(bytes: Uint8Array, mime: string, filename: string) {
  const blob = new Blob([Uint8Array.from(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Rec.601 luminance. */
export function luminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b + 0.5) | 0;
}

export function isLikelyGrayscale(img: ImageData, sample = 64): boolean {
  const { data, width, height } = img;
  const step = Math.max(1, Math.floor((width * height) / sample));
  for (let i = 0; i < data.length; i += step * 4) {
    if (data[i] !== data[i + 1] || data[i + 1] !== data[i + 2]) return false;
  }
  return true;
}

import { luminance } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";

export interface AxisProjections {
  horizontal: Float32Array;
  vertical: Float32Array;
}

export interface RoiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeAxisProjections(img: ImageData): AxisProjections {
  const { image } = downsampleForPreview(img, 1024);
  const { width, height, data } = image;
  const horizontal = new Float32Array(height);
  const vertical = new Float32Array(width);

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const g = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
      rowSum += g;
      vertical[x]! += g;
    }
    horizontal[y] = rowSum / Math.max(1, width);
  }

  for (let x = 0; x < width; x++) {
    vertical[x] = vertical[x]! / Math.max(1, height);
  }

  return { horizontal, vertical };
}

/** Center crop ~40% of the frame (not full-image — keeps ROI hist cheap). */
export function defaultRoi(img: ImageData): RoiRect {
  const w = Math.max(1, Math.floor(img.width * 0.4));
  const h = Math.max(1, Math.floor(img.height * 0.4));
  return {
    x: Math.floor((img.width - w) / 2),
    y: Math.floor((img.height - h) / 2),
    width: w,
    height: h,
  };
}

export function clampRoi(roi: RoiRect, w: number, h: number): RoiRect {
  const x = Math.max(0, Math.min(w, Math.floor(roi.x)));
  const y = Math.max(0, Math.min(h, Math.floor(roi.y)));
  const x2 = Math.max(x, Math.min(w, Math.ceil(roi.x + roi.width)));
  const y2 = Math.max(y, Math.min(h, Math.ceil(roi.y + roi.height)));
  return { x, y, width: Math.max(0, x2 - x), height: Math.max(0, y2 - y) };
}

export function computeRoiGrayHistogram(img: ImageData, roi: RoiRect): Uint32Array {
  const { width, height, data } = img;
  const r = clampRoi(roi, width, height);
  const hist = new Uint32Array(256);
  const xEnd = r.x + r.width;
  const yEnd = r.y + r.height;

  for (let y = r.y; y < yEnd; y++) {
    for (let x = r.x; x < xEnd; x++) {
      const i = (y * width + x) * 4;
      hist[luminance(data[i]!, data[i + 1]!, data[i + 2]!)]!++;
    }
  }

  return hist;
}

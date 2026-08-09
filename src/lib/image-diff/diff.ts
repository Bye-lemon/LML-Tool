import { cloneImageData, luminance } from "@/lib/visual/image-io";

const SSIM_WINDOW = 8;
const SSIM_RADIUS = SSIM_WINDOW / 2;
const SSIM_C1 = (0.01 * 255) ** 2;
const SSIM_C2 = (0.03 * 255) ** 2;

/** Scale `src` to `width`×`height` via canvas when available, else nearest-neighbor. */
export function resizeImageData(src: ImageData, width: number, height: number): ImageData {
  if (src.width === width && src.height === height) return cloneImageData(src);

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const tmp = document.createElement("canvas");
      tmp.width = src.width;
      tmp.height = src.height;
      const tctx = tmp.getContext("2d");
      if (tctx) {
        tctx.putImageData(src, 0, 0);
        ctx.drawImage(tmp, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height);
      }
    }
  }

  const out = new ImageData(width, height);
  const sw = src.width;
  const sh = src.height;
  const sdata = src.data;
  const odata = out.data;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sh - 1, Math.round((y / height) * sh));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(sw - 1, Math.round((x / width) * sw));
      const si = (sy * sw + sx) * 4;
      const oi = (y * width + x) * 4;
      odata[oi] = sdata[si]!;
      odata[oi + 1] = sdata[si + 1]!;
      odata[oi + 2] = sdata[si + 2]!;
      odata[oi + 3] = 255;
    }
  }
  return out;
}

function alignPair(a: ImageData, b: ImageData): [ImageData, ImageData] {
  if (a.width === b.width && a.height === b.height) return [a, b];
  return [a, resizeImageData(b, a.width, a.height)];
}

/** Per-channel absolute difference; sizes are aligned by scaling B to A. */
export function absDiff(a: ImageData, b: ImageData): ImageData {
  const [imgA, imgB] = alignPair(a, b);
  const w = imgA.width;
  const h = imgA.height;
  const out = new ImageData(w, h);
  const ad = imgA.data;
  const bd = imgB.data;
  const od = out.data;
  for (let i = 0; i < od.length; i += 4) {
    od[i] = Math.abs(ad[i]! - bd[i]!);
    od[i + 1] = Math.abs(ad[i + 1]! - bd[i + 1]!);
    od[i + 2] = Math.abs(ad[i + 2]! - bd[i + 2]!);
    od[i + 3] = 255;
  }
  return out;
}

function diffMagnitudeAt(data: Uint8ClampedArray, i: number): number {
  return Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
}

/** Binary mask: white where diff magnitude ≥ `thresh`. */
export function thresholdDiff(diffImg: ImageData, thresh: number): ImageData {
  const out = new ImageData(diffImg.width, diffImg.height);
  const src = diffImg.data;
  const dst = out.data;
  const t = Math.max(0, Math.min(255, Math.round(thresh)));
  for (let i = 0; i < src.length; i += 4) {
    const v = diffMagnitudeAt(src, i) >= t ? 255 : 0;
    dst[i] = v;
    dst[i + 1] = v;
    dst[i + 2] = v;
    dst[i + 3] = 255;
  }
  return out;
}

function toLuminanceArray(img: ImageData): Float32Array {
  const n = img.width * img.height;
  const y = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    y[p] = luminance(d[i]!, d[i + 1]!, d[i + 2]!);
  }
  return y;
}

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const diam = radius * 2;
  const norm = 1 / diam;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k < radius; k++) {
        const cx = Math.min(w - 1, Math.max(0, x + k));
        sum += src[y * w + cx]!;
      }
      tmp[y * w + x] = sum * norm;
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k < radius; k++) {
        const cy = Math.min(h - 1, Math.max(0, y + k));
        sum += tmp[cy * w + x]!;
      }
      out[y * w + x] = sum * norm;
    }
  }
  return out;
}

function mulArrays(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i]! * b[i]!;
  return out;
}

export interface SsimResult {
  meanSsim: number;
  ssimMap: Float32Array;
  width: number;
  height: number;
}

/** Windowed SSIM on luminance (8×8 box filter). */
export function computeSsim(a: ImageData, b: ImageData): SsimResult {
  const [imgA, imgB] = alignPair(a, b);
  const w = imgA.width;
  const h = imgA.height;
  const n = w * h;
  const ya = toLuminanceArray(imgA);
  const yb = toLuminanceArray(imgB);
  const r = SSIM_RADIUS;

  const muA = boxBlur(ya, w, h, r);
  const muB = boxBlur(yb, w, h, r);
  const muA2 = boxBlur(mulArrays(ya, ya), w, h, r);
  const muB2 = boxBlur(mulArrays(yb, yb), w, h, r);
  const muAB = boxBlur(mulArrays(ya, yb), w, h, r);

  const ssimMap = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const mA = muA[i]!;
    const mB = muB[i]!;
    const sA2 = Math.max(0, muA2[i]! - mA * mA);
    const sB2 = Math.max(0, muB2[i]! - mB * mB);
    const sAB = muAB[i]! - mA * mB;
    const num = (2 * mA * mB + SSIM_C1) * (2 * sAB + SSIM_C2);
    const den = (mA * mA + mB * mB + SSIM_C1) * (sA2 + sB2 + SSIM_C2);
    const v = den > 0 ? num / den : 1;
    const clamped = Math.max(0, Math.min(1, v));
    ssimMap[i] = clamped;
    sum += clamped;
  }

  return { meanSsim: sum / n, ssimMap, width: w, height: h };
}

/** Map SSIM 0–1 to grayscale visualization (1 = white). */
export function ssimMapToImage(ssimMap: Float32Array, width: number, height: number): ImageData {
  const out = new ImageData(width, height);
  const d = out.data;
  for (let i = 0, p = 0; p < ssimMap.length; i += 4, p++) {
    const v = Math.round(Math.max(0, Math.min(1, ssimMap[p]!)) * 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  return out;
}

/** Max per-pixel diff magnitude (for tests / diagnostics). */
export function maxAbsDiffValue(diffImg: ImageData): number {
  let max = 0;
  const d = diffImg.data;
  for (let i = 0; i < d.length; i += 4) {
    max = Math.max(max, diffMagnitudeAt(d, i));
  }
  return max;
}

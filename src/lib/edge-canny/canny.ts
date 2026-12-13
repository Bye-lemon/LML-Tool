import { luminance } from "@/lib/visual/image-io";
import type { CannyParams } from "./params";

export type RunCannyOptions = Pick<CannyParams, "blurRadius" | "t1" | "t2" | "l2gradient">;

function toGrayChannel(img: ImageData): Float32Array {
  const { width: w, height: h, data } = img;
  const gray = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
  }
  return gray;
}

function gaussianKernel(radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  const size = r * 2 + 1;
  const kernel = new Float32Array(size);
  const sigma = Math.max(0.5, r * 0.5 + 0.5);
  const denom = 2 * sigma * sigma;
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const x = i - r;
    const v = Math.exp(-(x * x) / denom);
    kernel[i] = v;
    sum += v;
  }
  for (let i = 0; i < size; i++) kernel[i]! /= sum;
  return kernel;
}

function boxKernel(radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  const size = r * 2 + 1;
  const kernel = new Float32Array(size);
  const v = 1 / size;
  for (let i = 0; i < size; i++) kernel[i] = v;
  return kernel;
}

function convolve1d(src: Float32Array, w: number, h: number, kernel: Float32Array, horizontal: boolean): Float32Array {
  const r = (kernel.length - 1) >> 1;
  const out = new Float32Array(w * h);
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k));
          sum += src[y * w + xx]! * kernel[k + r]!;
        }
        out[y * w + x] = sum;
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) {
          const yy = Math.min(h - 1, Math.max(0, y + k));
          sum += src[yy * w + x]! * kernel[k + r]!;
        }
        out[y * w + x] = sum;
      }
    }
  }
  return out;
}

/** Separable Gaussian blur on grayscale channel. */
export function gaussianBlurGray(gray: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0) return gray.slice();
  const kernel = gaussianKernel(r);
  const tmp = convolve1d(gray, w, h, kernel, true);
  return convolve1d(tmp, w, h, kernel, false);
}

/** Separable box blur on grayscale channel. */
export function boxBlurGray(gray: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0) return gray.slice();
  const kernel = boxKernel(r);
  const tmp = convolve1d(gray, w, h, kernel, true);
  return convolve1d(tmp, w, h, kernel, false);
}

export interface SobelResult {
  gx: Float32Array;
  gy: Float32Array;
  magnitude: Float32Array;
  direction: Float32Array;
}

export function computeSobel(gray: Float32Array, w: number, h: number, l2gradient = false): SobelResult {
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const magnitude = new Float32Array(w * h);
  const direction = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p00 = gray[Math.max(0, y - 1) * w + Math.max(0, x - 1)]!;
      const p01 = gray[Math.max(0, y - 1) * w + x]!;
      const p02 = gray[Math.max(0, y - 1) * w + Math.min(w - 1, x + 1)]!;
      const p10 = gray[y * w + Math.max(0, x - 1)]!;
      const p12 = gray[y * w + Math.min(w - 1, x + 1)]!;
      const p20 = gray[Math.min(h - 1, y + 1) * w + Math.max(0, x - 1)]!;
      const p21 = gray[Math.min(h - 1, y + 1) * w + x]!;
      const p22 = gray[Math.min(h - 1, y + 1) * w + Math.min(w - 1, x + 1)]!;

      const gxv = -p00 + p02 - 2 * p10 + 2 * p12 - p20 + p22;
      const gyv = -p00 - 2 * p01 - p02 + p20 + 2 * p21 + p22;
      gx[i] = gxv;
      gy[i] = gyv;
      magnitude[i] = l2gradient ? Math.hypot(gxv, gyv) : Math.abs(gxv) + Math.abs(gyv);
      direction[i] = Math.atan2(gyv, gxv);
    }
  }
  return { gx, gy, magnitude, direction };
}

function nonMaxSuppression(magnitude: Float32Array, direction: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const mag = magnitude[i]!;
      if (mag === 0) continue;

      const angle = direction[i]!;
      let deg = (angle * 180) / Math.PI;
      if (deg < 0) deg += 180;

      let n1: number;
      let n2: number;
      if (deg < 22.5 || deg >= 157.5) {
        n1 = magnitude[i - 1]!;
        n2 = magnitude[i + 1]!;
      } else if (deg < 67.5) {
        n1 = magnitude[(y - 1) * w + (x + 1)]!;
        n2 = magnitude[(y + 1) * w + (x - 1)]!;
      } else if (deg < 112.5) {
        n1 = magnitude[(y - 1) * w + x]!;
        n2 = magnitude[(y + 1) * w + x]!;
      } else {
        n1 = magnitude[(y - 1) * w + (x - 1)]!;
        n2 = magnitude[(y + 1) * w + (x + 1)]!;
      }
      if (mag >= n1 && mag >= n2) out[i] = mag;
    }
  }
  return out;
}

const STRONG = 2;
const WEAK = 1;

function doubleThresholdAndHysteresis(nms: Float32Array, w: number, h: number, t1: number, t2: number): Uint8Array {
  const labels = new Uint8Array(w * h);
  for (let i = 0; i < nms.length; i++) {
    const m = nms[i]!;
    if (m >= t2) labels[i] = STRONG;
    else if (m >= t1) labels[i] = WEAK;
  }

  const stack: number[] = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === STRONG) stack.push(i);
  }

  while (stack.length > 0) {
    const idx = stack.pop()!;
    const x = idx % w;
    const y = (idx / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const ni = yy * w + xx;
        if (labels[ni] === WEAK) {
          labels[ni] = STRONG;
          stack.push(ni);
        }
      }
    }
  }

  const out = new Uint8Array(w * h);
  for (let i = 0; i < labels.length; i++) {
    out[i] = labels[i] === STRONG ? 255 : 0;
  }
  return out;
}

function grayMaskToImageData(mask: Uint8Array, w: number, h: number): ImageData {
  const out = new ImageData(w, h);
  const p = out.data;
  for (let j = 0, i = 0; j < mask.length; j++, i += 4) {
    const v = mask[j]!;
    p[i] = v;
    p[i + 1] = v;
    p[i + 2] = v;
    p[i + 3] = 255;
  }
  return out;
}

function floatMagnitudeToImageData(mag: Float32Array, w: number, h: number): ImageData {
  let max = 0;
  for (let i = 0; i < mag.length; i++) max = Math.max(max, mag[i]!);
  const scale = max > 0 ? 255 / max : 0;
  const out = new ImageData(w, h);
  const p = out.data;
  for (let j = 0, i = 0; j < mag.length; j++, i += 4) {
    const v = Math.min(255, Math.round(mag[j]! * scale));
    p[i] = v;
    p[i + 1] = v;
    p[i + 2] = v;
    p[i + 3] = 255;
  }
  return out;
}

/** Canny edge detection; returns white edges on black background. */
export function runCanny(img: ImageData, options: RunCannyOptions): ImageData {
  const { width: w, height: h } = img;
  const blurRadius = Math.max(0, Math.floor(options.blurRadius));
  const t1 = Math.max(0, Math.min(255, options.t1));
  const t2 = Math.max(t1, Math.min(255, options.t2));
  const l2gradient = options.l2gradient === true;

  const gray = toGrayChannel(img);
  const blurred = gaussianBlurGray(gray, w, h, blurRadius);
  const { magnitude, direction } = computeSobel(blurred, w, h, l2gradient);
  const nms = nonMaxSuppression(magnitude, direction, w, h);
  const edges = doubleThresholdAndHysteresis(nms, w, h, t1, t2);
  return grayMaskToImageData(edges, w, h);
}

/** Sobel gradient magnitude preview (normalized 0–255). */
export function runSobelMagnitude(img: ImageData, l2gradient = false): ImageData {
  const { width: w, height: h } = img;
  const gray = toGrayChannel(img);
  const { magnitude } = computeSobel(gray, w, h, l2gradient);
  return floatMagnitudeToImageData(magnitude, w, h);
}

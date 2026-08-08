import { luminance } from "@/lib/visual/image-io";
import { normalizeBlockSize, type ThresholdContourParams, type ThresholdMode } from "./params";

function binaryMask(gray: Uint8Array, w: number, h: number, pred: (v: number) => boolean): ImageData {
  const out = new ImageData(w, h);
  const dp = out.data;
  for (let i = 0; i < w * h; i++) {
    const m = pred(gray[i]!) ? 255 : 0;
    const o = i * 4;
    dp[o] = m;
    dp[o + 1] = m;
    dp[o + 2] = m;
    dp[o + 3] = 255;
  }
  return out;
}

function extractGrayPlane(img: ImageData): Uint8Array {
  const { width: w, height: h, data } = img;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] = luminance(data[o]!, data[o + 1]!, data[o + 2]!);
  }
  return gray;
}

/** Convert to grayscale ImageData (R=G=B). */
export function toGrayscale(img: ImageData): ImageData {
  const { width: w, height: h } = img;
  const gray = extractGrayPlane(img);
  const out = new ImageData(w, h);
  const dp = out.data;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i]!;
    const o = i * 4;
    dp[o] = v;
    dp[o + 1] = v;
    dp[o + 2] = v;
    dp[o + 3] = 255;
  }
  return out;
}

export function thresholdGlobal(gray: ImageData, thresh: number, invert = false): ImageData {
  const plane = extractGrayPlane(gray);
  const t = Math.max(0, Math.min(255, Math.round(thresh)));
  return binaryMask(plane, gray.width, gray.height, (v) => (invert ? v <= t : v > t));
}

/** Otsu optimal global threshold on grayscale histogram. */
export function computeOtsuThreshold(gray: ImageData): number {
  const plane = extractGrayPlane(gray);
  const hist = new Uint32Array(256);
  for (let i = 0; i < plane.length; i++) hist[plane[i]!]!++;

  const total = plane.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t]!;

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let best = 127;

  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      best = t;
    }
  }
  return best;
}

export function thresholdOtsu(gray: ImageData, invert = false): ImageData {
  const t = computeOtsuThreshold(gray);
  return thresholdGlobal(gray, t, invert);
}

function buildIntegral(gray: Uint8Array, w: number, h: number): Float64Array {
  const integral = new Float64Array((w + 1) * (h + 1));
  const stride = w + 1;
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x]!;
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)]! + rowSum;
    }
  }
  return integral;
}

function boxMean(integral: Float64Array, w: number, x0: number, y0: number, x1: number, y1: number): number {
  const stride = w + 1;
  const A = integral[y0 * stride + x0]!;
  const B = integral[y0 * stride + (x1 + 1)]!;
  const C = integral[(y1 + 1) * stride + x0]!;
  const D = integral[(y1 + 1) * stride + (x1 + 1)]!;
  const count = (x1 - x0 + 1) * (y1 - y0 + 1);
  return (D - B - C + A) / count;
}

function gaussianKernel(size: number): Float32Array {
  const r = (size - 1) / 2;
  const sigma = 0.3 * ((size - 1) * 0.5 - 1) + 0.8;
  const denom = 2 * sigma * sigma;
  const k = new Float32Array(size * size);
  let sum = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - r;
      const dy = y - r;
      const v = Math.exp(-(dx * dx + dy * dy) / denom);
      k[y * size + x] = v;
      sum += v;
    }
  }
  for (let i = 0; i < k.length; i++) k[i]! /= sum;
  return k;
}

function adaptiveThreshold(
  gray: ImageData,
  blockSize: number,
  C: number,
  invert: boolean,
  gaussian: boolean,
): ImageData {
  const { width: w, height: h } = gray;
  const plane = extractGrayPlane(gray);
  const bs = normalizeBlockSize(blockSize);
  const r = (bs - 1) >> 1;
  const integral = gaussian ? null : buildIntegral(plane, w, h);
  const kernel = gaussian ? gaussianKernel(bs) : null;
  const out = new ImageData(w, h);
  const dp = out.data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const y0 = Math.max(0, y - r);
      const x1 = Math.min(w - 1, x + r);
      const y1 = Math.min(h - 1, y + r);

      let localMean: number;
      if (gaussian && kernel) {
        let wsum = 0;
        let vsum = 0;
        for (let ky = y0; ky <= y1; ky++) {
          for (let kx = x0; kx <= x1; kx++) {
            const kxOff = kx - x + r;
            const kyOff = ky - y + r;
            if (kxOff < 0 || kyOff < 0 || kxOff >= bs || kyOff >= bs) continue;
            const kw = kernel[kyOff * bs + kxOff]!;
            vsum += plane[ky * w + kx]! * kw;
            wsum += kw;
          }
        }
        localMean = vsum / wsum;
      } else {
        localMean = boxMean(integral!, w, x0, y0, x1, y1);
      }

      const t = localMean - C;
      const v = plane[y * w + x]!;
      const on = invert ? v <= t : v > t;
      const m = on ? 255 : 0;
      const o = (y * w + x) * 4;
      dp[o] = m;
      dp[o + 1] = m;
      dp[o + 2] = m;
      dp[o + 3] = 255;
    }
  }
  return out;
}

export function thresholdAdaptiveMean(gray: ImageData, blockSize: number, C: number, invert = false): ImageData {
  return adaptiveThreshold(gray, blockSize, C, invert, false);
}

export function thresholdAdaptiveGaussian(gray: ImageData, blockSize: number, C: number, invert = false): ImageData {
  return adaptiveThreshold(gray, blockSize, C, invert, true);
}

export function applyThresholdMode(
  img: ImageData,
  mode: ThresholdMode,
  opts: { thresh: number; blockSize: number; C: number; invert: boolean },
): ImageData {
  const gray = toGrayscale(img);
  switch (mode) {
    case "global":
      return thresholdGlobal(gray, opts.thresh, opts.invert);
    case "otsu":
      return thresholdOtsu(gray, opts.invert);
    case "adaptive-mean":
      return thresholdAdaptiveMean(gray, opts.blockSize, opts.C, opts.invert);
    case "adaptive-gaussian":
      return thresholdAdaptiveGaussian(gray, opts.blockSize, opts.C, opts.invert);
  }
}

/** Threshold source image per params; returns binary mask ImageData (0/255 gray). */
export function applyThreshold(img: ImageData, params: ThresholdContourParams): ImageData {
  return applyThresholdMode(img, params.mode, {
    thresh: params.thresh,
    blockSize: params.blockSize,
    C: params.C,
    invert: params.invert,
  });
}

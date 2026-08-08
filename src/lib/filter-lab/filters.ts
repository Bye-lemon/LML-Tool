import type { FilterLabParams, FilterKind } from "./params";

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function copyAlpha(src: ImageData, out: ImageData): void {
  const s = src.data;
  const d = out.data;
  for (let i = 3; i < s.length; i += 4) d[i] = s[i]!;
}

function gaussianKernel1d(radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  const size = r * 2 + 1;
  const kernel = new Float32Array(size);
  if (r === 0) {
    kernel[0] = 1;
    return kernel;
  }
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

function boxKernel1d(radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  const size = r * 2 + 1;
  const kernel = new Float32Array(size);
  const v = 1 / size;
  for (let i = 0; i < size; i++) kernel[i] = v;
  return kernel;
}

/** Separable convolution on RGB channels; alpha copied from source. */
function convolveSeparable(src: ImageData, kernel: Float32Array): ImageData {
  const { width: w, height: h, data } = src;
  const r = (kernel.length - 1) >> 1;
  if (r === 0) return new ImageData(new Uint8ClampedArray(data), w, h);

  const tmp = new Float32Array(w * h * 3);
  const outF = new Float32Array(w * h * 3);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        const si = (y * w + xx) * 4;
        const kv = kernel[k + r]!;
        sr += data[si]! * kv;
        sg += data[si + 1]! * kv;
        sb += data[si + 2]! * kv;
      }
      const ti = (y * w + x) * 3;
      tmp[ti] = sr;
      tmp[ti + 1] = sg;
      tmp[ti + 2] = sb;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -r; k <= r; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k));
        const ti = (yy * w + x) * 3;
        const kv = kernel[k + r]!;
        sr += tmp[ti]! * kv;
        sg += tmp[ti + 1]! * kv;
        sb += tmp[ti + 2]! * kv;
      }
      const oi = (y * w + x) * 3;
      outF[oi] = sr;
      outF[oi + 1] = sg;
      outF[oi + 2] = sb;
    }
  }

  const out = new ImageData(w, h);
  const d = out.data;
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) {
    d[i] = clampByte(outF[j]!);
    d[i + 1] = clampByte(outF[j + 1]!);
    d[i + 2] = clampByte(outF[j + 2]!);
  }
  copyAlpha(src, out);
  return out;
}

export function applyBoxBlur(src: ImageData, radius: number): ImageData {
  return convolveSeparable(src, boxKernel1d(radius));
}

export function applyGaussianBlur(src: ImageData, radius: number): ImageData {
  return convolveSeparable(src, gaussianKernel1d(radius));
}

function medianOf(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = (values.length / 2) | 0;
  return values.length % 2 === 1 ? values[mid]! : ((values[mid - 1]! + values[mid]!) / 2) | 0;
}

/** Per-channel median filter with edge clamp. */
export function applyMedian(src: ImageData, radius: number): ImageData {
  const r = Math.max(0, Math.floor(radius));
  const { width: w, height: h, data } = src;
  if (r === 0) return new ImageData(new Uint8ClampedArray(data), w, h);

  const out = new ImageData(w, h);
  const d = out.data;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      rs.length = 0;
      gs.length = 0;
      bs.length = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const si = (yy * w + xx) * 4;
          rs.push(data[si]!);
          gs.push(data[si + 1]!);
          bs.push(data[si + 2]!);
        }
      }
      const di = (y * w + x) * 4;
      d[di] = medianOf(rs);
      d[di + 1] = medianOf(gs);
      d[di + 2] = medianOf(bs);
      d[di + 3] = data[di + 3]!;
    }
  }
  return out;
}

/**
 * Simplified bilateral: joint RGB color distance + spatial Gaussian.
 * Slow O(n·r²) — fine for lab-sized images.
 */
export function applyBilateral(src: ImageData, radius: number, sigmaColor: number, sigmaSpace: number): ImageData {
  const r = Math.max(1, Math.floor(radius));
  const { width: w, height: h, data } = src;
  const sc = Math.max(1e-3, sigmaColor);
  const ss = Math.max(1e-3, sigmaSpace);
  const inv2Sc = 1 / (2 * sc * sc);
  const inv2Ss = 1 / (2 * ss * ss);

  const out = new ImageData(w, h);
  const d = out.data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ci = (y * w + x) * 4;
      const cr = data[ci]!;
      const cg = data[ci + 1]!;
      const cb = data[ci + 2]!;
      let wr = 0;
      let wg = 0;
      let wb = 0;
      let wSum = 0;

      for (let dy = -r; dy <= r; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const si = (yy * w + xx) * 4;
          const dr = data[si]! - cr;
          const dg = data[si + 1]! - cg;
          const db = data[si + 2]! - cb;
          const colorDist2 = dr * dr + dg * dg + db * db;
          const spaceDist2 = dx * dx + dy * dy;
          const weight = Math.exp(-colorDist2 * inv2Sc - spaceDist2 * inv2Ss);
          wr += data[si]! * weight;
          wg += data[si + 1]! * weight;
          wb += data[si + 2]! * weight;
          wSum += weight;
        }
      }

      d[ci] = clampByte(wr / wSum);
      d[ci + 1] = clampByte(wg / wSum);
      d[ci + 2] = clampByte(wb / wSum);
      d[ci + 3] = data[ci + 3]!;
    }
  }
  return out;
}

/** Unsharp mask: src + amount * (src − gaussian(src)). */
export function applyUnsharp(src: ImageData, radius: number, amount: number, threshold: number): ImageData {
  const blurred = applyGaussianBlur(src, radius);
  const { width: w, height: h, data } = src;
  const b = blurred.data;
  const out = new ImageData(w, h);
  const d = out.data;
  const thr = Math.max(0, threshold);

  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const diff = data[i + c]! - b[i + c]!;
      if (Math.abs(diff) < thr) {
        d[i + c] = data[i + c]!;
      } else {
        d[i + c] = clampByte(data[i + c]! + amount * diff);
      }
    }
    d[i + 3] = data[i + 3]!;
  }
  return out;
}

export function applyFilter(src: ImageData, params: FilterLabParams): ImageData {
  switch (params.kind) {
    case "box":
      return applyBoxBlur(src, params.radius);
    case "gaussian":
      return applyGaussianBlur(src, params.radius);
    case "median":
      return applyMedian(src, params.radius);
    case "bilateral":
      return applyBilateral(src, params.bilateralRadius, params.sigmaColor, params.sigmaSpace);
    case "unsharp":
      return applyUnsharp(src, params.radius, params.amount, params.threshold);
    default: {
      const _exhaustive: never = params.kind;
      return _exhaustive;
    }
  }
}

export const FILTER_KIND_LABELS: Record<FilterKind, string> = {
  box: "方框模糊",
  gaussian: "高斯模糊",
  median: "中值滤波",
  bilateral: "双边滤波",
  unsharp: "反锐化",
};

import { cloneImageData, luminance } from "@/lib/visual/image-io";

export interface ClaheOptions {
  clipLimit: number;
  tilesX: number;
  tilesY: number;
}

function clamp8(v: number): number {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (v + 0.5) | 0;
}

function buildClaheMap(hist: Uint32Array, clipLimit: number, tilePixels: number): Uint8Array {
  const histCopy = new Uint32Array(hist);
  const maxAllowed = Math.max(1, Math.floor((clipLimit * tilePixels) / 256));
  let excess = 0;
  for (let i = 0; i < 256; i++) {
    if (histCopy[i]! > maxAllowed) {
      excess += histCopy[i]! - maxAllowed;
      histCopy[i] = maxAllowed;
    }
  }
  const redist = Math.floor(excess / 256);
  let remainder = excess % 256;
  for (let i = 0; i < 256; i++) {
    histCopy[i]! += redist + (remainder-- > 0 ? 1 : 0);
  }
  const map = new Uint8Array(256);
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    sum += histCopy[i]!;
    map[i] = clamp8(Math.round((sum / tilePixels) * 255));
  }
  return map;
}

function tileHistogram(
  gray: Uint8Array,
  w: number,
  h: number,
  tx: number,
  ty: number,
  tilesX: number,
  tilesY: number,
): Uint32Array {
  const hist = new Uint32Array(256);
  const x0 = Math.floor((tx * w) / tilesX);
  const y0 = Math.floor((ty * h) / tilesY);
  const x1 = tx === tilesX - 1 ? w : Math.floor(((tx + 1) * w) / tilesX);
  const y1 = ty === tilesY - 1 ? h : Math.floor(((ty + 1) * h) / tilesY);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      hist[gray[y * w + x]!]!++;
    }
  }
  return hist;
}

function tilePixelCount(w: number, h: number, tx: number, ty: number, tilesX: number, tilesY: number): number {
  const x0 = Math.floor((tx * w) / tilesX);
  const y0 = Math.floor((ty * h) / tilesY);
  const x1 = tx === tilesX - 1 ? w : Math.floor(((tx + 1) * w) / tilesX);
  const y1 = ty === tilesY - 1 ? h : Math.floor(((ty + 1) * h) / tilesY);
  return Math.max(1, (x1 - x0) * (y1 - y0));
}

function interpolateMap(
  maps: Uint8Array[][],
  x: number,
  y: number,
  w: number,
  h: number,
  tilesX: number,
  tilesY: number,
  value: number,
): number {
  const fx = (x / w) * tilesX - 0.5;
  const fy = (y / h) * tilesY - 0.5;
  const x0 = Math.max(0, Math.min(tilesX - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(tilesY - 1, Math.floor(fy)));
  const x1 = Math.min(tilesX - 1, x0 + 1);
  const y1 = Math.min(tilesY - 1, y0 + 1);
  const wx = fx - x0;
  const wy = fy - y0;
  const v00 = maps[y0]![x0]![value]!;
  const v10 = maps[y0]![x1]![value]!;
  const v01 = maps[y1]![x0]![value]!;
  const v11 = maps[y1]![x1]![value]!;
  const top = v00 * (1 - wx) + v10 * wx;
  const bot = v01 * (1 - wx) + v11 * wx;
  return clamp8(top * (1 - wy) + bot * wy);
}

/** CLAHE on luminance; chroma preserved via luminance scaling. */
export function applyClahe(img: ImageData, options: ClaheOptions): ImageData {
  const { width: w, height: h } = img;
  const tilesX = Math.max(1, Math.floor(options.tilesX));
  const tilesY = Math.max(1, Math.floor(options.tilesY));
  const clipLimit = Math.max(1, options.clipLimit);
  const gray = new Uint8Array(w * h);
  const sp = img.data;
  for (let j = 0, i = 0; j < gray.length; j++, i += 4) {
    gray[j] = luminance(sp[i]!, sp[i + 1]!, sp[i + 2]!);
  }

  const maps: Uint8Array[][] = [];
  for (let ty = 0; ty < tilesY; ty++) {
    const row: Uint8Array[] = [];
    for (let tx = 0; tx < tilesX; tx++) {
      const hist = tileHistogram(gray, w, h, tx, ty, tilesX, tilesY);
      const count = tilePixelCount(w, h, tx, ty, tilesX, tilesY);
      row.push(buildClaheMap(hist, clipLimit, count));
    }
    maps.push(row);
  }

  const out = cloneImageData(img);
  const op = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = y * w + x;
      const i = j * 4;
      const oldY = gray[j]!;
      const newY = interpolateMap(maps, x, y, w, h, tilesX, tilesY, oldY);
      const scale = oldY === 0 ? 1 : newY / oldY;
      op[i] = clamp8(op[i]! * scale);
      op[i + 1] = clamp8(op[i + 1]! * scale);
      op[i + 2] = clamp8(op[i + 2]! * scale);
    }
  }
  return out;
}

/** Per-channel gamma correction (gamma > 0). */
export function applyGamma(img: ImageData, gamma: number): ImageData {
  const g = Math.max(0.01, gamma);
  const inv = 1 / g;
  const out = cloneImageData(img);
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    p[i] = clamp8(255 * (p[i]! / 255) ** inv);
    p[i + 1] = clamp8(255 * (p[i + 1]! / 255) ** inv);
    p[i + 2] = clamp8(255 * (p[i + 2]! / 255) ** inv);
  }
  return out;
}

/** OpenCV-style: dst = src * contrast + brightness. */
export function applyBrightnessContrast(img: ImageData, brightness: number, contrast: number): ImageData {
  const out = cloneImageData(img);
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    p[i] = clamp8(p[i]! * contrast + brightness);
    p[i + 1] = clamp8(p[i + 1]! * contrast + brightness);
    p[i + 2] = clamp8(p[i + 2]! * contrast + brightness);
  }
  return out;
}

/** Global histogram equalization on luminance (preserve chroma by scale). */
export function applyHistogramEqualize(img: ImageData): ImageData {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const hist = new Uint32Array(256);
  const gray = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const y = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
    gray[j] = y;
    hist[y]!++;
  }
  const cdf = new Uint32Array(256);
  let sum = 0;
  let cdfMin = 0;
  for (let i = 0; i < 256; i++) {
    sum += hist[i]!;
    cdf[i] = sum;
    if (!cdfMin && sum > 0) cdfMin = sum;
  }
  const map = new Uint8Array(256);
  const denom = Math.max(1, n - cdfMin);
  for (let i = 0; i < 256; i++) map[i] = clamp8(Math.round(((cdf[i]! - cdfMin) / denom) * 255));
  const out = cloneImageData(img);
  const op = out.data;
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const oldY = gray[j]!;
    const newY = map[oldY]!;
    const scale = oldY === 0 ? 1 : newY / oldY;
    op[i] = clamp8(op[i]! * scale);
    op[i + 1] = clamp8(op[i + 1]! * scale);
    op[i + 2] = clamp8(op[i + 2]! * scale);
  }
  return out;
}

export interface HistStretchOptions {
  /** Low percentile 0–49 */
  lowPercentile: number;
  /** High percentile 51–100 */
  highPercentile: number;
}

/** Percentile-based contrast stretch on luminance. */
export function applyHistogramStretch(img: ImageData, opts: HistStretchOptions): ImageData {
  const lowP = Math.max(0, Math.min(49, opts.lowPercentile));
  const highP = Math.max(51, Math.min(100, opts.highPercentile));
  const { width: w, height: h, data } = img;
  const n = w * h;
  const hist = new Uint32Array(256);
  const gray = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const y = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
    gray[j] = y;
    hist[y]!++;
  }
  const lowCount = Math.floor((lowP / 100) * n);
  const highCount = Math.floor((highP / 100) * n);
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= lowCount) {
      lo = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= highCount) {
      hi = i;
      break;
    }
  }
  if (hi <= lo) hi = Math.min(255, lo + 1);
  const span = hi - lo;
  const out = cloneImageData(img);
  const op = out.data;
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const oldY = gray[j]!;
    const newY = clamp8(((oldY - lo) / span) * 255);
    const scale = oldY === 0 ? 1 : newY / oldY;
    op[i] = clamp8(op[i]! * scale);
    op[i + 1] = clamp8(op[i + 1]! * scale);
    op[i + 2] = clamp8(op[i + 2]! * scale);
  }
  return out;
}

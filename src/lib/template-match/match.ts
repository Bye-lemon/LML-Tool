import { cloneImageData, luminance } from "@/lib/visual/image-io";
import { isHigherBetterMethod, type TemplateMatchMethod } from "./params";

export interface MatchTemplateResult {
  scoreMap: Float32Array;
  width: number;
  height: number;
  bestX: number;
  bestY: number;
  bestScore: number;
}

export interface MultiscaleMatchResult extends MatchTemplateResult {
  scale: number;
}

function toGrayscale(img: ImageData): Float32Array {
  const n = img.width * img.height;
  const gray = new Float32Array(n);
  const d = img.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    gray[i] = luminance(d[p]!, d[p + 1]!, d[p + 2]!);
  }
  return gray;
}

function windowStats(
  hay: Float32Array,
  hayW: number,
  x: number,
  y: number,
  tw: number,
  th: number,
): { sum: number; sumSq: number } {
  let sum = 0;
  let sumSq = 0;
  for (let dy = 0; dy < th; dy++) {
    const row = (y + dy) * hayW + x;
    for (let dx = 0; dx < tw; dx++) {
      const v = hay[row + dx]!;
      sum += v;
      sumSq += v * v;
    }
  }
  return { sum, sumSq };
}

function templateStats(tpl: Float32Array, tw: number, th: number): { sum: number; sumSq: number; mean: number } {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < tpl.length; i++) {
    const v = tpl[i]!;
    sum += v;
    sumSq += v * v;
  }
  const n = tw * th;
  return { sum, sumSq, mean: n > 0 ? sum / n : 0 };
}

function crossTerm(
  hay: Float32Array,
  hayW: number,
  tpl: Float32Array,
  tw: number,
  th: number,
  x: number,
  y: number,
): number {
  let acc = 0;
  for (let dy = 0; dy < th; dy++) {
    const hRow = (y + dy) * hayW + x;
    const tRow = dy * tw;
    for (let dx = 0; dx < tw; dx++) {
      acc += tpl[tRow + dx]! * hay[hRow + dx]!;
    }
  }
  return acc;
}

function sqdiffNumerator(
  hay: Float32Array,
  hayW: number,
  tpl: Float32Array,
  tw: number,
  th: number,
  x: number,
  y: number,
): number {
  let acc = 0;
  for (let dy = 0; dy < th; dy++) {
    const hRow = (y + dy) * hayW + x;
    const tRow = dy * tw;
    for (let dx = 0; dx < tw; dx++) {
      const d = tpl[tRow + dx]! - hay[hRow + dx]!;
      acc += d * d;
    }
  }
  return acc;
}

function normalizedScore(
  method: TemplateMatchMethod,
  tplStats: { sum: number; sumSq: number; mean: number },
  win: { sum: number; sumSq: number },
  cross: number,
  sqdiff: number,
  tw: number,
  th: number,
): number {
  const area = tw * th;
  const tDenom = Math.max(0, tplStats.sumSq - (tplStats.sum * tplStats.sum) / area);
  const iDenom = Math.max(0, win.sumSq - (win.sum * win.sum) / area);

  if (method === "sqdiff_normed") {
    const denom = Math.sqrt(tplStats.sumSq * win.sumSq);
    if (denom <= 1e-10) return 0;
    return sqdiff / denom;
  }

  if (method === "ccorr_normed") {
    const denom = Math.sqrt(tplStats.sumSq * win.sumSq);
    if (denom <= 1e-10) return 0;
    return cross / denom;
  }

  const denom = Math.sqrt(tDenom * iDenom);
  if (denom <= 1e-10) return 0;
  const iMean = win.sum / area;
  const num = ccoeffNumeratorFromMeans(cross, tplStats.mean, iMean, tplStats.sum, win.sum, area);
  return num / denom;
}

function ccoeffNumeratorFromMeans(
  cross: number,
  tMean: number,
  iMean: number,
  tSum: number,
  iSum: number,
  area: number,
): number {
  return cross - tMean * iSum - iMean * tSum + tMean * iMean * area;
}

function scoreAt(
  method: TemplateMatchMethod,
  hay: Float32Array,
  hayW: number,
  tpl: Float32Array,
  tw: number,
  th: number,
  x: number,
  y: number,
  tplStats: { sum: number; sumSq: number; mean: number },
): number {
  const win = windowStats(hay, hayW, x, y, tw, th);
  const cross = crossTerm(hay, hayW, tpl, tw, th, x, y);
  const sqdiff = method === "sqdiff_normed" ? sqdiffNumerator(hay, hayW, tpl, tw, th, x, y) : 0;
  return normalizedScore(method, tplStats, win, cross, sqdiff, tw, th);
}

function findBest(
  scoreMap: Float32Array,
  mapW: number,
  method: TemplateMatchMethod,
): { bestX: number; bestY: number; bestScore: number } {
  const higher = isHigherBetterMethod(method);
  let bestIdx = 0;
  let bestScore = scoreMap[0] ?? (higher ? -Infinity : Infinity);

  for (let i = 1; i < scoreMap.length; i++) {
    const s = scoreMap[i]!;
    if (higher ? s > bestScore : s < bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }

  return {
    bestX: bestIdx % mapW,
    bestY: (bestIdx / mapW) | 0,
    bestScore,
  };
}

export function matchTemplate(
  haystack: ImageData,
  needle: ImageData,
  method: TemplateMatchMethod,
): MatchTemplateResult {
  const hayW = haystack.width;
  const hayH = haystack.height;
  const tw = needle.width;
  const th = needle.height;

  if (tw > hayW || th > hayH || tw < 1 || th < 1) {
    return { scoreMap: new Float32Array(0), width: 0, height: 0, bestX: 0, bestY: 0, bestScore: 0 };
  }

  const hay = toGrayscale(haystack);
  const tpl = toGrayscale(needle);
  const tplStats = templateStats(tpl, tw, th);

  const outW = hayW - tw + 1;
  const outH = hayH - th + 1;
  const scoreMap = new Float32Array(outW * outH);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      scoreMap[y * outW + x] = scoreAt(method, hay, hayW, tpl, tw, th, x, y, tplStats);
    }
  }

  const { bestX, bestY, bestScore } = findBest(scoreMap, outW, method);
  return { scoreMap, width: outW, height: outH, bestX, bestY, bestScore };
}

function bilinearSample(gray: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const v00 = gray[y0 * w + x0]!;
  const v10 = gray[y0 * w + x1]!;
  const v01 = gray[y1 * w + x0]!;
  const v11 = gray[y1 * w + x1]!;

  const top = v00 * (1 - tx) + v10 * tx;
  const bot = v01 * (1 - tx) + v11 * tx;
  return top * (1 - ty) + bot * ty;
}

export function resizeImageData(src: ImageData, newW: number, newH: number): ImageData {
  const nw = Math.max(1, Math.round(newW));
  const nh = Math.max(1, Math.round(newH));
  if (nw === src.width && nh === src.height) return cloneImageData(src);

  const gray = toGrayscale(src);
  const out = new Uint8ClampedArray(nw * nh * 4);
  const sx = src.width / nw;
  const sy = src.height / nh;

  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const v = bilinearSample(gray, src.width, src.height, (x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5);
      const o = (y * nw + x) * 4;
      const g = Math.max(0, Math.min(255, Math.round(v)));
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
      out[o + 3] = 255;
    }
  }

  return new ImageData(out, nw, nh);
}

function isBetterCandidate(a: MatchTemplateResult, b: MatchTemplateResult, method: TemplateMatchMethod): boolean {
  const higher = isHigherBetterMethod(method);
  if (higher) return a.bestScore > b.bestScore;
  return a.bestScore < b.bestScore;
}

export function matchTemplateMultiscale(
  haystack: ImageData,
  needle: ImageData,
  method: TemplateMatchMethod,
  scales: number[],
): MultiscaleMatchResult {
  let best: MultiscaleMatchResult | null = null;

  for (const scale of scales) {
    if (!Number.isFinite(scale) || scale <= 0) continue;
    const scaled =
      scale === 1
        ? needle
        : resizeImageData(needle, Math.round(needle.width * scale), Math.round(needle.height * scale));

    if (scaled.width > haystack.width || scaled.height > haystack.height) continue;

    const result = matchTemplate(haystack, scaled, method);
    if (result.width === 0) continue;

    const candidate: MultiscaleMatchResult = { ...result, scale };
    if (!best || isBetterCandidate(candidate, best, method)) best = candidate;
  }

  if (best) return best;

  const fallback = matchTemplate(haystack, needle, method);
  return { ...fallback, scale: 1 };
}

function heatmapValue(score: number, min: number, max: number, method: TemplateMatchMethod): number {
  if (!Number.isFinite(score)) return 0;
  if (max - min <= 1e-12) return 0.5;
  let t = (score - min) / (max - min);
  if (!isHigherBetterMethod(method)) t = 1 - t;
  return Math.max(0, Math.min(1, t));
}

/** Blue (low) → red (high) match strength. */
function heatColor(t: number): [number, number, number] {
  const r = Math.round(255 * t);
  const b = Math.round(255 * (1 - t));
  const g = Math.round(90 + 80 * (1 - Math.abs(t - 0.5) * 2));
  return [r, g, b];
}

export function scoreMapToHeatmap(
  scoreMap: Float32Array,
  w: number,
  h: number,
  method: TemplateMatchMethod,
): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  if (scoreMap.length === 0 || w < 1 || h < 1) {
    return new ImageData(data, Math.max(1, w), Math.max(1, h));
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < scoreMap.length; i++) {
    const s = scoreMap[i]!;
    if (!Number.isFinite(s)) continue;
    if (s < min) min = s;
    if (s > max) max = s;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }

  for (let i = 0; i < scoreMap.length; i++) {
    const t = heatmapValue(scoreMap[i]!, min, max, method);
    const [r, g, b] = heatColor(t);
    const o = i * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }

  return new ImageData(data, w, h);
}

export function drawMatchRectangle(
  haystack: ImageData,
  x: number,
  y: number,
  tw: number,
  th: number,
  color: [number, number, number] = [34, 197, 94],
): ImageData {
  const out = cloneImageData(haystack);
  const { data, width: w, height: h } = out;
  const [r, g, b] = color;
  const x1 = Math.max(0, Math.min(w - 1, x));
  const y1 = Math.max(0, Math.min(h - 1, y));
  const x2 = Math.max(0, Math.min(w - 1, x + tw - 1));
  const y2 = Math.max(0, Math.min(h - 1, y + th - 1));

  const plot = (px: number, py: number) => {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const o = (py * w + px) * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
  };

  for (let px = x1; px <= x2; px++) {
    plot(px, y1);
    plot(px, y2);
  }
  for (let py = y1; py <= y2; py++) {
    plot(x1, py);
    plot(x2, py);
  }

  return out;
}

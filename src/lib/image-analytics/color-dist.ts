import { rgbToHsvOpenCvInt } from "@/lib/hsv-threshold";

export interface HueHist {
  bins: Float32Array;
}

export interface HsvSatValueHeatmap {
  cols: number;
  rows: number;
  data: Float32Array;
}

export interface PaletteSwatch {
  r: number;
  g: number;
  b: number;
  weight: number;
}

const MAX_PALETTE_SAMPLES = 65536;
const MAX_COLOR_SAMPLES = 120_000;

function sampleStride(w: number, h: number, maxSamples: number): number {
  const n = w * h;
  if (n <= maxSamples) return 1;
  return Math.max(1, Math.ceil(Math.sqrt(n / maxSamples)));
}

export function computeHueHistogram(img: ImageData): HueHist {
  const bins = new Float32Array(180);
  const { width, height, data } = img;
  const stride = sampleStride(width, height, MAX_COLOR_SAMPLES);
  let total = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const { h, s } = rgbToHsvOpenCvInt(data[i]!, data[i + 1]!, data[i + 2]!);
      if (s < 16) continue;
      bins[h]!++;
      total++;
    }
  }
  if (total > 0) {
    for (let i = 0; i < 180; i++) bins[i]! /= total;
  }
  return { bins };
}

export function computeHsHeatmap(img: ImageData, hBins = 36, sBins = 32): HsvSatValueHeatmap {
  const data = new Float32Array(hBins * sBins);
  const { width, height, data: dataPx } = img;
  const stride = sampleStride(width, height, MAX_COLOR_SAMPLES);
  let total = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const { h, s } = rgbToHsvOpenCvInt(dataPx[i]!, dataPx[i + 1]!, dataPx[i + 2]!);
      if (s < 16) continue;
      const hi = Math.min(hBins - 1, Math.floor((h / 180) * hBins));
      const si = Math.min(sBins - 1, Math.floor((s / 256) * sBins));
      data[si * hBins + hi]!++;
      total++;
    }
  }
  if (total > 0) {
    for (let i = 0; i < data.length; i++) data[i]! /= total;
  }
  return { cols: hBins, rows: sBins, data };
}

export function extractPalette(img: ImageData, k = 8): PaletteSwatch[] {
  const { width, height, data } = img;
  const pixelCount = width * height;
  const stride = pixelCount > MAX_PALETTE_SAMPLES ? Math.ceil(Math.sqrt(pixelCount / MAX_PALETTE_SAMPLES)) : 1;
  const counts = new Uint32Array(4096);

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const key = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
      counts[key]!++;
    }
  }

  const entries: { key: number; count: number }[] = [];
  for (let key = 0; key < 4096; key++) {
    const c = counts[key]!;
    if (c > 0) entries.push({ key, count: c });
  }
  entries.sort((a, b) => b.count - a.count);

  const top = entries.slice(0, Math.max(1, k));
  const total = top.reduce((s, e) => s + e.count, 0) || 1;

  return top.map(({ key, count }) => {
    const r4 = (key >> 8) & 0xf;
    const g4 = (key >> 4) & 0xf;
    const b4 = key & 0xf;
    return {
      r: r4 * 16 + 8,
      g: g4 * 16 + 8,
      b: b4 * 16 + 8,
      weight: count / total,
    };
  });
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rp: number, gp: number, bp: number;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [Math.round((rp + m) * 255), Math.round((gp + m) * 255), Math.round((bp + m) * 255)];
}

/** Render H×S heatmap to RGB ImageData (hue as color, density as value). */
export function hsHeatmapToImage(heat: HsvSatValueHeatmap, scale = 8): ImageData {
  const w = heat.cols * scale;
  const h = heat.rows * scale;
  const out = new ImageData(w, h);
  let max = 1e-12;
  for (let i = 0; i < heat.data.length; i++) max = Math.max(max, heat.data[i]!);
  for (let row = 0; row < heat.rows; row++) {
    for (let col = 0; col < heat.cols; col++) {
      const v = heat.data[row * heat.cols + col]! / max;
      const hue = (col / heat.cols) * 360;
      const sat = 0.35 + 0.65 * (row / Math.max(1, heat.rows - 1));
      const val = 0.15 + 0.85 * Math.pow(v, 0.45);
      const [rr, gg, bb] = hsvToRgb(hue, sat, val);
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const y = (heat.rows - 1 - row) * scale + dy;
          const x = col * scale + dx;
          const i = (y * w + x) * 4;
          out.data[i] = rr;
          out.data[i + 1] = gg;
          out.data[i + 2] = bb;
          out.data[i + 3] = 255;
        }
      }
    }
  }
  return out;
}

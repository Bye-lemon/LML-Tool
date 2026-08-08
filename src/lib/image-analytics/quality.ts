import { luminance } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";

export interface NoiseEstimate {
  flatVariance: number;
  snrApprox: number;
  patchCount: number;
}

function grayAt(img: ImageData, x: number, y: number): number {
  const i = (y * img.width + x) * 4;
  return luminance(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!);
}

/** Low-gradient patch variance → noise / SNR approx. */
export function estimateNoise(img: ImageData, patch = 16): NoiseEstimate {
  const { image } = downsampleForPreview(img, 640);
  const { width: w, height: h } = image;
  const vars: number[] = [];
  let meanAcc = 0;
  let meanN = 0;
  for (let y0 = 0; y0 + patch <= h; y0 += patch) {
    for (let x0 = 0; x0 + patch <= w; x0 += patch) {
      let sum = 0;
      let sumSq = 0;
      let grad = 0;
      let n = 0;
      for (let y = y0; y < y0 + patch; y++) {
        for (let x = x0; x < x0 + patch; x++) {
          const g = grayAt(image, x, y);
          sum += g;
          sumSq += g * g;
          if (x + 1 < x0 + patch) grad += Math.abs(g - grayAt(image, x + 1, y));
          if (y + 1 < y0 + patch) grad += Math.abs(g - grayAt(image, x, y + 1));
          n++;
        }
      }
      const mean = sum / n;
      const variance = Math.max(0, sumSq / n - mean * mean);
      const meanGrad = grad / Math.max(1, n * 2);
      if (meanGrad < 6) {
        vars.push(variance);
        meanAcc += mean;
        meanN++;
      }
    }
  }
  if (!vars.length) {
    return { flatVariance: 0, snrApprox: 0, patchCount: 0 };
  }
  vars.sort((a, b) => a - b);
  const flatVariance = vars[Math.floor(vars.length * 0.25)]!;
  const meanGray = meanAcc / meanN;
  const snrApprox = flatVariance > 1e-6 ? meanGray / Math.sqrt(flatVariance) : 0;
  return { flatVariance, snrApprox, patchCount: vars.length };
}

/** Global Laplacian variance (sharpness). */
export function computeLaplacianVariance(img: ImageData): number {
  const { image } = downsampleForPreview(img, 512);
  const { width: w, height: h } = image;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const c = grayAt(image, x, y);
      const lap =
        grayAt(image, x - 1, y) + grayAt(image, x + 1, y) + grayAt(image, x, y - 1) + grayAt(image, x, y + 1) - 4 * c;
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
}

/** Block-wise |Laplacian| energy as grayscale heatmap. */
export function computeLaplacianHeatmap(img: ImageData, cell = 16): ImageData {
  const { image } = downsampleForPreview(img, 512);
  const { width: w, height: h } = image;
  const bw = Math.max(1, Math.floor(w / cell));
  const bh = Math.max(1, Math.floor(h / cell));
  const scores = new Float64Array(bw * bh);
  let maxS = 1e-12;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let acc = 0;
      let n = 0;
      const x0 = bx * cell;
      const y0 = by * cell;
      for (let y = y0 + 1; y < Math.min(h - 1, y0 + cell); y++) {
        for (let x = x0 + 1; x < Math.min(w - 1, x0 + cell); x++) {
          const c = grayAt(image, x, y);
          const lap =
            grayAt(image, x - 1, y) +
            grayAt(image, x + 1, y) +
            grayAt(image, x, y - 1) +
            grayAt(image, x, y + 1) -
            4 * c;
          acc += lap * lap;
          n++;
        }
      }
      const s = n ? acc / n : 0;
      scores[by * bw + bx] = s;
      if (s > maxS) maxS = s;
    }
  }
  const out = new ImageData(bw, bh);
  for (let i = 0; i < scores.length; i++) {
    const g = Math.round(Math.pow(scores[i]! / maxS, 0.45) * 255);
    const o = i * 4;
    out.data[o] = g;
    out.data[o + 1] = g;
    out.data[o + 2] = g;
    out.data[o + 3] = 255;
  }
  return out;
}

/** Local standard-deviation map (contrast), normalized 0–255. Block-sampled for UI speed. */
export function computeLocalContrastMap(img: ImageData, win = 7): ImageData {
  const { image } = downsampleForPreview(img, 256);
  const { width: w, height: h } = image;
  const r = Math.max(1, Math.floor(win / 2));
  const step = 2;
  const outW = Math.max(1, Math.ceil(w / step));
  const outH = Math.max(1, Math.ceil(h / step));
  const out = new ImageData(outW, outH);
  let maxStd = 1e-12;
  const stds = new Float64Array(outW * outH);
  for (let oy = 0; oy < outH; oy++) {
    const y = Math.min(h - 1, oy * step);
    for (let ox = 0; ox < outW; ox++) {
      const x = Math.min(w - 1, ox * step);
      let sum = 0;
      let sumSq = 0;
      let n = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -r; dx <= r; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const g = grayAt(image, xx, yy);
          sum += g;
          sumSq += g * g;
          n++;
        }
      }
      const mean = sum / n;
      const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
      stds[oy * outW + ox] = std;
      if (std > maxStd) maxStd = std;
    }
  }
  for (let i = 0; i < stds.length; i++) {
    const g = Math.round((stds[i]! / maxStd) * 255);
    const o = i * 4;
    out.data[o] = g;
    out.data[o + 1] = g;
    out.data[o + 2] = g;
    out.data[o + 3] = 255;
  }
  return out;
}

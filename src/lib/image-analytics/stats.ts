import { luminance } from "@/lib/visual/image-io";

export interface ChannelStats {
  mean: number;
  variance: number;
  std: number;
  min: number;
  max: number;
  median: number;
  p5: number;
  p95: number;
  underExpRatio: number;
  overExpRatio: number;
  dynamicRange: number;
}

export interface ImageStatsSummary {
  gray: ChannelStats;
  r: ChannelStats;
  g: ChannelStats;
  b: ChannelStats;
  entropyGray: number;
}

function statsFromHist(hist: Uint32Array, total: number): ChannelStats {
  if (total === 0) {
    return {
      mean: 0,
      variance: 0,
      std: 0,
      min: 0,
      max: 0,
      median: 0,
      p5: 0,
      p95: 0,
      underExpRatio: 0,
      overExpRatio: 0,
      dynamicRange: 0,
    };
  }

  let sum = 0;
  let sumSq = 0;
  let min = 255;
  let max = 0;
  let under = 0;
  let over = 0;

  for (let v = 0; v < 256; v++) {
    const c = hist[v]!;
    if (c === 0) continue;
    sum += v * c;
    sumSq += v * v * c;
    if (v < min) min = v;
    if (v > max) max = v;
    if (v < 16) under += c;
    if (v > 239) over += c;
  }

  const mean = sum / total;
  const variance = Math.max(0, sumSq / total - mean * mean);
  const std = Math.sqrt(variance);

  const percentile = (p: number) => {
    const target = total * p;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v]!;
      if (acc >= target) return v;
    }
    return 255;
  };

  return {
    mean,
    variance,
    std,
    min,
    max,
    median: percentile(0.5),
    p5: percentile(0.05),
    p95: percentile(0.95),
    underExpRatio: under / total,
    overExpRatio: over / total,
    dynamicRange: max - min,
  };
}

function entropyBits(hist: Uint32Array, total: number): number {
  if (total === 0) return 0;
  let h = 0;
  for (let i = 0; i < 256; i++) {
    const c = hist[i]!;
    if (c === 0) continue;
    const p = c / total;
    h -= p * Math.log2(p);
  }
  return h;
}

export function computeImageStats(img: ImageData): ImageStatsSummary {
  const rHist = new Uint32Array(256);
  const gHist = new Uint32Array(256);
  const bHist = new Uint32Array(256);
  const grayHist = new Uint32Array(256);
  const data = img.data;
  let total = 0;

  for (let i = 0; i < data.length; i += 4) {
    const rv = data[i]!;
    const gv = data[i + 1]!;
    const bv = data[i + 2]!;
    rHist[rv]!++;
    gHist[gv]!++;
    bHist[bv]!++;
    grayHist[luminance(rv, gv, bv)]!++;
    total++;
  }

  return {
    gray: statsFromHist(grayHist, total),
    r: statsFromHist(rHist, total),
    g: statsFromHist(gHist, total),
    b: statsFromHist(bHist, total),
    entropyGray: entropyBits(grayHist, total),
  };
}

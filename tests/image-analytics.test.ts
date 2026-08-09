import { describe, expect, it } from "vitest";
import {
  computeAxisProjections,
  computeImageStats,
  computeLaplacianVariance,
  computeMagnitudeSpectrumImage,
  computeRoiGrayHistogram,
  defaultRoi,
  estimateNoise,
  extractPalette,
} from "@/lib/image-analytics";

function solid(w: number, h: number, r: number, g: number, b: number): ImageData {
  const img = new ImageData(w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = 255;
  }
  return img;
}

function checker(w: number, h: number): ImageData {
  const img = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = (x + y) % 2 === 0 ? 0 : 255;
      const i = (y * w + x) * 4;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  return img;
}

describe("image-analytics", () => {
  it("stats on solid color", () => {
    const s = computeImageStats(solid(32, 24, 100, 100, 100));
    expect(s.gray.mean).toBeCloseTo(100, 0);
    expect(s.gray.variance).toBeLessThan(1e-6);
    expect(s.gray.median).toBe(100);
    expect(s.entropyGray).toBeLessThan(0.1);
  });

  it("projections lengths and roi hist", () => {
    const img = solid(40, 30, 50, 60, 70);
    const p = computeAxisProjections(img);
    expect(p.horizontal.length).toBe(30);
    expect(p.vertical.length).toBe(40);
    const roi = defaultRoi(img);
    const hist = computeRoiGrayHistogram(img, roi);
    expect(hist.length).toBe(256);
    expect(hist.reduce((a, b) => a + b, 0)).toBe(roi.width * roi.height);
  });

  it("palette non-empty", () => {
    const pal = extractPalette(solid(16, 16, 200, 40, 40), 4);
    expect(pal.length).toBeGreaterThan(0);
    expect(pal[0]!.weight).toBeGreaterThan(0.5);
  });

  it("fft spectrum size is power of two", () => {
    const spec = computeMagnitudeSpectrumImage(solid(50, 40, 128, 128, 128), 64);
    expect(spec.width).toBe(spec.height);
    expect(spec.width & (spec.width - 1)).toBe(0);
  });

  it("laplacian variance higher for checker than flat", () => {
    const flat = computeLaplacianVariance(solid(64, 64, 128, 128, 128));
    const sharp = computeLaplacianVariance(checker(64, 64));
    expect(sharp).toBeGreaterThan(flat);
  });

  it("noise estimate on flat has low variance", () => {
    const n = estimateNoise(solid(64, 64, 90, 90, 90));
    expect(n.flatVariance).toBeLessThan(1);
  });
});

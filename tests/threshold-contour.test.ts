import { describe, expect, it } from "vitest";
import { findContours } from "../src/lib/threshold-contour/contours";
import {
  applyThreshold,
  computeOtsuThreshold,
  thresholdGlobal,
  toGrayscale,
} from "../src/lib/threshold-contour/threshold";
import { defaultThresholdContourParams } from "../src/lib/threshold-contour/params";

function solidImage(w: number, h: number, r: number, g: number, b: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return new ImageData(data, w, h);
}

function rectImage(w: number, h: number, x0: number, y0: number, rw: number, rh: number): ImageData {
  const img = solidImage(w, h, 0, 0, 0);
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const o = (y * w + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 255;
      img.data[o + 2] = 255;
    }
  }
  return img;
}

function countWhite(mask: ImageData): number {
  let n = 0;
  for (let i = 0; i < mask.data.length; i += 4) {
    if (mask.data[i]! > 127) n++;
  }
  return n;
}

describe("threshold-contour threshold", () => {
  it("converts to grayscale", () => {
    const img = solidImage(4, 4, 100, 150, 200);
    const gray = toGrayscale(img);
    expect(gray.data[0]).toBe(gray.data[1]);
    expect(gray.data[0]).toBe(gray.data[2]);
  });

  it("global threshold splits dark and bright halves", () => {
    const img = solidImage(8, 8, 0, 0, 0);
    for (let i = 0; i < img.data.length; i += 4) {
      if ((i / 4) % 8 < 4) {
        img.data[i] = 200;
        img.data[i + 1] = 200;
        img.data[i + 2] = 200;
      }
    }
    const gray = toGrayscale(img);
    const mask = thresholdGlobal(gray, 127, false);
    expect(countWhite(mask)).toBe(32);
  });

  it("otsu separates bimodal image", () => {
    const mixed = solidImage(32, 32, 30, 30, 30);
    for (let y = 0; y < 32; y++) {
      for (let x = 16; x < 32; x++) {
        const o = (y * 32 + x) * 4;
        mixed.data[o] = 230;
        mixed.data[o + 1] = 230;
        mixed.data[o + 2] = 230;
      }
    }
    const gray = toGrayscale(mixed);
    const t = computeOtsuThreshold(gray);
    expect(t).toBeGreaterThan(20);
    expect(t).toBeLessThan(240);
    const mask = thresholdGlobal(gray, t, false);
    expect(countWhite(mask)).toBe(16 * 32);
  });

  it("applyThreshold otsu mode produces binary mask", () => {
    const img = rectImage(24, 24, 6, 6, 12, 12);
    const params = { ...defaultThresholdContourParams(), mode: "otsu" as const };
    const mask = applyThreshold(img, params);
    expect(countWhite(mask)).toBeGreaterThan(0);
    for (let i = 0; i < mask.data.length; i += 4) {
      const v = mask.data[i]!;
      expect(v === 0 || v === 255).toBe(true);
    }
  });
});

describe("threshold-contour contours", () => {
  it("finds one blob for white square on black", () => {
    const w = 64;
    const h = 64;
    const sq = 20;
    const x0 = 22;
    const y0 = 22;
    const img = rectImage(w, h, x0, y0, sq, sq);
    const gray = toGrayscale(img);
    const mask = thresholdGlobal(gray, 127, false);
    const contours = findContours(mask, 1, 0);
    expect(contours.length).toBe(1);
    const c = contours[0]!;
    expect(c.area).toBeGreaterThanOrEqual(sq * sq - 4);
    expect(c.area).toBeLessThanOrEqual(sq * sq + 4);
    expect(c.bbox.width).toBe(sq);
    expect(c.bbox.height).toBe(sq);
    expect(c.centroid.x).toBeGreaterThan(x0);
    expect(c.centroid.x).toBeLessThan(x0 + sq);
    expect(c.centroid.y).toBeGreaterThan(y0);
    expect(c.centroid.y).toBeLessThan(y0 + sq);
  });
});

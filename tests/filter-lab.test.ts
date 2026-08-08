import { describe, expect, it } from "vitest";
import {
  applyBilateral,
  applyBoxBlur,
  applyFilter,
  applyGaussianBlur,
  applyMedian,
  applyUnsharp,
  defaultFilterLabParams,
  parseFilterLabParamsJson,
  serializeFilterLabParams,
  validateFilterLabParams,
} from "../src/lib/filter-lab";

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

/** Single bright pixel at center of dark field. */
function impulseImage(w: number, h: number): ImageData {
  const img = solidImage(w, h, 0, 0, 0);
  const cx = (w / 2) | 0;
  const cy = (h / 2) | 0;
  const i = (cy * w + cx) * 4;
  img.data[i] = 255;
  img.data[i + 1] = 255;
  img.data[i + 2] = 255;
  return img;
}

/** Checker-like salt-and-pepper: alternate 0/255 with one outlier. */
function saltPepperImage(w: number, h: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = (x + y) % 2 === 0 ? 40 : 50;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  // Salt outlier
  data[0] = 255;
  data[1] = 255;
  data[2] = 255;
  return new ImageData(data, w, h);
}

function maxChannelDiff(a: ImageData, b: ImageData): number {
  let max = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      max = Math.max(max, Math.abs(a.data[i + c]! - b.data[i + c]!));
    }
  }
  return max;
}

function meanLuma(img: ImageData): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    sum += 0.299 * img.data[i]! + 0.587 * img.data[i + 1]! + 0.114 * img.data[i + 2]!;
    n++;
  }
  return sum / n;
}

describe("filter-lab params", () => {
  it("validates defaults", () => {
    expect(validateFilterLabParams(defaultFilterLabParams())).toBeNull();
  });

  it("round-trips JSON", () => {
    const p = serializeFilterLabParams({
      ...defaultFilterLabParams(),
      kind: "unsharp",
      amount: 2.25,
      threshold: 4,
    });
    const parsed = parseFilterLabParamsJson(JSON.parse(JSON.stringify(p)));
    expect(parsed).toEqual(p);
  });

  it("rejects out-of-range radius", () => {
    expect(validateFilterLabParams({ ...defaultFilterLabParams(), radius: 99 })).not.toBeNull();
    expect(parseFilterLabParamsJson({ kind: "box", radius: -1 })).toBeNull();
  });
});

describe("filter-lab effects", () => {
  it("box blur radius 0 is identity", () => {
    const img = solidImage(8, 8, 42, 128, 210);
    const out = applyBoxBlur(img, 0);
    expect(maxChannelDiff(img, out)).toBe(0);
  });

  it("box blur spreads impulse energy", () => {
    const img = impulseImage(9, 9);
    const out = applyBoxBlur(img, 2);
    const cx = 4;
    const cy = 4;
    const center = (cy * 9 + cx) * 4;
    const neighbor = (cy * 9 + (cx + 1)) * 4;
    expect(out.data[center]!).toBeLessThan(255);
    expect(out.data[neighbor]!).toBeGreaterThan(0);
  });

  it("gaussian blur on solid color stays solid", () => {
    const img = solidImage(8, 8, 100, 150, 200);
    const out = applyGaussianBlur(img, 3);
    expect(maxChannelDiff(img, out)).toBeLessThanOrEqual(1);
  });

  it("median reduces salt outlier toward neighbors", () => {
    const img = saltPepperImage(7, 7);
    const out = applyMedian(img, 1);
    // Outlier at (0,0) should drop toward neighborhood (~40–50)
    expect(out.data[0]!).toBeLessThan(200);
    expect(out.data[0]!).toBeGreaterThanOrEqual(30);
  });

  it("bilateral preserves flat regions", () => {
    const img = solidImage(6, 6, 80, 90, 100);
    const out = applyBilateral(img, 2, 25, 3);
    expect(maxChannelDiff(img, out)).toBeLessThanOrEqual(1);
  });

  it("unsharp amount 0 is identity", () => {
    const img = impulseImage(8, 8);
    const out = applyUnsharp(img, 1, 0, 0);
    expect(maxChannelDiff(img, out)).toBe(0);
  });

  it("unsharp increases contrast near edges vs blur", () => {
    const img = impulseImage(11, 11);
    const blurred = applyGaussianBlur(img, 2);
    const sharp = applyUnsharp(img, 2, 2, 0);
    const cx = 5;
    const cy = 5;
    const i = (cy * 11 + cx) * 4;
    // Center stays bright; neighbor of unsharp should diverge from blur
    expect(sharp.data[i]!).toBeGreaterThanOrEqual(blurred.data[i]!);
    expect(meanLuma(sharp)).not.toBe(meanLuma(blurred));
  });

  it("applyFilter dispatches by kind", () => {
    const img = solidImage(4, 4, 10, 20, 30);
    const base = defaultFilterLabParams();
    for (const kind of ["box", "gaussian", "median", "bilateral", "unsharp"] as const) {
      const out = applyFilter(img, { ...base, kind, radius: 1, bilateralRadius: 1 });
      expect(out.width).toBe(4);
      expect(out.height).toBe(4);
      expect(out.data[3]).toBe(255);
    }
  });
});

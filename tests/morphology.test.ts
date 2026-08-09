import { describe, expect, it } from "vitest";
import {
  buildKernel,
  coerceOddKernelSize,
  defaultMorphologyParams,
  parseMorphologyParamsJson,
  runMorphology,
  validateMorphologyParams,
  type MorphologyParams,
} from "../src/lib/morphology";

function solidImage(w: number, h: number, v: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  return new ImageData(data, w, h);
}

/** White rectangle on black background. */
function rectImage(w: number, h: number, x0: number, y0: number, rw: number, rh: number): ImageData {
  const img = solidImage(w, h, 0);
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

function countWhite(img: ImageData): number {
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i]! > 127) n++;
  }
  return n;
}

function baseParams(partial: Partial<MorphologyParams> = {}): MorphologyParams {
  return { ...defaultMorphologyParams(), binary: true, binaryThreshold: 127, ...partial };
}

describe("morphology params", () => {
  it("validates defaults", () => {
    expect(validateMorphologyParams(defaultMorphologyParams())).toBeNull();
  });

  it("rejects even kernel size", () => {
    expect(validateMorphologyParams(baseParams({ kernelSize: 4 }))).toMatch(/奇数/);
  });

  it("rejects out-of-range iterations", () => {
    expect(validateMorphologyParams(baseParams({ iterations: 0 }))).toMatch(/迭代/);
    expect(validateMorphologyParams(baseParams({ iterations: 99 }))).toMatch(/迭代/);
  });

  it("coerces even kernel to odd", () => {
    expect(coerceOddKernelSize(4)).toBe(5);
    expect(coerceOddKernelSize(3)).toBe(3);
  });

  it("parses JSON and envelope", () => {
    const p = parseMorphologyParamsJson({
      op: "dilate",
      kernelSize: 5,
      shape: "ellipse",
      iterations: 2,
      binary: false,
      binaryThreshold: 100,
    });
    expect(p?.op).toBe("dilate");
    expect(p?.shape).toBe("ellipse");

    const env = parseMorphologyParamsJson({
      toolId: "morphology",
      version: 1,
      params: defaultMorphologyParams(),
    });
    expect(env).not.toBeNull();
    expect(parseMorphologyParamsJson({ op: "nope" })).toBeNull();
  });
});

describe("morphology kernels", () => {
  it("builds rect / cross / ellipse", () => {
    const rect = buildKernel(3, "rect");
    expect([...rect]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);

    const cross = buildKernel(3, "cross");
    expect([...cross]).toEqual([0, 1, 0, 1, 1, 1, 0, 1, 0]);

    const ellipse = buildKernel(5, "ellipse");
    expect(ellipse[12]).toBe(1); // center
    expect(ellipse[0]).toBe(0); // corner off for ellipse
  });
});

describe("morphology ops", () => {
  const w = 32;
  const h = 32;
  const x0 = 10;
  const y0 = 10;
  const rw = 12;
  const rh = 12;
  const area = rw * rh;

  it("erode shrinks white rect", () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = runMorphology(img, baseParams({ op: "erode", kernelSize: 3, iterations: 1 }));
    const n = countWhite(out);
    expect(n).toBeLessThan(area);
    expect(n).toBeGreaterThan(0);
  });

  it("dilate expands white rect", () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = runMorphology(img, baseParams({ op: "dilate", kernelSize: 3, iterations: 1 }));
    expect(countWhite(out)).toBeGreaterThan(area);
  });

  it("open shrinks (or equals) noisy-free rect area", () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = runMorphology(img, baseParams({ op: "open", kernelSize: 3, iterations: 1 }));
    // Open = erode then dilate; border shrinks under zero padding
    expect(countWhite(out)).toBeLessThanOrEqual(area);
    expect(countWhite(out)).toBeGreaterThan(0);
  });

  it("close expands relative to open on same rect", () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const opened = runMorphology(img, baseParams({ op: "open", kernelSize: 3 }));
    const closed = runMorphology(img, baseParams({ op: "close", kernelSize: 3 }));
    expect(countWhite(closed)).toBeGreaterThanOrEqual(countWhite(opened));
  });

  it("gradient highlights boundary", () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = runMorphology(img, baseParams({ op: "gradient", kernelSize: 3 }));
    const n = countWhite(out);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(area);
  });
});

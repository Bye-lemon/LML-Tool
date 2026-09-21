import { runOpenCvOp } from "@/lib/visual/opencv-operations";
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import { describe, expect, it, vi } from "vitest";
import {
  coerceOddKernelSize,
  defaultMorphologyParams,
  parseMorphologyParamsJson,
  validateMorphologyParams,
  type MorphologyParams,
} from "../src/lib/morphology";

function runMorphology(image: ImageData, { op, ...params }: MorphologyParams) {
  return runOpenCvOp(image, { id: "morphology", type: "morphology", enabled: true, morph: op, ...params });
}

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

it("uses rect, cross and ellipse structuring elements in the production pipeline", async () => {
  const image = rectImage(7, 7, 3, 3, 1, 1);
  const rect = await runMorphology(image, baseParams({ op: "dilate", shape: "rect" }));
  const cross = await runMorphology(image, baseParams({ op: "dilate", shape: "cross" }));
  const ellipse = await runMorphology(image, baseParams({ op: "dilate", shape: "ellipse", kernelSize: 5 }));
  expect(countWhite(rect)).toBe(9);
  expect(countWhite(cross)).toBe(5);
  expect(ellipse.data[(3 * 7 + 3) * 4]).toBe(255);
  expect(ellipse.data[(1 * 7 + 1) * 4]).toBe(0);
});

describe("morphology ops", () => {
  const w = 32;
  const h = 32;
  const x0 = 10;
  const y0 = 10;
  const rw = 12;
  const rh = 12;
  const area = rw * rh;

  it("erode shrinks white rect", async () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = await runMorphology(img, baseParams({ op: "erode", kernelSize: 3, iterations: 1 }));
    const n = countWhite(out);
    expect(n).toBeLessThan(area);
    expect(n).toBeGreaterThan(0);
  });

  it("dilate expands white rect", async () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = await runMorphology(img, baseParams({ op: "dilate", kernelSize: 3, iterations: 1 }));
    expect(countWhite(out)).toBeGreaterThan(area);
  });

  it("open shrinks (or equals) noisy-free rect area", async () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = await runMorphology(img, baseParams({ op: "open", kernelSize: 3, iterations: 1 }));
    // Open = erode then dilate; border shrinks under zero padding
    expect(countWhite(out)).toBeLessThanOrEqual(area);
    expect(countWhite(out)).toBeGreaterThan(0);
  });

  it("close expands relative to open on same rect", async () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const opened = await runMorphology(img, baseParams({ op: "open", kernelSize: 3 }));
    const closed = await runMorphology(img, baseParams({ op: "close", kernelSize: 3 }));
    expect(countWhite(closed)).toBeGreaterThanOrEqual(countWhite(opened));
  });

  it("gradient highlights boundary", async () => {
    const img = rectImage(w, h, x0, y0, rw, rh);
    const out = await runMorphology(img, baseParams({ op: "gradient", kernelSize: 3 }));
    const n = countWhite(out);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(area);
  });
});

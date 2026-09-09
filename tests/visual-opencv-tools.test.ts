import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import {
  applyHsvPreset,
  defaultHsvRange,
  hsvInRangeMask,
  parseHsvRangeJson,
  rgbToHsvOpenCvInt,
  validateHsvRange,
} from "../src/lib/hsv-threshold";
import { computeImageHistograms } from "../src/lib/image-hist";
import { createDistTransformPreset, morphOpen, parsePipelineJson, runPipeline, toGrayImage } from "../src/lib/cv-bench";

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

describe("hsv-threshold", () => {
  it("validates default range", async () => {
    expect(validateHsvRange(defaultHsvRange())).toBeNull();
  });

  it("parses chop.json style params", async () => {
    const parsed = parseHsvRangeJson({ hmin: 0, hmax: 180, smin: 0, smax: 46, vmin: 46, vmax: 220 });
    expect(parsed?.smax).toBe(46);
  });

  it("applies green preset", async () => {
    const p = applyHsvPreset("green");
    expect(p.hmin).toBe(35);
    expect(p.hmax).toBe(77);
  });

  it("masks saturated green-ish pixels", async () => {
    // Pure green RGB tends toward OpenCV H ~60.
    const img = solidImage(4, 4, 0, 220, 0);
    const hsv = rgbToHsvOpenCvInt(0, 220, 0);
    expect(hsv.h).toBeGreaterThanOrEqual(35);
    expect(hsv.h).toBeLessThanOrEqual(77);
    const mask = hsvInRangeMask(img, applyHsvPreset("green"));
    expect(mask.data[0]).toBe(255);
    const blackMask = hsvInRangeMask(img, applyHsvPreset("black"));
    expect(blackMask.data[0]).toBe(0);
  });
});

describe("image-hist", () => {
  it("counts channel bins", async () => {
    const img = solidImage(2, 2, 10, 20, 30);
    const h = computeImageHistograms(img);
    expect(h.r.bins[10]).toBe(4);
    expect(h.g.bins[20]).toBe(4);
    expect(h.b.bins[30]).toBe(4);
    expect(h.gray.total).toBe(4);
  });

  it("detects grayscale-only images", async () => {
    const img = solidImage(3, 3, 40, 40, 40);
    expect(computeImageHistograms(img).grayscaleOnly).toBe(true);
  });
});

describe("cv-bench", () => {
  it("runs grayscale op", async () => {
    const img = solidImage(8, 8, 200, 100, 50);
    const out = await toGrayImage(img);
    expect(out.data[0]).toBe(out.data[1]);
  });

  it("runs distance transform preset without throwing", async () => {
    const img = solidImage(32, 32, 220, 120, 40);
    const out = await runPipeline(img, createDistTransformPreset());
    expect(out.width).toBe(32);
    expect(out.data.length).toBe(32 * 32 * 4);
  });

  it("morph open shrinks noise speckles on mask", async () => {
    const mask = solidImage(16, 16, 0, 0, 0);
    // single white pixel
    mask.data[4 * (8 * 16 + 8)] = 255;
    mask.data[4 * (8 * 16 + 8) + 1] = 255;
    mask.data[4 * (8 * 16 + 8) + 2] = 255;
    const opened = await morphOpen(mask, 3, 1);
    expect(opened.data[4 * (8 * 16 + 8)]).toBe(0);
  });

  it("parses pipeline json", async () => {
    const raw = {
      version: 1,
      ops: [{ id: "a", type: "grayscale", enabled: true }],
    };
    expect(parsePipelineJson(raw)?.ops).toHaveLength(1);
    expect(parsePipelineJson({ version: 2, ops: [] })).toBeNull();
  });
});

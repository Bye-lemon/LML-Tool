import { describe, expect, it } from "vitest";
import {
  applyHsvPreset,
  defaultHsvRange,
  defaultRangeForSpace,
  hsvInRangeMask,
  inRangeMask,
  parseHsvRangeJson,
  parseInRangeJson,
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
  it("validates default range", () => {
    expect(validateHsvRange(defaultHsvRange())).toBeNull();
  });

  it("parses chop.json style params", () => {
    const parsed = parseHsvRangeJson({ hmin: 0, hmax: 180, smin: 0, smax: 46, vmin: 46, vmax: 220 });
    expect(parsed?.smax).toBe(46);
  });

  it("applies green preset", () => {
    const p = applyHsvPreset("green");
    expect(p.hmin).toBe(35);
    expect(p.hmax).toBe(77);
  });

  it("masks saturated green-ish pixels", () => {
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

  it("inRange works across color spaces", () => {
    const img = solidImage(2, 2, 200, 40, 40);
    const rgb = inRangeMask(img, "rgb", {
      c0min: 150,
      c0max: 255,
      c1min: 0,
      c1max: 80,
      c2min: 0,
      c2max: 80,
    });
    expect(rgb.data[0]).toBe(255);
    const labDefault = defaultRangeForSpace("lab");
    expect(inRangeMask(img, "lab", labDefault).data[0]).toBe(255);
    const parsed = parseInRangeJson({ hmin: 0, hmax: 180, smin: 0, smax: 255, vmin: 0, vmax: 255 });
    expect(parsed?.space).toBe("hsv");
  });
});

describe("image-hist", () => {
  it("counts channel bins", () => {
    const img = solidImage(2, 2, 10, 20, 30);
    const h = computeImageHistograms(img);
    expect(h.r.bins[10]).toBe(4);
    expect(h.g.bins[20]).toBe(4);
    expect(h.b.bins[30]).toBe(4);
    expect(h.gray.total).toBe(4);
  });

  it("detects grayscale-only images", () => {
    const img = solidImage(3, 3, 40, 40, 40);
    expect(computeImageHistograms(img).grayscaleOnly).toBe(true);
  });
});

describe("cv-bench", () => {
  it("runs grayscale op", () => {
    const img = solidImage(8, 8, 200, 100, 50);
    const out = toGrayImage(img);
    expect(out.data[0]).toBe(out.data[1]);
  });

  it("runs distance transform preset without throwing", () => {
    const img = solidImage(32, 32, 220, 120, 40);
    const out = runPipeline(img, createDistTransformPreset());
    expect(out.width).toBe(32);
    expect(out.data.length).toBe(32 * 32 * 4);
  });

  it("morph open shrinks noise speckles on mask", () => {
    const mask = solidImage(16, 16, 0, 0, 0);
    // single white pixel
    mask.data[4 * (8 * 16 + 8)] = 255;
    mask.data[4 * (8 * 16 + 8) + 1] = 255;
    mask.data[4 * (8 * 16 + 8) + 2] = 255;
    const opened = morphOpen(mask, 3, 1);
    expect(opened.data[4 * (8 * 16 + 8)]).toBe(0);
  });

  it("parses pipeline json", () => {
    const raw = {
      version: 1,
      ops: [{ id: "a", type: "grayscale", enabled: true }],
    };
    expect(parsePipelineJson(raw)?.ops).toHaveLength(1);
    expect(parsePipelineJson({ version: 2, ops: [] })).toBeNull();
  });
});

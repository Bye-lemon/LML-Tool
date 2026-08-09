import { describe, expect, it } from "vitest";
import { expandHsvAroundSample, hueInOpenCvRange, hsvInRangeMask, validateHsvRange } from "../src/lib/hsv-threshold";

describe("expandHsvAroundSample", () => {
  it("expands a mid-hue sample without wrap", () => {
    const range = expandHsvAroundSample({ h: 60, s: 120, v: 200 }, { h: 10, s: 40, v: 40 });
    expect(range).toEqual({ hmin: 50, hmax: 70, smin: 80, smax: 160, vmin: 160, vmax: 240 });
    expect(validateHsvRange(range)).toBeNull();
  });

  it("wraps H below 0 for OpenCV 0–180", () => {
    const range = expandHsvAroundSample({ h: 5, s: 100, v: 100 }, { h: 10, s: 20, v: 20 });
    expect(range.hmin).toBe(175);
    expect(range.hmax).toBe(15);
    expect(range.hmin).toBeGreaterThan(range.hmax);
    expect(validateHsvRange(range)).toBeNull();
    expect(hueInOpenCvRange(5, range.hmin, range.hmax)).toBe(true);
    expect(hueInOpenCvRange(179, range.hmin, range.hmax)).toBe(true);
    expect(hueInOpenCvRange(90, range.hmin, range.hmax)).toBe(false);
  });

  it("wraps H above 180", () => {
    const range = expandHsvAroundSample({ h: 175, s: 80, v: 80 }, { h: 10, s: 10, v: 10 });
    expect(range.hmin).toBe(165);
    expect(range.hmax).toBe(5);
    expect(hueInOpenCvRange(175, range.hmin, range.hmax)).toBe(true);
    expect(hueInOpenCvRange(2, range.hmin, range.hmax)).toBe(true);
    expect(hueInOpenCvRange(100, range.hmin, range.hmax)).toBe(false);
  });

  it("covers full hue when H tolerance ≥ 90", () => {
    const range = expandHsvAroundSample({ h: 10, s: 50, v: 50 }, { h: 90, s: 0, v: 0 });
    expect(range.hmin).toBe(0);
    expect(range.hmax).toBe(180);
  });

  it("clamps S/V to 0–255", () => {
    const range = expandHsvAroundSample({ h: 40, s: 10, v: 250 }, { h: 5, s: 40, v: 40 });
    expect(range.smin).toBe(0);
    expect(range.smax).toBe(50);
    expect(range.vmin).toBe(210);
    expect(range.vmax).toBe(255);
  });
});

describe("hsvInRangeMask hue wrap", () => {
  it("matches red-wrap band", () => {
    const data = new Uint8ClampedArray(4);
    // Approximate OpenCV red: high R, low G/B → H near 0
    data[0] = 220;
    data[1] = 20;
    data[2] = 20;
    data[3] = 255;
    const img = new ImageData(data, 1, 1);
    const mask = hsvInRangeMask(img, { hmin: 170, hmax: 10, smin: 0, smax: 255, vmin: 0, vmax: 255 });
    expect(mask.data[0]).toBe(255);
  });
});

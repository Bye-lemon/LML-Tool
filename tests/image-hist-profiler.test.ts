import { describe, expect, it } from "vitest";
import {
  computeGrayLineProfile,
  extractMagnifierPatch,
  probePixelAt,
  samplePixelAt,
} from "../src/lib/image-hist/profiler";
import { rgbToHsvOpenCvInt } from "../src/lib/hsv-threshold";
import { luminance } from "../src/lib/visual/image-io";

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

function gradientH(w: number, h: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.round((x / Math.max(1, w - 1)) * 255);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return new ImageData(data, w, h);
}

describe("samplePixelAt / probePixelAt", () => {
  it("samples RGB at integer coords", () => {
    const img = solidImage(3, 2, 10, 20, 30);
    expect(samplePixelAt(img, 0, 0)).toEqual({ r: 10, g: 20, b: 30, a: 255 });
    expect(samplePixelAt(img, 2, 1)).toEqual({ r: 10, g: 20, b: 30, a: 255 });
  });

  it("returns null out of bounds", () => {
    const img = solidImage(2, 2, 1, 2, 3);
    expect(samplePixelAt(img, -1, 0)).toBeNull();
    expect(samplePixelAt(img, 0, 2)).toBeNull();
    expect(probePixelAt(img, 2, 0)).toBeNull();
  });

  it("probes RGB + OpenCV HSV + gray", () => {
    const img = solidImage(1, 1, 0, 220, 0);
    const probe = probePixelAt(img, 0, 0);
    expect(probe).not.toBeNull();
    const hsv = rgbToHsvOpenCvInt(0, 220, 0);
    expect(probe).toMatchObject({
      x: 0,
      y: 0,
      r: 0,
      g: 220,
      b: 0,
      h: hsv.h,
      s: hsv.s,
      v: hsv.v,
      gray: luminance(0, 220, 0),
    });
  });

  it("floors fractional coords", () => {
    const data = new Uint8ClampedArray(2 * 1 * 4);
    data[0] = 1;
    data[1] = 0;
    data[2] = 0;
    data[3] = 255;
    data[4] = 9;
    data[5] = 0;
    data[6] = 0;
    data[7] = 255;
    const img = new ImageData(data, 2, 1);
    expect(samplePixelAt(img, 0.9, 0)?.r).toBe(1);
    expect(samplePixelAt(img, 1.1, 0)?.r).toBe(9);
  });
});

describe("computeGrayLineProfile", () => {
  it("samples grayscale along a horizontal segment", () => {
    const img = gradientH(5, 1);
    const profile = computeGrayLineProfile(img, 0, 0, 4, 0);
    expect(profile.from).toEqual({ x: 0, y: 0 });
    expect(profile.to).toEqual({ x: 4, y: 0 });
    expect(profile.lengthPx).toBe(4);
    expect(profile.samples).toEqual([0, 64, 128, 191, 255]);
  });

  it("includes endpoints for a single-pixel segment", () => {
    const img = solidImage(3, 3, 100, 100, 100);
    const profile = computeGrayLineProfile(img, 1, 1, 1, 1);
    expect(profile.samples).toHaveLength(1);
    expect(profile.samples[0]).toBe(luminance(100, 100, 100));
    expect(profile.lengthPx).toBe(0);
  });

  it("clamps endpoints into image bounds", () => {
    const img = solidImage(4, 4, 50, 50, 50);
    const profile = computeGrayLineProfile(img, -10, -10, 100, 100);
    expect(profile.from).toEqual({ x: 0, y: 0 });
    expect(profile.to).toEqual({ x: 3, y: 3 });
    expect(profile.samples.length).toBeGreaterThan(1);
    expect(profile.samples.every((v) => v === luminance(50, 50, 50))).toBe(true);
  });

  it("respects maxSamples cap", () => {
    const img = gradientH(100, 1);
    const profile = computeGrayLineProfile(img, 0, 0, 99, 0, 10);
    expect(profile.samples).toHaveLength(10);
    expect(profile.samples[0]).toBe(0);
    expect(profile.samples[9]).toBe(255);
  });
});

describe("extractMagnifierPatch", () => {
  it("extracts a neighborhood centered on the probe", () => {
    const img = solidImage(5, 5, 80, 90, 100);
    const patch = extractMagnifierPatch(img, 2, 2, 1);
    expect(patch.width).toBe(3);
    expect(patch.height).toBe(3);
    expect(patch.data[0]).toBe(80);
    expect(patch.data[1]).toBe(90);
    expect(patch.data[2]).toBe(100);
    expect(patch.data[3]).toBe(255);
  });

  it("fills OOB cells as transparent", () => {
    const img = solidImage(2, 2, 255, 0, 0);
    const patch = extractMagnifierPatch(img, 0, 0, 1);
    // top-left of patch is (-1,-1) → transparent
    expect(patch.data[3]).toBe(0);
    // center (0,0) is opaque red
    const ci = (1 * 3 + 1) * 4;
    expect(patch.data[ci]).toBe(255);
    expect(patch.data[ci + 3]).toBe(255);
  });
});

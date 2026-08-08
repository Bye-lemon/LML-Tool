import { describe, expect, it } from "vitest";
import {
  applyClahe,
  applyGamma,
  applyHistogramEqualize,
  applyHistogramStretch,
  rgbToLab,
  splitLab,
} from "../src/lib/color-lab";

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

describe("color-lab", () => {
  it("Lab conversion is finite on solid color", () => {
    const lab = rgbToLab(120, 80, 200);
    expect(Number.isFinite(lab.l)).toBe(true);
    expect(Number.isFinite(lab.a)).toBe(true);
    expect(Number.isFinite(lab.b)).toBe(true);
    const split = splitLab(solidImage(4, 4, 120, 80, 200));
    expect(split.channels).toHaveLength(3);
    expect(split.names).toEqual(["L* 亮度分量", "a* 绿–红分量", "b* 蓝–黄分量"]);
    for (const ch of split.channels) {
      expect(ch.data[0]).toBeGreaterThanOrEqual(0);
      expect(ch.data[0]).toBeLessThanOrEqual(255);
    }
  });

  it("gamma 1.0 is approximately identity", () => {
    const img = solidImage(8, 8, 42, 128, 210);
    const out = applyGamma(img, 1);
    let maxDiff = 0;
    for (let i = 0; i < img.data.length; i += 4) {
      maxDiff = Math.max(maxDiff, Math.abs(out.data[i]! - img.data[i]!));
    }
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it("CLAHE does not throw on small image", () => {
    const img = solidImage(4, 4, 100, 150, 50);
    expect(() => applyClahe(img, { clipLimit: 40, tilesX: 2, tilesY: 2 })).not.toThrow();
    const out = applyClahe(img, { clipLimit: 40, tilesX: 2, tilesY: 2 });
    expect(out.width).toBe(4);
    expect(out.height).toBe(4);
  });

  it("histogram equalize and stretch keep size", () => {
    const data = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) {
      const v = (i / 4) % 256;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    const img = new ImageData(data, 16, 16);
    const eq = applyHistogramEqualize(img);
    const st = applyHistogramStretch(img, { lowPercentile: 2, highPercentile: 98 });
    expect(eq.width).toBe(16);
    expect(st.height).toBe(16);
  });
});

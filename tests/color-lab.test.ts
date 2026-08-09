import { describe, expect, it } from "vitest";
import { applyClahe, applyGamma, rgbToLab, splitLab } from "../src/lib/color-lab";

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
    expect(split.names).toEqual(["L*", "a*", "b*"]);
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
});

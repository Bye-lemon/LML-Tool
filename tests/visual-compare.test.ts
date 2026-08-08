import { describe, expect, it } from "vitest";
import {
  clamp01,
  composeOverlay,
  composeSideBySide,
  composeWipe,
  pickWipeSource,
  wipeSplitX,
} from "../src/lib/visual/compare";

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

function pixelAt(img: ImageData, x: number, y: number): [number, number, number] {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
}

describe("visual compare helpers", () => {
  it("clamp01 bounds non-finite and out-of-range values", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(0.3)).toBe(0.3);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("wipeSplitX and pickWipeSource select left=before right=after", () => {
    expect(wipeSplitX(10, 0.5)).toBe(5);
    expect(pickWipeSource(0, 10, 0.5)).toBe("before");
    expect(pickWipeSource(4, 10, 0.5)).toBe("before");
    expect(pickWipeSource(5, 10, 0.5)).toBe("after");
    expect(pickWipeSource(9, 10, 0.5)).toBe("after");
    expect(pickWipeSource(0, 10, 0)).toBe("after");
    expect(pickWipeSource(9, 10, 1)).toBe("before");
  });

  it("composeWipe paints before left of split and after to the right", () => {
    const before = solidImage(8, 4, 10, 20, 30);
    const after = solidImage(8, 4, 200, 210, 220);
    const out = composeWipe(before, after, 0.5);
    expect(out.width).toBe(8);
    expect(out.height).toBe(4);
    expect(pixelAt(out, 0, 0)).toEqual([10, 20, 30]);
    expect(pixelAt(out, 3, 1)).toEqual([10, 20, 30]);
    expect(pixelAt(out, 4, 0)).toEqual([200, 210, 220]);
    expect(pixelAt(out, 7, 3)).toEqual([200, 210, 220]);
  });

  it("composeOverlay blends channels by alpha", () => {
    const before = solidImage(2, 2, 0, 0, 0);
    const after = solidImage(2, 2, 200, 100, 0);
    const out = composeOverlay(before, after, 0.5);
    expect(pixelAt(out, 0, 0)).toEqual([100, 50, 0]);
  });

  it("composeSideBySide places before then after with gap", () => {
    const before = solidImage(3, 2, 1, 2, 3);
    const after = solidImage(3, 2, 9, 8, 7);
    const out = composeSideBySide(before, after, 2);
    expect(out.width).toBe(8);
    expect(pixelAt(out, 0, 0)).toEqual([1, 2, 3]);
    expect(pixelAt(out, 5, 0)).toEqual([9, 8, 7]);
    // gap column stays fill gray
    expect(pixelAt(out, 3, 0)).toEqual([24, 24, 24]);
  });
});

import { describe, expect, it } from "vitest";
import { absDiff, computeSsim, maxAbsDiffValue } from "../src/lib/image-diff";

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

describe("image-diff", () => {
  it("identical images yield near-zero abs diff and SSIM ~1", () => {
    const a = solidImage(32, 32, 120, 80, 200);
    const b = solidImage(32, 32, 120, 80, 200);
    const diff = absDiff(a, b);
    expect(maxAbsDiffValue(diff)).toBe(0);
    const ssim = computeSsim(a, b);
    expect(ssim.meanSsim).toBeGreaterThan(0.99);
  });

  it("different solid colors yield lower SSIM", () => {
    const a = solidImage(32, 32, 0, 0, 0);
    const b = solidImage(32, 32, 255, 255, 255);
    const ssim = computeSsim(a, b);
    expect(ssim.meanSsim).toBeLessThan(0.5);
    expect(maxAbsDiffValue(absDiff(a, b))).toBeGreaterThan(200);
  });
});

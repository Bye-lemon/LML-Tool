import { describe, expect, it } from "vitest";
import { defaultCannyParams, runCanny, validateCannyParams } from "../src/lib/edge-canny";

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

/** Left half black, right half white — strong vertical edge at center. */
function verticalEdgeImage(w: number, h: number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  const mid = (w / 2) | 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < mid ? 0 : 255;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return new ImageData(data, w, h);
}

function countWhitePixels(img: ImageData): number {
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i]! > 0) n++;
  }
  return n;
}

describe("edge-canny", () => {
  it("validates default params", () => {
    expect(validateCannyParams(defaultCannyParams())).toBeNull();
  });

  it("produces mostly empty output on uniform image", () => {
    const img = solidImage(32, 32, 128, 128, 128);
    const out = runCanny(img, defaultCannyParams());
    expect(countWhitePixels(out)).toBeLessThan(32 * 32 * 0.05);
  });

  it("detects vertical edge on high-contrast image", () => {
    const img = verticalEdgeImage(64, 64);
    const out = runCanny(img, { blurRadius: 1, t1: 30, t2: 100 });
    expect(countWhitePixels(out)).toBeGreaterThan(0);
  });
});

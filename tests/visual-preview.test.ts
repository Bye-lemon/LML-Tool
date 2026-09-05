import { describe, expect, it } from "vitest";
import { DEFAULT_PREVIEW_MAX_SIDE, downsampleForPreview } from "@/lib/visual/preview";

function solid(w: number, h: number, r = 10, g = 20, b = 30): ImageData {
  const img = new ImageData(w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  }
  return img;
}

describe("downsampleForPreview", () => {
  it("returns same reference when already within maxSide", () => {
    const src = solid(64, 48);
    const { image, scale } = downsampleForPreview(src, 128);
    expect(scale).toBe(1);
    expect(image).toBe(src);
  });

  it("downsamples so max side equals maxSide (approx)", () => {
    const src = solid(2000, 1000, 1, 2, 3);
    const { image, scale } = downsampleForPreview(src, 500);
    expect(scale).toBeCloseTo(0.25, 5);
    expect(Math.max(image.width, image.height)).toBe(500);
    expect(image.data[0]).toBe(1);
    expect(image.data[1]).toBe(2);
    expect(image.data[2]).toBe(3);
  });

  it("uses DEFAULT_PREVIEW_MAX_SIDE", () => {
    expect(DEFAULT_PREVIEW_MAX_SIDE).toBe(1024);
    const src = solid(2048, 1024);
    const { image } = downsampleForPreview(src);
    expect(Math.max(image.width, image.height)).toBe(1024);
  });

  it("preserves transparent and partially transparent source samples", () => {
    const src = solid(2048, 2);
    src.data[3] = 0;
    src.data[2 * 4 + 3] = 87;
    const before = src.data.slice();
    const { image } = downsampleForPreview(src);
    expect(image.data[3]).toBe(0);
    expect(image.data[7]).toBe(87);
    expect(src.data).toEqual(before);
  });
});

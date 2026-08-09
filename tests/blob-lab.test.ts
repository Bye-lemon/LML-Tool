import { describe, expect, it } from "vitest";
import {
  applyBlobThreshold,
  computeCircularity,
  defaultBlobLabParams,
  filterBlobs,
  findBlobs,
  labelBlobs,
  serializeBlobLabParams,
  validateBlobLabParams,
} from "../src/lib/blob-lab";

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

function paintRect(img: ImageData, x0: number, y0: number, rw: number, rh: number) {
  const w = img.width;
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const o = (y * w + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 255;
      img.data[o + 2] = 255;
    }
  }
}

describe("blob-lab params", () => {
  it("validates defaults", () => {
    expect(validateBlobLabParams(defaultBlobLabParams())).toBeNull();
  });

  it("rejects inverted circularity range", () => {
    const p = serializeBlobLabParams({
      ...defaultBlobLabParams(),
      minCircularity: 0.9,
      maxCircularity: 0.1,
    });
    expect(validateBlobLabParams(p)).toMatch(/minCircularity/);
  });
});

describe("blob-lab labeling", () => {
  it("counts two white blobs on black", () => {
    const img = solidImage(64, 64, 0, 0, 0);
    paintRect(img, 4, 4, 12, 12);
    paintRect(img, 40, 36, 14, 14);

    const params = {
      ...defaultBlobLabParams(),
      mode: "global" as const,
      thresh: 127,
      minArea: 1,
      maxArea: 0,
      minCircularity: 0,
      maxCircularity: 1,
    };
    const { blobs } = findBlobs(img, params);
    expect(blobs.length).toBe(2);
    expect(blobs[0]!.area).toBeGreaterThanOrEqual(blobs[1]!.area);
  });

  it("area filter drops the small blob", () => {
    const img = solidImage(48, 48, 0, 0, 0);
    paintRect(img, 2, 2, 16, 16); // 256 px
    paintRect(img, 30, 30, 3, 3); // 9 px

    const mask = applyBlobThreshold(img, {
      ...defaultBlobLabParams(),
      mode: "global",
      thresh: 127,
      invert: false,
      minArea: 1,
      maxArea: 0,
      minCircularity: 0,
      maxCircularity: 1,
    });
    const labeled = labelBlobs(mask);
    expect(labeled.length).toBe(2);

    const filtered = filterBlobs(labeled, {
      ...defaultBlobLabParams(),
      minArea: 50,
      maxArea: 0,
      minCircularity: 0,
      maxCircularity: 1,
    });
    expect(filtered.length).toBe(1);
    expect(filtered[0]!.area).toBe(256);
  });

  it("computes circularity in 0–1", () => {
    expect(computeCircularity(100, 40)).toBeCloseTo((4 * Math.PI * 100) / 1600, 5);
    expect(computeCircularity(10, 0)).toBe(0);
    expect(computeCircularity(1, 1)).toBe(1);
  });
});

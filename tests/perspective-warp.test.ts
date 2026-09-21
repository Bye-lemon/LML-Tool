import { describe, expect, it } from "vitest";
import {
  defaultInsetQuad,
  destinationQuad,
  getPerspectiveTransform,
  parsePerspectiveWarpJson,
  runPerspectiveWarp,
  warpPerspective,
} from "../src/lib/perspective-warp";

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

describe("perspective-warp", () => {
  it("imports four finite points and strips unrelated fields without coercion", () => {
    const params = { points: defaultInsetQuad(100, 100, 0), outW: 100, outH: 100 };
    expect(parsePerspectiveWarpJson({ ...params, extra: true })).toEqual(params);
    for (const outW of ["100", null, NaN, Infinity, 0, 8193]) {
      expect(parsePerspectiveWarpJson({ ...params, outW })).toBeNull();
    }
    expect(parsePerspectiveWarpJson({ ...params, points: params.points.slice(1) })).toBeNull();
    expect(parsePerspectiveWarpJson({ ...params, points: params.points.map(() => ({ x: 0, y: 0 })) })).toBeNull();
    expect(parsePerspectiveWarpJson({ ...params, interp: "bicubic" })).toBeNull();
  });

  it("identity-ish: square corners map to same size output", () => {
    const img = solidImage(100, 100, 120, 80, 40);
    const points = defaultInsetQuad(100, 100, 0);
    const outW = 100;
    const outH = 100;
    const out = runPerspectiveWarp(img, { points, outW, outH });
    expect(out.width).toBe(100);
    expect(out.height).toBe(100);
    expect(out.data.length).toBe(100 * 100 * 4);
    // Full-image square warp should preserve a solid fill.
    expect(out.data[0]).toBe(120);
    expect(out.data[1]).toBe(80);
    expect(out.data[2]).toBe(40);
  });

  it("homography from unit square to rectangle is finite and warps without throw", () => {
    const src = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const dst = destinationQuad(200, 300);
    const H = getPerspectiveTransform(src, dst);
    expect(H.every((v) => Number.isFinite(v))).toBe(true);
    expect(H[8]).toBe(1);

    const img = solidImage(4, 4, 200, 100, 50);
    const quad = [
      { x: 0.5, y: 0.5 },
      { x: 3.5, y: 0.5 },
      { x: 3.5, y: 3.5 },
      { x: 0.5, y: 3.5 },
    ];
    const out = warpPerspective(img, getPerspectiveTransform(quad, destinationQuad(64, 64)), 64, 64);
    expect(out.width).toBe(64);
    expect(out.height).toBe(64);
    expect(out.data.some((v) => v > 0)).toBe(true);
  });
});

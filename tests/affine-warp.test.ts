import { describe, expect, it } from "vitest";
import {
  AFFINE_WARP_TOOL_ID,
  buildAffineMatrix,
  defaultAffineWarpParams,
  parseAffineWarpJson,
  runAffineWarp,
  serializeAffineWarpParams,
  validateAffineWarpParams,
  warpAffine,
} from "../src/lib/affine-warp";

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

function pixelAt(img: ImageData, x: number, y: number): [number, number, number, number] {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!];
}

function setPixel(img: ImageData, x: number, y: number, r: number, g: number, b: number) {
  const i = (y * img.width + x) * 4;
  img.data[i] = r;
  img.data[i + 1] = g;
  img.data[i + 2] = b;
  img.data[i + 3] = 255;
}

describe("affine-warp params", () => {
  it("keeps imports strict while allowing unused fit dimensions", () => {
    const params = defaultAffineWarpParams();
    for (const scale of ["1", null, NaN, Infinity]) {
      expect(parseAffineWarpJson({ ...params, scale })).toBeNull();
    }
    expect(parseAffineWarpJson({ ...params, outW: -1, extra: true })).toEqual({ ...params, outW: -1 });
    expect(parseAffineWarpJson({ ...params, outputMode: "fixed", outW: -1 })).toBeNull();
    expect(parseAffineWarpJson({ ...params, opaqueBackground: "false" })).toBeNull();
  });

  it("validates defaults and rejects bad scale", () => {
    expect(validateAffineWarpParams(defaultAffineWarpParams())).toBeNull();
    expect(validateAffineWarpParams({ ...defaultAffineWarpParams(), scale: 0 })).toMatch(/缩放/);
    expect(validateAffineWarpParams({ ...defaultAffineWarpParams(), rotationDeg: 999 })).toMatch(/旋转/);
  });

  it("parses bare params and envelope JSON", () => {
    const bare = {
      rotationDeg: 15,
      scale: 1.25,
      translateX: 10,
      translateY: -4,
      flipH: true,
      flipV: false,
      shearX: 0.2,
    };
    const fromBare = parseAffineWarpJson(bare);
    expect(fromBare).toEqual(bare);

    const text = serializeAffineWarpParams(fromBare!);
    const envelope = JSON.parse(text) as { toolId: string; version: number; params: unknown };
    expect(envelope.toolId).toBe(AFFINE_WARP_TOOL_ID);
    expect(envelope.version).toBe(1);
    expect(parseAffineWarpJson(envelope)).toEqual(bare);

    expect(parseAffineWarpJson({ rotationDeg: 0 })).toBeNull();
    expect(parseAffineWarpJson(null)).toBeNull();
  });
});

describe("affine-warp matrix & warp", () => {
  it("identity warp ≈ same interior pixels (fixed output)", () => {
    const img = solidImage(32, 24, 120, 80, 40);
    const params = { ...defaultAffineWarpParams(), outputMode: "fixed" as const, outW: 32, outH: 24 };
    const { image, matrix } = runAffineWarp(img, params);

    expect(image.width).toBe(32);
    expect(image.height).toBe(24);
    expect(matrix[0]).toBeCloseTo(1, 6);
    expect(matrix[1]).toBeCloseTo(0, 6);
    expect(matrix[2]).toBeCloseTo(0, 6);
    expect(matrix[3]).toBeCloseTo(0, 6);
    expect(matrix[4]).toBeCloseTo(1, 6);
    expect(matrix[5]).toBeCloseTo(0, 6);

    // Interior samples (avoid bilinear edge clamp at w-1 / h-1)
    for (const [x, y] of [
      [8, 8],
      [16, 12],
      [24, 16],
    ] as const) {
      const [r, g, b, a] = pixelAt(image, x, y);
      expect(r).toBe(120);
      expect(g).toBe(80);
      expect(b).toBe(40);
      expect(a).toBe(255);
    }
  });

  it("180° rotation moves a known corner marker", () => {
    const w = 16;
    const h = 16;
    const img = solidImage(w, h, 0, 0, 0);
    setPixel(img, 2, 3, 255, 0, 0);

    const params = {
      ...defaultAffineWarpParams(),
      rotationDeg: 180,
      outputMode: "fixed" as const,
      outW: w,
      outH: h,
    };
    const { image } = runAffineWarp(img, params);

    // Around center: (x,y) → (w-x, h-y); marker (2,3) → (14,13)
    const [r, g, b, a] = pixelAt(image, w - 2, h - 3);
    expect(r).toBe(255);
    expect(g).toBe(0);
    expect(b).toBe(0);
    expect(a).toBe(255);
    // Original location should no longer be red
    expect(pixelAt(image, 2, 3)[0]).toBe(0);
  });

  it("fit mode expands canvas for 45° rotation", () => {
    const img = solidImage(40, 40, 200, 100, 50);
    const { outW, outH } = runAffineWarp(img, {
      ...defaultAffineWarpParams(),
      rotationDeg: 45,
      outputMode: "fit",
    });
    expect(outW).toBeGreaterThan(40);
    expect(outH).toBeGreaterThan(40);
  });

  it("buildAffineMatrix + warpAffine stay finite for shear/flip", () => {
    const img = solidImage(8, 8, 10, 20, 30);
    const M = buildAffineMatrix(
      {
        ...defaultAffineWarpParams(),
        shearX: 0.5,
        flipH: true,
        scale: 1.2,
        translateX: 2,
      },
      8,
      8,
    );
    expect(M.every((v) => Number.isFinite(v))).toBe(true);
    const out = warpAffine(img, M, 12, 12);
    expect(out.width).toBe(12);
    expect(out.data.some((v) => v > 0)).toBe(true);
  });
});

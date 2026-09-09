import type { Mat } from "@techstark/opencv-js";
import { describe, expect, it, vi } from "vitest";
import { runOpenCvGeometry, type OpenCvGeometryOp } from "@/lib/visual/opencv-geometry";
import { getOpenCv, OpenCvResources, withOpenCv } from "@/lib/visual/opencv-runtime";
import type { AffineWarpBenchOp, ReshapeOp, ResizeOp } from "@/lib/cv-bench/ops";

// The real WASM engine is loaded through Node to avoid Vitest's CJS Promise interop.
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

function fixture(width: number, height: number, alpha = true): ImageData {
  const pixels = Array.from({ length: width * height }, (_, i) => [
    10 + i * 10,
    20 + i * 5,
    30 + i * 3,
    alpha ? i * 13 : 255,
  ]);
  return new ImageData(new Uint8ClampedArray(pixels.flat()), width, height);
}

async function process(image: ImageData, op: OpenCvGeometryOp): Promise<ImageData> {
  return withOpenCv((cv, resources) => {
    const source = resources.own(cv.matFromImageData(image));
    const output = runOpenCvGeometry(cv, resources, source, op);
    expect(output.type()).toBe(cv.CV_8UC4);
    expect(output).not.toBe(source);
    expect(source.data).toEqual(new Uint8Array(image.data));
    return new ImageData(new Uint8ClampedArray(output.data), output.cols, output.rows);
  });
}

function pixel(image: ImageData, x: number, y: number): number[] {
  return Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x + 1) * 4));
}
function reds(image: ImageData): number[] {
  return Array.from(image.data).filter((_, i) => i % 4 === 0);
}

const resize: ResizeOp = {
  id: "resize",
  type: "resize",
  enabled: true,
  mode: "absolute",
  width: 3,
  height: 2,
  scale: 1,
  interp: "nearest",
  keepAspect: false,
};
const reshape: ReshapeOp = {
  id: "reshape",
  type: "reshape",
  enabled: true,
  mode: "pad",
  width: 3,
  height: 2,
  fillR: 7,
  fillG: 11,
  fillB: 17,
};
const affine: AffineWarpBenchOp = {
  id: "affine",
  type: "affineWarp",
  enabled: true,
  rotationDeg: 0,
  scale: 1,
  translateX: 0,
  translateY: 0,
  flipH: false,
  flipV: false,
  shearX: 0,
  outputMode: "fixed",
  outW: 4,
  outH: 3,
};
const quad = (width: number, height: number) => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

describe("native OpenCV geometry (real WASM)", () => {
  it("uses available native exports and returns independently owned crop pixels", async () => {
    const cv = await getOpenCv();
    for (const name of [
      "resize",
      "copyMakeBorder",
      "warpAffine",
      "getPerspectiveTransform",
      "warpPerspective",
    ] as const)
      expect(typeof cv[name]).toBe("function");
    const image = fixture(4, 3);
    const resources = new OpenCvResources();
    const source = cv.matFromImageData(image);
    const allocations: Mat[] = [];
    const own = resources.own.bind(resources);
    vi.spyOn(resources, "own").mockImplementation((resource) => {
      allocations.push(resource as Mat);
      return own(resource);
    });
    try {
      const cropped = runOpenCvGeometry(cv, resources, source, {
        id: "crop",
        type: "crop",
        enabled: true,
        x: 2,
        y: 1,
        width: 50,
        height: 50,
      });
      expect([cropped.cols, cropped.rows]).toEqual([2, 2]);
      expect(Array.from(cropped.data)).toEqual(
        [pixel(image, 2, 1), pixel(image, 3, 1), pixel(image, 2, 2), pixel(image, 3, 2)].flat(),
      );
      cropped.setTo(new cv.Scalar(0, 0, 0, 0));
      expect(source.data).toEqual(new Uint8Array(image.data));
      expect(allocations).not.toContain(source);
      resources.dispose();
      expect(allocations.every((mat) => mat.isDeleted())).toBe(true);
      expect(source.isDeleted()).toBe(false);
      expect(source.data).toEqual(new Uint8Array(image.data));
    } finally {
      resources.dispose();
      source.delete();
    }
  });

  it("uses OpenCV nearest downsampling, linear interpolation and the original rounded scale dimensions", async () => {
    const image = fixture(4, 1);
    const nearest = await process(image, { ...resize, width: 2, height: 1 });
    expect(reds(nearest)).toEqual([10, 30]);
    expect(pixel(nearest, 1, 0)).toEqual(pixel(image, 2, 0));
    const linear = await process(image, { ...resize, width: 2, height: 1, interp: "bilinear" });
    expect(reds(linear)).toEqual([15, 35]);
    const scaled = await process(fixture(3, 2), { ...resize, mode: "scale", scale: 1.5 });
    expect([scaled.width, scaled.height]).toEqual([5, 3]);
  });

  it("centers letterbox output with opaque black padding and preserves sampled alpha", async () => {
    const image = fixture(2, 1);
    const result = await process(image, { ...resize, width: 5, height: 5, keepAspect: true });
    expect([result.width, result.height]).toEqual([5, 5]);
    expect(pixel(result, 2, 0)).toEqual([0, 0, 0, 255]);
    expect(pixel(result, 2, 4)).toEqual([0, 0, 0, 255]);
    expect(pixel(result, 0, 1)).toEqual(pixel(image, 0, 0));
    expect(pixel(result, 4, 3)).toEqual(pixel(image, 1, 0));
  });

  it("preserves crop/pad's distinct odd-offset convention and exact RGB/alpha fill", async () => {
    const image = fixture(6, 1);
    const cropped = await process(image, { ...reshape, mode: "crop", width: 3, height: 1 });
    const padded = await process(image, { ...reshape, mode: "pad", width: 3, height: 1 });
    expect(reds(cropped)).toEqual([20, 30, 40]);
    expect(reds(padded)).toEqual([30, 40, 50]);
    for (const mode of ["crop", "pad"] as const) {
      const expanded = await process(fixture(2, 1), { ...reshape, mode, width: 5, height: 4 });
      expect(pixel(expanded, 0, 0)).toEqual([7, 11, 17, 255]);
      expect(pixel(expanded, 1, 1)).toEqual(pixel(fixture(2, 1), 0, 0));
      expect(pixel(expanded, 2, 1)).toEqual(pixel(fixture(2, 1), 1, 0));
      expect(pixel(expanded, 3, 1)).toEqual([7, 11, 17, 255]);
    }
  });

  it("reinterprets a non-contiguous ROI in row-major RGBA order, without aliasing source storage", async () => {
    await withOpenCv((cv, resources) => {
      const image = fixture(4, 3);
      const parent = resources.own(cv.matFromImageData(image));
      const roi = resources.own(parent.roi(new cv.Rect(1, 0, 2, 3)));
      expect(roi.isContinuous()).toBe(false);
      const result = runOpenCvGeometry(cv, resources, roi, { ...reshape, mode: "reinterpret", width: 3, height: 2 });
      expect([result.cols, result.rows]).toEqual([3, 2]);
      expect(Array.from(result.data)).toEqual(
        [
          pixel(image, 1, 0),
          pixel(image, 2, 0),
          pixel(image, 1, 1),
          pixel(image, 2, 1),
          pixel(image, 1, 2),
          pixel(image, 2, 2),
        ].flat(),
      );
      result.setTo(new cv.Scalar(0, 0, 0, 0));
      expect(parent.data).toEqual(new Uint8Array(image.data));
      expect(() =>
        runOpenCvGeometry(cv, resources, roi, { ...reshape, mode: "reinterpret", width: 7, height: 1 }),
      ).toThrow("像素总数");
    });
  });

  it("does not read a parent Mat into padding around an input ROI", async () => {
    await withOpenCv((cv, resources) => {
      const parent = resources.own(new cv.Mat(5, 5, cv.CV_8UC4, new cv.Scalar(100, 110, 120, 130)));
      const source = resources.own(parent.roi(new cv.Rect(1, 1, 2, 2)));
      const result = runOpenCvGeometry(cv, resources, source, { ...reshape, width: 4, height: 4 });
      expect(Array.from(result.data.slice(0, 4))).toEqual([7, 11, 17, 255]);
      expect(Array.from(result.data.slice(20, 24))).toEqual([100, 110, 120, 130]);
    });
  });

  it("preserves all identity pixels and uses explicit transparent versus opaque warp borders", async () => {
    const image = fixture(4, 3);
    expect((await process(image, affine)).data).toEqual(image.data);
    const translated = await process(image, { ...affine, translateX: 1, interp: "nearest" });
    expect(pixel(translated, 0, 1)).toEqual([0, 0, 0, 0]);
    expect(pixel(translated, 2, 1)).toEqual(pixel(image, 1, 1));
    const opaque = await process(image, { ...affine, translateX: 1, interp: "nearest", opaqueBackground: true });
    expect(pixel(opaque, 0, 1)).toEqual([0, 0, 0, 255]);
    expect(pixel(opaque, 2, 1)).toEqual([...pixel(image, 1, 1).slice(0, 3), 255]);
    const fit = await process(fixture(2, 2), { ...affine, outputMode: "fit", rotationDeg: 45 });
    expect([fit.width, fit.height]).toEqual([3, 3]);
  });

  it("solves perspective transforms natively using unchanged corner coordinates", async () => {
    const image = fixture(4, 3);
    expect(
      (
        await process(image, {
          id: "perspective",
          type: "perspectiveWarp",
          enabled: true,
          points: quad(4, 3),
          outW: 4,
          outH: 3,
        })
      ).data,
    ).toEqual(image.data);
    const stripe = new ImageData(
      new Uint8ClampedArray(Array.from({ length: 3 }, () => [10, 50, 90, 130].flatMap((v) => [v, v, v, 255])).flat()),
      4,
      3,
    );
    const result = await process(stripe, {
      id: "perspective",
      type: "perspectiveWarp",
      enabled: true,
      points: [
        { x: 0.5, y: 0.5 },
        { x: 3.5, y: 0.5 },
        { x: 3.5, y: 2.5 },
        { x: 0.5, y: 2.5 },
      ],
      outW: 4,
      outH: 2,
    });
    expect(reds(result)).toEqual([30, 60, 90, 120, 30, 60, 90, 120]);
    await expect(
      process(image, {
        id: "bad",
        type: "perspectiveWarp",
        enabled: true,
        points: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 0 },
          { x: 0, y: 3 },
        ],
        outW: 4,
        outH: 3,
      }),
    ).rejects.toThrow("单应矩阵");
  });

  it("keeps nearest mask warps binary and fully opaque, including fractional transforms", async () => {
    const image = new ImageData(
      new Uint8ClampedArray(
        Array.from({ length: 16 }, (_, i) => {
          const value = i % 3 ? 255 : 0;
          return [value, value, value, 255];
        }).flat(),
      ),
      4,
      4,
    );
    const operations: OpenCvGeometryOp[] = [
      { ...affine, outW: 8, outH: 8, rotationDeg: 27, interp: "nearest", opaqueBackground: true },
      {
        id: "perspective",
        type: "perspectiveWarp",
        enabled: true,
        points: [
          { x: 0.2, y: 0.4 },
          { x: 3.8, y: 0.1 },
          { x: 4, y: 4 },
          { x: 0, y: 3.7 },
        ],
        outW: 9,
        outH: 7,
        interp: "nearest",
        opaqueBackground: true,
      },
    ];
    for (const op of operations) {
      const result = await process(image, op);
      expect(new Set(reds(result))).toEqual(new Set([0, 255]));
      expect(
        Array.from(result.data)
          .filter((_, i) => i % 4 === 3)
          .every((value) => value === 255),
      ).toBe(true);
    }
  });
});

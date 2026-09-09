import type { Mat } from "@techstark/opencv-js";
import { describe, expect, it, vi } from "vitest";
import type { BlurOp, CannyOp, FilterOp } from "../src/lib/cv-bench/ops";
import { runOpenCvFilter } from "../src/lib/visual/opencv-filters";
import { getOpenCv, OpenCvResources, withOpenCv } from "../src/lib/visual/opencv-runtime";

// Load the actual CommonJS WASM promise without Vitest SSR's unbound-then wrapper.
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

const filter: FilterOp = {
  id: "native-filter",
  type: "filter",
  enabled: true,
  kind: "gaussian",
  radius: 1,
  bilateralRadius: 2,
  sigmaColor: 40,
  sigmaSpace: 5,
  amount: 1,
  threshold: 0,
};

function row(pixels: number[][]): ImageData {
  return new ImageData(new Uint8ClampedArray(pixels.flat()), pixels.length, 1);
}

function channels(image: ImageData, channel: number): number[] {
  return Array.from(image.data).filter((_, index) => index % 4 === channel);
}

async function run(image: ImageData, op: BlurOp | FilterOp | CannyOp): Promise<ImageData> {
  return withOpenCv((cv, resources) => {
    const source = resources.own(cv.matFromImageData(image));
    const output = runOpenCvFilter(cv, resources, source, op);
    expect(output.type()).toBe(cv.CV_8UC4);
    expect([output.cols, output.rows]).toEqual([image.width, image.height]);
    expect(new Uint8ClampedArray(source.data)).toEqual(image.data);
    return new ImageData(new Uint8ClampedArray(output.data), output.cols, output.rows);
  });
}

describe("native OpenCV blur, filters and Canny (real WASM)", () => {
  it("uses radius 1 as a 3-pixel box kernel with replicated edges", async () => {
    const image = row([
      [0, 0, 0, 0],
      [90, 120, 150, 127],
      [180, 240, 255, 255],
    ]);
    const output = await run(image, { id: "box", type: "blur", enabled: true, radius: 1 });
    expect(Array.from(output.data)).toEqual([30, 40, 50, 0, 90, 120, 135, 127, 150, 200, 220, 255]);
    expect((await run(image, { ...filter, kind: "box" })).data).toEqual(output.data);
  });

  it("uses OpenCV's sigma-zero Gaussian kernel, keeping source alpha exact", async () => {
    const image = row([
      [0, 0, 0, 0],
      [100, 100, 100, 17],
      [200, 200, 200, 255],
    ]);
    const output = await run(image, filter);
    expect(channels(output, 0)).toEqual([25, 100, 175]);
    expect(channels(output, 3)).toEqual([0, 17, 255]);
  });

  it("runs native median filtering per color channel with replicated boundaries", async () => {
    const image = row([
      [0, 80, 250, 7],
      [200, 20, 0, 100],
      [100, 150, 100, 200],
    ]);
    const output = await run(image, { ...filter, kind: "median" });
    expect(Array.from(output.data)).toEqual([0, 80, 250, 7, 100, 80, 100, 100, 100, 150, 100, 200]);
  });

  it("runs bilateralFilter on RGB with the requested diameter and sigma values", async () => {
    const image = row([
      [12, 45, 88, 0],
      [24, 50, 76, 31],
      [210, 170, 220, 222],
      [220, 180, 220, 255],
    ]);
    const op = { ...filter, kind: "bilateral" as const, bilateralRadius: 1, sigmaColor: 60, sigmaSpace: 3 };
    const output = await run(image, op);
    const reference = await withOpenCv((cv, resources) => {
      const rgba = resources.own(cv.matFromImageData(image));
      const rgb = resources.own(new cv.Mat());
      const result = resources.own(new cv.Mat());
      cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
      cv.bilateralFilter(rgb, result, 3, 60, 3, cv.BORDER_REPLICATE);
      return Array.from(result.data);
    });
    expect(Array.from(output.data).filter((_, index) => index % 4 !== 3)).toEqual(reference);
    expect(channels(output, 3)).toEqual([0, 31, 222, 255]);
    expect(output.data).not.toEqual(image.data);
  });

  it("sharpens signed differences and thresholds each channel independently", async () => {
    const image = row([
      [60, 110, 140, 0],
      [100, 120, 140, 128],
      [60, 110, 140, 255],
    ]);
    const output = await run(image, { ...filter, kind: "unsharp", threshold: 10 });
    expect(Array.from(output.data)).toEqual([50, 110, 140, 0, 120, 120, 140, 128, 50, 110, 140, 255]);
    const inclusive = await run(image, { ...filter, kind: "unsharp", threshold: 20 });
    expect(channels(inclusive, 0)).toEqual([60, 120, 60]);
    const fractional = await run(image, { ...filter, kind: "unsharp", threshold: 20.1 });
    expect(fractional.data).toEqual(image.data);
  });

  it("saturates unsharp colors at both byte limits after signed arithmetic", async () => {
    const image = row([
      [0, 255, 100, 11],
      [255, 0, 100, 37],
      [0, 255, 100, 203],
    ]);
    const output = await run(image, { ...filter, kind: "unsharp", amount: 5 });
    expect(output.data).toEqual(image.data);
  });

  it.each(["box", "gaussian", "median", "unsharp"] as const)(
    "returns an independent unchanged image for zero-radius %s",
    async (kind) => {
      const image = row([[27, 81, 194, 9]]);
      const output = await run(image, { ...filter, kind, radius: 0 });
      expect(output.data).toEqual(image.data);
      expect(output.data.buffer).not.toBe(image.data.buffer);
    },
  );

  it.each([
    { ...filter, radius: 0 },
    { ...filter, kind: "unsharp" as const, amount: 0 },
    { ...filter, enabled: false },
    { id: "blur-zero", type: "blur" as const, enabled: true, radius: 0 },
  ])("copies the actual WASM storage for identity operation $id/$kind", async (op) => {
    await withOpenCv((cv, resources) => {
      const image = row([[27, 81, 194, 9]]);
      const source = resources.own(cv.matFromImageData(image));
      const output = runOpenCvFilter(cv, resources, source, op);
      output.data[0] = 255;
      expect(Array.from(source.data)).toEqual([27, 81, 194, 9]);
      source.data[1] = 0;
      expect(Array.from(output.data)).toEqual([255, 81, 194, 9]);
    });
  });

  it("runs Canny in source pixel coordinates and returns an opaque binary image", async () => {
    const width = 7;
    const image = new ImageData(
      new Uint8ClampedArray(
        Array.from({ length: width * 5 }, (_, index) => {
          const value = index % width >= 3 ? 255 : 0;
          return [value, value, value, index % 256];
        }).flat(),
      ),
      width,
      5,
    );
    const output = await run(image, { id: "canny", type: "canny", enabled: true, blurRadius: 0, t1: 20, t2: 50 });
    expect(channels(output, 0)).toEqual(
      Array.from({ length: width * 5 }, (_, index) => (index % width === 2 ? 255 : 0)),
    );
    expect(channels(output, 1)).toEqual(channels(output, 0));
    expect(channels(output, 2)).toEqual(channels(output, 0));
    expect(channels(output, 3).every((value) => value === 255)).toBe(true);
  });

  it("honors Canny L2gradient with a diagonal whose L1 and L2 norms cross the high threshold", async () => {
    const width = 16;
    const image = new ImageData(
      new Uint8ClampedArray(
        Array.from({ length: width * width }, (_, index) => {
          const value = (index % width) + Math.floor(index / width) < width ? 0 : 50;
          return [value, value, value, 0];
        }).flat(),
      ),
      width,
      width,
    );
    const op: CannyOp = { id: "canny", type: "canny", enabled: true, blurRadius: 0, t1: 180, t2: 240 };
    const l1 = await run(image, { ...op, l2gradient: false });
    const l2 = await run(image, { ...op, l2gradient: true });
    expect(channels(l1, 0).some((value) => value === 255)).toBe(true);
    expect(channels(l2, 0).every((value) => value === 0)).toBe(true);
  });

  it("uses native Gaussian preprocessing before Canny", async () => {
    const image = new ImageData(
      new Uint8ClampedArray(
        Array.from({ length: 9 * 9 }, (_, index) => {
          const value = index % 9 < 4 ? 20 : 140;
          return [value, value + 10, value + 20, index];
        }).flat(),
      ),
      9,
      9,
    );
    const output = await run(image, {
      id: "canny",
      type: "canny",
      enabled: true,
      blurRadius: 2,
      t1: 30,
      t2: 90,
      l2gradient: true,
    });
    const reference = await withOpenCv((cv, resources) => {
      const rgba = resources.own(cv.matFromImageData(image));
      const gray = resources.own(new cv.Mat());
      const blurred = resources.own(new cv.Mat());
      const edges = resources.own(new cv.Mat());
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0, 0, cv.BORDER_REPLICATE);
      cv.Canny(blurred, edges, 30, 90, 3, true);
      return Array.from(edges.data);
    });
    expect(channels(output, 0)).toEqual(reference);
    expect(reference.some((value) => value === 255)).toBe(true);
  });

  it("owns result and intermediates while leaving the input owned by its caller", async () => {
    const cv = await getOpenCv();
    const image = row([
      [10, 20, 30, 40],
      [100, 110, 120, 130],
      [200, 210, 220, 230],
    ]);
    const source = cv.matFromImageData(image);
    const resources = new OpenCvResources();
    const own = vi.spyOn(resources, "own");
    let result: Mat | undefined;
    try {
      result = runOpenCvFilter(cv, resources, source, { ...filter, kind: "unsharp", threshold: 4 });
      const allocations = own.mock.calls.map(([mat]) => mat);
      expect(allocations).not.toContain(source);
      expect(allocations).toContain(result);
      expect(allocations.length).toBeGreaterThan(5);
      resources.detach(result);
      resources.dispose();
      expect(new Uint8ClampedArray(source.data)).toEqual(image.data);
      expect(result.data.length).toBe(image.data.length);
      for (const allocation of allocations) {
        if (allocation !== result) {
          expect((allocation as unknown as { isDeleted(): boolean }).isDeleted()).toBe(true);
        }
      }
    } finally {
      resources.dispose();
      result?.delete();
      source.delete();
    }
  });
});

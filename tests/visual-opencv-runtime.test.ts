import { describe, expect, it, vi } from "vitest";
import { runOpenCvOp, type OpenCvOp } from "../src/lib/visual/opencv-operations";
import { getOpenCv, OpenCvResources, withOpenCv } from "../src/lib/visual/opencv-runtime";

// Vitest's SSR interop wraps a CommonJS Promise in a namespace with an unbound
// `then`. Load the real package using Node's native CommonJS loader for these
// numeric tests. Production browser/Worker loading is checked separately.
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

function image(width: number, values: number[][]): ImageData {
  return new ImageData(new Uint8ClampedArray(values.flatMap(([r, g, b, alpha = 255]) => [r, g, b, alpha])), width);
}

function mask(width: number, rows: number[][]): ImageData {
  return image(
    width,
    rows.flat().map((value) => [value, value, value]),
  );
}

function gray(result: ImageData): number[] {
  return Array.from(result.data).filter((_, index) => index % 4 === 0);
}

const morphology: OpenCvOp = {
  id: "morph",
  type: "morphology",
  enabled: true,
  morph: "erode",
  kernelSize: 3,
  shape: "rect",
  iterations: 1,
  binary: true,
  binaryThreshold: 127,
};

describe("local OpenCV runtime (real WASM)", () => {
  it("shares an initialized runtime and reports the pinned engine", async () => {
    expect(getOpenCv()).toBe(getOpenCv());
    const cv = await getOpenCv();
    expect(cv.getBuildInformation()).toContain("OpenCV 5.0.0");
    expect(typeof cv.Mat).toBe("function");
  });

  it("frees owned resources once, including exceptional paths", async () => {
    const deleted = vi.fn();
    const resources = new OpenCvResources();
    const resource = resources.own({ delete: deleted });
    resources.release(resource);
    resources.dispose();
    expect(deleted).toHaveBeenCalledTimes(1);
    await expect(
      withOpenCv((_cv, scope) => {
        scope.own({ delete: deleted });
        throw new Error("operation failed");
      }),
    ).rejects.toThrow("operation failed");
    expect(deleted).toHaveBeenCalledTimes(2);
  });

  it("deletes actual WASM Mat allocations when an operation throws", async () => {
    let allocation: { isDeleted(): boolean } | undefined;
    await expect(
      withOpenCv((cv, resources) => {
        const mat = resources.own(new cv.Mat(32, 32, cv.CV_8UC1));
        allocation = mat as unknown as { isDeleted(): boolean };
        throw new Error("stop after allocation");
      }),
    ).rejects.toThrow("stop after allocation");
    expect(allocation?.isDeleted()).toBe(true);
  });

  it("thresholds exact RGB hue values and handles wraparound across red", async () => {
    const source = image(4, [
      [255, 0, 0],
      [255, 0, 8],
      [0, 255, 0],
      [0, 0, 255],
    ]);
    const original = new Uint8ClampedArray(source.data);
    const output = await runOpenCvOp(source, {
      id: "hsv",
      type: "hsvInRange",
      enabled: true,
      range: { hmin: 170, hmax: 10, smin: 200, smax: 255, vmin: 200, vmax: 255 },
    });
    expect(gray(output)).toEqual([255, 255, 0, 0]);
    expect(source.data).toEqual(original);
    expect(output.width).toBe(4);
    expect(Array.from(output.data).filter((_, index) => index % 4 === 3)).toEqual([255, 255, 255, 255]);
  });

  it("uses zero padding at morphology image boundaries", async () => {
    const source = mask(3, [
      [255, 255, 255],
      [255, 255, 255],
      [255, 255, 255],
    ]);
    expect(gray(await runOpenCvOp(source, morphology))).toEqual([0, 0, 0, 0, 255, 0, 0, 0, 0]);
  });

  it("uses OpenCV ellipse rasterization instead of an approximate circle", async () => {
    const source = mask(5, [
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 0, 255, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
    ]);
    const result = await runOpenCvOp(source, { ...morphology, morph: "dilate", shape: "ellipse", kernelSize: 5 });
    expect(gray(result)).toEqual([
      0, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 0,
    ]);
  });

  it("groups iterations as erode twice then dilate twice for opening", async () => {
    const rows = Array.from({ length: 7 }, (_, y) =>
      Array.from({ length: 7 }, (_, x) => (x >= 2 && x <= 4 && y >= 2 && y <= 4 ? 255 : 0)),
    );
    const result = await runOpenCvOp(mask(7, rows), {
      id: "open",
      type: "morphOpen",
      enabled: true,
      kernel: 3,
      iterations: 2,
    });
    expect(gray(result).every((value) => value === 0)).toBe(true);
  });

  it("keeps grayscale output for binary:false and uses strict binary threshold", async () => {
    const colors = image(3, [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ]);
    expect(gray(await runOpenCvOp(colors, { ...morphology, kernelSize: 1, binary: false }))).toEqual([76, 150, 29]);
    const levels = mask(2, [[127, 128]]);
    expect(gray(await runOpenCvOp(levels, { ...morphology, kernelSize: 1 }))).toEqual([0, 255]);
  });

  it("rejects invalid parameters before processing and can process again after errors", async () => {
    const source = mask(1, [[255]]);
    await expect(runOpenCvOp(source, { ...morphology, kernelSize: 2 })).rejects.toThrow("奇数");
    expect(gray(await runOpenCvOp(source, { ...morphology, kernelSize: 1 }))).toEqual([255]);
  });
});

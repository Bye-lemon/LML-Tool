import { describe, expect, it, vi } from "vitest";
import type { ThresholdOp } from "../src/lib/cv-bench/ops";
import { runOpenCvTonal } from "../src/lib/visual/opencv-tonal";
import { getOpenCv, OpenCvResources } from "../src/lib/visual/opencv-runtime";

// Use the actual package/WASM through Node's CommonJS loader. This only avoids
// Vitest SSR's unbound Promise interop; no OpenCV algorithms are mocked.
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

type TonalOp = Parameters<typeof runOpenCvTonal>[3];
const base = { id: "tonal", enabled: true };
const threshold: ThresholdOp = {
  ...base,
  type: "threshold",
  mode: "global",
  thresh: 127,
  blockSize: 3,
  C: 2,
  invert: false,
};

function image(width: number, values: number[][]): ImageData {
  return new ImageData(new Uint8ClampedArray(values.flatMap(([r, g, b, alpha = 255]) => [r, g, b, alpha])), width);
}

function grayImage(width: number, values: number[], alpha = 255): ImageData {
  return image(
    width,
    values.map((value) => [value, value, value, alpha]),
  );
}

function channel(image: ImageData, index: number): number[] {
  return Array.from(image.data).filter((_, offset) => offset % 4 === index);
}

function colors(image: ImageData): number[] {
  return Array.from(image.data).filter((_, offset) => offset % 4 !== 3);
}

async function run(input: ImageData, op: TonalOp): Promise<ImageData> {
  const cv = await getOpenCv();
  const source = cv.matFromImageData(input);
  const resources = new OpenCvResources();
  try {
    const output = runOpenCvTonal(cv, resources, source, op);
    expect(output).not.toBe(source);
    expect(output.type()).toBe(cv.CV_8UC4);
    expect([output.cols, output.rows]).toEqual([input.width, input.height]);
    expect(Array.from(source.data)).toEqual(Array.from(input.data));
    const detached = new ImageData(new Uint8ClampedArray(output.data), output.cols, output.rows);
    resources.dispose();
    expect(output.isDeleted()).toBe(true);
    expect(source.isDeleted()).toBe(false);
    return detached;
  } finally {
    resources.dispose();
    source.delete();
  }
}

describe("OpenCV tonal operations (real WASM, numeric goldens)", () => {
  it("converts RGB primaries using OpenCV gray coefficients while preserving every alpha", async () => {
    const input = image(3, [
      [255, 0, 0, 0],
      [0, 255, 0, 71],
      [0, 0, 255, 255],
    ]);
    const output = await run(input, { ...base, type: "grayscale" });
    expect(colors(output)).toEqual([76, 76, 76, 150, 150, 150, 29, 29, 29]);
    expect(channel(output, 3)).toEqual([0, 71, 255]);
  });

  it("equalizes Lab L rather than scaling RGB by a luminance ratio", async () => {
    const input = image(4, [
      [40, 10, 10, 0],
      [80, 20, 20, 71],
      [120, 30, 30, 128],
      [160, 40, 40, 255],
    ]);
    const output = await run(input, { ...base, type: "equalize" });
    // Pinned OpenCV 5.0 RGB -> Lab -> equalizeHist(L) -> RGB reference fixture.
    expect(colors(output)).toEqual([31, 0, 0, 124, 59, 55, 238, 133, 121, 255, 216, 199]);
    expect(channel(output, 3)).toEqual([0, 71, 128, 255]);
  });

  it("applies native CLAHE tile interpolation and clipping to Lab L, preserving chroma and alpha", async () => {
    const rgb = [
      [30, 10, 10],
      [50, 20, 20],
      [70, 30, 30],
      [90, 40, 40],
      [40, 10, 20],
      [60, 20, 30],
      [80, 30, 40],
      [100, 40, 50],
      [50, 10, 30],
      [70, 20, 40],
      [90, 30, 50],
      [110, 40, 60],
      [60, 10, 40],
      [80, 20, 50],
      [100, 30, 60],
      [120, 40, 70],
    ];
    const input = image(
      4,
      rgb.map((value, index) => [...value, index * 17]),
    );
    const output = await run(input, { ...base, type: "clahe", clipLimit: 2, tilesX: 2, tilesY: 2 });
    expect(colors(output)).toEqual([
      76, 54, 55, 217, 174, 172, 190, 139, 137, 232, 169, 165, 149, 108, 120, 255, 241, 250, 232, 169, 177, 255, 235,
      243, 120, 75, 94, 255, 202, 220, 221, 148, 166, 255, 196, 215, 159, 103, 132, 255, 234, 255, 244, 162, 190, 255,
      228, 255,
    ]);
    expect(channel(output, 3)).toEqual(channel(input, 3));
  });

  it.each([
    [1, [0, 64, 128, 255, 32, 8]],
    [2, [0, 128, 181, 255, 90, 45]],
    [0.5, [0, 16, 64, 255, 4, 0]],
  ] as const)("applies the 1/gamma LUT for gamma=%s without gamma-correcting alpha", async (gamma, expected) => {
    const input = image(2, [
      [0, 64, 128, 33],
      [255, 32, 8, 191],
    ]);
    const output = await run(input, { ...base, type: "gamma", gamma });
    expect(colors(output)).toEqual(expected);
    expect(channel(output, 3)).toEqual([33, 191]);
  });

  it.each([false, true])("uses strict threshold comparison and opaque output (invert=%s)", async (invert) => {
    const output = await run(grayImage(3, [126, 127, 128], 0), { ...threshold, invert });
    expect(channel(output, 0)).toEqual(invert ? [255, 255, 0] : [0, 0, 255]);
    expect(channel(output, 3)).toEqual([255, 255, 255]);
  });

  it("uses native Otsu selection independently of the manual threshold and respects inversion", async () => {
    const input = grayImage(6, [0, 10, 11, 200, 201, 255]);
    const normal = await run(input, { ...threshold, mode: "otsu", thresh: 254 });
    const inverted = await run(input, { ...threshold, mode: "otsu", thresh: 0, invert: true });
    expect(channel(normal, 0)).toEqual([0, 0, 0, 255, 255, 255]);
    expect(channel(inverted, 0)).toEqual([255, 255, 255, 0, 0, 0]);
  });

  it.each([
    ["adaptive-mean", [0, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255]],
    [
      "adaptive-gaussian",
      [0, 0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255],
    ],
  ] as const)("uses the native %s neighborhood, including image boundaries", async (mode, expected) => {
    const input = grayImage(
      5,
      [10, 15, 20, 25, 30, 30, 80, 80, 80, 50, 55, 80, 240, 80, 70, 80, 80, 80, 80, 95, 100, 105, 110, 115, 120],
    );
    expect(channel(await run(input, { ...threshold, mode }), 0)).toEqual(expected);
  });

  it("normalizes exact Euclidean distance including sqrt(5), with any nonzero gray as foreground", async () => {
    // Background only at (0,0). Low gray=1 is foreground, even with alpha=0.
    // Max distance sqrt(8); distances sqrt(5) map to 202, unlike chamfer's 218.
    const output = await run(grayImage(3, [0, 1, 1, 1, 1, 1, 1, 1, 1], 0), { ...base, type: "distanceTransform" });
    expect(channel(output, 0)).toEqual([0, 90, 180, 90, 127, 202, 180, 202, 255]);
    expect(channel(output, 3)).toEqual(Array(9).fill(255));
  });

  it.each([0, 255])("handles a constant mask (%s) without inventing an outside background", async (level) => {
    const output = await run(grayImage(3, Array(9).fill(level)), { ...base, type: "distanceTransform" });
    expect(channel(output, 0)).toEqual(Array(9).fill(0));
  });
});

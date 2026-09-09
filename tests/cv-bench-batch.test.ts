import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import { createDefaultPipeline, resultExportFilename, runPipelineOnAll, type CvPipeline } from "../src/lib/cv-bench";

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

describe("resultExportFilename", () => {
  it("strips extension and prefixes result_", async () => {
    expect(resultExportFilename("photo.jpg")).toBe("result_photo.png");
    expect(resultExportFilename("a.b.png")).toBe("result_a.b.png");
    expect(resultExportFilename("noext")).toBe("result_noext.png");
  });
});

describe("runPipelineOnAll", () => {
  it("returns empty for empty input", async () => {
    expect(await runPipelineOnAll([], createDefaultPipeline())).toEqual([]);
  });

  it("runs pipeline on every image with result_<label>.png names", async () => {
    const pipeline: CvPipeline = {
      version: 1,
      ops: [{ id: "g1", type: "grayscale", enabled: true }],
    };
    const images = [
      { label: "red.png", imageData: solidImage(4, 4, 200, 10, 10) },
      { label: "blue.jpg", imageData: solidImage(4, 4, 10, 10, 200) },
    ];
    const results = await runPipelineOnAll(images, pipeline);
    expect(results).toHaveLength(2);
    expect(results[0]?.filename).toBe("result_red.png");
    expect(results[1]?.filename).toBe("result_blue.png");
    expect(results[0]?.label).toBe("red.png");
    // grayscale: R=G=B
    expect(results[0]?.imageData.data[0]).toBe(results[0]?.imageData.data[1]);
    expect(results[1]?.imageData.data[0]).toBe(results[1]?.imageData.data[1]);
  });

  it("preserves image count when ops are disabled", async () => {
    const pipeline: CvPipeline = {
      version: 1,
      ops: [{ id: "g1", type: "grayscale", enabled: false }],
    };
    const img = solidImage(2, 2, 1, 2, 3);
    const [out] = await runPipelineOnAll([{ label: "x.bmp", imageData: img }], pipeline);
    expect(out?.filename).toBe("result_x.png");
    expect(out?.imageData.data[0]).toBe(1);
    expect(out?.imageData.data[1]).toBe(2);
    expect(out?.imageData.data[2]).toBe(3);
  });
});

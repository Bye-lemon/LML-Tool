import { describe, expect, it, vi } from "vitest";
import { executeVisualPipeline } from "@/lib/visual/processing-kernel";
import { getOpenCv } from "@/lib/visual/opencv-runtime";
import type { CvPipeline } from "@/lib/cv-bench/ops";

vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});

describe("native OpenCV pipeline ownership", () => {
  const recipe: CvPipeline = {
    version: 1,
    ops: [
      { id: "gray", type: "grayscale", enabled: true },
      { id: "skip", type: "blur", radius: 3, enabled: false },
      { id: "gamma", type: "gamma", gamma: 1, enabled: true },
      { id: "roi", type: "crop", x: 1, y: 0, width: 2, height: 2, enabled: true },
    ],
  };

  it("imports pixels once for a multi-step pipeline and exports independent packed RGBA", async () => {
    const cv = await getOpenCv();
    const imported = vi.spyOn(cv, "matFromImageData");
    const source = new ImageData(
      new Uint8ClampedArray([
        255, 0, 0, 10, 0, 255, 0, 20, 0, 0, 255, 30, 0, 0, 0, 40, 128, 128, 128, 50, 255, 255, 255, 60,
      ]),
      3,
      2,
    );
    const original = source.data.slice();
    try {
      const result = await executeVisualPipeline(source, recipe, { previewMaxSide: 1 });
      expect(imported).toHaveBeenCalledTimes(1);
      expect(result.image.width).toBe(2);
      expect(result.image.height).toBe(2);
      expect([...result.image.data]).toEqual([150, 150, 150, 20, 29, 29, 29, 30, 128, 128, 128, 50, 255, 255, 255, 60]);
      expect(result.preview.width).toBe(1);
      expect(result.steps.map((step) => step.backend)).toEqual(["opencv", "opencv", "opencv", "opencv"]);
      expect(result.steps[1].status).toBe("skipped");
      result.image.data.fill(0);
      expect(source.data).toEqual(original);
    } finally {
      imported.mockRestore();
    }
  });

  it("does not enter the runtime or modify the source after cancellation", async () => {
    const cv = await getOpenCv();
    const imported = vi.spyOn(cv, "matFromImageData");
    const controller = new AbortController();
    controller.abort();
    try {
      await expect(
        executeVisualPipeline(new ImageData(3, 2), recipe, { signal: controller.signal }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(imported).not.toHaveBeenCalled();
    } finally {
      imported.mockRestore();
    }
  });
});

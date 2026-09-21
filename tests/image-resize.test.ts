import { runOpenCvOp } from "@/lib/visual/opencv-operations";
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import { describe, expect, it, vi } from "vitest";
import { defaultImageResizeParams, resolveResizeOutputSize, validateImageResizeParams } from "@/lib/image-resize";

function solid(w: number, h: number, r = 10, g = 20, b = 30): ImageData {
  const img = new ImageData(w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = 255;
  }
  return img;
}

describe("image-resize", () => {
  it("validates defaults", async () => {
    expect(validateImageResizeParams(defaultImageResizeParams())).toBeNull();
  });

  it("scales by factor", async () => {
    const src = solid(100, 50);
    const out = await runOpenCvOp(src, {
      id: "resize",
      type: "resize",
      enabled: true,
      mode: "scale",
      width: 1,
      height: 1,
      scale: 0.5,
      interp: "nearest",
      keepAspect: false,
    });
    expect(out.width).toBe(50);
    expect(out.height).toBe(25);
  });

  it("letterboxes when keepAspect", async () => {
    const size = resolveResizeOutputSize(200, 100, {
      mode: "absolute",
      width: 100,
      height: 100,
      scale: 1,
      interp: "bilinear",
      keepAspect: true,
    });
    expect(size.outW).toBe(100);
    expect(size.outH).toBe(100);
    expect(size.drawW).toBe(100);
    expect(size.drawH).toBe(50);
    expect(size.offsetY).toBe(25);
  });
});

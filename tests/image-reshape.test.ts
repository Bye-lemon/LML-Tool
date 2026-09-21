import { runOpenCvOp } from "@/lib/visual/opencv-operations";
vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import { describe, expect, it, vi } from "vitest";
import { defaultImageReshapeParams, validateImageReshapeParams } from "@/lib/image-reshape";

function numbered(w: number, h: number): ImageData {
  const img = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      img.data[i] = x % 256;
      img.data[i + 1] = y % 256;
      img.data[i + 2] = 0;
      img.data[i + 3] = 255;
    }
  }
  return img;
}

describe("image-reshape", () => {
  it("validates pad defaults", async () => {
    expect(validateImageReshapeParams(defaultImageReshapeParams())).toBeNull();
  });

  it("reinterprets buffer when pixel count matches", async () => {
    const src = numbered(4, 2);
    const out = await runOpenCvOp(src, {
      id: "reshape",
      type: "reshape",
      enabled: true,
      mode: "reinterpret",
      width: 2,
      height: 4,
      fillR: 0,
      fillG: 0,
      fillB: 0,
    });
    expect(out.width).toBe(2);
    expect(out.height).toBe(4);
    expect(out.data[0]).toBe(src.data[0]);
  });

  it("center-crops", async () => {
    const src = numbered(10, 10);
    const out = await runOpenCvOp(src, {
      id: "reshape",
      type: "reshape",
      enabled: true,
      mode: "crop",
      width: 4,
      height: 4,
      fillR: 0,
      fillG: 0,
      fillB: 0,
    });
    expect(out.width).toBe(4);
    expect(out.height).toBe(4);
    // center crop starts at (3,3)
    expect(out.data[0]).toBe(3);
    expect(out.data[1]).toBe(3);
  });

  it("pads with fill color", async () => {
    const src = numbered(2, 2);
    const out = await runOpenCvOp(src, {
      id: "reshape",
      type: "reshape",
      enabled: true,
      mode: "pad",
      width: 4,
      height: 4,
      fillR: 9,
      fillG: 8,
      fillB: 7,
    });
    expect(out.data[0]).toBe(9);
    // source centered at (1,1)
    const i = (1 * 4 + 1) * 4;
    expect(out.data[i]).toBe(0);
    expect(out.data[i + 1]).toBe(0);
  });
});

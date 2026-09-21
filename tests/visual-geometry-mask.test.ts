import { runOpenCvOp } from "@/lib/visual/opencv-operations";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import {
  defaultAffineWarpParams,
  parseAffineWarpJson,
  runAffineWarp,
  serializeAffineWarpParams,
  warpAffine,
} from "@/lib/affine-warp";
import {
  defaultInsetQuad,
  parsePerspectiveWarpJson,
  runPerspectiveWarp,
  serializePerspectiveWarpParams,
  warpPerspective,
} from "@/lib/perspective-warp";
import { defaultImageResizeParams } from "@/lib/image-resize";
import { defaultImageReshapeParams } from "@/lib/image-reshape";
import { runPipeline, type CvPipeline } from "@/lib/cv-bench/ops";
import { validatePipeline } from "@/lib/cv-bench/schema";
import { buildCvBenchOpenCvScript } from "@/lib/cv-bench/opencv-script";
import { buildAffineWarpOpenCvScript } from "@/lib/affine-warp/opencv-script";
import { buildPerspectiveWarpOpenCvScript } from "@/lib/perspective-warp/opencv-script";

const sampling = { interp: "nearest" as const, opaqueBackground: true };

function mask() {
  const image = new ImageData(4, 4);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const value = (x + y) % 2 ? 255 : 0;
      image.data.set([value, value, value, 255], (y * 4 + x) * 4);
    }
  return image;
}

function expectMask(image: ImageData) {
  const values = new Set<number>();
  for (let i = 0; i < image.data.length; i += 4) {
    const value = image.data[i]!;
    values.add(value);
    expect([0, 255]).toContain(value);
    expect(Array.from(image.data.slice(i, i + 4))).toEqual([value, value, value, 255]);
  }
  expect(values).toEqual(new Set([0, 255]));
}

describe("binary mask geometry", () => {
  it("keeps only opaque black/white pixels through fractional resize, padding and warps", async () => {
    const image = mask();
    expectMask(
      await runOpenCvOp(image, {
        id: "resize",
        type: "resize",
        enabled: true,
        ...defaultImageResizeParams(),
        width: 9,
        height: 7,
        keepAspect: true,
        interp: "nearest",
      }),
    );
    expectMask(
      await runOpenCvOp(image, {
        id: "reshape",
        type: "reshape",
        enabled: true,
        ...defaultImageReshapeParams(),
        mode: "pad",
        width: 7,
        height: 9,
        fillR: 0,
        fillG: 0,
        fillB: 0,
      }),
    );
    expectMask(runAffineWarp(image, { ...defaultAffineWarpParams(), rotationDeg: 27, scale: 1.5, ...sampling }).image);
    expectMask(runPerspectiveWarp(image, { points: defaultInsetQuad(4, 4, 0.08), outW: 9, outH: 7, ...sampling }));
  });

  it("preserves the last row/column under nearest identity and writes opaque black outside", async () => {
    const image = mask();
    expect(warpAffine(image, [1, 0, 0, 0, 1, 0], 4, 4, sampling).data).toEqual(image.data);
    expect(warpPerspective(image, [1, 0, 0, 0, 1, 0, 0, 0, 1], 4, 4, sampling).data).toEqual(image.data);
    const affine = warpAffine(image, [1, 0, 2, 0, 1, 0], 7, 4, sampling);
    const perspective = warpPerspective(image, [1, 0, 2, 0, 1, 0, 0, 0, 1], 7, 4, sampling);
    for (const output of [affine, perspective]) {
      expectMask(output);
      expect(Array.from(output.data.slice(0, 4))).toEqual([0, 0, 0, 255]);
    }
  });

  it("retains old bilinear and transparent-border defaults when options are omitted", async () => {
    const image = mask();
    const oldAffine = warpAffine(image, [1, 0, 0.25, 0, 1, 0.25], 4, 4);
    const oldPerspective = warpPerspective(image, [1, 0, 0.25, 0, 1, 0.25, 0, 0, 1], 4, 4);
    for (const output of [oldAffine, oldPerspective]) {
      expect(output.data[3]).toBe(0);
      expect(output.data[(1 * 4 + 1) * 4]).toBeGreaterThan(0);
      expect(output.data[(1 * 4 + 1) * 4]).toBeLessThan(255);
    }
  });

  it("round-trips new parameters while accepting old JSON without adding new defaults", async () => {
    const affine = defaultAffineWarpParams();
    const perspective = { points: defaultInsetQuad(4, 4), outW: 7, outH: 7 };
    expect(parseAffineWarpJson(JSON.parse(serializeAffineWarpParams(affine)))).toEqual(affine);
    expect(parsePerspectiveWarpJson(JSON.parse(serializePerspectiveWarpParams(perspective)))).toEqual(perspective);
    expect(parseAffineWarpJson(JSON.parse(serializeAffineWarpParams({ ...affine, ...sampling })))).toEqual({
      ...affine,
      ...sampling,
    });
    expect(
      parsePerspectiveWarpJson(JSON.parse(serializePerspectiveWarpParams({ ...perspective, ...sampling }))),
    ).toEqual({ ...perspective, ...sampling });
    expect(parseAffineWarpJson({ ...affine, interp: "cubic" })).toBeNull();
    expect(parsePerspectiveWarpJson({ ...perspective, opaqueBackground: "true" })).toBeNull();
  });

  it("validates and forwards sampling through strict pipeline JSON, including old operations", async () => {
    const pipeline: CvPipeline = {
      version: 1,
      ops: [
        {
          id: "a",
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
          outH: 4,
        },
        { id: "p", type: "perspectiveWarp", enabled: true, points: defaultInsetQuad(4, 4, 0), outW: 4, outH: 4 },
      ],
    };
    expect(validatePipeline(JSON.parse(JSON.stringify(pipeline)))).toEqual(pipeline);
    const maskPipeline: CvPipeline = { ...pipeline, ops: pipeline.ops.map((op) => ({ ...op, ...sampling })) };
    expect((await runPipeline(mask(), maskPipeline)).data).toEqual(mask().data);
    expect(() => validatePipeline({ ...pipeline, ops: [{ ...pipeline.ops[0], interp: "cubic" }] })).toThrow();
  });

  it("exports nearest sampling and opaque padding consistently for standalone and pipeline scripts", async () => {
    const affine = { ...defaultAffineWarpParams(), ...sampling };
    const perspective = { points: defaultInsetQuad(4, 4, 0.08), outW: 9, outH: 7, ...sampling };
    for (const script of [
      buildAffineWarpOpenCvScript(affine),
      buildPerspectiveWarpOpenCvScript(perspective.points, 9, 7, perspective),
    ]) {
      expect(script).toContain("flags=cv2.INTER_NEAREST");
      expect(script).toContain("borderValue=(0, 0, 0, 255)");
      expect(script).toContain("warped[:, :, 3] = 255");
    }
    const pipeline: CvPipeline = {
      version: 1,
      ops: [{ id: "p", type: "perspectiveWarp", enabled: true, ...perspective }],
    };
    const script = buildCvBenchOpenCvScript(pipeline);
    expect(script).toContain("flags=cv2.INTER_NEAREST");
    expect(script).toContain("img[:, :, 3] = 255");
    expect(script).toContain("[[0, 0], [9, 0], [9, 7], [0, 7]]");
    expect(script).toContain("0.32");
  });
});

import { makeEnvelope, serializeEnvelope, type VisualExportEnvelope } from "@/lib/visual/export-schema";
import { validateGeometrySampling, type GeometrySampling } from "@/lib/visual/geometry-sampling";
import { z } from "zod";

export type AffineOutputMode = "fit" | "fixed";

/**
 * Affine warp controls (src → dst).
 * - rotationDeg: counterclockwise degrees around image center
 * - scale: uniform scale (1 = identity)
 * - translateX/Y: pixels after rotation/scale (in output space before fit shift)
 * - flipH/V: mirror about center
 * - shearX: optional horizontal shear factor (x' += shearX * y), default 0
 * - outputMode: "fit" expands canvas to the transformed AABB; "fixed" uses outW×outH (default: source size)
 */
export interface AffineWarpParams extends GeometrySampling {
  rotationDeg: number;
  scale: number;
  translateX: number;
  translateY: number;
  flipH: boolean;
  flipV: boolean;
  shearX?: number;
  outputMode?: AffineOutputMode;
  outW?: number;
  outH?: number;
}

export const AFFINE_WARP_TOOL_ID = "affine-warp";
export const AFFINE_WARP_VERSION = 1;

export const AFFINE_PARAM_LIMITS = {
  rotationDeg: { min: -180, max: 180 },
  scale: { min: 0.05, max: 8 },
  translateX: { min: -4096, max: 4096 },
  translateY: { min: -4096, max: 4096 },
  shearX: { min: -2, max: 2 },
  outSize: { min: 1, max: 8192 },
} as const;

export function defaultAffineWarpParams(): AffineWarpParams {
  return {
    rotationDeg: 0,
    scale: 1,
    translateX: 0,
    translateY: 0,
    flipH: false,
    flipV: false,
    shearX: 0,
    outputMode: "fit",
  };
}

export function validateAffineWarpParams(params: AffineWarpParams): string | null {
  if (!params || typeof params !== "object") return "参数无效";
  const L = AFFINE_PARAM_LIMITS;
  const { rotationDeg, scale, translateX, translateY } = params;
  if (!Number.isFinite(rotationDeg)) return "旋转角度无效";
  if (rotationDeg < L.rotationDeg.min || rotationDeg > L.rotationDeg.max) {
    return `旋转须在 [${L.rotationDeg.min}, ${L.rotationDeg.max}]°`;
  }
  if (!Number.isFinite(scale) || scale < L.scale.min || scale > L.scale.max) {
    return `缩放须在 [${L.scale.min}, ${L.scale.max}]`;
  }
  if (!Number.isFinite(translateX) || translateX < L.translateX.min || translateX > L.translateX.max) {
    return "translateX 超出范围";
  }
  if (!Number.isFinite(translateY) || translateY < L.translateY.min || translateY > L.translateY.max) {
    return "translateY 超出范围";
  }
  if (typeof params.flipH !== "boolean" || typeof params.flipV !== "boolean") {
    return "flipH/flipV 须为布尔值";
  }
  const shearX = params.shearX ?? 0;
  if (!Number.isFinite(shearX) || shearX < L.shearX.min || shearX > L.shearX.max) {
    return `shearX 须在 [${L.shearX.min}, ${L.shearX.max}]`;
  }
  const mode = params.outputMode ?? "fit";
  if (mode !== "fit" && mode !== "fixed") return "outputMode 须为 fit 或 fixed";
  if (mode === "fixed") {
    const outW = params.outW;
    const outH = params.outH;
    if (outW != null) {
      if (!Number.isFinite(outW) || outW < L.outSize.min || outW > L.outSize.max) {
        return "输出宽度无效";
      }
    }
    if (outH != null) {
      if (!Number.isFinite(outH) || outH < L.outSize.min || outH > L.outSize.max) {
        return "输出高度无效";
      }
    }
  }
  return validateGeometrySampling(params);
}

const affineImportSchema = z.object({
  rotationDeg: z.number(),
  scale: z.number(),
  translateX: z.number(),
  translateY: z.number(),
  flipH: z.boolean(),
  flipV: z.boolean(),
  shearX: z.number().optional(),
  outputMode: z.enum(["fit", "fixed"]).optional(),
  outW: z.number().optional(),
  outH: z.number().optional(),
  interp: z.enum(["nearest", "bilinear"]).optional(),
  opaqueBackground: z.boolean().optional(),
});

/** Accept bare params or `{ toolId, version, params }` envelope. */
export function parseAffineWarpJson(raw: unknown): AffineWarpParams | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const body = root.params && typeof root.params === "object" ? root.params : root;
  const parsed = affineImportSchema.safeParse(body);
  return parsed.success && !validateAffineWarpParams(parsed.data) ? parsed.data : null;
}

export type AffineWarpEnvelope = VisualExportEnvelope & {
  toolId: typeof AFFINE_WARP_TOOL_ID;
  version: typeof AFFINE_WARP_VERSION;
  params: AffineWarpParams;
};

/** Build `{ toolId, version, params }` via shared `makeEnvelope`. */
export function toAffineWarpEnvelope(params: AffineWarpParams): AffineWarpEnvelope {
  return makeEnvelope(AFFINE_WARP_TOOL_ID, params, AFFINE_WARP_VERSION) as AffineWarpEnvelope;
}

export function serializeAffineWarpParams(params: AffineWarpParams): string {
  return serializeEnvelope(toAffineWarpEnvelope(params));
}

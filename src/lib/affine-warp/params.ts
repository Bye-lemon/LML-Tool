import { makeEnvelope, serializeEnvelope, type VisualExportEnvelope } from "@/lib/visual/export-schema";
import { validateGeometrySampling, type GeometrySampling } from "@/lib/visual/geometry-sampling";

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

function asBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  return null;
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
}

/** Accept bare params or `{ toolId, version, params }` envelope. */
export function parseAffineWarpJson(raw: unknown): AffineWarpParams | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const body = root.params && typeof root.params === "object" ? (root.params as Record<string, unknown>) : root;

  const rotationDeg = asFiniteNumber(body.rotationDeg);
  const scale = asFiniteNumber(body.scale);
  const translateX = asFiniteNumber(body.translateX);
  const translateY = asFiniteNumber(body.translateY);
  const flipH = asBool(body.flipH);
  const flipV = asBool(body.flipV);
  if (
    rotationDeg == null ||
    scale == null ||
    translateX == null ||
    translateY == null ||
    flipH == null ||
    flipV == null
  ) {
    return null;
  }

  const params: AffineWarpParams = {
    rotationDeg,
    scale,
    translateX,
    translateY,
    flipH,
    flipV,
  };

  if (body.shearX !== undefined) {
    const shearX = asFiniteNumber(body.shearX);
    if (shearX == null) return null;
    params.shearX = shearX;
  }

  if (body.outputMode !== undefined) {
    if (body.outputMode !== "fit" && body.outputMode !== "fixed") return null;
    params.outputMode = body.outputMode;
  }

  if (body.outW !== undefined) {
    const outW = asFiniteNumber(body.outW);
    if (outW == null) return null;
    params.outW = outW;
  }
  if (body.outH !== undefined) {
    const outH = asFiniteNumber(body.outH);
    if (outH == null) return null;
    params.outH = outH;
  }
  if (body.interp !== undefined) {
    if (body.interp !== "nearest" && body.interp !== "bilinear") return null;
    params.interp = body.interp;
  }
  if (body.opaqueBackground !== undefined) {
    if (typeof body.opaqueBackground !== "boolean") return null;
    params.opaqueBackground = body.opaqueBackground;
  }

  return validateAffineWarpParams(params) ? null : params;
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

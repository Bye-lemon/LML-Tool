/**
 * Readable Python OpenCV (cv2) snippet generators for visual toolbox exports.
 * Param shapes mirror hsv-threshold / edge-canny / planned morph & affine tools.
 */

import type { CannyParams } from "@/lib/edge-canny";
import type { HsvRange } from "@/lib/hsv-threshold";

export type MorphOpKind = "erode" | "dilate" | "open" | "close";

export interface MorphologySnippetParams {
  op: MorphOpKind;
  /** Kernel size (odd preferred); matches cv-bench MorphOp.kernel. */
  kernel: number;
  iterations?: number;
  shape?: "rect" | "ellipse" | "cross";
}

/** Affine controls aligned with planned affine-warp tool (R2). */
export interface AffineSnippetParams {
  angleDeg?: number;
  scale?: number;
  tx?: number;
  ty?: number;
  flipH?: boolean;
  flipV?: boolean;
  shearX?: number;
  shearY?: number;
  /** Optional explicit 2×3 matrix; when set, overrides composed transform. */
  matrix?: [[number, number, number], [number, number, number]];
  outW?: number;
  outH?: number;
}

function num(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n);
}

function morphShapeConst(shape: MorphologySnippetParams["shape"] = "rect"): string {
  switch (shape) {
    case "ellipse":
      return "cv2.MORPH_ELLIPSE";
    case "cross":
      return "cv2.MORPH_CROSS";
    default:
      return "cv2.MORPH_RECT";
  }
}

function morphOpConst(op: MorphOpKind): string {
  switch (op) {
    case "erode":
      return "cv2.MORPH_ERODE";
    case "dilate":
      return "cv2.MORPH_DILATE";
    case "open":
      return "cv2.MORPH_OPEN";
    case "close":
      return "cv2.MORPH_CLOSE";
  }
}

/** HSV inRange mask — OpenCV H 0–180, S/V 0–255 (`HsvRange`). */
export function snippetHsvThreshold(range: HsvRange, imagePath = "input.png"): string {
  return `# HSV threshold (cv2.inRange) — OpenCV HSV: H 0–180, S/V 0–255
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
lower = np.array([${num(range.hmin)}, ${num(range.smin)}, ${num(range.vmin)}], dtype=np.uint8)
upper = np.array([${num(range.hmax)}, ${num(range.smax)}, ${num(range.vmax)}], dtype=np.uint8)
mask = cv2.inRange(hsv, lower, upper)
cv2.imwrite("mask.png", mask)
`;
}

/** Canny edges with optional Gaussian blur (`CannyParams`). */
export function snippetEdgeCanny(params: CannyParams, imagePath = "input.png"): string {
  const k = Math.max(0, Math.floor(params.blurRadius));
  const ksize = k === 0 ? 0 : k % 2 === 1 ? k : k + 1;
  const l2 = params.l2gradient === true;
  const blurBlock = ksize > 0 ? `gray = cv2.GaussianBlur(gray, (${ksize}, ${ksize}), 0)\n` : "";
  return `# Edge Canny
import cv2

img = cv2.imread(${JSON.stringify(imagePath)})
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
${blurBlock}edges = cv2.Canny(gray, ${num(params.t1)}, ${num(params.t2)}, L2gradient=${l2 ? "True" : "False"})
cv2.imwrite("edges.png", edges)
`;
}

/** Morphology: erode / dilate / open / close via erode+dilate or morphEx. */
export function snippetMorphology(params: MorphologySnippetParams, imagePath = "input.png"): string {
  const k = Math.max(1, Math.floor(params.kernel));
  const iters = Math.max(1, Math.floor(params.iterations ?? 1));
  const shape = morphShapeConst(params.shape);
  const op = params.op;
  let body: string;
  if (op === "erode") {
    body = `out = cv2.erode(src, kernel, iterations=${iters})`;
  } else if (op === "dilate") {
    body = `out = cv2.dilate(src, kernel, iterations=${iters})`;
  } else if (op === "open") {
    body = `out = cv2.morphologyEx(src, cv2.MORPH_OPEN, kernel, iterations=${iters})`;
  } else {
    body = `out = cv2.morphologyEx(src, cv2.MORPH_CLOSE, kernel, iterations=${iters})`;
  }
  return `# Morphology (${op}) — kernel=${k}, iterations=${iters}
import cv2
import numpy as np

src = cv2.imread(${JSON.stringify(imagePath)}, cv2.IMREAD_GRAYSCALE)
kernel = cv2.getStructuringElement(${shape}, (${k}, ${k}))
# also: ${morphOpConst(op)}
${body}
cv2.imwrite("morph.png", out)
`;
}

function formatMatrixRow(row: [number, number, number]): string {
  return `[${num(row[0])}, ${num(row[1])}, ${num(row[2])}]`;
}

/** Affine warp via cv2.warpAffine (matrix or rotate/scale/translate/shear/flip). */
export function snippetAffine(params: AffineSnippetParams, imagePath = "input.png"): string {
  const outW = params.outW != null ? Math.max(1, Math.floor(params.outW)) : null;
  const outH = params.outH != null ? Math.max(1, Math.floor(params.outH)) : null;
  const sizeExpr = outW != null && outH != null ? `(${outW}, ${outH})` : "(img.shape[1], img.shape[0])";

  if (params.matrix) {
    const m = params.matrix;
    return `# Affine warp (cv2.warpAffine) — explicit 2×3 matrix
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
M = np.float32([
    ${formatMatrixRow(m[0])},
    ${formatMatrixRow(m[1])},
])
out = cv2.warpAffine(img, M, ${sizeExpr})
cv2.imwrite("affine.png", out)
`;
  }

  const angle = params.angleDeg ?? 0;
  const scale = params.scale ?? 1;
  const tx = params.tx ?? 0;
  const ty = params.ty ?? 0;
  const shearX = params.shearX ?? 0;
  const shearY = params.shearY ?? 0;
  const flipH = params.flipH === true;
  const flipV = params.flipV === true;

  const flipLines: string[] = [];
  if (flipH && flipV) flipLines.push("img = cv2.flip(img, -1)");
  else if (flipH) flipLines.push("img = cv2.flip(img, 1)");
  else if (flipV) flipLines.push("img = cv2.flip(img, 0)");

  return `# Affine warp (cv2.warpAffine) — rotate/scale/translate/shear
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
${flipLines.length ? flipLines.join("\n") + "\n" : ""}h, w = img.shape[:2]
center = (w / 2.0, h / 2.0)
M = cv2.getRotationMatrix2D(center, ${num(angle)}, ${num(scale)})
# shear + translate
M[0, 1] += ${num(shearX)}
M[1, 0] += ${num(shearY)}
M[0, 2] += ${num(tx)}
M[1, 2] += ${num(ty)}
out = cv2.warpAffine(img, M, ${sizeExpr})
cv2.imwrite("affine.png", out)
`;
}

function asRecord(params: unknown): Record<string, unknown> | null {
  if (!params || typeof params !== "object") return null;
  return params as Record<string, unknown>;
}

function parseHsvLike(params: unknown): HsvRange | null {
  const o = asRecord(params);
  if (!o) return null;
  const range = (o.range && typeof o.range === "object" ? o.range : o) as Record<string, unknown>;
  const keys = ["hmin", "hmax", "smin", "smax", "vmin", "vmax"] as const;
  const nums = keys.map((k) => Number(range[k]));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return {
    hmin: nums[0]!,
    hmax: nums[1]!,
    smin: nums[2]!,
    smax: nums[3]!,
    vmin: nums[4]!,
    vmax: nums[5]!,
  };
}

function parseCannyLike(params: unknown): CannyParams | null {
  const o = asRecord(params);
  if (!o) return null;
  const blurRadius = Number(o.blurRadius);
  const t1 = Number(o.t1);
  const t2 = Number(o.t2);
  if (![blurRadius, t1, t2].every(Number.isFinite)) return null;
  return { blurRadius, t1, t2, l2gradient: o.l2gradient === true };
}

function parseMorphLike(params: unknown): MorphologySnippetParams | null {
  const o = asRecord(params);
  if (!o) return null;
  const op = o.op;
  if (op !== "erode" && op !== "dilate" && op !== "open" && op !== "close") return null;
  const kernel = Number(o.kernel ?? o.ksize);
  if (!Number.isFinite(kernel)) return null;
  const iterations = o.iterations != null ? Number(o.iterations) : undefined;
  const shape = o.shape === "ellipse" || o.shape === "cross" || o.shape === "rect" ? o.shape : undefined;
  return {
    op,
    kernel,
    iterations: iterations != null && Number.isFinite(iterations) ? iterations : undefined,
    shape,
  };
}

function parseAffineLike(params: unknown): AffineSnippetParams | null {
  const o = asRecord(params);
  if (!o) return null;
  const out: AffineSnippetParams = {};
  if (Array.isArray(o.matrix) && o.matrix.length === 2) {
    const r0 = o.matrix[0];
    const r1 = o.matrix[1];
    if (
      Array.isArray(r0) &&
      Array.isArray(r1) &&
      r0.length === 3 &&
      r1.length === 3 &&
      [...r0, ...r1].every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      out.matrix = [
        [r0[0] as number, r0[1] as number, r0[2] as number],
        [r1[0] as number, r1[1] as number, r1[2] as number],
      ];
    }
  }
  const assignNum = (key: keyof AffineSnippetParams, raw: unknown) => {
    if (raw != null && Number.isFinite(Number(raw))) {
      (out as Record<string, unknown>)[key] = Number(raw);
    }
  };
  assignNum("angleDeg", o.angleDeg);
  assignNum("scale", o.scale);
  assignNum("tx", o.tx);
  assignNum("ty", o.ty);
  assignNum("shearX", o.shearX);
  assignNum("shearY", o.shearY);
  assignNum("outW", o.outW);
  assignNum("outH", o.outH);
  if (o.flipH === true) out.flipH = true;
  if (o.flipV === true) out.flipV = true;
  return out;
}

/**
 * Dispatch by toolId. Unknown tools return null (never throw).
 * Recognized: hsv-threshold, edge-canny, morphology, affine / affine-warp.
 */
export function opencvSnippetForTool(toolId: string, params: unknown): string | null {
  try {
    switch (toolId) {
      case "hsv-threshold": {
        const range = parseHsvLike(params);
        return range ? snippetHsvThreshold(range) : null;
      }
      case "edge-canny": {
        const p = parseCannyLike(params);
        return p ? snippetEdgeCanny(p) : null;
      }
      case "morphology": {
        const p = parseMorphLike(params);
        return p ? snippetMorphology(p) : null;
      }
      case "affine":
      case "affine-warp": {
        const p = parseAffineLike(params);
        return p ? snippetAffine(p) : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

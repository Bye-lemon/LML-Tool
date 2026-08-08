/**
 * Readable Python OpenCV (cv2) snippet generators for visual toolbox exports.
 * Param shapes mirror hsv-threshold / edge-canny / planned morph & affine tools.
 */

import type { CannyParams } from "@/lib/edge-canny";
import type { HsvRange } from "@/lib/hsv-threshold";

export type MorphOpKind = "erode" | "dilate" | "open" | "close" | "gradient" | "tophat" | "blackhat";

export interface MorphologySnippetParams {
  op: MorphOpKind;
  /** Kernel size (odd preferred); matches cv-bench MorphOp.kernel. */
  kernel: number;
  iterations?: number;
  shape?: "rect" | "ellipse" | "cross";
}

export interface ResizeSnippetParams {
  mode: "absolute" | "scale";
  width?: number;
  height?: number;
  scale?: number;
  interp?: "nearest" | "bilinear";
  keepAspect?: boolean;
}

export interface ReshapeSnippetParams {
  mode: "pad" | "crop" | "reinterpret";
  width: number;
  height: number;
  fillR?: number;
  fillG?: number;
  fillB?: number;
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
    case "gradient":
      return "cv2.MORPH_GRADIENT";
    case "tophat":
      return "cv2.MORPH_TOPHAT";
    case "blackhat":
      return "cv2.MORPH_BLACKHAT";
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
  } else {
    body = `out = cv2.morphologyEx(src, ${morphOpConst(op)}, kernel, iterations=${iters})`;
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
  const op = (o.op ?? o.morph) as string;
  if (
    op !== "erode" &&
    op !== "dilate" &&
    op !== "open" &&
    op !== "close" &&
    op !== "gradient" &&
    op !== "tophat" &&
    op !== "blackhat"
  ) {
    return null;
  }
  const kernel = Number(o.kernel ?? o.ksize ?? o.kernelSize);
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

/** cv2.resize — absolute size or fx/fy scale; optional letterbox. */
export function snippetResize(params: ResizeSnippetParams, imagePath = "input.png"): string {
  const interp = params.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR";
  if (params.mode === "scale") {
    const s = params.scale ?? 0.5;
    return `# Resize (cv2.resize) — scale=${num(s)}
import cv2

img = cv2.imread(${JSON.stringify(imagePath)})
out = cv2.resize(img, None, fx=${num(s)}, fy=${num(s)}, interpolation=${interp})
cv2.imwrite("resize.png", out)
`;
  }
  const w = Math.max(1, Math.floor(params.width ?? 640));
  const h = Math.max(1, Math.floor(params.height ?? 480));
  if (params.keepAspect) {
    return `# Resize (cv2.resize) — letterbox into ${w}x${h}
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
ih, iw = img.shape[:2]
scale = min(${w} / iw, ${h} / ih)
nw, nh = max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))
resized = cv2.resize(img, (nw, nh), interpolation=${interp})
out = np.zeros((${h}, ${w}, 3), dtype=np.uint8)
y0, x0 = (${h} - nh) // 2, (${w} - nw) // 2
out[y0:y0 + nh, x0:x0 + nw] = resized
cv2.imwrite("resize.png", out)
`;
  }
  return `# Resize (cv2.resize) — ${w}x${h}
import cv2

img = cv2.imread(${JSON.stringify(imagePath)})
out = cv2.resize(img, (${w}, ${h}), interpolation=${interp})
cv2.imwrite("resize.png", out)
`;
}

/** Canvas reshape without content interpolation (pad / center-crop / buffer rewrap). */
export function snippetReshape(params: ReshapeSnippetParams, imagePath = "input.png"): string {
  const w = Math.max(1, Math.floor(params.width));
  const h = Math.max(1, Math.floor(params.height));
  const fr = Math.max(0, Math.min(255, Math.floor(params.fillR ?? 0)));
  const fg = Math.max(0, Math.min(255, Math.floor(params.fillG ?? 0)));
  const fb = Math.max(0, Math.min(255, Math.floor(params.fillB ?? 0)));
  if (params.mode === "reinterpret") {
    return `# Reshape — reinterpret buffer to ${w}x${h} (pixel count must match)
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
flat = img.reshape(-1, img.shape[2] if img.ndim == 3 else 1)
out = flat.reshape(${h}, ${w}, -1)
cv2.imwrite("reshape.png", out)
`;
  }
  if (params.mode === "crop") {
    return `# Reshape — center crop to ${w}x${h}
import cv2

img = cv2.imread(${JSON.stringify(imagePath)})
ih, iw = img.shape[:2]
x0 = max(0, (iw - ${w}) // 2)
y0 = max(0, (ih - ${h}) // 2)
out = img[y0:y0 + min(${h}, ih), x0:x0 + min(${w}, iw)]
if out.shape[0] != ${h} or out.shape[1] != ${w}:
    canvas = __import__("numpy").zeros((${h}, ${w}, 3), dtype=out.dtype)
    canvas[:out.shape[0], :out.shape[1]] = out
    out = canvas
cv2.imwrite("reshape.png", out)
`;
  }
  return `# Reshape — pad to ${w}x${h}
import cv2
import numpy as np

img = cv2.imread(${JSON.stringify(imagePath)})
ih, iw = img.shape[:2]
out = np.full((${h}, ${w}, 3), (${fb}, ${fg}, ${fr}), dtype=np.uint8)  # BGR fill
y0, x0 = max(0, (${h} - ih) // 2), max(0, (${w} - iw) // 2)
yh, xw = min(ih, ${h}), min(iw, ${w})
out[y0:y0 + yh, x0:x0 + xw] = img[:yh, :xw]
cv2.imwrite("reshape.png", out)
`;
}

function parseResizeLike(params: unknown): ResizeSnippetParams | null {
  const o = asRecord(params);
  if (!o) return null;
  const mode = o.mode === "scale" || o.mode === "absolute" ? o.mode : null;
  if (!mode) return null;
  const out: ResizeSnippetParams = { mode };
  if (o.width != null && Number.isFinite(Number(o.width))) out.width = Number(o.width);
  if (o.height != null && Number.isFinite(Number(o.height))) out.height = Number(o.height);
  if (o.scale != null && Number.isFinite(Number(o.scale))) out.scale = Number(o.scale);
  if (o.interp === "nearest" || o.interp === "bilinear") out.interp = o.interp;
  if (typeof o.keepAspect === "boolean") out.keepAspect = o.keepAspect;
  return out;
}

function parseReshapeLike(params: unknown): ReshapeSnippetParams | null {
  const o = asRecord(params);
  if (!o) return null;
  if (o.mode !== "pad" && o.mode !== "crop" && o.mode !== "reinterpret") return null;
  const width = Number(o.width);
  const height = Number(o.height);
  if (![width, height].every(Number.isFinite)) return null;
  const out: ReshapeSnippetParams = { mode: o.mode, width, height };
  if (o.fillR != null && Number.isFinite(Number(o.fillR))) out.fillR = Number(o.fillR);
  if (o.fillG != null && Number.isFinite(Number(o.fillG))) out.fillG = Number(o.fillG);
  if (o.fillB != null && Number.isFinite(Number(o.fillB))) out.fillB = Number(o.fillB);
  return out;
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
 * Recognized: hsv-threshold, edge-canny, morphology, affine / affine-warp, resize, reshape.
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
      case "resize": {
        const p = parseResizeLike(params);
        return p ? snippetResize(p) : null;
      }
      case "reshape": {
        const p = parseReshapeLike(params);
        return p ? snippetReshape(p) : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

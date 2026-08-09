import { runAffineWarp } from "@/lib/affine-warp";
import { applyClahe, applyGamma } from "@/lib/color-lab";
import { runCanny } from "@/lib/edge-canny";
import { applyFilter, type FilterKind } from "@/lib/filter-lab";
import { hsvInRangeMask, type HsvRange } from "@/lib/hsv-threshold";
import { runImageReshape, type ReshapeMode } from "@/lib/image-reshape";
import { runImageResize, type ResizeInterp, type ResizeMode } from "@/lib/image-resize";
import { runMorphology, type MorphOp as MorphologyKind, type MorphShape } from "@/lib/morphology";
import { runPerspectiveWarp, type Point } from "@/lib/perspective-warp";
import { applyThresholdMode, type ThresholdMode } from "@/lib/threshold-contour";
import { cloneImageData, luminance } from "@/lib/visual/image-io";

export type CvOpType =
  | "crop"
  | "grayscale"
  | "equalize"
  | "blur"
  | "hsvInRange"
  | "morphOpen"
  | "morphClose"
  | "morphology"
  | "filter"
  | "affineWarp"
  | "resize"
  | "reshape"
  | "distanceTransform"
  | "clahe"
  | "gamma"
  | "canny"
  | "threshold"
  | "perspectiveWarp";

export interface CvOpBase {
  id: string;
  type: CvOpType;
  enabled: boolean;
}

export interface CropOp extends CvOpBase {
  type: "crop";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GrayscaleOp extends CvOpBase {
  type: "grayscale";
}

export interface EqualizeOp extends CvOpBase {
  type: "equalize";
}

export interface BlurOp extends CvOpBase {
  type: "blur";
  /** Odd kernel size approx (box blur radius). */
  radius: number;
}

export interface HsvInRangeOp extends CvOpBase {
  type: "hsvInRange";
  range: HsvRange;
}

export interface MorphOp extends CvOpBase {
  type: "morphOpen" | "morphClose";
  kernel: number;
  iterations: number;
}

/** Full morphology suite (erode/dilate/open/close/gradient/tophat/blackhat). */
export interface MorphologyFullOp extends CvOpBase {
  type: "morphology";
  morph: MorphologyKind;
  kernelSize: number;
  shape: MorphShape;
  iterations: number;
  binary: boolean;
  binaryThreshold: number;
}

export interface FilterOp extends CvOpBase {
  type: "filter";
  kind: FilterKind;
  radius: number;
  bilateralRadius: number;
  sigmaColor: number;
  sigmaSpace: number;
  amount: number;
  threshold: number;
}

export interface AffineWarpBenchOp extends CvOpBase {
  type: "affineWarp";
  rotationDeg: number;
  scale: number;
  translateX: number;
  translateY: number;
  flipH: boolean;
  flipV: boolean;
  shearX: number;
  outputMode: "fit" | "fixed";
  outW: number;
  outH: number;
}

export interface ResizeOp extends CvOpBase {
  type: "resize";
  mode: ResizeMode;
  width: number;
  height: number;
  scale: number;
  interp: ResizeInterp;
  keepAspect: boolean;
}

export interface ReshapeOp extends CvOpBase {
  type: "reshape";
  mode: ReshapeMode;
  width: number;
  height: number;
  fillR: number;
  fillG: number;
  fillB: number;
}

export interface DistanceTransformOp extends CvOpBase {
  type: "distanceTransform";
}

export interface ClaheOp extends CvOpBase {
  type: "clahe";
  clipLimit: number;
  tilesX: number;
  tilesY: number;
}

export interface GammaOp extends CvOpBase {
  type: "gamma";
  gamma: number;
}

export interface CannyOp extends CvOpBase {
  type: "canny";
  blurRadius: number;
  t1: number;
  t2: number;
  l2gradient?: boolean;
}

export interface ThresholdOp extends CvOpBase {
  type: "threshold";
  mode: ThresholdMode;
  thresh: number;
  blockSize: number;
  C: number;
  invert: boolean;
}

export interface PerspectiveWarpOp extends CvOpBase {
  type: "perspectiveWarp";
  points: Point[];
  outW: number;
  outH: number;
}

export type CvOp =
  | CropOp
  | GrayscaleOp
  | EqualizeOp
  | BlurOp
  | HsvInRangeOp
  | MorphOp
  | MorphologyFullOp
  | FilterOp
  | AffineWarpBenchOp
  | ResizeOp
  | ReshapeOp
  | DistanceTransformOp
  | ClaheOp
  | GammaOp
  | CannyOp
  | ThresholdOp
  | PerspectiveWarpOp;

export interface CvPipeline {
  version: 1;
  ops: CvOp[];
}

function clamp8(v: number): number {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (v + 0.5) | 0;
}

export function toGrayImage(img: ImageData): ImageData {
  const out = cloneImageData(img);
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    const y = luminance(p[i]!, p[i + 1]!, p[i + 2]!);
    p[i] = y;
    p[i + 1] = y;
    p[i + 2] = y;
  }
  return out;
}

export function cropImage(img: ImageData, x: number, y: number, width: number, height: number): ImageData {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(y)));
  const w = Math.max(1, Math.min(img.width - x0, Math.floor(width)));
  const h = Math.max(1, Math.min(img.height - y0, Math.floor(height)));
  const out = new ImageData(w, h);
  for (let row = 0; row < h; row++) {
    const srcOff = ((y0 + row) * img.width + x0) * 4;
    const dstOff = row * w * 4;
    out.data.set(img.data.subarray(srcOff, srcOff + w * 4), dstOff);
  }
  return out;
}

/** Histogram equalization on luminance, keep chroma roughly via gray replace. */
export function equalizeHist(img: ImageData): ImageData {
  const gray = toGrayImage(img);
  const hist = new Uint32Array(256);
  const p = gray.data;
  const n = img.width * img.height;
  for (let i = 0; i < p.length; i += 4) hist[p[i]!]!++;

  const cdf = new Uint32Array(256);
  let sum = 0;
  let cdfMin = 0;
  for (let i = 0; i < 256; i++) {
    sum += hist[i]!;
    cdf[i] = sum;
    if (!cdfMin && sum > 0) cdfMin = sum;
  }
  const map = new Uint8Array(256);
  const denom = Math.max(1, n - cdfMin);
  for (let i = 0; i < 256; i++) {
    map[i] = clamp8(Math.round(((cdf[i]! - cdfMin) / denom) * 255));
  }
  const out = cloneImageData(img);
  const op = out.data;
  for (let i = 0; i < op.length; i += 4) {
    const y = luminance(op[i]!, op[i + 1]!, op[i + 2]!);
    const ny = map[y]!;
    // Scale channels by luminance ratio to preserve tint roughly.
    const scale = y === 0 ? 1 : ny / y;
    op[i] = clamp8(op[i]! * scale);
    op[i + 1] = clamp8(op[i + 1]! * scale);
    op[i + 2] = clamp8(op[i + 2]! * scale);
  }
  return out;
}

export function boxBlur(img: ImageData, radius: number): ImageData {
  const r = Math.max(0, Math.min(20, Math.floor(radius)));
  if (r === 0) return cloneImageData(img);
  const { width: w, height: h } = img;
  const src = img.data;
  const tmp = new Uint8ClampedArray(src.length);
  const out = new ImageData(w, h);

  // Horizontal
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rs = 0,
        gs = 0,
        bs = 0,
        c = 0;
      for (let k = -r; k <= r; k++) {
        const xx = Math.min(w - 1, Math.max(0, x + k));
        const idx = (y * w + xx) * 4;
        rs += src[idx]!;
        gs += src[idx + 1]!;
        bs += src[idx + 2]!;
        c++;
      }
      const di = (y * w + x) * 4;
      tmp[di] = (rs / c) | 0;
      tmp[di + 1] = (gs / c) | 0;
      tmp[di + 2] = (bs / c) | 0;
      tmp[di + 3] = 255;
    }
  }
  // Vertical
  const dst = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rs = 0,
        gs = 0,
        bs = 0,
        c = 0;
      for (let k = -r; k <= r; k++) {
        const yy = Math.min(h - 1, Math.max(0, y + k));
        const idx = (yy * w + x) * 4;
        rs += tmp[idx]!;
        gs += tmp[idx + 1]!;
        bs += tmp[idx + 2]!;
        c++;
      }
      const di = (y * w + x) * 4;
      dst[di] = (rs / c) | 0;
      dst[di + 1] = (gs / c) | 0;
      dst[di + 2] = (bs / c) | 0;
      dst[di + 3] = 255;
    }
  }
  return out;
}

function maskFromImage(img: ImageData): Uint8Array {
  const m = new Uint8Array(img.width * img.height);
  const p = img.data;
  for (let i = 0, j = 0; i < p.length; i += 4, j++) {
    m[j] = p[i]! > 127 ? 1 : 0;
  }
  return m;
}

function imageFromMask(mask: Uint8Array, w: number, h: number): ImageData {
  const out = new ImageData(w, h);
  const p = out.data;
  for (let j = 0, i = 0; j < mask.length; j++, i += 4) {
    const v = mask[j]! ? 255 : 0;
    p[i] = v;
    p[i + 1] = v;
    p[i + 2] = v;
    p[i + 3] = 255;
  }
  return out;
}

function morphOnce(mask: Uint8Array, w: number, h: number, kernel: number, dilate: boolean): Uint8Array {
  const r = Math.max(1, Math.floor(kernel / 2));
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let any = false;
      let all = true;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          const v = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : mask[yy * w + xx]!;
          if (v) any = true;
          else all = false;
        }
      }
      out[y * w + x] = dilate ? (any ? 1 : 0) : all ? 1 : 0;
    }
  }
  return out;
}

export function morphOpen(img: ImageData, kernel: number, iterations: number): ImageData {
  let m = maskFromImage(img);
  const { width: w, height: h } = img;
  const n = Math.max(1, Math.min(5, iterations));
  for (let i = 0; i < n; i++) {
    m = morphOnce(m, w, h, kernel, false); // erode
    m = morphOnce(m, w, h, kernel, true); // dilate
  }
  return imageFromMask(m, w, h);
}

export function morphClose(img: ImageData, kernel: number, iterations: number): ImageData {
  let m = maskFromImage(img);
  const { width: w, height: h } = img;
  const n = Math.max(1, Math.min(5, iterations));
  for (let i = 0; i < n; i++) {
    m = morphOnce(m, w, h, kernel, true);
    m = morphOnce(m, w, h, kernel, false);
  }
  return imageFromMask(m, w, h);
}

/** Approximate L2 distance transform on binary mask, normalized to 0–255. */
export function distanceTransform(img: ImageData): ImageData {
  const { width: w, height: h } = img;
  const mask = maskFromImage(img);
  const dist = new Float32Array(w * h);
  const INF = 1e9;
  for (let i = 0; i < dist.length; i++) dist[i] = mask[i] ? INF : 0;

  // Two-pass chamfer approx
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let d = dist[i]!;
      if (x > 0) d = Math.min(d, dist[i - 1]! + 1);
      if (y > 0) d = Math.min(d, dist[i - w]! + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1]! + 1.414);
      if (x + 1 < w && y > 0) d = Math.min(d, dist[i - w + 1]! + 1.414);
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let d = dist[i]!;
      if (x + 1 < w) d = Math.min(d, dist[i + 1]! + 1);
      if (y + 1 < h) d = Math.min(d, dist[i + w]! + 1);
      if (x + 1 < w && y + 1 < h) d = Math.min(d, dist[i + w + 1]! + 1.414);
      if (x > 0 && y + 1 < h) d = Math.min(d, dist[i + w - 1]! + 1.414);
      dist[i] = d;
    }
  }

  let max = 0;
  for (let i = 0; i < dist.length; i++) {
    if (mask[i] && dist[i]! < INF) max = Math.max(max, dist[i]!);
  }
  const out = new ImageData(w, h);
  const p = out.data;
  for (let j = 0, i = 0; j < dist.length; j++, i += 4) {
    const v = !mask[j] || dist[j]! >= INF || max === 0 ? 0 : clamp8((dist[j]! / max) * 255);
    p[i] = v;
    p[i + 1] = v;
    p[i + 2] = v;
    p[i + 3] = 255;
  }
  return out;
}

export function runOp(img: ImageData, op: CvOp): ImageData {
  if (!op.enabled) return img;
  switch (op.type) {
    case "crop":
      return cropImage(img, op.x, op.y, op.width, op.height);
    case "grayscale":
      return toGrayImage(img);
    case "equalize":
      return equalizeHist(img);
    case "blur":
      return boxBlur(img, op.radius);
    case "hsvInRange":
      return hsvInRangeMask(img, op.range);
    case "morphOpen":
      return runMorphology(img, {
        op: "open",
        kernelSize: op.kernel,
        shape: "rect",
        iterations: op.iterations,
        binary: true,
        binaryThreshold: 127,
      });
    case "morphClose":
      return runMorphology(img, {
        op: "close",
        kernelSize: op.kernel,
        shape: "rect",
        iterations: op.iterations,
        binary: true,
        binaryThreshold: 127,
      });
    case "morphology":
      return runMorphology(img, {
        op: op.morph,
        kernelSize: op.kernelSize,
        shape: op.shape,
        iterations: op.iterations,
        binary: op.binary,
        binaryThreshold: op.binaryThreshold,
      });
    case "filter":
      return applyFilter(img, {
        kind: op.kind,
        radius: op.radius,
        bilateralRadius: op.bilateralRadius,
        sigmaColor: op.sigmaColor,
        sigmaSpace: op.sigmaSpace,
        amount: op.amount,
        threshold: op.threshold,
      });
    case "affineWarp":
      return runAffineWarp(img, {
        rotationDeg: op.rotationDeg,
        scale: op.scale,
        translateX: op.translateX,
        translateY: op.translateY,
        flipH: op.flipH,
        flipV: op.flipV,
        shearX: op.shearX,
        outputMode: op.outputMode,
        outW: op.outW,
        outH: op.outH,
      }).image;
    case "resize":
      return runImageResize(img, {
        mode: op.mode,
        width: op.width,
        height: op.height,
        scale: op.scale,
        interp: op.interp,
        keepAspect: op.keepAspect,
      });
    case "reshape":
      try {
        return runImageReshape(img, {
          mode: op.mode,
          width: op.width,
          height: op.height,
          fillR: op.fillR,
          fillG: op.fillG,
          fillB: op.fillB,
        });
      } catch {
        // e.g. reinterpret pixel-count mismatch — leave frame unchanged
        return img;
      }
    case "distanceTransform":
      return distanceTransform(img);
    case "clahe":
      return applyClahe(img, { clipLimit: op.clipLimit, tilesX: op.tilesX, tilesY: op.tilesY });
    case "gamma":
      return applyGamma(img, op.gamma);
    case "canny":
      return runCanny(img, {
        blurRadius: op.blurRadius,
        t1: op.t1,
        t2: op.t2,
        l2gradient: op.l2gradient,
      });
    case "threshold":
      return applyThresholdMode(img, op.mode, {
        thresh: op.thresh,
        blockSize: op.blockSize,
        C: op.C,
        invert: op.invert,
      });
    case "perspectiveWarp":
      return runPerspectiveWarp(img, { points: op.points, outW: op.outW, outH: op.outH });
    default:
      return img;
  }
}

export function runPipeline(img: ImageData, pipeline: CvPipeline): ImageData {
  let cur = img;
  for (const op of pipeline.ops) {
    cur = runOp(cur, op);
  }
  return cur;
}

let opSeq = 0;
export function newOpId(): string {
  opSeq += 1;
  return `op-${Date.now()}-${opSeq}`;
}

export function createDefaultPipeline(): CvPipeline {
  return {
    version: 1,
    ops: [
      {
        id: newOpId(),
        type: "hsvInRange",
        enabled: true,
        range: { hmin: 0, hmax: 34, smin: 42, smax: 255, vmin: 38, vmax: 255 },
      },
    ],
  };
}

/** Sample from OpenCV_Debug test_dist_transform.ocs (without hardcoded crop). */
export function createDistTransformPreset(): CvPipeline {
  return {
    version: 1,
    ops: [
      { id: newOpId(), type: "blur", enabled: true, radius: 2 },
      {
        id: newOpId(),
        type: "hsvInRange",
        enabled: true,
        range: { hmin: 0, hmax: 34, smin: 42, smax: 255, vmin: 38, vmax: 255 },
      },
      { id: newOpId(), type: "morphOpen", enabled: true, kernel: 3, iterations: 1 },
      { id: newOpId(), type: "morphClose", enabled: true, kernel: 3, iterations: 1 },
      { id: newOpId(), type: "distanceTransform", enabled: true },
    ],
  };
}

export function serializePipeline(p: CvPipeline): string {
  return JSON.stringify(p, null, 2);
}

export function parsePipelineJson(raw: unknown): CvPipeline | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { version?: unknown; ops?: unknown };
  if (o.version !== 1 || !Array.isArray(o.ops)) return null;
  return { version: 1, ops: o.ops as CvOp[] };
}

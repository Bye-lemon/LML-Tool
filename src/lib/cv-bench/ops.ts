import type { FilterKind } from "@/lib/filter-lab";
import type { HsvRange } from "@/lib/hsv-threshold";
import type { ReshapeMode } from "@/lib/image-reshape";
import type { ResizeInterp, ResizeMode } from "@/lib/image-resize";
import type { MorphOp as MorphologyKind, MorphShape } from "@/lib/morphology";
import type { Point } from "@/lib/perspective-warp";
import type { ThresholdMode } from "@/lib/threshold-contour";
import { validatePipeline } from "./schema";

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
  /** Pixel radius; OpenCV kernel size is 2 * radius + 1. */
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
  interp?: ResizeInterp;
  opaqueBackground?: boolean;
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
  interp?: ResizeInterp;
  opaqueBackground?: boolean;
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

/** Compatibility entrypoints now use the same official OpenCV engine as the Worker. */
export async function runOp(img: ImageData, op: CvOp): Promise<ImageData> {
  const { runOpenCvOp } = await import("@/lib/visual/opencv-operations");
  return runOpenCvOp(img, op);
}

export async function runPipeline(img: ImageData, pipeline: CvPipeline): Promise<ImageData> {
  const { executeVisualPipeline } = await import("@/lib/visual/processing-kernel");
  return (await executeVisualPipeline(img, pipeline)).image;
}

export function toGrayImage(img: ImageData): Promise<ImageData> {
  return runOp(img, { id: "grayscale", type: "grayscale", enabled: true });
}
export function cropImage(img: ImageData, x: number, y: number, width: number, height: number): Promise<ImageData> {
  return runOp(img, { id: "crop", type: "crop", enabled: true, x, y, width, height });
}
export function equalizeHist(img: ImageData): Promise<ImageData> {
  return runOp(img, { id: "equalize", type: "equalize", enabled: true });
}
export function boxBlur(img: ImageData, radius: number): Promise<ImageData> {
  return runOp(img, { id: "blur", type: "blur", enabled: true, radius });
}
export function morphOpen(img: ImageData, kernel: number, iterations: number): Promise<ImageData> {
  return runOp(img, { id: "morphOpen", type: "morphOpen", enabled: true, kernel, iterations });
}
export function morphClose(img: ImageData, kernel: number, iterations: number): Promise<ImageData> {
  return runOp(img, { id: "morphClose", type: "morphClose", enabled: true, kernel, iterations });
}
export function distanceTransform(img: ImageData): Promise<ImageData> {
  return runOp(img, { id: "distanceTransform", type: "distanceTransform", enabled: true });
}

export class PipelineStepError extends Error {
  readonly stepIndex: number;
  readonly opId: string;
  readonly opType: CvOpType;

  constructor(index: number, op: CvOp, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    super(`第 ${index + 1} 步 ${op.type} 失败：${message}`, { cause: error });
    this.name = "PipelineStepError";
    this.stepIndex = index;
    this.opId = op.id;
    this.opType = op.type;
  }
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
  try {
    return validatePipeline(raw);
  } catch {
    return null;
  }
}

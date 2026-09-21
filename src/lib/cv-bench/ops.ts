import { validatePipeline, type CvOp, type CvPipeline } from "./schema";
export type { CvOp, CvPipeline } from "./schema";

export type CvOpType = CvOp["type"];
export type CvOpBase = Pick<CvOp, "id" | "type" | "enabled">;
type Operation<T extends CvOpType> = Extract<CvOp, { type: T }>;

export type CropOp = Operation<"crop">;
export type GrayscaleOp = Operation<"grayscale">;
export type EqualizeOp = Operation<"equalize">;
export type BlurOp = Operation<"blur">;
export type HsvInRangeOp = Operation<"hsvInRange">;
export type MorphologyFullOp = Operation<"morphology">;
export type FilterOp = Operation<"filter">;
export type AffineWarpBenchOp = Operation<"affineWarp">;
export type ResizeOp = Operation<"resize">;
export type ReshapeOp = Operation<"reshape">;
export type DistanceTransformOp = Operation<"distanceTransform">;
export type ClaheOp = Operation<"clahe">;
export type GammaOp = Operation<"gamma">;
export type CannyOp = Operation<"canny">;
export type ThresholdOp = Operation<"threshold">;
export type PerspectiveWarpOp = Operation<"perspectiveWarp">;
export type MorphOp = Operation<"morphOpen" | "morphClose">;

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

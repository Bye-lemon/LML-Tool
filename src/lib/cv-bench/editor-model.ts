import { defaultHsvRange } from "@/lib/hsv-threshold";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { newOpId, type CvOp, type CvOpType, type CvPipeline } from "./ops";

export function pipelineOutputKind(pipeline: CvPipeline, inputKind: VisualResourceKind): VisualResourceKind {
  let kind = inputKind;
  for (const op of pipeline.ops) {
    if (!op.enabled) continue;
    if (["hsvInRange", "threshold", "canny", "morphOpen", "morphClose"].includes(op.type)) kind = "binary-mask";
    else if (op.type === "morphology") kind = op.binary || kind === "binary-mask" ? "binary-mask" : "image";
    else if (
      op.type === "crop" ||
      op.type === "gamma" ||
      (op.type === "resize" && op.interp === "nearest") ||
      (op.type === "reshape" && op.mode !== "pad")
    )
      continue;
    else kind = "image";
  }
  return kind;
}

type OperationDefaults = {
  [Op in CvOp as Op["type"]]: () => Omit<Op, "id" | "type" | "enabled">;
};

const OP_DEFAULTS = {
  crop: () => ({ x: 0, y: 0, width: 400, height: 400 }),
  grayscale: () => ({}),
  equalize: () => ({}),
  blur: () => ({ radius: 2 }),
  hsvInRange: () => ({ range: defaultHsvRange() }),
  morphOpen: () => ({ kernel: 3, iterations: 1 }),
  morphClose: () => ({ kernel: 3, iterations: 1 }),
  morphology: () => ({
    morph: "open",
    kernelSize: 3,
    shape: "rect",
    iterations: 1,
    binary: true,
    binaryThreshold: 127,
  }),
  filter: () => ({
    kind: "gaussian",
    radius: 2,
    bilateralRadius: 3,
    sigmaColor: 40,
    sigmaSpace: 5,
    amount: 1.5,
    threshold: 0,
  }),
  affineWarp: () => ({
    rotationDeg: 0,
    scale: 1,
    translateX: 0,
    translateY: 0,
    flipH: false,
    flipV: false,
    shearX: 0,
    outputMode: "fit",
    outW: 640,
    outH: 480,
  }),
  resize: () => ({
    mode: "absolute",
    width: 640,
    height: 480,
    scale: 0.5,
    interp: "bilinear",
    keepAspect: true,
  }),
  reshape: () => ({
    mode: "pad",
    width: 640,
    height: 480,
    fillR: 0,
    fillG: 0,
    fillB: 0,
  }),
  distanceTransform: () => ({}),
  clahe: () => ({ clipLimit: 40, tilesX: 8, tilesY: 8 }),
  gamma: () => ({ gamma: 1 }),
  canny: () => ({ blurRadius: 1, t1: 50, t2: 150, l2gradient: false }),
  threshold: () => ({
    mode: "otsu",
    thresh: 128,
    blockSize: 11,
    C: 2,
    invert: false,
  }),
  perspectiveWarp: () => ({
    points: [
      { x: 40, y: 40 },
      { x: 360, y: 40 },
      { x: 360, y: 520 },
      { x: 40, y: 520 },
    ],
    outW: 400,
    outH: 560,
  }),
} satisfies OperationDefaults;

export function createOp(type: CvOpType): CvOp {
  // The mapped registry checks each discriminant's required parameters.
  return { id: newOpId(), type, enabled: true, ...OP_DEFAULTS[type]() } as CvOp;
}

export const OP_LABELS: Record<CvOpType, string> = {
  crop: "裁剪 ROI",
  grayscale: "灰度",
  equalize: "直方图均衡",
  blur: "均值模糊",
  hsvInRange: "HSV inRange",
  morphOpen: "形态学开（兼容）",
  morphClose: "形态学闭（兼容）",
  morphology: "形态学（全套）",
  filter: "滤波实验室",
  affineWarp: "仿射变换",
  resize: "Resize 缩放",
  reshape: "Reshape 画布",
  distanceTransform: "距离变换",
  clahe: "CLAHE",
  gamma: "Gamma",
  canny: "Canny 边缘",
  threshold: "自适应/Otsu 阈值",
  perspectiveWarp: "透视矫正",
};

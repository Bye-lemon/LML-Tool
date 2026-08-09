export type MorphOp = "erode" | "dilate" | "open" | "close" | "gradient" | "tophat" | "blackhat";

export type MorphShape = "rect" | "ellipse" | "cross";

export interface MorphologyParams {
  op: MorphOp;
  /** Odd kernel size (OpenCV-style). */
  kernelSize: number;
  shape: MorphShape;
  iterations: number;
  /** When true, threshold grayscale to binary before morph. */
  binary: boolean;
  /** Threshold used when `binary` is true (0–255). */
  binaryThreshold: number;
}

export const MORPH_OPS: { id: MorphOp; label: string }[] = [
  { id: "erode", label: "腐蚀 erode" },
  { id: "dilate", label: "膨胀 dilate" },
  { id: "open", label: "开运算 open" },
  { id: "close", label: "闭运算 close" },
  { id: "gradient", label: "梯度 gradient" },
  { id: "tophat", label: "顶帽 tophat" },
  { id: "blackhat", label: "黑帽 blackhat" },
];

export const MORPH_SHAPES: { id: MorphShape; label: string }[] = [
  { id: "rect", label: "矩形" },
  { id: "ellipse", label: "椭圆" },
  { id: "cross", label: "十字" },
];

export const MORPH_PARAM_LIMITS = {
  kernelSize: { min: 1, max: 31 },
  iterations: { min: 1, max: 10 },
  binaryThreshold: { min: 0, max: 255 },
} as const;

const OPS = new Set<MorphOp>(MORPH_OPS.map((o) => o.id));
const SHAPES = new Set<MorphShape>(MORPH_SHAPES.map((s) => s.id));

export function defaultMorphologyParams(): MorphologyParams {
  return {
    op: "open",
    kernelSize: 3,
    shape: "rect",
    iterations: 1,
    binary: true,
    binaryThreshold: 127,
  };
}

export function validateMorphologyParams(p: MorphologyParams): string | null {
  const L = MORPH_PARAM_LIMITS;
  if (!OPS.has(p.op)) return "未知形态学运算";
  if (!SHAPES.has(p.shape)) return "未知核形状";
  if (!Number.isFinite(p.kernelSize) || !Number.isInteger(p.kernelSize)) return "核大小无效";
  if (p.kernelSize < L.kernelSize.min || p.kernelSize > L.kernelSize.max) {
    return `核大小须在 [${L.kernelSize.min}, ${L.kernelSize.max}]`;
  }
  if (p.kernelSize % 2 === 0) return "核大小须为奇数";
  if (!Number.isFinite(p.iterations) || !Number.isInteger(p.iterations)) return "迭代次数无效";
  if (p.iterations < L.iterations.min || p.iterations > L.iterations.max) {
    return `迭代次数须在 [${L.iterations.min}, ${L.iterations.max}]`;
  }
  if (typeof p.binary !== "boolean") return "binary 无效";
  if (!Number.isFinite(p.binaryThreshold) || !Number.isInteger(p.binaryThreshold)) {
    return "二值阈值无效";
  }
  if (p.binaryThreshold < L.binaryThreshold.min || p.binaryThreshold > L.binaryThreshold.max) {
    return "二值阈值须在 0–255";
  }
  return null;
}

/** Normalize even kernel sizes to next odd (for UI sliders that may land on even). */
export function coerceOddKernelSize(size: number): number {
  const L = MORPH_PARAM_LIMITS;
  let k = Math.round(size);
  if (!Number.isFinite(k)) k = 3;
  k = Math.min(L.kernelSize.max, Math.max(L.kernelSize.min, k));
  if (k % 2 === 0) k = Math.min(L.kernelSize.max, k + 1);
  return k;
}

export function parseMorphologyParamsJson(raw: unknown): MorphologyParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  // Support optional export envelope { toolId, version, params }
  const body =
    o.params && typeof o.params === "object" && (o.toolId === "morphology" || o.toolId === undefined)
      ? (o.params as Record<string, unknown>)
      : o;

  const op = body.op;
  const shape = body.shape;
  if (typeof op !== "string" || !OPS.has(op as MorphOp)) return null;
  if (typeof shape !== "string" || !SHAPES.has(shape as MorphShape)) return null;

  const kernelSize = Number(body.kernelSize);
  const iterations = Number(body.iterations);
  const binaryThreshold = body.binaryThreshold === undefined ? 127 : Number(body.binaryThreshold);
  if (![kernelSize, iterations, binaryThreshold].every(Number.isFinite)) return null;

  const params: MorphologyParams = {
    op: op as MorphOp,
    kernelSize,
    shape: shape as MorphShape,
    iterations,
    binary: body.binary !== false,
    binaryThreshold,
  };
  return validateMorphologyParams(params) ? null : params;
}

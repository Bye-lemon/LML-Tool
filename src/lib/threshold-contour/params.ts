export type ThresholdMode = "global" | "otsu" | "adaptive-mean" | "adaptive-gaussian";

export type MorphMode = "none" | "open" | "close";

export interface ThresholdContourParams {
  mode: ThresholdMode;
  /** Global threshold 0–255. */
  thresh: number;
  /** Adaptive block size (odd, 3–99). */
  blockSize: number;
  /** Adaptive constant subtracted from local mean / gaussian. */
  C: number;
  invert: boolean;
  morph: MorphMode;
  morphKernel: number;
  morphIterations: number;
  minArea: number;
  /** 0 = no upper limit. */
  maxArea: number;
}

export function defaultThresholdContourParams(): ThresholdContourParams {
  return {
    mode: "otsu",
    thresh: 127,
    blockSize: 11,
    C: 2,
    invert: false,
    morph: "none",
    morphKernel: 3,
    morphIterations: 1,
    minArea: 16,
    maxArea: 0,
  };
}

export function normalizeBlockSize(n: number): number {
  let v = Math.max(3, Math.min(99, Math.round(n)));
  if (v % 2 === 0) v += 1;
  if (v > 99) v = 99;
  return v;
}

export function normalizeMorphKernel(n: number): number {
  let v = Math.max(1, Math.min(9, Math.round(n)));
  if (v % 2 === 0) v += 1;
  return v;
}

const MODES: ThresholdMode[] = ["global", "otsu", "adaptive-mean", "adaptive-gaussian"];
const MORPHS: MorphMode[] = ["none", "open", "close"];

export function validateThresholdContourParams(p: ThresholdContourParams): string | null {
  if (!MODES.includes(p.mode)) return "阈值模式无效";
  if (!Number.isFinite(p.thresh) || p.thresh < 0 || p.thresh > 255) return "全局阈值须在 0–255";
  if (!Number.isFinite(p.blockSize)) return "blockSize 无效";
  if (p.mode.startsWith("adaptive")) {
    if (p.blockSize < 3 || p.blockSize > 99) return "blockSize 须在 3–99";
    if (p.blockSize % 2 === 0) return "blockSize 须为奇数";
  }
  if (!Number.isFinite(p.C)) return "C 无效";
  if (!MORPHS.includes(p.morph)) return "形态学模式无效";
  if (!Number.isFinite(p.morphKernel) || p.morphKernel < 1) return "形态学核无效";
  if (!Number.isFinite(p.morphIterations) || p.morphIterations < 1 || p.morphIterations > 5) {
    return "形态学迭代须在 1–5";
  }
  if (!Number.isFinite(p.minArea) || p.minArea < 0) return "minArea 无效";
  if (!Number.isFinite(p.maxArea) || p.maxArea < 0) return "maxArea 无效";
  if (p.maxArea > 0 && p.minArea > p.maxArea) return "minArea 不能大于 maxArea";
  return null;
}

export function parseThresholdContourParamsJson(raw: unknown): ThresholdContourParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultThresholdContourParams();
  const mode =
    typeof o.mode === "string" && MODES.includes(o.mode as ThresholdMode) ? (o.mode as ThresholdMode) : base.mode;
  const morph =
    typeof o.morph === "string" && MORPHS.includes(o.morph as MorphMode) ? (o.morph as MorphMode) : base.morph;
  const params: ThresholdContourParams = {
    mode,
    thresh: Number(o.thresh ?? base.thresh),
    blockSize: Number(o.blockSize ?? base.blockSize),
    C: Number(o.C ?? base.C),
    invert: Boolean(o.invert ?? base.invert),
    morph,
    morphKernel: Number(o.morphKernel ?? base.morphKernel),
    morphIterations: Number(o.morphIterations ?? base.morphIterations),
    minArea: Number(o.minArea ?? base.minArea),
    maxArea: Number(o.maxArea ?? base.maxArea),
  };
  return validateThresholdContourParams(params) ? null : params;
}

export function serializeThresholdContourParams(p: ThresholdContourParams): ThresholdContourParams {
  return {
    ...p,
    blockSize: normalizeBlockSize(p.blockSize),
    morphKernel: normalizeMorphKernel(p.morphKernel),
    morphIterations: Math.max(1, Math.min(5, Math.round(p.morphIterations))),
    thresh: Math.max(0, Math.min(255, Math.round(p.thresh))),
    minArea: Math.max(0, Math.round(p.minArea)),
    maxArea: Math.max(0, Math.round(p.maxArea)),
  };
}

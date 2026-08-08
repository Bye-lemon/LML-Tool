export type BlobThresholdMode = "global" | "otsu";

export interface BlobLabParams {
  mode: BlobThresholdMode;
  /** Global threshold 0–255. */
  thresh: number;
  invert: boolean;
  minArea: number;
  /** 0 = no upper limit. */
  maxArea: number;
  /** Circularity lower bound 0–1 (4π·area / perimeter²). */
  minCircularity: number;
  /** Circularity upper bound 0–1. */
  maxCircularity: number;
}

export function defaultBlobLabParams(): BlobLabParams {
  return {
    mode: "otsu",
    thresh: 127,
    invert: false,
    minArea: 16,
    maxArea: 0,
    minCircularity: 0,
    maxCircularity: 1,
  };
}

const MODES: BlobThresholdMode[] = ["global", "otsu"];

export function validateBlobLabParams(p: BlobLabParams): string | null {
  if (!MODES.includes(p.mode)) return "阈值模式无效";
  if (!Number.isFinite(p.thresh) || p.thresh < 0 || p.thresh > 255) return "全局阈值须在 0–255";
  if (!Number.isFinite(p.minArea) || p.minArea < 0) return "minArea 无效";
  if (!Number.isFinite(p.maxArea) || p.maxArea < 0) return "maxArea 无效";
  if (p.maxArea > 0 && p.minArea > p.maxArea) return "minArea 不能大于 maxArea";
  if (!Number.isFinite(p.minCircularity) || p.minCircularity < 0 || p.minCircularity > 1) {
    return "minCircularity 须在 0–1";
  }
  if (!Number.isFinite(p.maxCircularity) || p.maxCircularity < 0 || p.maxCircularity > 1) {
    return "maxCircularity 须在 0–1";
  }
  if (p.minCircularity > p.maxCircularity) return "minCircularity 不能大于 maxCircularity";
  return null;
}

export function parseBlobLabParamsJson(raw: unknown): BlobLabParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultBlobLabParams();
  const mode =
    typeof o.mode === "string" && MODES.includes(o.mode as BlobThresholdMode)
      ? (o.mode as BlobThresholdMode)
      : base.mode;
  const params: BlobLabParams = {
    mode,
    thresh: Number(o.thresh ?? base.thresh),
    invert: Boolean(o.invert ?? base.invert),
    minArea: Number(o.minArea ?? base.minArea),
    maxArea: Number(o.maxArea ?? base.maxArea),
    minCircularity: Number(o.minCircularity ?? base.minCircularity),
    maxCircularity: Number(o.maxCircularity ?? base.maxCircularity),
  };
  return validateBlobLabParams(params) ? null : params;
}

export function serializeBlobLabParams(p: BlobLabParams): BlobLabParams {
  return {
    ...p,
    thresh: Math.max(0, Math.min(255, Math.round(p.thresh))),
    minArea: Math.max(0, Math.round(p.minArea)),
    maxArea: Math.max(0, Math.round(p.maxArea)),
    minCircularity: Math.max(0, Math.min(1, p.minCircularity)),
    maxCircularity: Math.max(0, Math.min(1, p.maxCircularity)),
  };
}

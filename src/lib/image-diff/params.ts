export type ImageDiffMode = "abs-diff" | "threshold" | "ssim";

export interface ImageDiffParams {
  mode: ImageDiffMode;
  /** Threshold for binary mask mode, 0–255. */
  thresh: number;
}

export interface ImageDiffExportMeta {
  mode: ImageDiffMode;
  meanSsim?: number;
  thresh?: number;
}

const MODES: ImageDiffMode[] = ["abs-diff", "threshold", "ssim"];

export function defaultImageDiffParams(): ImageDiffParams {
  return { mode: "abs-diff", thresh: 32 };
}

export function validateImageDiffParams(p: ImageDiffParams): string | null {
  if (!MODES.includes(p.mode)) return "显示模式无效";
  if (!Number.isFinite(p.thresh) || p.thresh < 0 || p.thresh > 255) return "阈值须在 0–255";
  return null;
}

export function serializeImageDiffParams(p: ImageDiffParams): ImageDiffParams {
  return {
    mode: MODES.includes(p.mode) ? p.mode : "abs-diff",
    thresh: Math.max(0, Math.min(255, Math.round(p.thresh))),
  };
}

export function parseImageDiffParamsJson(raw: unknown): ImageDiffParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultImageDiffParams();
  const mode =
    typeof o.mode === "string" && MODES.includes(o.mode as ImageDiffMode) ? (o.mode as ImageDiffMode) : base.mode;
  const params: ImageDiffParams = {
    mode,
    thresh: Number(o.thresh ?? base.thresh),
  };
  return validateImageDiffParams(params) ? null : serializeImageDiffParams(params);
}

export function buildImageDiffExportMeta(params: ImageDiffParams, meanSsim?: number): ImageDiffExportMeta {
  const meta: ImageDiffExportMeta = { mode: params.mode };
  if (params.mode === "ssim" && meanSsim !== undefined) meta.meanSsim = meanSsim;
  if (params.mode === "threshold") meta.thresh = params.thresh;
  return meta;
}

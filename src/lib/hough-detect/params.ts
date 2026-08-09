export type HoughMode = "lines" | "circles";

export interface HoughParams {
  mode: HoughMode;
  /** Canny Gaussian blur radius. */
  blurRadius: number;
  /** Canny low threshold. */
  t1: number;
  /** Canny high threshold. */
  t2: number;
  /** Line: distance resolution in pixels. */
  rho: number;
  /** Line: angle resolution in degrees. */
  theta: number;
  /** Line: accumulator peak threshold. */
  threshold: number;
  /** Cap returned lines (after peak pick). */
  maxLines: number;
  /** Circle: inverse accumulator resolution ratio (≥1). */
  dp: number;
  /** Circle: minimum center distance in pixels. */
  minDist: number;
  /** Circle: min gradient magnitude to vote (OpenCV-style param1). */
  param1: number;
  /** Circle: center accumulator threshold (OpenCV-style param2). */
  param2: number;
  minRadius: number;
  /** 0 = auto (≈ min(w,h)/2). */
  maxRadius: number;
  /** Cap returned circles. */
  maxCircles: number;
  /** Downsample so max(width,height) ≤ this for browser work. */
  maxSide: number;
}

export const HOUGH_PARAM_LIMITS = {
  blurRadius: { min: 0, max: 8 },
  t1: { min: 0, max: 255 },
  t2: { min: 0, max: 255 },
  rho: { min: 1, max: 8 },
  theta: { min: 0.5, max: 5 },
  threshold: { min: 10, max: 300 },
  maxLines: { min: 1, max: 64 },
  dp: { min: 1, max: 4 },
  minDist: { min: 1, max: 200 },
  param1: { min: 10, max: 300 },
  param2: { min: 5, max: 200 },
  minRadius: { min: 1, max: 200 },
  maxRadius: { min: 0, max: 400 },
  maxCircles: { min: 1, max: 32 },
  maxSide: { min: 128, max: 1024 },
} as const;

export function defaultHoughParams(): HoughParams {
  return {
    mode: "lines",
    blurRadius: 1,
    t1: 50,
    t2: 150,
    rho: 1,
    theta: 1,
    threshold: 60,
    maxLines: 20,
    dp: 1,
    minDist: 20,
    param1: 80,
    param2: 18,
    minRadius: 8,
    maxRadius: 0,
    maxCircles: 12,
    maxSide: 512,
  };
}

export function validateHoughParams(p: HoughParams): string | null {
  if (p.mode !== "lines" && p.mode !== "circles") return "模式无效";
  const L = HOUGH_PARAM_LIMITS;
  const num = (v: number, key: keyof typeof L, label: string): string | null => {
    if (!Number.isFinite(v)) return `${label} 无效`;
    const lim = L[key];
    if (v < lim.min || v > lim.max) return `${label} 须在 [${lim.min}, ${lim.max}]`;
    return null;
  };
  for (const [key, label] of [
    ["blurRadius", "blur"],
    ["t1", "t1"],
    ["t2", "t2"],
    ["rho", "rho"],
    ["theta", "theta"],
    ["threshold", "threshold"],
    ["maxLines", "maxLines"],
    ["dp", "dp"],
    ["minDist", "minDist"],
    ["param1", "param1"],
    ["param2", "param2"],
    ["minRadius", "minRadius"],
    ["maxRadius", "maxRadius"],
    ["maxCircles", "maxCircles"],
    ["maxSide", "maxSide"],
  ] as const) {
    const err = num(p[key], key, label);
    if (err) return err;
  }
  if (p.t1 > p.t2) return "t1 须 ≤ t2";
  if (p.maxRadius > 0 && p.minRadius > p.maxRadius) return "minRadius 不能大于 maxRadius";
  return null;
}

export function parseHoughParamsJson(raw: unknown): HoughParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultHoughParams();
  const mode = o.mode === "circles" || o.mode === "lines" ? o.mode : base.mode;
  const params: HoughParams = {
    mode,
    blurRadius: Number(o.blurRadius ?? base.blurRadius),
    t1: Number(o.t1 ?? base.t1),
    t2: Number(o.t2 ?? base.t2),
    rho: Number(o.rho ?? base.rho),
    theta: Number(o.theta ?? base.theta),
    threshold: Number(o.threshold ?? base.threshold),
    maxLines: Number(o.maxLines ?? base.maxLines),
    dp: Number(o.dp ?? base.dp),
    minDist: Number(o.minDist ?? base.minDist),
    param1: Number(o.param1 ?? base.param1),
    param2: Number(o.param2 ?? base.param2),
    minRadius: Number(o.minRadius ?? base.minRadius),
    maxRadius: Number(o.maxRadius ?? base.maxRadius),
    maxCircles: Number(o.maxCircles ?? base.maxCircles),
    maxSide: Number(o.maxSide ?? base.maxSide),
  };
  return validateHoughParams(params) ? null : params;
}

export function serializeHoughParams(p: HoughParams): HoughParams {
  return {
    mode: p.mode,
    blurRadius: Math.max(0, Math.round(p.blurRadius)),
    t1: Math.max(0, Math.min(255, Math.round(p.t1))),
    t2: Math.max(0, Math.min(255, Math.round(p.t2))),
    rho: Math.max(1, Math.round(p.rho)),
    theta: Math.max(0.5, Math.min(5, Number(p.theta.toFixed(2)))),
    threshold: Math.max(1, Math.round(p.threshold)),
    maxLines: Math.max(1, Math.round(p.maxLines)),
    dp: Math.max(1, Math.min(4, Number(p.dp.toFixed(2)))),
    minDist: Math.max(1, Math.round(p.minDist)),
    param1: Math.max(1, Math.round(p.param1)),
    param2: Math.max(1, Math.round(p.param2)),
    minRadius: Math.max(1, Math.round(p.minRadius)),
    maxRadius: Math.max(0, Math.round(p.maxRadius)),
    maxCircles: Math.max(1, Math.round(p.maxCircles)),
    maxSide: Math.max(128, Math.min(1024, Math.round(p.maxSide))),
  };
}

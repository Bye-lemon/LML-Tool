export type FilterKind = "box" | "gaussian" | "median" | "bilateral" | "unsharp";

export interface FilterLabParams {
  kind: FilterKind;
  /** Kernel radius for box / gaussian / median / unsharp blur base. */
  radius: number;
  /** Bilateral spatial radius (pixels). */
  bilateralRadius: number;
  /** Bilateral color sigma (0–255 scale). */
  sigmaColor: number;
  /** Bilateral space sigma (pixels). */
  sigmaSpace: number;
  /** Unsharp amount (0–5). */
  amount: number;
  /** Unsharp threshold (0–255); diffs below are ignored. */
  threshold: number;
}

export const FILTER_KINDS: FilterKind[] = ["box", "gaussian", "median", "bilateral", "unsharp"];

export const FILTER_PARAM_LIMITS = {
  radius: { min: 0, max: 12 },
  bilateralRadius: { min: 1, max: 8 },
  sigmaColor: { min: 1, max: 150 },
  sigmaSpace: { min: 1, max: 50 },
  amount: { min: 0, max: 5 },
  threshold: { min: 0, max: 64 },
} as const;

export function defaultFilterLabParams(): FilterLabParams {
  return {
    kind: "gaussian",
    radius: 2,
    bilateralRadius: 3,
    sigmaColor: 40,
    sigmaSpace: 5,
    amount: 1.5,
    threshold: 0,
  };
}

export function validateFilterLabParams(p: FilterLabParams): string | null {
  const L = FILTER_PARAM_LIMITS;
  if (!FILTER_KINDS.includes(p.kind)) return "滤波类型无效";
  if (!Number.isFinite(p.radius) || p.radius < L.radius.min || p.radius > L.radius.max) {
    return `radius 须在 ${L.radius.min}–${L.radius.max}`;
  }
  if (
    !Number.isFinite(p.bilateralRadius) ||
    p.bilateralRadius < L.bilateralRadius.min ||
    p.bilateralRadius > L.bilateralRadius.max
  ) {
    return `bilateralRadius 须在 ${L.bilateralRadius.min}–${L.bilateralRadius.max}`;
  }
  if (!Number.isFinite(p.sigmaColor) || p.sigmaColor < L.sigmaColor.min || p.sigmaColor > L.sigmaColor.max) {
    return `sigmaColor 须在 ${L.sigmaColor.min}–${L.sigmaColor.max}`;
  }
  if (!Number.isFinite(p.sigmaSpace) || p.sigmaSpace < L.sigmaSpace.min || p.sigmaSpace > L.sigmaSpace.max) {
    return `sigmaSpace 须在 ${L.sigmaSpace.min}–${L.sigmaSpace.max}`;
  }
  if (!Number.isFinite(p.amount) || p.amount < L.amount.min || p.amount > L.amount.max) {
    return `amount 须在 ${L.amount.min}–${L.amount.max}`;
  }
  if (!Number.isFinite(p.threshold) || p.threshold < L.threshold.min || p.threshold > L.threshold.max) {
    return `threshold 须在 ${L.threshold.min}–${L.threshold.max}`;
  }
  return null;
}

export function serializeFilterLabParams(p: FilterLabParams): FilterLabParams {
  return {
    kind: p.kind,
    radius: Math.max(0, Math.min(12, Math.round(p.radius))),
    bilateralRadius: Math.max(1, Math.min(8, Math.round(p.bilateralRadius))),
    sigmaColor: Math.max(1, Math.min(150, Math.round(p.sigmaColor))),
    sigmaSpace: Math.max(1, Math.min(50, Math.round(p.sigmaSpace))),
    amount: Math.max(0, Math.min(5, Math.round(p.amount * 100) / 100)),
    threshold: Math.max(0, Math.min(64, Math.round(p.threshold))),
  };
}

export function parseFilterLabParamsJson(raw: unknown): FilterLabParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultFilterLabParams();
  const kind =
    typeof o.kind === "string" && FILTER_KINDS.includes(o.kind as FilterKind) ? (o.kind as FilterKind) : base.kind;
  const params: FilterLabParams = {
    kind,
    radius: Number(o.radius ?? base.radius),
    bilateralRadius: Number(o.bilateralRadius ?? base.bilateralRadius),
    sigmaColor: Number(o.sigmaColor ?? base.sigmaColor),
    sigmaSpace: Number(o.sigmaSpace ?? base.sigmaSpace),
    amount: Number(o.amount ?? base.amount),
    threshold: Number(o.threshold ?? base.threshold),
  };
  return validateFilterLabParams(params) ? null : params;
}

export const FILTER_KIND_LABELS: Record<FilterKind, string> = {
  box: "方框模糊",
  gaussian: "高斯模糊",
  median: "中值滤波",
  bilateral: "双边滤波",
  unsharp: "反锐化",
};

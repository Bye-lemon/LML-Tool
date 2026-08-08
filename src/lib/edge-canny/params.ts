export interface CannyParams {
  blurRadius: number;
  t1: number;
  t2: number;
  l2gradient?: boolean;
}

export const CANNY_PARAM_LIMITS = {
  blurRadius: { min: 0, max: 20 },
  t1: { min: 0, max: 255 },
  t2: { min: 0, max: 255 },
} as const;

export function defaultCannyParams(): CannyParams {
  return { blurRadius: 1, t1: 50, t2: 150, l2gradient: false };
}

export function validateCannyParams(p: CannyParams): string | null {
  const L = CANNY_PARAM_LIMITS;
  if (!Number.isFinite(p.blurRadius)) return "blurRadius 无效";
  if (!Number.isFinite(p.t1) || !Number.isFinite(p.t2)) return "阈值无效";
  if (p.blurRadius < L.blurRadius.min || p.blurRadius > L.blurRadius.max) {
    return `blur 须在 [${L.blurRadius.min}, ${L.blurRadius.max}]`;
  }
  if (p.t1 < L.t1.min || p.t1 > L.t1.max || p.t2 < L.t2.min || p.t2 > L.t2.max) {
    return "t1/t2 须在 0–255";
  }
  if (p.t1 > p.t2) return "t1 须 ≤ t2";
  return null;
}

export function parseCannyParamsJson(raw: unknown): CannyParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const blurRadius = Number(o.blurRadius);
  const t1 = Number(o.t1);
  const t2 = Number(o.t2);
  if (![blurRadius, t1, t2].every(Number.isFinite)) return null;
  const params: CannyParams = {
    blurRadius,
    t1,
    t2,
    l2gradient: o.l2gradient === true,
  };
  return validateCannyParams(params) ? null : params;
}

/** OpenCV-compatible HSV (H: 0–180, S/V: 0–255). */

export interface HsvPixel {
  h: number;
  s: number;
  v: number;
}

export interface HsvRange {
  hmin: number;
  hmax: number;
  smin: number;
  smax: number;
  vmin: number;
  vmax: number;
}

export function rgbToHsvOpenCv(r: number, g: number, b: number): HsvPixel {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : delta / max;
  return {
    h: Math.round((h / 2) * 10) / 10, // 0–180 (keep tenth for stability; clamp later)
    s: Math.round(s * 255),
    v: Math.round(max * 255),
  };
}

export function rgbToHsvOpenCvInt(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const hsv = rgbToHsvOpenCv(r, g, b);
  return {
    h: Math.min(180, Math.max(0, Math.round(hsv.h))),
    s: Math.min(255, Math.max(0, hsv.s)),
    v: Math.min(255, Math.max(0, hsv.v)),
  };
}

export function defaultHsvRange(): HsvRange {
  return { hmin: 0, hmax: 180, smin: 0, smax: 255, vmin: 0, vmax: 255 };
}

/** OpenCV H band: contiguous when hmin≤hmax; wraps across 0/180 when hmin>hmax. */
export function hueInOpenCvRange(h: number, hmin: number, hmax: number): boolean {
  if (hmin <= hmax) return h >= hmin && h <= hmax;
  return h >= hmin || h <= hmax;
}

export function validateHsvRange(r: HsvRange): string | null {
  const keys: (keyof HsvRange)[] = ["hmin", "hmax", "smin", "smax", "vmin", "vmax"];
  for (const k of keys) {
    if (!Number.isFinite(r[k])) return `${k} 无效`;
  }
  if (r.hmin < 0 || r.hmin > 180 || r.hmax < 0 || r.hmax > 180) return "H 范围须在 0–180（hmin>hmax 表示跨 0 环绕）";
  if (r.smin < 0 || r.smax > 255 || r.smin > r.smax) return "S 范围须在 0–255 且 lower≤upper";
  if (r.vmin < 0 || r.vmax > 255 || r.vmin > r.vmax) return "V 范围须在 0–255 且 lower≤upper";
  return null;
}

export interface HsvTolerance {
  h: number;
  s: number;
  v: number;
}

/** Expand inRange bounds around a sample. H is wrap-aware on OpenCV 0–180. */
export function expandHsvAroundSample(sample: { h: number; s: number; v: number }, tol: HsvTolerance): HsvRange {
  const th = Math.max(0, Math.round(tol.h));
  const ts = Math.max(0, Math.round(tol.s));
  const tv = Math.max(0, Math.round(tol.v));
  const h = Math.min(180, Math.max(0, Math.round(sample.h)));
  const s = Math.min(255, Math.max(0, Math.round(sample.s)));
  const v = Math.min(255, Math.max(0, Math.round(sample.v)));

  let hmin: number;
  let hmax: number;
  if (th >= 90) {
    hmin = 0;
    hmax = 180;
  } else {
    const lo = h - th;
    const hi = h + th;
    if (lo < 0) {
      hmin = 180 + lo;
      hmax = hi;
    } else if (hi > 180) {
      hmin = lo;
      hmax = hi - 180;
    } else {
      hmin = lo;
      hmax = hi;
    }
  }

  return {
    hmin: Math.min(180, Math.max(0, hmin)),
    hmax: Math.min(180, Math.max(0, hmax)),
    smin: Math.min(255, Math.max(0, s - ts)),
    smax: Math.min(255, Math.max(0, s + ts)),
    vmin: Math.min(255, Math.max(0, v - tv)),
    vmax: Math.min(255, Math.max(0, v + tv)),
  };
}

export function parseHsvRangeJson(raw: unknown): HsvRange | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const nums = ["hmin", "hmax", "smin", "smax", "vmin", "vmax"].map((k) => Number(o[k]));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const range: HsvRange = {
    hmin: nums[0]!,
    hmax: nums[1]!,
    smin: nums[2]!,
    smax: nums[3]!,
    vmin: nums[4]!,
    vmax: nums[5]!,
  };
  return validateHsvRange(range) ? null : range;
}

/** Apply inRange; returns grayscale mask ImageData (255 in-range, 0 otherwise). */
export function hsvInRangeMask(src: ImageData, range: HsvRange): ImageData {
  const out = new ImageData(src.width, src.height);
  const sp = src.data;
  const dp = out.data;
  for (let i = 0; i < sp.length; i += 4) {
    const { h, s, v } = rgbToHsvOpenCvInt(sp[i]!, sp[i + 1]!, sp[i + 2]!);
    const ok =
      hueInOpenCvRange(h, range.hmin, range.hmax) &&
      s >= range.smin &&
      s <= range.smax &&
      v >= range.vmin &&
      v <= range.vmax;
    const m = ok ? 255 : 0;
    dp[i] = m;
    dp[i + 1] = m;
    dp[i + 2] = m;
    dp[i + 3] = 255;
  }
  return out;
}

/** Overlay white mask on darkened original for preview. */
export function overlayMaskOnImage(src: ImageData, mask: ImageData, dim = 0.35): ImageData {
  const out = new ImageData(src.width, src.height);
  const sp = src.data;
  const mp = mask.data;
  const dp = out.data;
  for (let i = 0; i < sp.length; i += 4) {
    const on = mp[i]! > 127;
    if (on) {
      dp[i] = sp[i]!;
      dp[i + 1] = sp[i + 1]!;
      dp[i + 2] = sp[i + 2]!;
    } else {
      dp[i] = (sp[i]! * dim) | 0;
      dp[i + 1] = (sp[i + 1]! * dim) | 0;
      dp[i + 2] = (sp[i + 2]! * dim) | 0;
    }
    dp[i + 3] = 255;
  }
  return out;
}

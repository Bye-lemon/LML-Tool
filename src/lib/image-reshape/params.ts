/**
 * Canvas reshape without interpolative scaling of content:
 * - reinterpret: rewrap buffer when width*height equals source pixel count (OpenCV Mat::reshape spirit)
 * - crop: center-crop to target size
 * - pad: pad to target size with fill color
 */
export type ReshapeMode = "reinterpret" | "crop" | "pad";

export interface ImageReshapeParams {
  mode: ReshapeMode;
  width: number;
  height: number;
  /** Fill RGB for pad mode (0–255). */
  fillR: number;
  fillG: number;
  fillB: number;
}

export const RESHAPE_PARAM_LIMITS = {
  size: { min: 1, max: 8192 },
  fill: { min: 0, max: 255 },
} as const;

export function defaultImageReshapeParams(): ImageReshapeParams {
  return {
    mode: "pad",
    width: 640,
    height: 480,
    fillR: 0,
    fillG: 0,
    fillB: 0,
  };
}

export function validateImageReshapeParams(p: ImageReshapeParams, srcPixels?: number): string | null {
  if (!p || typeof p !== "object") return "参数无效";
  if (p.mode !== "reinterpret" && p.mode !== "crop" && p.mode !== "pad") return "mode 无效";
  const L = RESHAPE_PARAM_LIMITS;
  if (!Number.isFinite(p.width) || p.width < L.size.min || p.width > L.size.max) {
    return `宽须在 ${L.size.min}–${L.size.max}`;
  }
  if (!Number.isFinite(p.height) || p.height < L.size.min || p.height > L.size.max) {
    return `高须在 ${L.size.min}–${L.size.max}`;
  }
  for (const [name, v] of [
    ["fillR", p.fillR],
    ["fillG", p.fillG],
    ["fillB", p.fillB],
  ] as const) {
    if (!Number.isFinite(v) || v < L.fill.min || v > L.fill.max) return `${name} 须在 0–255`;
  }
  if (p.mode === "reinterpret" && srcPixels != null) {
    const need = Math.round(p.width) * Math.round(p.height);
    if (need !== srcPixels) {
      return `reinterpret 要求宽×高=${srcPixels}（当前 ${need}）`;
    }
  }
  return null;
}

export function parseImageReshapeParamsJson(raw: unknown): ImageReshapeParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultImageReshapeParams();
  const mode = o.mode === "reinterpret" || o.mode === "crop" || o.mode === "pad" ? o.mode : base.mode;
  const params: ImageReshapeParams = {
    mode,
    width: typeof o.width === "number" ? Math.round(o.width) : base.width,
    height: typeof o.height === "number" ? Math.round(o.height) : base.height,
    fillR: typeof o.fillR === "number" ? Math.round(o.fillR) : base.fillR,
    fillG: typeof o.fillG === "number" ? Math.round(o.fillG) : base.fillG,
    fillB: typeof o.fillB === "number" ? Math.round(o.fillB) : base.fillB,
  };
  return validateImageReshapeParams(params) ? null : params;
}

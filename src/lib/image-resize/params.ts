export type ResizeInterp = "nearest" | "bilinear";
export type ResizeMode = "absolute" | "scale";

export interface ImageResizeParams {
  mode: ResizeMode;
  /** Target width when mode=absolute. */
  width: number;
  /** Target height when mode=absolute. */
  height: number;
  /** Uniform scale when mode=scale. */
  scale: number;
  interp: ResizeInterp;
  /** When absolute: keep aspect and fit inside width×height (letterbox with black). */
  keepAspect: boolean;
}

export const RESIZE_PARAM_LIMITS = {
  size: { min: 1, max: 8192 },
  scale: { min: 0.05, max: 8 },
} as const;

export function defaultImageResizeParams(): ImageResizeParams {
  return {
    mode: "absolute",
    width: 640,
    height: 480,
    scale: 0.5,
    interp: "bilinear",
    keepAspect: true,
  };
}

export function validateImageResizeParams(p: ImageResizeParams): string | null {
  if (!p || typeof p !== "object") return "参数无效";
  if (p.mode !== "absolute" && p.mode !== "scale") return "mode 须为 absolute 或 scale";
  if (p.interp !== "nearest" && p.interp !== "bilinear") return "interp 无效";
  if (typeof p.keepAspect !== "boolean") return "keepAspect 须为布尔值";
  const L = RESIZE_PARAM_LIMITS;
  if (p.mode === "absolute") {
    if (!Number.isFinite(p.width) || p.width < L.size.min || p.width > L.size.max) {
      return `宽须在 ${L.size.min}–${L.size.max}`;
    }
    if (!Number.isFinite(p.height) || p.height < L.size.min || p.height > L.size.max) {
      return `高须在 ${L.size.min}–${L.size.max}`;
    }
  } else if (!Number.isFinite(p.scale) || p.scale < L.scale.min || p.scale > L.scale.max) {
    return `缩放须在 ${L.scale.min}–${L.scale.max}`;
  }
  return null;
}

export function parseImageResizeParamsJson(raw: unknown): ImageResizeParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultImageResizeParams();
  const mode = o.mode === "scale" || o.mode === "absolute" ? o.mode : base.mode;
  const interp = o.interp === "nearest" || o.interp === "bilinear" ? o.interp : base.interp;
  const params: ImageResizeParams = {
    mode,
    width: typeof o.width === "number" ? Math.round(o.width) : base.width,
    height: typeof o.height === "number" ? Math.round(o.height) : base.height,
    scale: typeof o.scale === "number" ? o.scale : base.scale,
    interp,
    keepAspect: typeof o.keepAspect === "boolean" ? o.keepAspect : base.keepAspect,
  };
  return validateImageResizeParams(params) ? null : params;
}

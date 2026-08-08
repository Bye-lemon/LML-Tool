import type { ClaheOptions, HistStretchOptions } from "./enhance";
import type { ColorSpaceId } from "./spaces";

export type ColorLabViewMode = "space" | "enhance";

export type EnhanceKind = "clahe" | "gamma" | "brightness" | "histEqualize" | "histStretch";

export interface ColorLabParams {
  viewMode: ColorLabViewMode;
  colorSpace: ColorSpaceId;
  enhance: EnhanceKind;
  clahe: ClaheOptions;
  gamma: number;
  brightness: number;
  contrast: number;
  histStretch: HistStretchOptions;
}

export function defaultColorLabParams(): ColorLabParams {
  return {
    viewMode: "space",
    colorSpace: "rgb",
    enhance: "clahe",
    clahe: { clipLimit: 40, tilesX: 8, tilesY: 8 },
    gamma: 1,
    brightness: 0,
    contrast: 1,
    histStretch: { lowPercentile: 1, highPercentile: 99 },
  };
}

const COLOR_SPACES: ColorSpaceId[] = ["rgb", "hsv", "lab", "ycrcb"];
const VIEW_MODES: ColorLabViewMode[] = ["space", "enhance"];
const ENHANCE_KINDS: EnhanceKind[] = ["clahe", "gamma", "brightness", "histEqualize", "histStretch"];

export function validateColorLabParams(p: ColorLabParams): string | null {
  if (!VIEW_MODES.includes(p.viewMode)) return "视图模式无效";
  if (!COLOR_SPACES.includes(p.colorSpace)) return "色彩空间无效";
  if (!ENHANCE_KINDS.includes(p.enhance)) return "增强类型无效";
  if (!Number.isFinite(p.clahe.clipLimit) || p.clahe.clipLimit < 1 || p.clahe.clipLimit > 200) {
    return "clipLimit 须在 1–200";
  }
  if (!Number.isFinite(p.clahe.tilesX) || p.clahe.tilesX < 1 || p.clahe.tilesX > 32) {
    return "tilesX 须在 1–32";
  }
  if (!Number.isFinite(p.clahe.tilesY) || p.clahe.tilesY < 1 || p.clahe.tilesY > 32) {
    return "tilesY 须在 1–32";
  }
  if (!Number.isFinite(p.gamma) || p.gamma < 0.1 || p.gamma > 5) return "gamma 须在 0.1–5";
  if (!Number.isFinite(p.brightness) || p.brightness < -255 || p.brightness > 255) {
    return "brightness 须在 -255–255";
  }
  if (!Number.isFinite(p.contrast) || p.contrast < 0 || p.contrast > 5) return "contrast 须在 0–5";
  if (
    !Number.isFinite(p.histStretch.lowPercentile) ||
    p.histStretch.lowPercentile < 0 ||
    p.histStretch.lowPercentile > 49
  ) {
    return "拉伸低百分位须在 0–49";
  }
  if (
    !Number.isFinite(p.histStretch.highPercentile) ||
    p.histStretch.highPercentile < 51 ||
    p.histStretch.highPercentile > 100
  ) {
    return "拉伸高百分位须在 51–100";
  }
  return null;
}

export function serializeColorLabParams(p: ColorLabParams): ColorLabParams {
  return {
    ...p,
    clahe: {
      clipLimit: Math.max(1, Math.min(200, Math.round(p.clahe.clipLimit))),
      tilesX: Math.max(1, Math.min(32, Math.round(p.clahe.tilesX))),
      tilesY: Math.max(1, Math.min(32, Math.round(p.clahe.tilesY))),
    },
    gamma: Math.max(0.1, Math.min(5, Math.round(p.gamma * 100) / 100)),
    brightness: Math.max(-255, Math.min(255, Math.round(p.brightness))),
    contrast: Math.max(0, Math.min(5, Math.round(p.contrast * 100) / 100)),
    histStretch: {
      lowPercentile: Math.max(0, Math.min(49, Math.round(p.histStretch.lowPercentile))),
      highPercentile: Math.max(51, Math.min(100, Math.round(p.histStretch.highPercentile))),
    },
  };
}

export function parseColorLabParamsJson(raw: unknown): ColorLabParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultColorLabParams();
  const viewMode =
    typeof o.viewMode === "string" && VIEW_MODES.includes(o.viewMode as ColorLabViewMode)
      ? (o.viewMode as ColorLabViewMode)
      : base.viewMode;
  const colorSpace =
    typeof o.colorSpace === "string" && COLOR_SPACES.includes(o.colorSpace as ColorSpaceId)
      ? (o.colorSpace as ColorSpaceId)
      : base.colorSpace;
  const enhance =
    typeof o.enhance === "string" && ENHANCE_KINDS.includes(o.enhance as EnhanceKind)
      ? (o.enhance as EnhanceKind)
      : base.enhance;
  const claheRaw = o.clahe && typeof o.clahe === "object" ? (o.clahe as Record<string, unknown>) : {};
  const stretchRaw =
    o.histStretch && typeof o.histStretch === "object" ? (o.histStretch as Record<string, unknown>) : {};
  const params: ColorLabParams = {
    viewMode,
    colorSpace,
    enhance,
    clahe: {
      clipLimit: Number(claheRaw.clipLimit ?? base.clahe.clipLimit),
      tilesX: Number(claheRaw.tilesX ?? base.clahe.tilesX),
      tilesY: Number(claheRaw.tilesY ?? base.clahe.tilesY),
    },
    gamma: Number(o.gamma ?? base.gamma),
    brightness: Number(o.brightness ?? base.brightness),
    contrast: Number(o.contrast ?? base.contrast),
    histStretch: {
      lowPercentile: Number(stretchRaw.lowPercentile ?? base.histStretch.lowPercentile),
      highPercentile: Number(stretchRaw.highPercentile ?? base.histStretch.highPercentile),
    },
  };
  return validateColorLabParams(params) ? null : params;
}

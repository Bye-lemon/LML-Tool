import type { HsvRange } from "./hsv";

export type HsvPresetId =
  | "black"
  | "gray"
  | "white"
  | "red_lower"
  | "red_upper"
  | "orange"
  | "yellow"
  | "green"
  | "cyan"
  | "blue"
  | "purple";

/** Ported from OpenCV_Debug HSVRangeDialog._preset: (hmin,hmax,smin,smax,vmin,vmax) */
export const HSV_PRESETS: Record<HsvPresetId, HsvRange & { label: string }> = {
  black: { label: "黑色", hmin: 0, hmax: 180, smin: 0, smax: 255, vmin: 0, vmax: 46 },
  gray: { label: "灰色", hmin: 0, hmax: 180, smin: 0, smax: 43, vmin: 46, vmax: 220 },
  white: { label: "白色", hmin: 0, hmax: 180, smin: 0, smax: 30, vmin: 221, vmax: 255 },
  red_lower: { label: "红(低)", hmin: 0, hmax: 10, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  red_upper: { label: "红(高)", hmin: 156, hmax: 180, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  orange: { label: "橙", hmin: 11, hmax: 25, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  yellow: { label: "黄", hmin: 26, hmax: 34, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  green: { label: "绿", hmin: 35, hmax: 77, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  cyan: { label: "青", hmin: 78, hmax: 99, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  blue: { label: "蓝", hmin: 100, hmax: 124, smin: 43, smax: 255, vmin: 46, vmax: 255 },
  purple: { label: "紫", hmin: 125, hmax: 155, smin: 43, smax: 255, vmin: 46, vmax: 255 },
};

export function applyHsvPreset(id: HsvPresetId): HsvRange {
  const p = HSV_PRESETS[id];
  return { hmin: p.hmin, hmax: p.hmax, smin: p.smin, smax: p.smax, vmin: p.vmin, vmax: p.vmax };
}

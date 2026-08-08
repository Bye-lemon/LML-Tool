/** Multi-space inRange (HSV / RGB / Lab / YCrCb). */

import { rgbToLab, rgbToYCrCb } from "@/lib/color-lab/spaces";
import { overlayMaskOnImage, rgbToHsvOpenCvInt } from "./hsv";

export type InRangeSpace = "hsv" | "rgb" | "lab" | "ycrcb";

/** Three-channel range; semantics depend on space. */
export interface ChannelRange3 {
  c0min: number;
  c0max: number;
  c1min: number;
  c1max: number;
  c2min: number;
  c2max: number;
}

export interface SpaceChannelMeta {
  space: InRangeSpace;
  label: string;
  channels: Array<{ key: string; label: string; min: number; max: number; step: number }>;
}

export const INRANGE_SPACE_META: Record<InRangeSpace, SpaceChannelMeta> = {
  hsv: {
    space: "hsv",
    label: "HSV",
    channels: [
      { key: "H", label: "H 色相", min: 0, max: 180, step: 1 },
      { key: "S", label: "S 饱和度", min: 0, max: 255, step: 1 },
      { key: "V", label: "V 明度", min: 0, max: 255, step: 1 },
    ],
  },
  rgb: {
    space: "rgb",
    label: "RGB",
    channels: [
      { key: "R", label: "R 红色", min: 0, max: 255, step: 1 },
      { key: "G", label: "G 绿色", min: 0, max: 255, step: 1 },
      { key: "B", label: "B 蓝色", min: 0, max: 255, step: 1 },
    ],
  },
  lab: {
    space: "lab",
    label: "Lab",
    channels: [
      { key: "L", label: "L 亮度", min: 0, max: 100, step: 1 },
      { key: "a", label: "a 绿–红", min: -128, max: 127, step: 1 },
      { key: "b", label: "b 蓝–黄", min: -128, max: 127, step: 1 },
    ],
  },
  ycrcb: {
    space: "ycrcb",
    label: "YCrCb",
    channels: [
      { key: "Y", label: "Y 亮度", min: 0, max: 255, step: 1 },
      { key: "Cr", label: "Cr 红色差", min: 0, max: 255, step: 1 },
      { key: "Cb", label: "Cb 蓝色差", min: 0, max: 255, step: 1 },
    ],
  },
};

export function defaultRangeForSpace(space: InRangeSpace): ChannelRange3 {
  const meta = INRANGE_SPACE_META[space];
  return {
    c0min: meta.channels[0]!.min,
    c0max: meta.channels[0]!.max,
    c1min: meta.channels[1]!.min,
    c1max: meta.channels[1]!.max,
    c2min: meta.channels[2]!.min,
    c2max: meta.channels[2]!.max,
  };
}

export function validateChannelRange3(space: InRangeSpace, r: ChannelRange3): string | null {
  const meta = INRANGE_SPACE_META[space];
  const triples: Array<[number, number, (typeof meta.channels)[0]]> = [
    [r.c0min, r.c0max, meta.channels[0]!],
    [r.c1min, r.c1max, meta.channels[1]!],
    [r.c2min, r.c2max, meta.channels[2]!],
  ];
  for (const [lo, hi, ch] of triples) {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return `${ch.label} 无效`;
    if (lo < ch.min || hi > ch.max || lo > hi) {
      return `${ch.label} 须在 ${ch.min}–${ch.max} 且 lower≤upper`;
    }
  }
  return null;
}

function pixelChannels(space: InRangeSpace, r: number, g: number, b: number): [number, number, number] {
  switch (space) {
    case "hsv": {
      const hsv = rgbToHsvOpenCvInt(r, g, b);
      return [hsv.h, hsv.s, hsv.v];
    }
    case "rgb":
      return [r, g, b];
    case "lab": {
      const lab = rgbToLab(r, g, b);
      return [lab.l, lab.a, lab.b];
    }
    case "ycrcb": {
      const ycc = rgbToYCrCb(r, g, b);
      return [ycc.y, ycc.cr, ycc.cb];
    }
  }
}

export function inRangeMask(src: ImageData, space: InRangeSpace, range: ChannelRange3): ImageData {
  const out = new ImageData(src.width, src.height);
  const sp = src.data;
  const dp = out.data;
  for (let i = 0; i < sp.length; i += 4) {
    const [c0, c1, c2] = pixelChannels(space, sp[i]!, sp[i + 1]!, sp[i + 2]!);
    const ok =
      c0 >= range.c0min &&
      c0 <= range.c0max &&
      c1 >= range.c1min &&
      c1 <= range.c1max &&
      c2 >= range.c2min &&
      c2 <= range.c2max;
    const m = ok ? 255 : 0;
    dp[i] = m;
    dp[i + 1] = m;
    dp[i + 2] = m;
    dp[i + 3] = 255;
  }
  return out;
}

export { overlayMaskOnImage };

export function parseInRangeJson(raw: unknown): { space: InRangeSpace; range: ChannelRange3 } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  // Backward compatible HSV keys
  if (o.hmin != null || o.space === "hsv" || o.space == null) {
    const space: InRangeSpace =
      typeof o.space === "string" && o.space in INRANGE_SPACE_META ? (o.space as InRangeSpace) : "hsv";
    if (space === "hsv" && o.hmin != null) {
      const range: ChannelRange3 = {
        c0min: Number(o.hmin),
        c0max: Number(o.hmax),
        c1min: Number(o.smin),
        c1max: Number(o.smax),
        c2min: Number(o.vmin),
        c2max: Number(o.vmax),
      };
      return validateChannelRange3(space, range) ? null : { space, range };
    }
  }
  const space =
    typeof o.space === "string" && o.space in INRANGE_SPACE_META ? (o.space as InRangeSpace) : null;
  if (!space) return null;
  const range: ChannelRange3 = {
    c0min: Number(o.c0min),
    c0max: Number(o.c0max),
    c1min: Number(o.c1min),
    c1max: Number(o.c1max),
    c2min: Number(o.c2min),
    c2max: Number(o.c2max),
  };
  return validateChannelRange3(space, range) ? null : { space, range };
}

export function serializeInRange(space: InRangeSpace, range: ChannelRange3): Record<string, unknown> {
  if (space === "hsv") {
    return {
      space,
      hmin: range.c0min,
      hmax: range.c0max,
      smin: range.c1min,
      smax: range.c1max,
      vmin: range.c2min,
      vmax: range.c2max,
    };
  }
  return { space, ...range };
}

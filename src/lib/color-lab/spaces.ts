import { rgbToHsvOpenCvInt } from "@/lib/hsv-threshold";

export interface ChannelSplitResult {
  channels: ImageData[];
  names: string[];
}

function clamp8(v: number): number {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return (v + 0.5) | 0;
}

function grayFromValues(width: number, height: number, values: Uint8Array): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0, i = 0; j < values.length; j++, i += 4) {
    const v = values[j]!;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  return new ImageData(data, width, height);
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function labF(t: number): number {
  const delta = 6 / 29;
  return t > delta ** 3 ? Math.cbrt(t) : t / (3 * delta ** 2) + 4 / 29;
}

/** RGB (sRGB) → CIE Lab, D65 white point. */
export function rgbToLab(r: number, g: number, b: number): { l: number; a: number; b: number } {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const x = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const z = R * 0.0193339 + G * 0.119192 + B * 0.9503041;
  const Xn = 0.95047;
  const Yn = 1.0;
  const Zn = 1.08883;
  const fx = labF(x / Xn);
  const fy = labF(y / Yn);
  const fz = labF(z / Zn);
  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/** OpenCV-style RGB → YCrCb (Y, Cr, Cb order in names). */
export function rgbToYCrCb(r: number, g: number, b: number): { y: number; cr: number; cb: number } {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cr = (r - y) * 0.713 + 128;
  const cb = (b - y) * 0.564 + 128;
  return { y: clamp8(y), cr: clamp8(cr), cb: clamp8(cb) };
}

export function splitRgb(img: ImageData): ChannelSplitResult {
  const { width, height, data } = img;
  const n = width * height;
  const r = new Uint8Array(n);
  const g = new Uint8Array(n);
  const b = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    r[j] = data[i]!;
    g[j] = data[i + 1]!;
    b[j] = data[i + 2]!;
  }
  return {
    channels: [grayFromValues(width, height, r), grayFromValues(width, height, g), grayFromValues(width, height, b)],
    names: ["R 红色分量", "G 绿色分量", "B 蓝色分量"],
  };
}

export function splitHsv(img: ImageData): ChannelSplitResult {
  const { width, height, data } = img;
  const n = width * height;
  const h = new Uint8Array(n);
  const s = new Uint8Array(n);
  const v = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const hsv = rgbToHsvOpenCvInt(data[i]!, data[i + 1]!, data[i + 2]!);
    // H: OpenCV 0–180 scaled to 0–255 for grayscale display
    h[j] = clamp8(Math.round((hsv.h / 180) * 255));
    s[j] = hsv.s;
    v[j] = hsv.v;
  }
  return {
    channels: [grayFromValues(width, height, h), grayFromValues(width, height, s), grayFromValues(width, height, v)],
    names: ["H 色相分量", "S 饱和度分量", "V 明度分量"],
  };
}

export function splitLab(img: ImageData): ChannelSplitResult {
  const { width, height, data } = img;
  const n = width * height;
  const l = new Uint8Array(n);
  const a = new Uint8Array(n);
  const b = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const lab = rgbToLab(data[i]!, data[i + 1]!, data[i + 2]!);
    l[j] = clamp8((lab.l / 100) * 255);
    a[j] = clamp8(lab.a + 128);
    b[j] = clamp8(lab.b + 128);
  }
  return {
    channels: [grayFromValues(width, height, l), grayFromValues(width, height, a), grayFromValues(width, height, b)],
    names: ["L* 亮度分量", "a* 绿–红分量", "b* 蓝–黄分量"],
  };
}

export function splitYCrCb(img: ImageData): ChannelSplitResult {
  const { width, height, data } = img;
  const n = width * height;
  const y = new Uint8Array(n);
  const cr = new Uint8Array(n);
  const cb = new Uint8Array(n);
  for (let j = 0, i = 0; j < n; j++, i += 4) {
    const ycc = rgbToYCrCb(data[i]!, data[i + 1]!, data[i + 2]!);
    y[j] = ycc.y;
    cr[j] = ycc.cr;
    cb[j] = ycc.cb;
  }
  return {
    channels: [grayFromValues(width, height, y), grayFromValues(width, height, cr), grayFromValues(width, height, cb)],
    names: ["Y 亮度分量", "Cr 红色差分量", "Cb 蓝色差分量"],
  };
}

export type ColorSpaceId = "rgb" | "hsv" | "lab" | "ycrcb";

const SPLITTERS: Record<ColorSpaceId, (img: ImageData) => ChannelSplitResult> = {
  rgb: splitRgb,
  hsv: splitHsv,
  lab: splitLab,
  ycrcb: splitYCrCb,
};

export function splitColorSpace(img: ImageData, space: ColorSpaceId): ChannelSplitResult {
  return SPLITTERS[space](img);
}

/** Lay out channel previews in a labeled grid (2 columns). */
export function composeChannelGrid(
  channels: ImageData[],
  names: string[],
  options?: { columns?: number; gap?: number; labelHeight?: number },
): ImageData {
  if (channels.length === 0) throw new Error("无通道可合成");
  const columns = Math.max(1, options?.columns ?? 2);
  const gap = options?.gap ?? 4;
  const labelHeight = options?.labelHeight ?? 0;
  const cellW = channels[0]!.width;
  const cellH = channels[0]!.height + labelHeight;
  const rows = Math.ceil(channels.length / columns);
  const outW = columns * cellW + (columns - 1) * gap;
  const outH = rows * cellH + (rows - 1) * gap;
  const out = new ImageData(outW, outH);
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    p[i] = 24;
    p[i + 1] = 24;
    p[i + 2] = 24;
    p[i + 3] = 255;
  }
  for (let idx = 0; idx < channels.length; idx++) {
    const col = idx % columns;
    const row = Math.floor(idx / columns);
    const x0 = col * (cellW + gap);
    const y0 = row * (cellH + gap) + labelHeight;
    const ch = channels[idx]!;
    const cp = ch.data;
    for (let y = 0; y < ch.height; y++) {
      for (let x = 0; x < ch.width; x++) {
        const si = (y * ch.width + x) * 4;
        const di = ((y0 + y) * outW + (x0 + x)) * 4;
        p[di] = cp[si]!;
        p[di + 1] = cp[si + 1]!;
        p[di + 2] = cp[si + 2]!;
        p[di + 3] = 255;
      }
    }
    if (labelHeight > 0 && names[idx]) {
      // Simple bar tint per channel for visual separation (no text rasterization).
      const tint = 40 + idx * 30;
      for (let ly = 0; ly < labelHeight; ly++) {
        for (let lx = 0; lx < cellW; lx++) {
          const di = ((row * (cellH + gap) + ly) * outW + (x0 + lx)) * 4;
          p[di] = tint;
          p[di + 1] = tint;
          p[di + 2] = tint + 20;
        }
      }
    }
  }
  return out;
}

/** Side-by-side before / after composite. */
export function composeBeforeAfter(before: ImageData, after: ImageData, gap = 4): ImageData {
  const h = Math.max(before.height, after.height);
  const outW = before.width + gap + after.width;
  const out = new ImageData(outW, h);
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    p[i] = 24;
    p[i + 1] = 24;
    p[i + 2] = 24;
    p[i + 3] = 255;
  }
  const blit = (src: ImageData, xOff: number) => {
    const sp = src.data;
    const yOff = ((h - src.height) / 2) | 0;
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const si = (y * src.width + x) * 4;
        const di = ((yOff + y) * outW + (xOff + x)) * 4;
        p[di] = sp[si]!;
        p[di + 1] = sp[si + 1]!;
        p[di + 2] = sp[si + 2]!;
        p[di + 3] = 255;
      }
    }
  };
  blit(before, 0);
  blit(after, before.width + gap);
  return out;
}

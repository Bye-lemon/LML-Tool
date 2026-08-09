/** Pure before/after compose helpers for visual compare preview. */

export type VisualCompareMode = "side-by-side" | "wipe" | "overlay";

export const DEFAULT_OVERLAY_ALPHA = 0.45;
export const DEFAULT_WIPE_RATIO = 0.5;

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Column index where wipe switches from before → after (left = before). */
export function wipeSplitX(width: number, wipeRatio: number): number {
  if (width <= 0) return 0;
  return Math.floor(clamp01(wipeRatio) * width);
}

/** Which source owns pixel column `x` under a vertical wipe. */
export function pickWipeSource(x: number, width: number, wipeRatio: number): "before" | "after" {
  return x < wipeSplitX(width, wipeRatio) ? "before" : "after";
}

function fillBackground(out: ImageData, r = 24, g = 24, b = 24): void {
  const p = out.data;
  for (let i = 0; i < p.length; i += 4) {
    p[i] = r;
    p[i + 1] = g;
    p[i + 2] = b;
    p[i + 3] = 255;
  }
}

function samplePixel(src: ImageData, x: number, y: number): [number, number, number, number] | null {
  if (x < 0 || y < 0 || x >= src.width || y >= src.height) return null;
  const i = (y * src.width + x) * 4;
  const d = src.data;
  return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
}

/**
 * Vertical wipe: left = before, right = after.
 * Output size is the max of both dimensions; missing samples stay on the fill.
 */
export function composeWipe(before: ImageData, after: ImageData, wipeRatio = DEFAULT_WIPE_RATIO): ImageData {
  const outW = Math.max(before.width, after.width);
  const outH = Math.max(before.height, after.height);
  const out = new ImageData(outW, outH);
  fillBackground(out);
  const split = wipeSplitX(outW, wipeRatio);
  const p = out.data;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const src = x < split ? before : after;
      const px = samplePixel(src, x, y);
      if (!px) continue;
      const di = (y * outW + x) * 4;
      p[di] = px[0];
      p[di + 1] = px[1];
      p[di + 2] = px[2];
      p[di + 3] = 255;
    }
  }
  return out;
}

/**
 * Alpha-blend `after` over `before`.
 * For mask-like after images this is a simple transparency preview (not mask-aware dimming).
 */
export function composeOverlay(before: ImageData, after: ImageData, overlayAlpha = DEFAULT_OVERLAY_ALPHA): ImageData {
  const a = clamp01(overlayAlpha);
  const inv = 1 - a;
  const outW = Math.min(before.width, after.width);
  const outH = Math.min(before.height, after.height);
  const out = new ImageData(outW, outH);
  const bp = before.data;
  const ap = after.data;
  const p = out.data;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const bi = (y * before.width + x) * 4;
      const ai = (y * after.width + x) * 4;
      const di = (y * outW + x) * 4;
      p[di] = Math.round(bp[bi]! * inv + ap[ai]! * a);
      p[di + 1] = Math.round(bp[bi + 1]! * inv + ap[ai + 1]! * a);
      p[di + 2] = Math.round(bp[bi + 2]! * inv + ap[ai + 2]! * a);
      p[di + 3] = 255;
    }
  }
  return out;
}

/** Side-by-side before / after composite (gap filled with dark gray). */
export function composeSideBySide(before: ImageData, after: ImageData, gap = 4): ImageData {
  const h = Math.max(before.height, after.height);
  const outW = before.width + gap + after.width;
  const out = new ImageData(outW, h);
  fillBackground(out);
  const p = out.data;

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

export function composeCompare(
  before: ImageData,
  after: ImageData,
  mode: VisualCompareMode,
  options?: { wipeRatio?: number; overlayAlpha?: number; gap?: number },
): ImageData {
  switch (mode) {
    case "wipe":
      return composeWipe(before, after, options?.wipeRatio ?? DEFAULT_WIPE_RATIO);
    case "overlay":
      return composeOverlay(before, after, options?.overlayAlpha ?? DEFAULT_OVERLAY_ALPHA);
    case "side-by-side":
    default:
      return composeSideBySide(before, after, options?.gap ?? 4);
  }
}

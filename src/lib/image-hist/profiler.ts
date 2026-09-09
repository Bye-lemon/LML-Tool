import { rgbToHsvOpenCvInt } from "@/lib/hsv-threshold";
import { luminance } from "@/lib/visual/image-io";
import { canvasThemeColor } from "@/lib/canvas-theme";

export interface ImagePoint {
  x: number;
  y: number;
}

export interface PixelRgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface PixelProbe extends PixelRgb, ImagePoint {
  h: number;
  s: number;
  v: number;
  gray: number;
}

export interface GrayLineProfile {
  from: ImagePoint;
  to: ImagePoint;
  /** Grayscale samples along the segment (inclusive endpoints when in bounds). */
  samples: number[];
  lengthPx: number;
}

/** Sample a single pixel from ImageData at integer image coords. */
export function samplePixelAt(img: ImageData, x: number, y: number): PixelRgb | null {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return null;
  const i = (yi * img.width + xi) * 4;
  const d = img.data;
  return { r: d[i]!, g: d[i + 1]!, b: d[i + 2]!, a: d[i + 3]! };
}

/** RGB + OpenCV HSV int + Rec.601 gray at integer image coords. */
export function probePixelAt(img: ImageData, x: number, y: number): PixelProbe | null {
  const rgb = samplePixelAt(img, x, y);
  if (!rgb) return null;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const hsv = rgbToHsvOpenCvInt(rgb.r, rgb.g, rgb.b);
  return {
    x: xi,
    y: yi,
    ...rgb,
    h: hsv.h,
    s: hsv.s,
    v: hsv.v,
    gray: luminance(rgb.r, rgb.g, rgb.b),
  };
}

/**
 * Map canvas display (client) coords to integer image coords.
 * Same pattern as HSV eyedropper `sampleSourceAt`.
 */
export function mapClientToImage(
  source: ImageData,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
): ImagePoint | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) {
    return null;
  }
  const x = Math.min(source.width - 1, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * source.width)));
  const y = Math.min(source.height - 1, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * source.height)));
  return { x, y };
}

/** Probe pixel under cursor using canvas display mapping. */
export function sampleSourceAt(
  source: ImageData,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
): PixelProbe | null {
  const pt = mapClientToImage(source, clientX, clientY, canvas);
  if (!pt) return null;
  return probePixelAt(source, pt.x, pt.y);
}

/**
 * Extract a square neighborhood for magnifier rendering.
 * Out-of-bounds cells are filled with transparent black.
 */
export function extractMagnifierPatch(img: ImageData, cx: number, cy: number, radius: number): ImageData {
  const r = Math.max(0, Math.floor(radius));
  const side = r * 2 + 1;
  const out = new ImageData(side, side);
  const od = out.data;
  const sd = img.data;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const sx = Math.floor(cx) + dx;
      const sy = Math.floor(cy) + dy;
      const oi = ((dy + r) * side + (dx + r)) * 4;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) {
        od[oi] = 0;
        od[oi + 1] = 0;
        od[oi + 2] = 0;
        od[oi + 3] = 0;
        continue;
      }
      const si = (sy * img.width + sx) * 4;
      od[oi] = sd[si]!;
      od[oi + 1] = sd[si + 1]!;
      od[oi + 2] = sd[si + 2]!;
      od[oi + 3] = sd[si + 3]!;
    }
  }
  return out;
}

function clampInt(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v)));
}

/**
 * Sample grayscale along the segment from (x0,y0) to (x1,y1).
 * Uses ~1px steps so length ≈ Euclidean distance in samples (inclusive).
 */
export function computeGrayLineProfile(
  img: ImageData,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  maxSamples = 4096,
): GrayLineProfile {
  const ax = clampInt(x0, 0, img.width - 1);
  const ay = clampInt(y0, 0, img.height - 1);
  const bx = clampInt(x1, 0, img.width - 1);
  const by = clampInt(y1, 0, img.height - 1);
  const dx = bx - ax;
  const dy = by - ay;
  const lengthPx = Math.hypot(dx, dy);
  // Inclusive endpoints: distance D → ceil(D)+1 samples; zero-length → 1 sample.
  const count = lengthPx === 0 ? 1 : Math.min(maxSamples, Math.ceil(lengthPx) + 1);
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    const x = Math.round(ax + dx * t);
    const y = Math.round(ay + dy * t);
    const px = samplePixelAt(img, x, y);
    samples.push(px ? luminance(px.r, px.g, px.b) : 0);
  }
  return {
    from: { x: ax, y: ay },
    to: { x: bx, y: by },
    samples,
    lengthPx,
  };
}

/** Draw a simple grayscale profile polyline into a canvas. */
export function drawGrayProfile(
  canvas: HTMLCanvasElement,
  samples: number[],
  color = canvasThemeColor(canvas, "--foreground"),
) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = canvasThemeColor(canvas, "--muted");
  ctx.fillRect(0, 0, w, h);

  if (samples.length === 0) {
    ctx.fillStyle = canvasThemeColor(canvas, "--muted-foreground");
    ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("no profile", 8, 16);
    return;
  }

  const padTop = 22;
  const padBottom = 8;
  const padX = 8;
  const plotH = h - padTop - padBottom;
  const plotW = w - padX * 2;

  ctx.fillStyle = canvasThemeColor(canvas, "--muted-foreground");
  ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(`gray profile · ${samples.length} samples`, padX, 14);

  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const x = padX + (samples.length === 1 ? 0 : (i / (samples.length - 1)) * plotW);
    const y = padTop + plotH - (samples[i]! / 255) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

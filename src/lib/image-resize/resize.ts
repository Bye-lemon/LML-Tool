import type { ImageResizeParams, ResizeInterp } from "./params";
import { validateImageResizeParams } from "./params";

function sampleNearest(img: ImageData, x: number, y: number): [number, number, number, number] {
  const xx = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const yy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const i = (yy * img.width + xx) * 4;
  const d = img.data;
  return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
}

function sampleBilinear(img: ImageData, x: number, y: number): [number, number, number, number] {
  const { width: w, height: h, data } = img;
  if (w <= 1 || h <= 1) return sampleNearest(img, x, y);
  const cx = Math.max(0, Math.min(w - 1.001, x));
  const cy = Math.max(0, Math.min(h - 1.001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const top = data[i00 + c]! + (data[i10 + c]! - data[i00 + c]!) * fx;
    const bot = data[i01 + c]! + (data[i11 + c]! - data[i01 + c]!) * fx;
    out[c] = Math.round(top + (bot - top) * fy);
  }
  return out;
}

function sample(img: ImageData, x: number, y: number, interp: ResizeInterp) {
  return interp === "nearest" ? sampleNearest(img, x, y) : sampleBilinear(img, x, y);
}

export function resolveResizeOutputSize(
  srcW: number,
  srcH: number,
  params: ImageResizeParams,
): { outW: number; outH: number; drawW: number; drawH: number; offsetX: number; offsetY: number } {
  if (params.mode === "scale") {
    const outW = Math.max(1, Math.round(srcW * params.scale));
    const outH = Math.max(1, Math.round(srcH * params.scale));
    return { outW, outH, drawW: outW, drawH: outH, offsetX: 0, offsetY: 0 };
  }
  const tw = Math.max(1, Math.round(params.width));
  const th = Math.max(1, Math.round(params.height));
  if (!params.keepAspect) {
    return { outW: tw, outH: th, drawW: tw, drawH: th, offsetX: 0, offsetY: 0 };
  }
  const scale = Math.min(tw / srcW, th / srcH);
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  return {
    outW: tw,
    outH: th,
    drawW,
    drawH,
    offsetX: Math.floor((tw - drawW) / 2),
    offsetY: Math.floor((th - drawH) / 2),
  };
}

/** OpenCV-style resize with optional letterbox when keepAspect+absolute. */
export function runImageResize(src: ImageData, params: ImageResizeParams): ImageData {
  const err = validateImageResizeParams(params);
  if (err) throw new Error(err);
  const { outW, outH, drawW, drawH, offsetX, offsetY } = resolveResizeOutputSize(src.width, src.height, params);
  const out = new ImageData(outW, outH);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 0;
    d[i + 1] = 0;
    d[i + 2] = 0;
    d[i + 3] = 255;
  }
  for (let y = 0; y < drawH; y++) {
    for (let x = 0; x < drawW; x++) {
      const sx = ((x + 0.5) * src.width) / drawW - 0.5;
      const sy = ((y + 0.5) * src.height) / drawH - 0.5;
      const [r, g, b, a] = sample(src, sx, sy, params.interp);
      const di = ((y + offsetY) * outW + (x + offsetX)) * 4;
      d[di] = r;
      d[di + 1] = g;
      d[di + 2] = b;
      d[di + 3] = a;
    }
  }
  return out;
}

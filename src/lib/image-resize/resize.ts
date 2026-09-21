import type { ImageResizeParams } from "./params";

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

import type { ImageReshapeParams } from "./params";
import { validateImageReshapeParams } from "./params";

function fillCanvas(out: ImageData, r: number, g: number, b: number): void {
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = 255;
  }
}

function blit(
  src: ImageData,
  out: ImageData,
  srcX: number,
  srcY: number,
  copyW: number,
  copyH: number,
  dstX: number,
  dstY: number,
): void {
  for (let y = 0; y < copyH; y++) {
    const sy = srcY + y;
    const dy = dstY + y;
    if (sy < 0 || dy < 0 || sy >= src.height || dy >= out.height) continue;
    for (let x = 0; x < copyW; x++) {
      const sx = srcX + x;
      const dx = dstX + x;
      if (sx < 0 || dx < 0 || sx >= src.width || dx >= out.width) continue;
      const si = (sy * src.width + sx) * 4;
      const di = (dy * out.width + dx) * 4;
      out.data[di] = src.data[si]!;
      out.data[di + 1] = src.data[si + 1]!;
      out.data[di + 2] = src.data[si + 2]!;
      out.data[di + 3] = src.data[si + 3]!;
    }
  }
}

/** Non-scaling canvas reshape: reinterpret / center-crop / pad. */
export function runImageReshape(src: ImageData, params: ImageReshapeParams): ImageData {
  const tw = Math.max(1, Math.round(params.width));
  const th = Math.max(1, Math.round(params.height));
  const err = validateImageReshapeParams({ ...params, width: tw, height: th }, src.width * src.height);
  if (err) throw new Error(err);

  if (params.mode === "reinterpret") {
    // Same pixel count: rewrap RGBA buffer row-major.
    return new ImageData(new Uint8ClampedArray(src.data), tw, th);
  }

  const out = new ImageData(tw, th);
  fillCanvas(out, params.fillR, params.fillG, params.fillB);

  if (params.mode === "crop") {
    const srcX = Math.max(0, Math.floor((src.width - tw) / 2));
    const srcY = Math.max(0, Math.floor((src.height - th) / 2));
    const copyW = Math.min(tw, src.width);
    const copyH = Math.min(th, src.height);
    const dstX = tw > src.width ? Math.floor((tw - src.width) / 2) : 0;
    const dstY = th > src.height ? Math.floor((th - src.height) / 2) : 0;
    blit(src, out, srcX, srcY, copyW, copyH, dstX, dstY);
    return out;
  }

  // pad: place source centered on larger (or clipped) canvas without scaling
  const dstX = Math.floor((tw - src.width) / 2);
  const dstY = Math.floor((th - src.height) / 2);
  const srcX = dstX < 0 ? -dstX : 0;
  const srcY = dstY < 0 ? -dstY : 0;
  const copyW = Math.min(src.width - srcX, tw - Math.max(0, dstX));
  const copyH = Math.min(src.height - srcY, th - Math.max(0, dstY));
  blit(src, out, srcX, srcY, copyW, copyH, Math.max(0, dstX), Math.max(0, dstY));
  return out;
}

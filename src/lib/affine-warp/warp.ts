import type { AffineWarpParams } from "./params";
import { sampleNearest, type GeometrySampling } from "@/lib/visual/geometry-sampling";
import { validateAffineWarpParams } from "./params";
import { applyAffine, buildAffineMatrix, invertAffine2x3, type AffineMatrix2x3 } from "./matrix";

function sampleBilinear(img: ImageData, x: number, y: number): [number, number, number, number] {
  const { width: w, height: h, data } = img;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return [0, 0, 0, 0];

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const x1 = x0 + 1;
  const y1 = y0 + 1;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const v00 = data[i00 + c]!;
    const v10 = data[i10 + c]!;
    const v01 = data[i01 + c]!;
    const v11 = data[i11 + c]!;
    const top = v00 + (v10 - v00) * fx;
    const bot = v01 + (v11 - v01) * fx;
    out[c] = Math.round(top + (bot - top) * fy);
  }
  return out;
}

/**
 * Output sizing:
 * - **fit** (default): AABB of the four transformed source corners; matrix is
 *   shifted so the bbox origin is (0,0). Content is not clipped by rotation.
 * - **fixed**: `outW`×`outH` when provided, otherwise source width×height
 *   (may clip after rotate/scale/translate).
 */
export function resolveAffineOutput(
  params: AffineWarpParams,
  imgW: number,
  imgH: number,
  forward: AffineMatrix2x3,
): { outW: number; outH: number; matrix: AffineMatrix2x3 } {
  const mode = params.outputMode ?? "fit";

  if (mode === "fixed") {
    const outW = Math.max(1, Math.round(params.outW ?? imgW));
    const outH = Math.max(1, Math.round(params.outH ?? imgH));
    return { outW, outH, matrix: forward };
  }

  const corners = [
    applyAffine(forward, 0, 0),
    applyAffine(forward, imgW, 0),
    applyAffine(forward, imgW, imgH),
    applyAffine(forward, 0, imgH),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const outW = Math.max(1, Math.ceil(maxX - minX));
  const outH = Math.max(1, Math.ceil(maxY - minY));
  // Shift so AABB top-left maps to (0,0)
  const matrix: AffineMatrix2x3 = [
    forward[0],
    forward[1],
    forward[2] - minX,
    forward[3],
    forward[4],
    forward[5] - minY,
  ];
  return { outW, outH, matrix };
}

/** Warp with src→dst matrix M via inverse mapping. */
export function warpAffine(
  img: ImageData,
  M: AffineMatrix2x3,
  outW: number,
  outH: number,
  sampling: GeometrySampling = {},
): ImageData {
  const Minv = invertAffine2x3(M);
  const out = new ImageData(outW, outH);
  const dst = out.data;
  const [a, b, tx, c, d, ty] = Minv;
  const sample = sampling.interp === "nearest" ? sampleNearest : sampleBilinear;

  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const x = a * u + b * v + tx;
      const y = c * u + d * v + ty;
      const [r, g, bch, alpha] = sample(img, x, y);
      const di = (v * outW + u) * 4;
      dst[di] = r;
      dst[di + 1] = g;
      dst[di + 2] = bch;
      dst[di + 3] = sampling.opaqueBackground ? 255 : alpha;
    }
  }
  return out;
}

export interface AffineWarpResult {
  image: ImageData;
  matrix: AffineMatrix2x3;
  outW: number;
  outH: number;
}

export function runAffineWarp(img: ImageData, params: AffineWarpParams): AffineWarpResult {
  const err = validateAffineWarpParams(params);
  if (err) throw new Error(err);
  const forward = buildAffineMatrix(params, img.width, img.height);
  const { outW, outH, matrix } = resolveAffineOutput(params, img.width, img.height, forward);
  const image = warpAffine(img, matrix, outW, outH, params);
  return { image, matrix, outW, outH };
}

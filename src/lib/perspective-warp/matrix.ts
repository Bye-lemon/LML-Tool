import type { Point } from "./params";
import { sampleNearest, type GeometrySampling } from "@/lib/visual/geometry-sampling";

/** Solve Ax = b with partial pivoting (square A). */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const m = A.map((row, i) => [...row, b[i]!]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) throw new Error("单应矩阵求解失败：退化四边形");
    if (pivot !== col) {
      const tmp = m[col]!;
      m[col] = m[pivot]!;
      m[pivot] = tmp;
    }
    const div = m[col]![col]!;
    for (let j = col; j <= n; j++) m[col]![j]! /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row]![col]!;
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) m[row]![j]! -= factor * m[col]![j]!;
    }
  }
  return m.map((row) => row[n]!);
}

/**
 * Compute 3×3 homography mapping src quad → dst quad (row-major, h33 = 1).
 * Point order: TL, TR, BR, BL.
 */
export function getPerspectiveTransform(src: Point[], dst: Point[]): number[] {
  if (src.length !== 4 || dst.length !== 4) throw new Error("需要 4 个对应点");
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]!;
    const { x: u, y: v } = dst[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinearSystem(A, b);
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1];
}

export function invert3x3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("单应矩阵不可逆");
  const invDet = 1 / det;
  return [A * invDet, D * invDet, G * invDet, B * invDet, E * invDet, H * invDet, C * invDet, F * invDet, I * invDet];
}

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

/** Warp image using homography H (src → dst); output size outW × outH. */
export function warpPerspective(
  img: ImageData,
  H: number[],
  outW: number,
  outH: number,
  sampling: GeometrySampling = {},
): ImageData {
  const Hinv = invert3x3(H);
  const out = new ImageData(outW, outH);
  const dst = out.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hinv;
  const sample = sampling.interp === "nearest" ? sampleNearest : sampleBilinear;

  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const xp = h0 * u + h1 * v + h2;
      const yp = h3 * u + h4 * v + h5;
      const wp = h6 * u + h7 * v + h8;
      const x = xp / wp;
      const y = yp / wp;
      const [r, g, b, a] = sample(img, x, y);
      const di = (v * outW + u) * 4;
      dst[di] = r;
      dst[di + 1] = g;
      dst[di + 2] = b;
      dst[di + 3] = sampling.opaqueBackground ? 255 : a;
    }
  }
  return out;
}

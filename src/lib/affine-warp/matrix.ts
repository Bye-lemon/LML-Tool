import type { AffineWarpParams } from "./params";

/** Row-major 2×3: [a, b, tx, c, d, ty] → x' = a x + b y + tx, y' = c x + d y + ty */
export type AffineMatrix2x3 = [number, number, number, number, number, number];

type Mat3 = [number, number, number, number, number, number, number, number, number];

const I3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function mul3(A: Mat3, B: Mat3): Mat3 {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6],
    A[0] * B[1] + A[1] * B[4] + A[2] * B[7],
    A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6],
    A[3] * B[1] + A[4] * B[4] + A[5] * B[7],
    A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6],
    A[6] * B[1] + A[7] * B[4] + A[8] * B[7],
    A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

function to2x3(m: Mat3): AffineMatrix2x3 {
  return [m[0], m[1], m[2], m[3], m[4], m[5]];
}

function translate(tx: number, ty: number): Mat3 {
  return [1, 0, tx, 0, 1, ty, 0, 0, 1];
}

function scale(sx: number, sy: number): Mat3 {
  return [sx, 0, 0, 0, sy, 0, 0, 0, 1];
}

function rotate(rad: number): Mat3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Horizontal shear: x' = x + k y */
function shearX(k: number): Mat3 {
  return [1, k, 0, 0, 1, 0, 0, 0, 1];
}

export function applyAffine(m: AffineMatrix2x3, x: number, y: number): { x: number; y: number } {
  return {
    x: m[0] * x + m[1] * y + m[2],
    y: m[3] * x + m[4] * y + m[5],
  };
}

export function invertAffine2x3(m: AffineMatrix2x3): AffineMatrix2x3 {
  const [a, b, tx, c, d, ty] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new Error("仿射矩阵不可逆");
  const invDet = 1 / det;
  const ia = d * invDet;
  const ib = -b * invDet;
  const ic = -c * invDet;
  const id = a * invDet;
  return [ia, ib, -(ia * tx + ib * ty), ic, id, -(ic * tx + id * ty)];
}

/**
 * Build src→dst 2×3 matrix about image center:
 * T(cx+tx, cy+ty) · R · ShearX · Scale(±s) · T(-cx, -cy)
 */
export function buildAffineMatrix(params: AffineWarpParams, imgW: number, imgH: number): AffineMatrix2x3 {
  const cx = imgW / 2;
  const cy = imgH / 2;
  const sx = params.scale * (params.flipH ? -1 : 1);
  const sy = params.scale * (params.flipV ? -1 : 1);
  const shx = params.shearX ?? 0;
  const rad = (params.rotationDeg * Math.PI) / 180;

  let M = I3;
  M = mul3(translate(-cx, -cy), M);
  M = mul3(scale(sx, sy), M);
  M = mul3(shearX(shx), M);
  M = mul3(rotate(rad), M);
  M = mul3(translate(cx + params.translateX, cy + params.translateY), M);
  return to2x3(M);
}

export function formatAffineMatrix(m: AffineMatrix2x3, digits = 6): string {
  const f = (n: number) => {
    const t = Number(n.toFixed(digits));
    return Object.is(t, -0) ? 0 : t;
  };
  return [`[${f(m[0])}, ${f(m[1])}, ${f(m[2])}]`, `[${f(m[3])}, ${f(m[4])}, ${f(m[5])}]`].join("\n");
}

export function matrixToJson(m: AffineMatrix2x3): number[][] {
  return [
    [m[0], m[1], m[2]],
    [m[3], m[4], m[5]],
  ];
}

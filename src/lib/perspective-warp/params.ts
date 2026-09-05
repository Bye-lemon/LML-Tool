export interface Point {
  x: number;
  y: number;
}

export interface PerspectiveWarpParams extends GeometrySampling {
  points: Point[];
  outW: number;
  outH: number;
}

export const DEFAULT_OUTPUT_SIZE = { width: 1000, height: 1414 } as const;

/** TL → TR → BR → BL */
export function defaultInsetQuad(imgW: number, imgH: number, inset = 0.1): Point[] {
  const mx = imgW * inset;
  const my = imgH * inset;
  return [
    { x: mx, y: my },
    { x: imgW - mx, y: my },
    { x: imgW - mx, y: imgH - my },
    { x: mx, y: imgH - my },
  ];
}

export function destinationQuad(outW: number, outH: number): Point[] {
  return [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];
}

function dist(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** Estimate output size from average opposite edge lengths of the quad. */
export function outputSizeFromQuad(points: Point[]): { width: number; height: number } {
  const top = dist(points[0]!, points[1]!);
  const bottom = dist(points[3]!, points[2]!);
  const left = dist(points[0]!, points[3]!);
  const right = dist(points[1]!, points[2]!);
  const width = Math.max(1, Math.round((top + bottom) / 2));
  const height = Math.max(1, Math.round((left + right) / 2));
  return { width, height };
}

export function defaultOutputSize(points?: Point[]): { width: number; height: number } {
  if (points && points.length === 4) return outputSizeFromQuad(points);
  return { ...DEFAULT_OUTPUT_SIZE };
}

function quadArea(points: Point[]): number {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % 4]!;
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

export function validateQuadPoints(points: Point[], imgW?: number, imgH?: number): string | null {
  if (!Array.isArray(points) || points.length !== 4) return "需要 4 个角点";
  for (let i = 0; i < 4; i++) {
    const p = points[i];
    if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return `角点 ${i + 1} 坐标无效`;
    }
    if (imgW != null && imgH != null) {
      if (p.x < 0 || p.y < 0 || p.x > imgW || p.y > imgH) return `角点 ${i + 1} 超出图像范围`;
    }
  }
  if (quadArea(points) < 1) return "四边形面积过小";
  return null;
}

export function validateOutputSize(outW: number, outH: number): string | null {
  if (!Number.isFinite(outW) || !Number.isFinite(outH)) return "输出尺寸无效";
  if (outW < 1 || outH < 1) return "输出宽高须 ≥ 1";
  if (outW > 8192 || outH > 8192) return "输出尺寸过大（最大 8192）";
  return null;
}

export function validatePerspectiveWarpParams(
  params: PerspectiveWarpParams,
  imgW?: number,
  imgH?: number,
): string | null {
  const quadErr = validateQuadPoints(params.points, imgW, imgH);
  if (quadErr) return quadErr;
  return validateOutputSize(params.outW, params.outH) ?? validateGeometrySampling(params);
}

function parsePoint(raw: unknown): Point | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { x?: unknown; y?: unknown };
  if (typeof o.x !== "number" || typeof o.y !== "number") return null;
  if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
  return { x: o.x, y: o.y };
}

export function parsePerspectiveWarpJson(raw: unknown): PerspectiveWarpParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { points?: unknown; outW?: unknown; outH?: unknown; interp?: unknown; opaqueBackground?: unknown };
  if (!Array.isArray(o.points) || o.points.length !== 4) return null;
  const points: Point[] = [];
  for (const p of o.points) {
    const pt = parsePoint(p);
    if (!pt) return null;
    points.push(pt);
  }
  if (typeof o.outW !== "number" || typeof o.outH !== "number") return null;
  const params: PerspectiveWarpParams = { points, outW: o.outW, outH: o.outH };
  if (o.interp !== undefined) {
    if (o.interp !== "nearest" && o.interp !== "bilinear") return null;
    params.interp = o.interp;
  }
  if (o.opaqueBackground !== undefined) {
    if (typeof o.opaqueBackground !== "boolean") return null;
    params.opaqueBackground = o.opaqueBackground;
  }
  return validatePerspectiveWarpParams(params) ? null : params;
}

export function serializePerspectiveWarpParams(params: PerspectiveWarpParams): string {
  return JSON.stringify(params, null, 2);
}
import { validateGeometrySampling, type GeometrySampling } from "@/lib/visual/geometry-sampling";

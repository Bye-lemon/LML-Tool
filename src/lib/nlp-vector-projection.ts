import type { ProjectionPoint, VectorAnalysis, VectorDataset, VectorHit } from "./nlp-vector-lab";

export type Coordinate3 = { x: number; y: number; z: number };
export type ProjectionDomain = { center: Coordinate3; scale: number };
export type ProjectionCamera = { zoom: number; panX: number; panY: number; yaw: number; pitch: number };
export const INITIAL_PROJECTION_CAMERA: ProjectionCamera = { zoom: 1, panX: 0, panY: 0, yaw: 0.5, pitch: -0.3 };

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleProjectionRows<T>(rows: T[], count: number, seed: number): T[] {
  if (!Number.isInteger(count) || count < 1) throw new Error("投影抽样数量必须是正整数。");
  const indices = rows.map((_, i) => i);
  const random = seededRandom(seed);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices
    .slice(0, count)
    .sort((a, b) => a - b)
    .map((i) => rows[i]);
}

export function normalizedProjectionVector(vector: number[], dimensions?: number): number[] {
  if (
    !vector.length ||
    (dimensions !== undefined && vector.length !== dimensions) ||
    vector.some((v) => !Number.isFinite(v))
  )
    throw new Error("投影向量的维度或数值无效。");
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm === 0) throw new Error("零向量不能用于投影。");
  return vector.map((v) => v / norm);
}

export function projectVector3(vector: number[], projection: VectorAnalysis["projection"]): Coordinate3 {
  const normalized = normalizedProjectionVector(vector, projection.center.length);
  if (
    projection.components.length < 2 ||
    projection.components.some((axis) => axis.length !== vector.length || axis.some((v) => !Number.isFinite(v))) ||
    projection.center.some((v) => !Number.isFinite(v))
  )
    throw new Error("PCA 投影基无效，请重新分析向量库。");
  const axes = projection.components
    .slice(0, 3)
    .map((axis) => axis.reduce((sum, value, i) => sum + (normalized[i] - projection.center[i]) * value, 0));
  return { x: axes[0], y: axes[1], z: axes[2] ?? 0 };
}

/** Use the stored PCA basis for every additional row, never refit around a query. */
export function completePcaPoints(
  report: VectorAnalysis,
  dataset?: VectorDataset,
  hits: VectorHit[] = [],
): ProjectionPoint[] {
  const points = new Map((report.projection.allPoints ?? report.projection.points).map((point) => [point.line, point]));
  if (dataset && dataset.collection.id === report.collection.id) {
    for (const row of dataset.rows) {
      const existing = points.get(row.line);
      if (existing)
        points.set(row.line, {
          ...row,
          ...existing,
          text: existing.text || row.text,
          id: existing.id ?? row.id,
          documentId: existing.documentId ?? row.documentId,
          metadata: { ...row.metadata, ...existing.metadata },
        });
      else
        points.set(row.line, {
          ...row,
          ...projectVector3(row.vector, report.projection),
          density: null,
          hub: 0,
          outlier: false,
        });
    }
  }
  // Hit text can be newer/full length while reports carry a preview.
  for (const hit of hits) {
    const point = points.get(hit.line);
    if (point) points.set(hit.line, { ...point, text: hit.text });
  }
  return [...points.values()].sort((a, b) => a.line - b.line);
}

export function projectionDomain(points: { x: number; y: number; z?: number }[], dimensions: 2 | 3): ProjectionDomain {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z ?? 0));
  if (!valid.length) return { center: { x: 0, y: 0, z: 0 }, scale: 1 / 150 };
  const axis = (key: "x" | "y" | "z") => {
    const values = valid.map((p) => p[key] ?? 0);
    const min = Math.min(...values),
      max = Math.max(...values);
    return { center: (min + max) / 2, span: max - min };
  };
  const x = axis("x"),
    y = axis("y"),
    z = axis("z");
  const center = { x: x.center, y: y.center, z: z.center };
  const scale =
    dimensions === 3
      ? Math.max(...valid.map((p) => Math.hypot(p.x - center.x, p.y - center.y, (p.z ?? 0) - center.z))) / 155
      : Math.max(x.span / 610, y.span / 310);
  return { center, scale: Math.max(scale * 1.1, 1e-9) };
}

export function projectionToScreen(
  point: { x: number; y: number; z?: number },
  domain: ProjectionDomain,
  camera: ProjectionCamera,
  dimensions: 2 | 3,
): Coordinate3 {
  let x = point.x - domain.center.x,
    y = point.y - domain.center.y,
    z = (point.z ?? 0) - domain.center.z;
  if (dimensions === 3) {
    const rotatedX = x * Math.cos(camera.yaw) + z * Math.sin(camera.yaw);
    z = -x * Math.sin(camera.yaw) + z * Math.cos(camera.yaw);
    x = rotatedX;
    const rotatedY = y * Math.cos(camera.pitch) - z * Math.sin(camera.pitch);
    z = y * Math.sin(camera.pitch) + z * Math.cos(camera.pitch);
    y = rotatedY;
  }
  return {
    x: 350 + (x / domain.scale) * camera.zoom + camera.panX,
    y: 200 - (y / domain.scale) * camera.zoom + camera.panY,
    z,
  };
}

export function linesInProjectionBox(
  points: { line: number; x: number; y: number }[],
  start: { x: number; y: number },
  end: { x: number; y: number },
): number[] {
  const left = Math.min(start.x, end.x),
    right = Math.max(start.x, end.x),
    top = Math.min(start.y, end.y),
    bottom = Math.max(start.y, end.y);
  return points
    .filter((point) => point.x >= left && point.x <= right && point.y >= top && point.y <= bottom)
    .map((point) => point.line);
}

export function directionalProjectionPoint(
  points: { line: number; x: number; y: number }[],
  current: number | null,
  direction: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): number | null {
  if (!points.length) return null;
  const origin = points.find((p) => p.line === current);
  if (!origin) return points[0].line;
  const dx = direction === "ArrowRight" ? 1 : direction === "ArrowLeft" ? -1 : 0;
  const dy = direction === "ArrowDown" ? 1 : direction === "ArrowUp" ? -1 : 0;
  const candidates = points.filter((p) => (p.x - origin.x) * dx + (p.y - origin.y) * dy > 0.01);
  candidates.sort((a, b) => {
    const score = (p: typeof origin) =>
      Math.hypot(p.x - origin.x, p.y - origin.y) + Math.abs((p.x - origin.x) * dy - (p.y - origin.y) * dx) * 2;
    return score(a) - score(b) || a.line - b.line;
  });
  return candidates[0]?.line ?? current;
}

export function histogramLines(
  points: ProjectionPoint[],
  bins: { x: number; count: number }[],
  index: number,
  field: "density" | "hub",
): number[] {
  if (!bins[index]) return [];
  const lower = index ? (bins[index - 1].x + bins[index].x) / 2 : -Infinity;
  const upper = index + 1 < bins.length ? (bins[index].x + bins[index + 1].x) / 2 : Infinity;
  return points
    .filter((point) => point[field] !== null && point[field]! >= lower && point[field]! < upper)
    .map((point) => point.line);
}

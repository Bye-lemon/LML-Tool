import type {
  AngleAnnotation,
  DistanceAnnotation,
  MeasureAnnotation,
  MeasureCalibration,
  MeasureMode,
  Point,
  RectAnnotation,
} from "./params";
import { POINTS_NEEDED, serializeMeasureCalibration } from "./params";

export function distancePx(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Angle at `vertex` formed by points `a`–`vertex`–`b`, in degrees [0, 180]. */
export function angleDegrees(a: Point, vertex: Point, b: Point): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v2x = b.x - vertex.x;
  const v2y = b.y - vertex.y;
  const n1 = Math.hypot(v1x, v1y);
  const n2 = Math.hypot(v2x, v2y);
  if (n1 < 1e-12 || n2 < 1e-12) return 0;
  const dot = v1x * v2x + v1y * v2y;
  const cos = Math.max(-1, Math.min(1, dot / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function normalizeRect(a: Point, b: Point): NormalizedRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(b.x - a.x);
  const height = Math.abs(b.y - a.y);
  return { x, y, width, height };
}

export function rectAreaPx(a: Point, b: Point): number {
  const r = normalizeRect(a, b);
  return r.width * r.height;
}

/** Convert pixel length to calibrated units. When unset, returns px as-is. */
export function pxToUnits(px: number, calibration: MeasureCalibration): number {
  const c = serializeMeasureCalibration(calibration);
  if (c.pxPerUnit == null) return px;
  return px / c.pxPerUnit;
}

/** Convert pixel area to calibrated square units. */
export function pxAreaToUnits(areaPx: number, calibration: MeasureCalibration): number {
  const c = serializeMeasureCalibration(calibration);
  if (c.pxPerUnit == null) return areaPx;
  return areaPx / (c.pxPerUnit * c.pxPerUnit);
}

export function effectiveUnitLabel(calibration: MeasureCalibration): string {
  const c = serializeMeasureCalibration(calibration);
  if (c.pxPerUnit == null) return "px";
  return c.unitLabel;
}

export function formatMeasureNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return value.toFixed(1);
  if (Math.abs(value) >= 10) return value.toFixed(digits);
  return value.toFixed(Math.max(digits, 3));
}

export function formatLength(value: number, calibration: MeasureCalibration): string {
  return `${formatMeasureNumber(value)} ${effectiveUnitLabel(calibration)}`;
}

export function formatArea(value: number, calibration: MeasureCalibration): string {
  const unit = effectiveUnitLabel(calibration);
  return `${formatMeasureNumber(value)} ${unit}²`;
}

export function formatAngle(deg: number): string {
  return `${formatMeasureNumber(deg, 2)}°`;
}

let idCounter = 0;

export function nextAnnotationId(prefix = "ann"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

/** Reset id counter — for tests only. */
export function resetAnnotationIdCounter(): void {
  idCounter = 0;
}

export function createDistanceAnnotation(
  a: Point,
  b: Point,
  calibration: MeasureCalibration,
  id?: string,
): DistanceAnnotation {
  const lengthPx = distancePx(a, b);
  return {
    id: id ?? nextAnnotationId("dist"),
    kind: "distance",
    points: [a, b],
    lengthPx,
    lengthUnit: pxToUnits(lengthPx, calibration),
  };
}

export function createAngleAnnotation(a: Point, vertex: Point, b: Point, id?: string): AngleAnnotation {
  return {
    id: id ?? nextAnnotationId("ang"),
    kind: "angle",
    points: [a, vertex, b],
    angleDeg: angleDegrees(a, vertex, b),
  };
}

export function createRectAnnotation(a: Point, b: Point, calibration: MeasureCalibration, id?: string): RectAnnotation {
  const r = normalizeRect(a, b);
  const areaPx = r.width * r.height;
  return {
    id: id ?? nextAnnotationId("rect"),
    kind: "rect",
    points: [a, b],
    widthPx: r.width,
    heightPx: r.height,
    areaPx,
    widthUnit: pxToUnits(r.width, calibration),
    heightUnit: pxToUnits(r.height, calibration),
    areaUnit: pxAreaToUnits(areaPx, calibration),
  };
}

/** Rebuild measured values after calibration changes. */
export function recalibrateAnnotation(ann: MeasureAnnotation, calibration: MeasureCalibration): MeasureAnnotation {
  if (ann.kind === "distance") {
    return createDistanceAnnotation(ann.points[0], ann.points[1], calibration, ann.id);
  }
  if (ann.kind === "rect") {
    return createRectAnnotation(ann.points[0], ann.points[1], calibration, ann.id);
  }
  return ann;
}

export function recalibrateAnnotations(
  annotations: MeasureAnnotation[],
  calibration: MeasureCalibration,
): MeasureAnnotation[] {
  return annotations.map((a) => recalibrateAnnotation(a, calibration));
}

export function tryCompleteAnnotation(
  mode: MeasureMode,
  draft: Point[],
  calibration: MeasureCalibration,
): MeasureAnnotation | null {
  const need = POINTS_NEEDED[mode];
  if (draft.length < need) return null;
  if (mode === "distance") {
    return createDistanceAnnotation(draft[0]!, draft[1]!, calibration);
  }
  if (mode === "angle") {
    return createAngleAnnotation(draft[0]!, draft[1]!, draft[2]!);
  }
  return createRectAnnotation(draft[0]!, draft[1]!, calibration);
}

export function annotationSummary(ann: MeasureAnnotation, calibration: MeasureCalibration): string {
  if (ann.kind === "distance") return `长度 ${formatLength(ann.lengthUnit, calibration)}`;
  if (ann.kind === "angle") return `角度 ${formatAngle(ann.angleDeg)}`;
  return `宽 ${formatLength(ann.widthUnit, calibration)} · 高 ${formatLength(ann.heightUnit, calibration)} · 面积 ${formatArea(ann.areaUnit, calibration)}`;
}

export function clampPointToImage(p: Point, imgW: number, imgH: number): Point {
  return {
    x: Math.max(0, Math.min(imgW, p.x)),
    y: Math.max(0, Math.min(imgH, p.y)),
  };
}

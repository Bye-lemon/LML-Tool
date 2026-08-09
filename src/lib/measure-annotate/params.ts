export interface Point {
  x: number;
  y: number;
}

export type MeasureMode = "distance" | "angle" | "rect";

export interface MeasureCalibration {
  /** Pixels per real-world unit; null/undefined means measure in pixels. */
  pxPerUnit: number | null;
  /** Unit label shown in UI / export (e.g. "px", "mm"). */
  unitLabel: string;
}

export interface DistanceAnnotation {
  id: string;
  kind: "distance";
  points: [Point, Point];
  lengthPx: number;
  lengthUnit: number;
}

export interface AngleAnnotation {
  id: string;
  kind: "angle";
  /** Endpoint A, vertex, endpoint B. */
  points: [Point, Point, Point];
  angleDeg: number;
}

export interface RectAnnotation {
  id: string;
  kind: "rect";
  /** Opposite corners. */
  points: [Point, Point];
  widthPx: number;
  heightPx: number;
  areaPx: number;
  widthUnit: number;
  heightUnit: number;
  areaUnit: number;
}

export type MeasureAnnotation = DistanceAnnotation | AngleAnnotation | RectAnnotation;

export interface MeasureAnnotateParams {
  mode: MeasureMode;
  calibration: MeasureCalibration;
}

export interface MeasureAnnotateExport {
  version: 1;
  toolId: "measure-annotate";
  calibration: MeasureCalibration;
  image?: { width: number; height: number; label?: string | null };
  annotations: MeasureAnnotation[];
}

export const MEASURE_MODES: MeasureMode[] = ["distance", "angle", "rect"];

export const MEASURE_MODE_LABELS: Record<MeasureMode, string> = {
  distance: "测距",
  angle: "角度",
  rect: "矩形 ROI",
};

export const POINTS_NEEDED: Record<MeasureMode, number> = {
  distance: 2,
  angle: 3,
  rect: 2,
};

export function defaultMeasureCalibration(): MeasureCalibration {
  return { pxPerUnit: null, unitLabel: "px" };
}

export function defaultMeasureAnnotateParams(): MeasureAnnotateParams {
  return {
    mode: "distance",
    calibration: defaultMeasureCalibration(),
  };
}

export function validateMeasureCalibration(c: MeasureCalibration): string | null {
  if (!c || typeof c !== "object") return "标定无效";
  if (typeof c.unitLabel !== "string" || !c.unitLabel.trim()) return "单位标签不能为空";
  if (c.pxPerUnit != null) {
    if (!Number.isFinite(c.pxPerUnit) || c.pxPerUnit <= 0) return "像素比例须为正数";
  }
  return null;
}

export function validateMeasureAnnotateParams(p: MeasureAnnotateParams): string | null {
  if (!MEASURE_MODES.includes(p.mode)) return "测量模式无效";
  return validateMeasureCalibration(p.calibration);
}

export function serializeMeasureCalibration(c: MeasureCalibration): MeasureCalibration {
  const unitLabel = (c.unitLabel || "px").trim() || "px";
  const pxPerUnit = c.pxPerUnit == null || !Number.isFinite(c.pxPerUnit) || c.pxPerUnit <= 0 ? null : c.pxPerUnit;
  return { pxPerUnit, unitLabel: pxPerUnit == null && unitLabel === "" ? "px" : unitLabel };
}

export function serializeMeasureAnnotateParams(p: MeasureAnnotateParams): MeasureAnnotateParams {
  return {
    mode: MEASURE_MODES.includes(p.mode) ? p.mode : "distance",
    calibration: serializeMeasureCalibration(p.calibration),
  };
}

function parsePoint(raw: unknown): Point | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { x?: unknown; y?: unknown };
  if (typeof o.x !== "number" || typeof o.y !== "number") return null;
  if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
  return { x: o.x, y: o.y };
}

function parseCalibration(raw: unknown): MeasureCalibration | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { pxPerUnit?: unknown; unitLabel?: unknown };
  const base = defaultMeasureCalibration();
  const unitLabel = typeof o.unitLabel === "string" && o.unitLabel.trim() ? o.unitLabel.trim() : base.unitLabel;
  let pxPerUnit: number | null = base.pxPerUnit;
  if (o.pxPerUnit == null) pxPerUnit = null;
  else if (typeof o.pxPerUnit === "number" && Number.isFinite(o.pxPerUnit) && o.pxPerUnit > 0) {
    pxPerUnit = o.pxPerUnit;
  } else return null;
  const cal = { pxPerUnit, unitLabel };
  return validateMeasureCalibration(cal) ? null : cal;
}

function parseAnnotation(raw: unknown): MeasureAnnotation | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (o.kind === "distance") {
    if (!Array.isArray(o.points) || o.points.length !== 2) return null;
    const a = parsePoint(o.points[0]);
    const b = parsePoint(o.points[1]);
    if (!a || !b) return null;
    if (typeof o.lengthPx !== "number" || !Number.isFinite(o.lengthPx)) return null;
    if (typeof o.lengthUnit !== "number" || !Number.isFinite(o.lengthUnit)) return null;
    return { id: o.id, kind: "distance", points: [a, b], lengthPx: o.lengthPx, lengthUnit: o.lengthUnit };
  }
  if (o.kind === "angle") {
    if (!Array.isArray(o.points) || o.points.length !== 3) return null;
    const a = parsePoint(o.points[0]);
    const v = parsePoint(o.points[1]);
    const b = parsePoint(o.points[2]);
    if (!a || !v || !b) return null;
    if (typeof o.angleDeg !== "number" || !Number.isFinite(o.angleDeg)) return null;
    return { id: o.id, kind: "angle", points: [a, v, b], angleDeg: o.angleDeg };
  }
  if (o.kind === "rect") {
    if (!Array.isArray(o.points) || o.points.length !== 2) return null;
    const a = parsePoint(o.points[0]);
    const b = parsePoint(o.points[1]);
    if (!a || !b) return null;
    const nums = ["widthPx", "heightPx", "areaPx", "widthUnit", "heightUnit", "areaUnit"] as const;
    for (const k of nums) {
      if (typeof o[k] !== "number" || !Number.isFinite(o[k] as number)) return null;
    }
    return {
      id: o.id,
      kind: "rect",
      points: [a, b],
      widthPx: o.widthPx as number,
      heightPx: o.heightPx as number,
      areaPx: o.areaPx as number,
      widthUnit: o.widthUnit as number,
      heightUnit: o.heightUnit as number,
      areaUnit: o.areaUnit as number,
    };
  }
  return null;
}

export function parseMeasureAnnotateParamsJson(raw: unknown): MeasureAnnotateParams | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = defaultMeasureAnnotateParams();
  const mode =
    typeof o.mode === "string" && MEASURE_MODES.includes(o.mode as MeasureMode) ? (o.mode as MeasureMode) : base.mode;
  const calibration = o.calibration != null ? parseCalibration(o.calibration) : base.calibration;
  if (!calibration) return null;
  const params = serializeMeasureAnnotateParams({ mode, calibration });
  return validateMeasureAnnotateParams(params) ? null : params;
}

export function parseMeasureAnnotateExportJson(raw: unknown): MeasureAnnotateExport | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.version !== 1) return null;
  if (o.toolId !== "measure-annotate") return null;
  const calibration = parseCalibration(o.calibration);
  if (!calibration) return null;
  if (!Array.isArray(o.annotations)) return null;
  const annotations: MeasureAnnotation[] = [];
  for (const item of o.annotations) {
    const ann = parseAnnotation(item);
    if (!ann) return null;
    annotations.push(ann);
  }
  let image: MeasureAnnotateExport["image"];
  if (o.image != null) {
    if (typeof o.image !== "object" || !o.image) return null;
    const img = o.image as { width?: unknown; height?: unknown; label?: unknown };
    if (typeof img.width !== "number" || typeof img.height !== "number") return null;
    if (!Number.isFinite(img.width) || !Number.isFinite(img.height)) return null;
    image = {
      width: img.width,
      height: img.height,
      label: typeof img.label === "string" || img.label == null ? (img.label as string | null | undefined) : null,
    };
  }
  return { version: 1, toolId: "measure-annotate", calibration, image, annotations };
}

export function serializeMeasureAnnotateExport(payload: MeasureAnnotateExport): string {
  return JSON.stringify(payload, null, 2);
}

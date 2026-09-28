export type FontSlot = "cjk" | "latin";
export type MetricSource = "hhea" | "typo" | "win";
export type Alignment = "baseline" | "ascender" | "metric-center" | "ink-top" | "ink-center";

export interface FontMetrics {
  ascent: number;
  descent: number;
  lineGap: number;
}
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
export interface FontInfo {
  fileName: string;
  fileSize: number;
  format: string;
  faceIndex: number;
  faces: string[];
  family: string;
  subfamily: string;
  postscriptName: string;
  version: string;
  unitsPerEm: number;
  characterCount: number;
  glyphCount: number;
  coverage: { label: string; count: number }[];
  metrics: Record<MetricSource, FontMetrics | null>;
  useTypoMetrics: boolean;
  capHeight: number | null;
  xHeight: number | null;
  bbox: Bounds;
  axes: { tag: string; min: number; default: number; max: number }[];
}
export interface LabParams {
  text: string;
  fontSize: number;
  latinScale: number;
  latinOffset: number;
  lineHeight: number;
  scriptGap: number;
  alignment: Alignment;
  metricSource: MetricSource;
  cjkReference: string;
  latinReference: string;
  kerning: boolean;
  ligatures: boolean;
  fallback: boolean;
  punctuation: "cjk" | "latin";
}
export const DEFAULT_PARAMS: LabParams = {
  text: "中文排版 Typography 2026\n基线对齐 Hello, 世界！Agjp 012345",
  fontSize: 48,
  latinScale: 1,
  latinOffset: 0,
  lineHeight: 1.6,
  scriptGap: 0,
  alignment: "ink-center",
  metricSource: "hhea",
  cjkReference: "永国",
  latinReference: "Hx",
  kerning: true,
  ligatures: true,
  fallback: true,
  punctuation: "cjk",
};
export const ALIGNMENTS: { id: Alignment; label: string; description: string }[] = [
  { id: "baseline", label: "共用基线", description: "两种字体的 baseline 重合，适合正文；可再微调西文位置。" },
  { id: "ascender", label: "升部对齐", description: "对齐所选度量的 ascent，观察不同字体按顶部定位时的差异。" },
  { id: "metric-center", label: "度量框居中", description: "对齐 ascent 与 descent 的中点，不含 line gap。" },
  { id: "ink-top", label: "参考字面顶部", description: "对齐两组参考字的实际轮廓顶部，偏移不随正文变化。" },
  { id: "ink-center", label: "参考字面居中", description: "对齐两组参考字轮廓的垂直中点，适合标题与图像标注。" },
];
export interface ShapedGlyph {
  id: number;
  path: string;
  x: number;
  y: number;
}
export interface ShapedRun {
  text: string;
  slot: FontSlot;
  fallback: boolean;
  missing: number[];
  line: number;
  glyphs: ShapedGlyph[];
  advance: number;
  bounds: Bounds | null;
}
export interface PositionedRun extends ShapedRun {
  x: number;
  baseline: number;
  size: number;
  scale: number;
  ascent: number;
  descent: number;
}
export interface LayoutRow {
  runs: PositionedRun[];
  width: number;
  height: number;
  originX: number;
  firstBaseline: number;
  lineStep: number;
  lineCount: number;
  latinShift: number;
  inkOverlap: boolean;
}
export interface LabResult {
  baseline: LayoutRow;
  adjusted: LayoutRow;
  warnings: string[];
  suggestedScale: number | null;
  references: Record<FontSlot, Bounds | null>;
}
export type WorkerRequest =
  | { type: "load"; slot: FontSlot; buffer: ArrayBuffer; name: string; faceIndex?: number }
  | { type: "select"; slot: FontSlot; index: number }
  | { type: "layout"; params: LabParams };
export type WorkerValue = FontInfo | LabResult;

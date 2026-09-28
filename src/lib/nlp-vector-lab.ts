import { downloadBlob } from "@/lib/browser-download";
import type { EmbeddingUnit } from "./nlp-embedding";
export const VECTOR_ROW_LIMIT = 5000;
export const VECTOR_TEXT_LIMIT = 8 * 1024 * 1024;
export type MetadataValue = string | number | boolean | null;
export type CorpusLine = {
  line: number;
  text: string;
  label: string | null;
  id?: string;
  documentId?: string;
  metadata?: Record<string, MetadataValue>;
};
export type VectorRow = CorpusLine & { tokens: number; usedTokens: number; vector: number[] };
export type VectorCollection = {
  id: string;
  name: string;
  model: string;
  revision: string;
  dimensions: number;
  count: number;
  createdAt: string;
  truncated: number;
  source: string;
  fingerprint?: string;
  embeddingConfig?: Record<string, unknown>;
};
export type VectorDataset = { collection: VectorCollection; rows: VectorRow[] };
export type VectorHit = CorpusLine & { rank: number; score: number };
export type VectorSearch = { hits: VectorHit[]; searched: number; searchMs: number };
export type VectorFilter = { field: string; value: MetadataValue };
export type VectorAnalysisOptions = {
  sampleSize?: number;
  seed?: number;
  groupField?: string;
  neighborScope?: "full" | "sample";
  stratified?: boolean;
};
export type Stats = {
  mean: number;
  std: number;
  min: number;
  max: number;
  p01: number;
  p50: number;
  p95: number;
  p05?: number;
  p25?: number;
  p75?: number;
  p99?: number;
};
export type VectorLabelProfile = {
  groups: {
    label: string | null;
    total: number;
    sampled: number;
    coverage: number;
    anchors: number;
    purity: number | null;
    baseline: number | null;
    gap: number | null;
    density: number | null;
    entropy: number | null;
    labeledNeighborRate: number | null;
  }[];
  labeledRate: number;
  labeledCandidates: number;
  evaluatedAnchors: number;
  purity: number | null;
  baseline: number | null;
  gap: number | null;
  labeledNeighborRate: number | null;
  conflictingTexts: number;
  conflictingRows: number;
  conflicts: { line: number; id?: string; label: string | null; text: string }[];
};
export type Histogram = { x: number; count: number }[];
export type ProjectionPoint = {
  line: number;
  text: string;
  label: string | null;
  x: number;
  y: number;
  z?: number;
  id?: string;
  documentId?: string;
  metadata?: Record<string, MetadataValue>;
  density: number | null;
  hub: number;
  outlier: boolean;
  robustScore?: number | null;
};
export type VectorThresholdRow = {
  threshold: number;
  mean: number;
  p50: number;
  p90: number;
  zeroRate: number;
  randomMean: number | null;
  randomHits: number;
  topK: { k: number; fillRate: number; meanReturned: number }[];
};
export type VectorThresholdProfile = {
  rows: VectorThresholdRow[];
  step: number;
  anchorCount: number;
  candidateCount: number;
  scope: "full" | "sample";
  weighting: "census" | "uniform" | "poststratified" | "sample" | "uncoveredSample";
  baselineAvailable: boolean;
  pairCount: number;
  topKValues: number[];
};

export type VectorMultiscaleRow = {
  k: number;
  density: Stats;
  densityMeanCi: { lower: number; upper: number } | null;
  densityHistogram: Histogram;
  hubHistogram: Histogram;
  lorenz: { population: number; share: number }[];
  gini: number;
  top1Share: number;
  top5Share: number;
  p005Threshold: number;
  p005Rate: number;
  p01Threshold: number;
  p01Rate: number;
  threeSigmaThreshold: number;
  threeSigmaRate: number;
  madThreshold: number | null;
  madRate: number | null;
  anchors: { line: number; density: number; p005: boolean; p01: boolean; threeSigma: boolean; mad: boolean | null }[];
  hubs: { line: number; count: number }[];
};
export type VectorAnalysis = {
  multiscaleProfile?: {
    rows: VectorMultiscaleRow[];
    ciUnavailableReason: string | null;
    confidenceLevel: number;
    bootstrapReplicates: number;
  };
  collection: VectorCollection;
  sampleCount: number;
  seed: number;
  pairCount: number;
  k: number;
  analysisMs: number;
  warnings: string[];
  options?: VectorAnalysisOptions;
  candidateCount?: number;
  groupCoverage?: { group: string; total: number; sampled: number; coverage: number }[];
  labelProfile?: VectorLabelProfile;
  thresholdProfile?: VectorThresholdProfile;
  pairReview?: {
    nearDuplicates: { lineA: number; lineB: number; score: number; groupA: string | null; groupB: string | null }[];
    crossGroup: { lineA: number; lineB: number; score: number; groupA: string | null; groupB: string | null }[];
    threshold: number;
    scope: string;
  };
  quality: { duplicateTexts: number; duplicateVectors: number; norms: Stats; labeled: number };
  global: {
    cosine: Stats | null;
    cosineHistogram: Histogram;
    spectrum: { pc: number; ratio: number; cumulative: number }[];
    pc1: number | null;
    d90: number | null;
    d95: number | null;
    d99: number | null;
    effectiveRank: number | null;
    isotropy: number | null;
    maxRank?: number;
    normalizedIsotropy?: number | null;
  };
  local: {
    density: Stats | null;
    densityHistogram: Histogram;
    hubHistogram: Histogram;
    lorenz: { population: number; share: number }[];
    gini: number | null;
    top1Share: number | null;
    outlierThreshold: number | null;
    outlierRate: number | null;
    threeSigmaRate: number | null;
    robustThreshold?: number | null;
    robustOutlierRate?: number | null;
    robustOutliers?: { line: number; density: number; score: number }[];
    tailSelectionNote?: string;
  };
  structure: {
    intra: Stats | null;
    inter: Stats | null;
    intraPairs: number;
    interPairs: number;
    gap: number | null;
    purity: {
      k: number;
      purity: number | null;
      entropy: number | null;
      normalizedEntropy?: number | null;
      similarity: number | null;
      labeledAnchors: number;
    }[];
    intraHistogram: Histogram;
    interHistogram: Histogram;
  };
  projection: {
    method: "PCA";
    center: number[];
    components: number[][];
    explained: number;
    explained3d?: number;
    points: ProjectionPoint[];
    allPoints?: ProjectionPoint[];
  };
};
export function parseVectorCorpus(
  text: string,
  format: "lines" | "jsonl",
): { rows: CorpusLine[]; blank: number; duplicates: number } {
  if (new TextEncoder().encode(text).length > VECTOR_TEXT_LIMIT) throw new Error("语料最多 8 MiB。");
  const rows: CorpusLine[] = [];
  const ids = new Set<string>();
  let blank = 0;
  const lines = text.replace(/^\uFEFF/u, "").split(/\r\n|\r|\n/u);
  lines.forEach((line, index) => {
    if (!line.trim()) {
      blank++;
      return;
    }
    let value = line,
      label: string | null = null;
    const extra: Pick<CorpusLine, "id" | "documentId" | "metadata"> = {};
    if (format === "jsonl") {
      let item: unknown;
      try {
        item = JSON.parse(line);
      } catch {
        throw new Error(`第 ${index + 1} 行不是有效 JSON。`);
      }
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        !("text" in item) ||
        typeof item.text !== "string"
      )
        throw new Error(`第 ${index + 1} 行需要字符串字段 text。`);
      value = item.text;
      const record = item as Record<string, unknown>;
      const identifier = (key: string) => {
        const field = record[key];
        if (field == null) return undefined;
        if (typeof field !== "string") throw new Error(`第 ${index + 1} 行的 ${key} 必须为字符串。`);
        if (new TextEncoder().encode(field).length > 512)
          throw new Error(`第 ${index + 1} 行的 ${key} 最多 512 字节。`);
        return field.trim() || undefined;
      };
      label = identifier("label") ?? null;
      const id = identifier("id");
      const documentSnake = identifier("document_id");
      const documentCamel = identifier("documentId");
      if (documentSnake && documentCamel && documentSnake !== documentCamel)
        throw new Error(`第 ${index + 1} 行 document_id 与 documentId 不一致。`);
      const documentId = documentSnake ?? documentCamel;
      if (id) {
        if (ids.has(id)) throw new Error(`第 ${index + 1} 行 ID ${id} 重复；每条语料的 ID 必须唯一。`);
        ids.add(id);
        extra.id = id;
      }
      if (documentId) extra.documentId = documentId;
      const metadata: Record<string, MetadataValue> = {};
      const accept = (key: string, field: unknown) => {
        if (
          !key ||
          [...key].length > 64 ||
          /["\\]/u.test(key) ||
          [...key].some((character) => {
            const code = character.codePointAt(0)!;
            return code < 32 || (code >= 127 && code <= 159);
          }) ||
          ["__proto__", "constructor", "prototype"].includes(key)
        )
          throw new Error(`第 ${index + 1} 行元数据字段名无效。`);
        if (field !== null && typeof field !== "string" && typeof field !== "number" && typeof field !== "boolean")
          throw new Error(`第 ${index + 1} 行的 ${key} 元数据必须为字符串、有限数值、布尔值或 null。`);
        if (typeof field === "number" && !Number.isFinite(field))
          throw new Error(`第 ${index + 1} 行元数据包含非有限数值。`);
        if (typeof field === "string" && new TextEncoder().encode(field).length > 2048)
          throw new Error(`第 ${index + 1} 行的 ${key} 元数据最多 2048 字节。`);
        if (Object.hasOwn(metadata, key)) throw new Error(`第 ${index + 1} 行元数据字段 ${key} 重复。`);
        metadata[key] = field;
      };
      for (const [key, field] of Object.entries(record)) {
        if (!["text", "label", "id", "document_id", "documentId", "metadata"].includes(key)) accept(key, field);
      }
      if (record.metadata != null) {
        if (typeof record.metadata !== "object" || Array.isArray(record.metadata))
          throw new Error(`第 ${index + 1} 行 metadata 必须为对象。`);
        for (const [key, field] of Object.entries(record.metadata)) accept(key, field);
      }
      if (Object.keys(metadata).length > 64 || new TextEncoder().encode(JSON.stringify(metadata)).length > 16384)
        throw new Error(`第 ${index + 1} 行元数据最多 64 个字段、16 KiB。`);
      if (Object.keys(metadata).length) extra.metadata = metadata;
    }
    if (!value.trim()) throw new Error(`第 ${index + 1} 行的 text 为空。`);
    if (new TextEncoder().encode(value).length > 65536) throw new Error(`第 ${index + 1} 行超过 64 KiB，请拆分。`);
    rows.push({ line: index + 1, text: value, label, ...extra });
    if (rows.length > VECTOR_ROW_LIMIT) throw new Error("每次最多 5000 条非空语料，请拆分文件；不会静默截断。");
  });
  if (!rows.length) throw new Error("请输入至少一条非空语料。");
  return { rows, blank, duplicates: rows.length - new Set(rows.map((r) => r.text)).size };
}
export function vectorRows(rows: CorpusLine[], units: EmbeddingUnit[]): VectorRow[] {
  if (rows.length !== units.length) throw new Error("向量化返回数量与源行不一致。");
  return rows.map((row, index) => {
    const unit = units[index];
    if (unit.index !== row.line - 1 || unit.text !== row.text) throw new Error("向量化源行对应关系发生变化。");
    return { ...row, tokens: unit.tokens, usedTokens: unit.usedTokens, vector: unit.vector };
  });
}
export function projectQuery(
  vector: number[],
  projection: VectorAnalysis["projection"],
): { x: number; y: number; z?: number } {
  if (vector.length !== projection.center.length || projection.components.some((c) => c.length !== vector.length))
    throw new Error("投影维度不一致。");
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new Error("Query 向量无效。");
  const coordinates = projection.components.map((axis) =>
    axis.reduce((sum, v, i) => sum + (vector[i] / norm - projection.center[i]) * v, 0),
  );
  return { x: coordinates[0] ?? 0, y: coordinates[1] ?? 0, ...(coordinates.length > 2 ? { z: coordinates[2] } : {}) };
}
export function vectorGroup(row: CorpusLine, field = "label"): string | null {
  const value =
    field === "label"
      ? row.label
      : field === "documentId" || field === "document_id"
        ? row.documentId
        : field === "id"
          ? row.id
          : row.metadata?.[field.replace(/^metadata\./u, "")];
  return value == null ? null : String(value);
}
export function vectorMetadataFields(rows: CorpusLine[]): string[] {
  const fields = new Set<string>();
  for (const row of rows) {
    if (row.label != null) fields.add("label");
    if (row.documentId != null) fields.add("documentId");
    if (row.id != null) fields.add("id");
    for (const key of Object.keys(row.metadata ?? {})) fields.add(`metadata.${key}`);
  }
  return [...fields].sort();
}
export function exportVectorJson(value: unknown, filename: string) {
  return exportVectorText(JSON.stringify(value, null, 2), filename, "application/json");
}
export function exportVectorText(value: string, filename: string, type = "text/plain;charset=utf-8") {
  return downloadBlob(new Blob([value], { type }), filename);
}

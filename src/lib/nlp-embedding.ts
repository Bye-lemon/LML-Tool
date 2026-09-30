export const EMBEDDING_PROTOCOL = {
  version: 1,
  transformers: "4.3.0",
  onnxruntime: "1.31.0-dev.20260914-8d85527a0",
  dtype: "q8",
  normalized: true,
  batchSize: 1,
  truncationSide: "right",
  device: "wasm",
  numThreads: 1,
} as const;
const RUNTIME_FINGERPRINT = `:transformers-${EMBEDDING_PROTOCOL.transformers}:ort-${EMBEDDING_PROTOCOL.onnxruntime}`;
export type EmbeddingModel = {
  id: string;
  revision: string;
  label: string;
  maxTokens: number;
  dimensions: number;
  prefix: boolean;
  pooling: "mean" | "cls" | "last";
  queryPrefix: string;
  passagePrefix: string;
  specialTokens: readonly [number, number];
  fingerprint: string;
  local: boolean;
  protocol:
    | typeof EMBEDDING_PROTOCOL
    | {
        version: 1;
        runtime: "lml-native-1";
        backend: "pytorch" | "safetensors" | "gguf" | "onnx";
        files: string[];
        weightFile: string;
        normalized: true;
        device: "cpu";
        batchSize: number;
        truncationSide: "right";
        transformers?: never;
        onnxruntime?: never;
      };
  hub?: { repository: string; revision: string; weightFile: string };
};
export type EmbeddingTimings = {
  cacheMs: number;
  loadMs: number;
  tokenizeMs: number;
  inferenceMs: number;
  totalMs: number;
  warm: boolean;
};
export const EMBEDDING_MODELS: readonly EmbeddingModel[] = [
  {
    id: "Xenova/multilingual-e5-small",
    revision: "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
    label: "Multilingual E5 Small · 中英文",
    maxTokens: 512,
    dimensions: 384,
    prefix: true,
    pooling: "mean",
    queryPrefix: "query: ",
    passagePrefix: "passage: ",
    specialTokens: [0, 2],
    fingerprint: "761b726dd34fb83930e26aab4e9ac3899aa1fa78:q8:mean:query-passage:v1" + RUNTIME_FINGERPRINT,
    local: false,
    protocol: EMBEDDING_PROTOCOL,
  },
  {
    id: "Xenova/all-MiniLM-L6-v2",
    revision: "751bff37182d3f1213fa05d7196b954e230abad9",
    label: "MiniLM L6 v2 · 英语对照",
    maxTokens: 256,
    dimensions: 384,
    prefix: false,
    pooling: "mean",
    queryPrefix: "",
    passagePrefix: "",
    specialTokens: [101, 102],
    fingerprint: "751bff37182d3f1213fa05d7196b954e230abad9:q8:mean:none:v1" + RUNTIME_FINGERPRINT,
    local: false,
    protocol: EMBEDDING_PROTOCOL,
  },
] as const;
export type EmbeddingConfig = {
  model: string;
  source: "hf-mirror" | "huggingface";
  mode: "symmetric" | "retrieval";
  units: "document" | "lines";
  allowTruncation: boolean;
  offline: boolean;
  executionDevice?: "CPU" | "GPU";
};
export type EmbeddingUnit = {
  inferenceMs?: number;
  text: string;
  index: number;
  tokens: number;
  usedTokens: number;
  inputIds: number[];
  encodedText: string;
  vector: number[];
};
export type EmbeddingResult = {
  schemaVersion: 1;
  config: EmbeddingConfig;
  revision: string;
  runtime: string;
  dtype: "q8" | "float32" | "model-native";
  weightFormat?: "pytorch" | "safetensors" | "gguf" | "onnx";
  pooling: "mean" | "cls" | "last";
  normalized: true;
  dimensions: number;
  batchSize: number;
  effectiveMaxTokens: number;
  truncationSide: "right";
  leftPrefix: string;
  rightPrefix: string;
  inferenceMs: number;
  timings?: EmbeddingTimings;
  modelSpec?: EmbeddingModel;
  fingerprint?: string;
  left: EmbeddingUnit[];
  right: EmbeddingUnit[];
  matrix: number[][];
  createdAt: string;
};
export function embeddingUnits(text: string, mode: EmbeddingConfig["units"]): { text: string; index: number }[] {
  if (new TextEncoder().encode(text).length > 65536) throw new Error("每侧最多 64 KiB 文本。");
  const units = (mode === "document" ? [text] : text.split(/\r\n|\r|\n/u))
    .map((value, index) => ({ text: value, index }))
    .filter((value) => value.text.trim().length > 0);
  if (!units.length) throw new Error("两侧都需要至少一条非空文本。");
  if (units.length > 32) throw new Error("逐行比较每侧最多 32 条非空文本；请明确选择样本范围。");
  return units;
}
export function vectorMetrics(left: readonly number[], right: readonly number[]) {
  if (!left.length || left.length !== right.length) throw new Error("向量维度不一致或为空。");
  let dot = 0,
    aa = 0,
    bb = 0,
    squared = 0;
  for (let i = 0; i < left.length; i++) {
    if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) throw new Error("向量包含无效数值。");
    dot += left[i] * right[i];
    aa += left[i] ** 2;
    bb += right[i] ** 2;
    squared += (left[i] - right[i]) ** 2;
  }
  if (aa === 0 || bb === 0) throw new Error("零向量没有定义余弦相似度。");
  const cosine = Math.max(-1, Math.min(1, dot / Math.sqrt(aa * bb)));
  return { cosine, euclidean: Math.sqrt(squared), angleDegrees: (Math.acos(cosine) * 180) / Math.PI, dot };
}
export function nearestAlignment(matrix: number[][], threshold: number) {
  if (!matrix.length || !matrix[0].length || matrix.some((row) => row.length !== matrix[0].length))
    throw new Error("相似矩阵为空或形状不一致。");
  if (!Number.isFinite(threshold) || threshold < -1 || threshold > 1) throw new Error("阈值范围为 -1 至 1。");
  const left = matrix.map((row, i) => {
    const score = Math.max(...row);
    return { from: i, to: row.indexOf(score), score };
  });
  const right = matrix[0].map((_, j) => {
    const values = matrix.map((row) => row[j]);
    const score = Math.max(...values);
    return { from: j, to: values.indexOf(score), score };
  });
  return {
    left,
    right,
    leftCoverage: left.filter((x) => x.score >= threshold).length / left.length,
    rightCoverage: right.filter((x) => x.score >= threshold).length / right.length,
  };
}

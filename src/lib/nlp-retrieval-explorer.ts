import { Channel } from "@tauri-apps/api/core";
import { retrievalMetrics, type EvaluationQuery, type RetrievalMetrics } from "./nlp-retrieval-evaluation";
import type { CorpusLine } from "./nlp-vector-lab";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

export type RetrievalStrategy = "bm25" | "dense" | "hybrid";
export const RETRIEVAL_STRATEGIES: RetrievalStrategy[] = ["bm25", "dense", "hybrid"];
export const STRATEGY_NAMES: Record<RetrievalStrategy, string> = { bm25: "BM25", dense: "Dense", hybrid: "RRF Hybrid" };
export type Bm25Params = { k1: number; b: number };
export type RetrievalParameterSet = { id: string; bm25: Bm25Params; rrfConstant: number };
export type ExplorationDocument = { id: string; line: number; text: string; label: string | null };
export type RetrievalHit = {
  id: string;
  line: number;
  text: string;
  label: string | null;
  bm25Score: number | null;
  denseScore: number | null;
  rrfScore: number;
  bm25Rank: number | null;
  denseRank: number | null;
  hybridRank: number | null;
  documentLength: number;
  terms: { term: string; frequency: number; score: number }[];
  explanation: unknown | null;
};
export type RetrievalResult = {
  engine: string;
  bm25: Bm25Params;
  corpusFingerprint: string;
  indexFingerprint: string;
  documents: number;
  searched: number;
  averageLength: number;
  queryTerms: { term: string; documentFrequency: number; idf: number }[];
  hits: RetrievalHit[];
  indexCacheHit: boolean;
  indexMs: number;
  lexicalMs: number;
  denseMs: number;
  fusionMs: number;
  totalMs: number;
  truncatedDocuments: number;
};
export type RetrievalRequest = {
  collectionId: string | null;
  documents: (Pick<CorpusLine, "line" | "text" | "label"> & { id: string | null })[] | null;
  query: string;
  vector: number[] | null;
  model: string | null;
  revision: string | null;
  fingerprint: string | null;
  topK: number;
  candidateK: number;
  rrfConstant: number;
  bm25: Bm25Params;
  filter: { field: string; value: string | number | boolean | null } | null;
  lexical: { lowercase: boolean; stopWords: string[]; dictionary: string[] };
};
export type ExplorationQuery = EvaluationQuery & {
  variants?: Record<string, RetrievalResult>;
  category?: string;
  result: RetrievalResult;
  inferenceMs: number;
  queryTruncated: boolean;
};
export type ExplorationReport = {
  schema: "lml-retrieval-exploration";
  version: 1;
  createdAt: string;
  inputKey: string;
  source: string;
  collectionId: string | null;
  config: Omit<RetrievalRequest, "query" | "vector" | "documents">;
  parameterSets?: RetrievalParameterSet[];
  documents?: ExplorationDocument[];
  queries: ExplorationQuery[];
};

export async function exploreRetrieval(request: RetrievalRequest, signal: AbortSignal): Promise<RetrievalResult> {
  signal.throwIfAborted();
  let taskId: number | null = null;
  const cancel = () => {
    if (taskId !== null) void wrapSpecta(spectaCommands.taskCancel(taskId)).catch(() => {});
  };
  const onTask = new Channel<number>();
  onTask.onmessage = (id) => {
    taskId = id;
    if (signal.aborted) cancel();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = (await wrapSpecta(spectaCommands.nlpRetrievalExplore(request, onTask))) as RetrievalResult;
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export function rankedHits(result: RetrievalResult, strategy: RetrievalStrategy, topK: number) {
  const field = `${strategy}Rank` as const;
  return result.hits.filter((hit) => hit[field] != null && hit[field]! <= topK).sort((a, b) => a[field]! - b[field]!);
}
export function scoreExploration(query: ExplorationQuery, strategy: RetrievalStrategy, topK: number) {
  const hits = rankedHits(query.result, strategy, topK);
  return retrievalMetrics(
    hits.map((h, index) => ({ id: h.id, line: h.line, rank: index + 1, score: 0 })),
    query.relevance,
    topK,
  );
}
export function explorationSummary(queries: ExplorationQuery[], strategies: RetrievalStrategy[], topK: number) {
  return strategies.map((strategy) => {
    const metrics = queries.map((q) => scoreExploration(q, strategy, topK)).filter((m): m is RetrievalMetrics => !!m);
    const average = (key: keyof RetrievalMetrics) =>
      metrics.length ? metrics.reduce((sum, m) => sum + m[key], 0) / metrics.length : null;
    return {
      strategy,
      evaluated: metrics.length,
      recall: average("recall"),
      precision: average("precision"),
      mrr: average("mrr"),
      ndcg: average("ndcg"),
    };
  });
}
export function parseExplorationQueries(
  text: string,
  format: "single" | "lines" | "jsonl",
  parse: (text: string, format: "lines" | "jsonl") => EvaluationQuery[],
) {
  if (format === "single") {
    if (!text.trim() || new TextEncoder().encode(text).length > 16384) throw new Error("Query 需要 1–16 KiB 文本。");
    return [{ id: "1", text, relevance: {} }];
  }
  return parse(text, format);
}

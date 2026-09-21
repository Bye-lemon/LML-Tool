import type { VectorDataset, VectorHit, VectorRow } from "./nlp-vector-lab";

export type EvaluationQuery = { id: string; text: string; relevance: Record<string, number>; category?: string };
export type RankedDocument = { id: string; line: number; rank: number; score: number };
export type RetrievalMetrics = { recall: number; precision: number; mrr: number; ndcg: number };
export type EvaluatedQuery = {
  relevance?: Record<string, number>;
  id: string;
  text: string;
  hits: RankedDocument[];
  metrics: RetrievalMetrics | null;
  relevant: number;
  judgedHits: number;
  totalMs: number;
  searchMs: number;
  truncated: boolean;
};
export type EvaluationRun = {
  parentRunId?: string;
  id: string;
  createdAt: string;
  suiteName: string;
  corpusFingerprint: string;
  queryFingerprint: string;
  collectionId: string;
  collectionName: string;
  model: string;
  modelRevision: string;
  modelFingerprint?: string;
  topK: number;
  threshold: number;
  allowTruncation: boolean;
  metrics: RetrievalMetrics | null;
  evaluated: number;
  queries: EvaluatedQuery[];
  totalMs: number;
};
export const EVALUATION_QUERY_LIMIT = 200;
export function documentKey(row: Pick<VectorRow, "line"> & { id?: string | null }) {
  return row.id || `line:${row.line}`;
}
export function parseEvaluationQueries(text: string, format: "lines" | "jsonl"): EvaluationQuery[] {
  if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) throw new Error("Query 文件最多 2 MiB。");
  const ids = new Set<string>();
  const rows = text
    .replace(/^\uFEFF/u, "")
    .split(/\r\n|\r|\n/u)
    .flatMap((line, index) => {
      if (!line.trim()) return [];
      let id = String(index + 1),
        query = line;
      let relevance: Record<string, number> = {};
      let category: string | undefined;
      if (format === "jsonl") {
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          throw new Error(`第 ${index + 1} 行不是有效 JSON。`);
        }
        if (!value || typeof value !== "object" || !("query" in value) || typeof value.query !== "string")
          throw new Error(`第 ${index + 1} 行需要字符串 query。`);
        query = value.query;
        if ("category" in value) {
          if (typeof value.category !== "string" || value.category.length > 80)
            throw new Error(`第 ${index + 1} 行 category 应为最多 80 字符的字符串。`);
          category = value.category;
        }
        if ("id" in value) {
          if (typeof value.id !== "string" || !value.id.trim())
            throw new Error(`第 ${index + 1} 行 id 需要非空字符串。`);
          id = value.id;
        }
        if ("relevance" in value) {
          if (!value.relevance || typeof value.relevance !== "object" || Array.isArray(value.relevance))
            throw new Error(`第 ${index + 1} 行 relevance 需要文档 ID 到 0–3 整数的对象。`);
          relevance = Object.fromEntries(
            Object.entries(value.relevance).map(([key, grade]) => {
              if (
                !key ||
                key.length > 512 ||
                !Number.isInteger(grade) ||
                (grade as number) < 0 ||
                (grade as number) > 3
              )
                throw new Error(`第 ${index + 1} 行相关性等级应为 0–3 整数。`);
              return [key, grade as number];
            }),
          );
        }
      }
      if (!query.trim() || new TextEncoder().encode(query).length > 16384 || id.length > 512)
        throw new Error(`第 ${index + 1} 行 Query 为空、超过 16 KiB 或 ID 过长。`);
      if (ids.has(id)) throw new Error(`Query ID 重复：${id}`);
      ids.add(id);
      return [{ id, text: query, relevance, ...(category ? { category } : {}) }];
    });
  if (!rows.length || rows.length > EVALUATION_QUERY_LIMIT) throw new Error("每个评测集需要 1–200 条 Query。");
  return rows;
}
export function retrievalMetrics(
  hits: RankedDocument[],
  relevance: Record<string, number>,
  topK: number,
): RetrievalMetrics | null {
  if (!Number.isInteger(topK) || topK < 1) throw new Error("Top-K 必须是正整数。");
  const positives = Object.values(relevance).filter((grade) => grade > 0);
  if (!positives.length) return null;
  const seen = new Set<string>();
  const ranked = hits.slice(0, topK).map((hit) => {
    if (seen.has(hit.id)) return 0;
    seen.add(hit.id);
    return Object.hasOwn(relevance, hit.id) ? relevance[hit.id] : 0;
  });
  const relevant = ranked.filter((grade) => grade > 0).length;
  const first = ranked.findIndex((grade) => grade > 0);
  const dcg = (grades: number[]) =>
    grades.reduce((total, grade, index) => total + (2 ** grade - 1) / Math.log2(index + 2), 0);
  const ideal = dcg(positives.sort((a, b) => b - a).slice(0, topK));
  return {
    recall: relevant / positives.length,
    precision: relevant / topK,
    mrr: first < 0 ? 0 : 1 / (first + 1),
    ndcg: ideal ? dcg(ranked) / ideal : 0,
  };
}
export function averageRetrievalMetrics(queries: EvaluatedQuery[]): RetrievalMetrics | null {
  const measured = queries.flatMap((query) => (query.metrics ? [query.metrics] : []));
  if (!measured.length) return null;
  return Object.fromEntries(
    (["recall", "precision", "mrr", "ndcg"] as const).map((key) => [
      key,
      measured.reduce((sum, row) => sum + row[key], 0) / measured.length,
    ]),
  ) as RetrievalMetrics;
}
export function compactHits(hits: VectorHit[], dataset: VectorDataset): RankedDocument[] {
  const rows = new Map(dataset.rows.map((row) => [row.line, row]));
  return hits.map((hit) => {
    const row = rows.get(hit.line);
    if (!row) throw new Error("检索命中与向量库源行不一致。");
    return { id: documentKey(row), line: hit.line, rank: hit.rank, score: hit.score };
  });
}
export function validateJudgments(queries: EvaluationQuery[], dataset: VectorDataset) {
  const ids = new Set(dataset.rows.map(documentKey));
  if (ids.size !== dataset.rows.length) throw new Error("向量库包含重复文档 ID，无法可靠配对评测。");
  for (const query of queries)
    for (const id of Object.keys(query.relevance))
      if (!ids.has(id)) throw new Error(`Query ${query.id} 的标注文档 ${id} 不在所选语料库中。`);
}
export async function fingerprintValue(value: unknown) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export async function corpusFingerprint(dataset: VectorDataset) {
  return fingerprintValue(
    dataset.rows.map((row) => ({ id: documentKey(row), text: row.text })).sort((a, b) => a.id.localeCompare(b.id)),
  );
}
export function reevaluateRun(run: EvaluationRun, queries: EvaluationQuery[], queryFingerprint: string): EvaluationRun {
  const labels = new Map(queries.map((query) => [query.id, query]));
  if (run.queries.length !== queries.length || labels.size !== queries.length)
    throw new Error("Query 集合已变化，请重新检索后评分。");
  const results = run.queries.map((query) => {
    const latest = labels.get(query.id);
    if (!latest || latest.text !== query.text) throw new Error("Query 已变化，请重新检索后评分。");
    return {
      ...query,
      relevance: { ...latest.relevance },
      relevant: Object.values(latest.relevance).filter((grade) => grade > 0).length,
      judgedHits: query.hits.filter((hit) => Object.hasOwn(latest.relevance, hit.id)).length,
      metrics: retrievalMetrics(query.hits, latest.relevance, run.topK),
    };
  });
  return {
    ...run,
    queryFingerprint,
    queries: results,
    metrics: averageRetrievalMetrics(results),
    evaluated: results.filter((query) => query.metrics).length,
  };
}

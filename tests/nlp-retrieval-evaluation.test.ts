import { expect, it } from "vitest";
import {
  parseEvaluationQueries,
  retrievalMetrics,
  corpusFingerprint,
  validateJudgments,
  reevaluateRun,
  type EvaluationRun,
} from "@/lib/nlp-retrieval-evaluation";
import { datasetToVectorJsonl } from "@/components/nlp/EmbeddingDatasetInput";
import type { VectorDataset } from "@/lib/nlp-vector-lab";

it("computes graded retrieval metrics against all positive judgments, including missed documents", () => {
  const hits = [
    { id: "noise", rank: 1, score: 0.9, line: 1 },
    { id: "a", rank: 2, score: 0.8, line: 2 },
    { id: "b", rank: 3, score: 0.7, line: 3 },
  ];
  const value = retrievalMetrics(hits, { a: 3, b: 1, missing: 2 }, 3)!;
  expect(value.recall).toBeCloseTo(2 / 3);
  expect(value.precision).toBeCloseTo(2 / 3);
  expect(value.mrr).toBe(0.5);
  expect(value.ndcg).toBeCloseTo((7 / Math.log2(3) + 1 / 2) / (7 + 3 / Math.log2(3) + 1 / 2));
  expect(retrievalMetrics([], { a: 1 }, 10)).toEqual({ recall: 0, precision: 0, mrr: 0, ndcg: 0 });
  expect(retrievalMetrics(hits, { noise: 0 }, 10)).toBeNull();
});
it("does not inflate scores with duplicate hits or fewer than K retrieved results", () => {
  const hit = { id: "a", rank: 1, line: 1, score: 1 };
  expect(retrievalMetrics([hit, hit], { a: 1 }, 5)?.precision).toBe(0.2);
  expect(retrievalMetrics([hit, hit], { a: 1 }, 5)?.recall).toBe(1);
  expect(retrievalMetrics([{ ...hit, id: "constructor" }], { a: 1 }, 1)?.ndcg).toBe(0);
});
it("parses blank lines and graded JSONL without inventing relevance", () => {
  expect(parseEvaluationQueries("第一条\n\n第二条", "lines").map((q) => q.id)).toEqual(["1", "3"]);
  expect(parseEvaluationQueries('{"id":"q1","query":"查询","relevance":{"line:3":2}}', "jsonl")[0].relevance).toEqual({
    "line:3": 2,
  });
  expect(() => parseEvaluationQueries('{"query":"x","relevance":{"a":4}}', "jsonl")).toThrow("0–3");
  expect(() => parseEvaluationQueries('{"id":"x","query":"a"}\n{"id":"x","query":"b"}', "jsonl")).toThrow("重复");
  expect(() => parseEvaluationQueries("q\n".repeat(201), "lines")).toThrow("1–200");
});
function library(text = "one", id = "stable"): VectorDataset {
  return {
    collection: {} as VectorDataset["collection"],
    rows: [{ line: 1, id, text, label: null, tokens: 1, usedTokens: 1, vector: [1, 0] }],
  };
}
it("compares corpus identity independently of model vectors, but detects text or ID changes", async () => {
  const first = library(),
    second = library();
  second.rows[0].vector = [0, 1];
  second.rows[0].line = 8;
  expect(await corpusFingerprint(first)).toBe(await corpusFingerprint(second));
  expect(await corpusFingerprint(first)).not.toBe(await corpusFingerprint(library("different")));
  expect(await corpusFingerprint(first)).not.toBe(await corpusFingerprint(library("one", "other")));
  expect(() => validateJudgments([{ id: "q", text: "q", relevance: { unknown: 1 } }], first)).toThrow("不在");
});
it("rescoring updates label metrics and refuses changed query text", () => {
  const run = {
    topK: 1,
    queries: [{ id: "q", text: "same", hits: [{ id: "stable", rank: 1, line: 1, score: 1 }] }],
  } as EvaluationRun;
  const value = reevaluateRun(run, [{ id: "q", text: "same", relevance: { stable: 3 } }], "new-labels");
  expect(value.metrics?.ndcg).toBe(1);
  expect(value.queryFingerprint).toBe("new-labels");
  expect(() => reevaluateRun(run, [{ id: "q", text: "changed", relevance: {} }], "changed")).toThrow("Query 已变化");
});
it("keeps source identity and independent document and label fields when mapping datasets", () => {
  const value = datasetToVectorJsonl([
    {
      key: "0:7",
      file: "corpus.csv",
      line: 7,
      text: "内容",
      id: "doc-row",
      group: "主题",
      values: { text: "内容", document_id: "document", language: "zh" },
      error: null,
    },
  ]);
  const row = JSON.parse(value);
  expect(row).toMatchObject({
    id: "doc-row",
    label: "主题",
    document_id: "document",
    metadata: { source_file: "corpus.csv", source_line: 7, language: "zh" },
  });
  expect(() =>
    datasetToVectorJsonl([
      { key: "bad", file: "x", line: 4, text: null, id: null, group: null, values: {}, error: "列缺失" },
    ]),
  ).toThrow("第 4 行");
});

import { expect, it } from "vitest";
import {
  coverage,
  diagnosticRows,
  parameterGrid,
  sensitivity,
  rrfParts,
  diagnosticExport,
} from "@/lib/nlp-retrieval-diagnostics";
import {
  RETRIEVAL_STRATEGIES,
  type RetrievalHit,
  type RetrievalResult,
  type ExplorationQuery,
  type ExplorationReport,
} from "@/lib/nlp-retrieval-explorer";
const hit = (
  id: string,
  bm25Rank: number | null,
  denseRank: number | null,
  hybridRank: number | null,
): RetrievalHit => ({
  id,
  line: 1,
  text: id,
  label: null,
  bm25Score: bm25Rank ? 1 : null,
  denseScore: denseRank ? 0.5 : null,
  rrfScore: 0,
  bm25Rank,
  denseRank,
  hybridRank,
  documentLength: 2,
  terms: [],
  explanation: null,
});
const result = (hits: RetrievalHit[]): RetrievalResult => ({
  engine: "test",
  bm25: { k1: 1.2, b: 0.75 },
  corpusFingerprint: "c",
  indexFingerprint: "i",
  documents: 3,
  searched: 3,
  averageLength: 2,
  queryTerms: [],
  hits,
  indexCacheHit: true,
  indexMs: 0,
  lexicalMs: 0,
  denseMs: 0,
  fusionMs: 0,
  totalMs: 0,
  truncatedDocuments: 0,
});
const query = (value: RetrievalResult): ExplorationQuery => ({
  id: "q",
  text: "query",
  relevance: {},
  result: value,
  inferenceMs: 0,
  queryTruncated: false,
});
it("bounds the complete cartesian grid including the current baseline and deduplicates values", () => {
  const sets = parameterGrid({ k1: 1.2, b: 0.75 }, [60], true, "0,1.2,2", "0,0.75,1");
  expect(sets).toHaveLength(9);
  expect(sets[0].bm25).toEqual({ k1: 1.2, b: 0.75 });
  expect(parameterGrid({ k1: 1.2, b: 0.75 }, [60], true, "0,1,2,3", "0,0.1,0.2,1")).toHaveLength(25);
  expect(() => parameterGrid({ k1: 1.2, b: 0.75 }, [20, 60], true, "0,1,2,3", "0,0.1,0.2,1")).toThrow("25");
  expect(() => parameterGrid({ k1: 1.2, b: 0.75 }, [60], true, "Infinity", "")).toThrow();
  expect(() => parameterGrid({ k1: 1.2, b: 0.75 }, [60], true, "", "1.1")).toThrow();
});
it("counts zero grades as judged and uses actual returned counts, with no false 100% for empty hits", () => {
  const q = query(result([hit("a", 1, null, 1), hit("b", 2, 1, 2)]));
  q.relevance = { a: 0 };
  expect(coverage(q, RETRIEVAL_STRATEGIES, 10)[0]).toMatchObject({ judged: 1, retrieved: 2, rate: 0.5 });
  expect(coverage(query(result([])), ["bm25"], 10)[0].rate).toBeNull();
});
it("aligns branch-exclusive hits, signed rank gaps, parameter entrants and known joint misses without invented ranks", () => {
  const base = result([hit("a", 1, 4, 1), hit("b", 4, 1, 2)]);
  const current = result([hit("a", 2, 4, 2), hit("c", 1, null, 1), hit("b", 4, 1, 3)]);
  const q = { ...query(current), variants: { base, current }, relevance: { missing: 3, a: 0 } };
  const rows = diagnosticRows(q, RETRIEVAL_STRATEGIES, 2, base);
  expect(rows[0].id).toBe("c");
  expect(rows.find((r) => r.id === "c")).toMatchObject({ exclusive: true, newEntry: true, gap: null, judged: false });
  expect(rows.find((r) => r.id === "b")?.gap).toBe(3);
  expect(rows.find((r) => r.id === "missing")).toMatchObject({ missed: true, hit: undefined, membership: [] });
  expect(rrfParts(current.hits[1], 60)).toEqual({ bm25: 1 / 61, dense: 0 });
});
it("separates membership stability from ordering, filters categories and recalculates quality from shared judgments", () => {
  const base = result([hit("a", 1, null, null), hit("b", 2, null, null)]),
    swap = result([hit("a", 2, null, null), hit("b", 1, null, null)]);
  const report: ExplorationReport = {
    schema: "lml-retrieval-exploration",
    version: 1,
    createdAt: "now",
    inputKey: "k",
    source: "test",
    collectionId: null,
    config: {
      collectionId: null,
      model: null,
      revision: null,
      fingerprint: null,
      topK: 2,
      candidateK: 2,
      rrfConstant: 60,
      bm25: { k1: 1.2, b: 0.75 },
      filter: null,
      lexical: { lowercase: true, stopWords: [], dictionary: [] },
    },
    parameterSets: [
      { id: "base", bm25: { k1: 1.2, b: 0.75 }, rrfConstant: 60 },
      { id: "swap", bm25: { k1: 2, b: 0.75 }, rrfConstant: 60 },
    ],
    queries: [
      { ...query(base), category: "术语", variants: { base, swap } },
      { ...query(base), id: "q2", category: "语义", variants: { base, swap: base } },
    ],
  };
  let data = sensitivity(report, "bm25", "术语");
  expect(data[1]).toMatchObject({ changed: 1, overlap: 1, summary: { evaluated: 0, ndcg: null } });
  report.queries[0].relevance = { a: 3, b: 0 };
  data = sensitivity(report, "bm25", "术语");
  expect(data[1].summary.ndcg).toBeLessThan(data[0].summary.ndcg!);
  expect(data[1].details[0].deltaNdcg).toBeLessThan(0);
  expect(sensitivity(report, "bm25", "语义")[1].changed).toBe(0);
  const exported = diagnosticExport(report, ["bm25"]);
  expect(exported.variantSummaries[1].bm25.k1).toBe(2);
  expect(exported.coverage[0].queries[0].strategies[0].judged).toBe(2);
});

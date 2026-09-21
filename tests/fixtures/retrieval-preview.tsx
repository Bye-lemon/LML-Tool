// Visual-only fixture for diagnostic components; no model or native IPC is executed.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { RetrievalSensitivity } from "../../src/components/nlp/RetrievalSensitivity";
import { RetrievalDiagnostics } from "../../src/components/nlp/RetrievalDiagnostics";
import { RetrievalJudgments } from "../../src/components/nlp/RetrievalJudgments";
import { parameterGrid, variantResult } from "../../src/lib/nlp-retrieval-diagnostics";
import {
  RETRIEVAL_STRATEGIES,
  type ExplorationReport,
  type RetrievalResult,
} from "../../src/lib/nlp-retrieval-explorer";
import "../../src/index.css";
const documents = [
  { id: "error-code", line: 1, text: "E_CONN-42 表示连接失败，检查目标地址与代理配置。", label: "技术" },
  { id: "network-help", line: 2, text: "网络请求无法建立连接时，可检查服务器是否可达以及访问路径。", label: "技术" },
  { id: "missing-guide", line: 3, text: "恢复连接的手工检查步骤与故障定位指南。", label: "技术" },
];
const sets = parameterGrid({ k1: 1.2, b: 0.75 }, [60], true, "0,2", "0,1");
const makeResult = (set: (typeof sets)[0]): RetrievalResult => ({
  engine: "visual-fixture",
  bm25: set.bm25,
  corpusFingerprint: "fixture",
  indexFingerprint: "fixture",
  documents: 3,
  searched: 3,
  averageLength: 18,
  queryTerms: [{ term: "连接", documentFrequency: 3, idf: 0.134 }],
  indexCacheHit: true,
  indexMs: 0,
  lexicalMs: 1,
  denseMs: 1,
  fusionMs: 1,
  totalMs: 3,
  truncatedDocuments: 0,
  hits: documents.slice(0, 2).map((d, i) => ({
    ...d,
    bm25Score: i === 0 ? 0.8 : 0.5,
    denseScore: i === 0 ? 0.6 : 0.9,
    rrfScore: 1 / 61 + 1 / 62,
    bm25Rank: set.bm25.b === 0 ? 2 - i : i + 1,
    denseRank: 2 - i,
    hybridRank: i + 1,
    documentLength: 16 + i * 8,
    terms: [{ term: "连接", frequency: 2 + i, score: i === 0 ? 0.8 : 0.5 }],
    explanation: { documentLength: 16 + i * 8 },
  })),
});
const variants = Object.fromEntries(sets.map((s) => [s.id, makeResult(s)]));
const initial: ExplorationReport = {
  schema: "lml-retrieval-exploration",
  version: 1,
  createdAt: "fixture",
  inputKey: "fixture",
  source: "测试夹具",
  collectionId: null,
  documents,
  parameterSets: sets,
  config: {
    collectionId: null,
    model: "fixture",
    revision: null,
    fingerprint: null,
    topK: 1,
    candidateK: 2,
    rrfConstant: 60,
    bm25: sets[0].bm25,
    filter: null,
    lexical: { lowercase: true, stopWords: [], dictionary: [] },
  },
  queries: [
    {
      id: "query-1",
      text: "连接失败如何处理",
      category: "技术",
      relevance: { "error-code": 3, "missing-guide": 2 },
      result: variants[sets[0].id],
      variants,
      inferenceMs: 1,
      queryTruncated: false,
    },
  ],
};
function Fixture() {
  const [report, setReport] = useState(initial),
    [active, setActive] = useState(sets[0].id);
  const query = { ...report.queries[0], result: variantResult(report.queries[0], active) };
  return (
    <main className="dark bg-background text-foreground min-h-screen space-y-4 p-6">
      <h1 className="text-xl font-semibold">检索诊断 · 视觉测试夹具</h1>
      <RetrievalSensitivity
        report={report}
        strategies={RETRIEVAL_STRATEGIES}
        category=""
        active={active}
        onSelect={setActive}
        onQuery={() => {}}
      />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <RetrievalDiagnostics
          query={query}
          baseline={report.queries[0].result}
          strategies={RETRIEVAL_STRATEGIES}
          topK={1}
          rrfConstant={60}
          documents={documents}
        />
        <RetrievalJudgments
          query={query}
          baseline={report.queries[0].result}
          strategies={RETRIEVAL_STRATEGIES}
          topK={1}
          locked={false}
          documents={documents}
          onJudge={(id, value) => {
            const relevance = { ...query.relevance };
            if (value === "") delete relevance[id];
            else relevance[id] = Number(value);
            setReport({ ...report, queries: [{ ...report.queries[0], relevance }] });
          }}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);

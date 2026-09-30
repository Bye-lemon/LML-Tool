import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetrievalExplorer, resetRetrievalExploration } from "@/components/nlp/RetrievalExplorer";
import { useEmbeddingLabTask, runEmbeddingLabTask } from "@/lib/nlp-embedding-experiments";
import type { VectorCollection, VectorDataset } from "@/lib/nlp-vector-lab";
import type { RetrievalResult } from "@/lib/nlp-retrieval-explorer";

const mocks = vi.hoisted(() => ({
  explore: vi.fn(),
  encode: vi.fn(),
  read: vi.fn(),
  export: vi.fn(),
  locate: vi.fn(),
  invoke: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: mocks.invoke }));
vi.mock("@/lib/nlp-embedding-models", () => ({ useEmbeddingOwner: () => "" }));
vi.mock("@/lib/nlp-embedding-batch", () => ({ encodeEmbeddingBatch: mocks.encode }));
vi.mock("@/lib/vector-pages", () => ({ readVectorPages: mocks.read }));
vi.mock("@/lib/nlp-retrieval-explorer", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  exploreRetrieval: mocks.explore,
}));
vi.mock("@/lib/nlp-vector-lab", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  exportVectorJson: mocks.export,
  exportVectorText: mocks.export,
}));
const collection: VectorCollection = {
  id: "library",
  name: "测试语料",
  model: "model",
  revision: "revision",
  dimensions: 2,
  count: 2,
  createdAt: "now",
  truncated: 0,
  source: "test",
};
const dataset: VectorDataset = {
  collection,
  rows: [
    { id: "a", line: 1, text: "错误码 E_CONN-42", label: "技术", vector: [1, 0], tokens: 2, usedTokens: 2 },
    { id: "b", line: 2, text: "网络连接异常", label: "技术", vector: [0, 1], tokens: 2, usedTokens: 2 },
  ],
};
const result = (): RetrievalResult => ({
  engine: "tantivy",
  bm25: { k1: 1.2, b: 0.75 },
  corpusFingerprint: "corpus",
  indexFingerprint: "index",
  documents: 2,
  searched: 2,
  averageLength: 2,
  queryTerms: [{ term: "e_conn-42", documentFrequency: 1, idf: 0.69 }],
  indexCacheHit: false,
  indexMs: 1,
  lexicalMs: 1,
  denseMs: 1,
  fusionMs: 1,
  totalMs: 4,
  truncatedDocuments: 0,
  hits: dataset.rows.map((row, i) => ({
    id: row.id!,
    line: row.line,
    text: row.text,
    label: row.label,
    bm25Score: i === 0 ? 1 : null,
    denseScore: i === 1 ? 0.9 : null,
    bm25Rank: i === 0 ? 1 : null,
    denseRank: i === 1 ? 1 : null,
    hybridRank: i + 1,
    rrfScore: 1 / 61,
    documentLength: 2,
    terms: i === 0 ? [{ term: "e_conn-42", frequency: 1, score: 1 }] : [],
    explanation: i === 0 ? { value: 1, description: "BM25" } : null,
  })),
});
function Harness({ selected = collection }: { selected?: VectorCollection } = {}) {
  const task = useEmbeddingLabTask();
  return (
    <>
      {task.error && <p role="alert">{task.error}</p>}
      <RetrievalExplorer collections={[selected]} onLocate={mocks.locate} />
    </>
  );
}
beforeEach(async () => {
  resetRetrievalExploration();
  vi.clearAllMocks();
  mocks.invoke.mockResolvedValue(null);
  mocks.read.mockResolvedValue(dataset);
  mocks.encode.mockResolvedValue({
    revision: "revision",
    fingerprint: "fingerprint",
    inferenceMs: 2,
    units: [{ vector: [1, 0], tokens: 2, usedTokens: 2 }],
  });
  mocks.explore.mockResolvedValue(result());
  await runEmbeddingLabTask(async () => {});
});
afterEach(cleanup);
async function run(query = "E_CONN-42") {
  fireEvent.change(formControl(screen.getByLabelText("探索 Query")), { target: { value: query } });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "导出当前结果" })).toBeEnabled());
  await waitFor(() => expect(screen.getByRole("button", { name: "运行当前探索" })).toBeEnabled());
}
it("runs independent three-way retrieval and has no historical run management", async () => {
  render(<Harness />);
  await run();
  expect(mocks.encode).toHaveBeenCalledTimes(1);
  expect(mocks.explore).toHaveBeenCalledWith(
    expect.objectContaining({ collectionId: "library", vector: [1, 0], topK: 10, candidateK: 50, rrfConstant: 60 }),
    expect.any(AbortSignal),
  );
  for (const label of ["BM25 排名", "Dense 排名", "RRF Hybrid 排名"])
    expect(screen.getByRole("region", { name: label })).toBeInTheDocument();
  expect(screen.queryByText("检索历史")).not.toBeInTheDocument();
  const summaryRegion = screen.getByRole("region", { name: "检索策略汇总，可横向滚动" });
  expect(summaryRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "检索策略汇总" }).parentElement).toBe(summaryRegion);
  fireEvent.click(screen.getByText("Query 词项与 IDF"));
  const queryRegion = screen.getByRole("region", { name: "Query 词项与 IDF，可横向滚动" });
  expect(queryRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "Query 词项与 IDF" }).parentElement).toBe(queryRegion);
  fireEvent.click(within(screen.getByRole("region", { name: "BM25 排名" })).getByRole("button", { name: /^#1 ·/ }));
  const contributionRegion = screen.getByRole("region", { name: "命中词评分贡献，可横向滚动" });
  expect(contributionRegion).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "命中词评分贡献" }).parentElement).toBe(contributionRegion);
  expect(formControl(screen.getByLabelText("检索文档解释"))).toHaveTextContent("BM25 贡献");
  fireEvent.click(screen.getByRole("button", { name: "在向量库定位" }));
  expect(mocks.locate).toHaveBeenCalledWith("library", 1);
});

it("encodes every query of a native model with one model load and aligns its vectors", async () => {
  const native = { ...collection, embeddingConfig: { protocol: { backend: "gguf" } } };
  mocks.encode.mockResolvedValue({
    revision: "revision",
    fingerprint: "fingerprint",
    inferenceMs: 20,
    units: [
      { vector: [1, 0], tokens: 2, usedTokens: 2, inferenceMs: 8 },
      { vector: [0, 1], tokens: 2, usedTokens: 2, inferenceMs: 12 },
    ],
  });
  render(<Harness selected={native} />);
  fireEvent.change(formControl(screen.getByLabelText("探索 Query 格式")), { target: { value: "lines" } });
  await run("error\nnetwork");
  expect(mocks.encode).toHaveBeenCalledOnce();
  expect(mocks.encode.mock.calls[0][0]).toEqual([
    { text: "error", index: 0 },
    { text: "network", index: 1 },
  ]);
  expect(mocks.explore.mock.calls.map(([request]) => request.vector)).toEqual([
    [1, 0],
    [0, 1],
  ]);
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  expect(mocks.export.mock.calls[0][0].queries.map((q: { inferenceMs: number }) => q.inferenceMs)).toEqual([8, 12]);
});
it("runs BM25 on temporary text without reading a library or loading a model", async () => {
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("探索语料来源")), { target: { value: "text" } });
  fireEvent.change(formControl(screen.getByLabelText("探索语料")), { target: { value: "一个文档\n另一个文档" } });
  await run("文档");
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.encode).not.toHaveBeenCalled();
  expect(mocks.explore).toHaveBeenCalledWith(
    expect.objectContaining({
      collectionId: null,
      model: null,
      vector: null,
      documents: [
        { id: null, line: 1, text: "一个文档", label: null },
        { id: null, line: 2, text: "另一个文档", label: null },
      ],
    }),
    expect.any(AbortSignal),
  );
  expect(screen.queryByRole("region", { name: "Dense 排名" })).not.toBeInTheDocument();
});
it("updates current metrics from pooled judgments and exports them without rerunning", async () => {
  render(<Harness />);
  await run();
  fireEvent.change(formControl(screen.getByLabelText("标注 a")), { target: { value: "3" } });
  fireEvent.change(formControl(screen.getByLabelText("标注 b")), { target: { value: "0" } });
  expect(screen.getByText("联合候选补标 · 0 条未标注")).toBeInTheDocument();
  expect(mocks.explore).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  expect(mocks.export.mock.calls[0][0].queries[0].relevance).toEqual({ a: 3, b: 0 });
  expect(mocks.export.mock.calls[0][0].summary[0].ndcg).toBe(1);
});
it("groups the current batch by category and replaces rather than appends results", async () => {
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("探索 Query 格式")), { target: { value: "jsonl" } });
  await run(
    '{"id":"q1","query":"error","category":"术语","relevance":{"a":3}}\n{"id":"q2","query":"network","category":"语义","relevance":{"b":3}}',
  );
  expect(mocks.explore).toHaveBeenCalledTimes(2);
  fireEvent.change(formControl(screen.getByLabelText("查询类别")), { target: { value: "术语" } });
  expect(formControl(screen.getByLabelText("当前 Query"))).toHaveTextContent("q1");
  expect(formControl(screen.getByLabelText("当前 Query"))).not.toHaveTextContent("q2");
  fireEvent.change(formControl(screen.getByLabelText("探索 Query 格式")), { target: { value: "single" } });
  await run("new");
  expect(mocks.explore).toHaveBeenCalledTimes(3);
  expect(screen.getByText("测试语料 · 1 条 Query")).toBeInTheDocument();
});
it("marks changed input stale and rejects judgments outside the filtered corpus", async () => {
  render(<Harness />);
  await run();
  fireEvent.change(formControl(screen.getByLabelText("每路候选数")), { target: { value: "80" } });
  expect(screen.getByText(/输入或参数已变化/)).toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("探索 Query 格式")), { target: { value: "jsonl" } });
  fireEvent.change(formControl(screen.getByLabelText("探索标签筛选")), { target: { value: "其他" } });
  fireEvent.change(formControl(screen.getByLabelText("探索 Query")), {
    target: { value: '{"query":"x","relevance":{"a":3}}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  await waitFor(() => expect(screen.getByText(/标注文档 a 不在筛选范围内/)).toBeInTheDocument());
  expect(mocks.explore).toHaveBeenCalledTimes(1);
});
it("shows truncation as a visible comparison limitation", async () => {
  mocks.explore.mockResolvedValue({ ...result(), truncatedDocuments: 1 });
  render(<Harness />);
  await run();
  expect(screen.getByText(/两路可见文本范围不同/)).toBeInTheDocument();
});
it("sweeps current RRF constants with one query encoding and shared judgments", async () => {
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("RRF 常数")), { target: { value: "20,60" } });
  await run();
  expect(mocks.encode).toHaveBeenCalledTimes(1);
  expect(mocks.explore).toHaveBeenCalledTimes(2);
  expect(mocks.explore.mock.calls.map(([request]) => request.rrfConstant)).toEqual([20, 60]);
  fireEvent.change(formControl(screen.getByLabelText("标注 a")), { target: { value: "3" } });
  fireEvent.change(formControl(screen.getByLabelText("当前 RRF 参数")), { target: { value: "60" } });
  expect(formControl(screen.getByLabelText("标注 a"))).toHaveValue("3");
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  expect(mocks.export.mock.calls[0][0].variantSummaries).toHaveLength(2);
});
it("uses explicit BM25 parameters in retrieval and exports and marks edits stale", async () => {
  mocks.explore.mockImplementation(async (request) => ({ ...result(), bm25: request.bm25 }));
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("BM25 k1")), { target: { value: "2.5" } });
  fireEvent.change(formControl(screen.getByLabelText("BM25 b")), { target: { value: "0" } });
  fireEvent.change(formControl(screen.getByLabelText("RRF 常数")), { target: { value: "20,60" } });
  await run();
  expect(mocks.explore.mock.calls.every(([request]) => request.bm25.k1 === 2.5 && request.bm25.b === 0)).toBe(true);
  expect(screen.getByText(/当前结果 BM25：k1=2.5 · b=0/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  const exported = mocks.export.mock.calls[0][0];
  expect(exported.config.bm25).toEqual({ k1: 2.5, b: 0 });
  expect(exported.queries[0].result.bm25).toEqual(exported.config.bm25);
  fireEvent.change(formControl(screen.getByLabelText("BM25 k1")), { target: { value: "1.2" } });
  expect(screen.getByText(/输入或参数已变化/)).toBeInTheDocument();
  expect(screen.getByText(/当前结果 BM25：k1=2.5 · b=0/)).toBeInTheDocument();
});
it.each([
  ["BM25 k1", "-1"],
  ["BM25 k1", "101"],
  ["BM25 k1", ""],
  ["BM25 b", "1.1"],
  ["BM25 b", ""],
])("rejects invalid %s=%s before dispatch or encoding", async (label, value) => {
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("探索 Query")), { target: { value: "query" } });
  fireEvent.change(formControl(screen.getByLabelText(label)), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("BM25 k1");
  expect(mocks.encode).not.toHaveBeenCalled();
  expect(mocks.explore).not.toHaveBeenCalled();
});
it("runs a BM25 grid with one encoding, switches heatmap results and shares judgments", async () => {
  mocks.explore.mockImplementation(async (request) => ({
    ...result(),
    bm25: request.bm25,
    hits: result().hits.map((h) => ({ ...h, bm25Rank: request.bm25.b === 0 ? (h.id === "b" ? 1 : 2) : h.bm25Rank })),
  }));
  render(<Harness />);
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 BM25 参数网格" }));
  fireEvent.change(formControl(screen.getByLabelText("网格 k1 取值")), { target: { value: "2" } });
  fireEvent.change(formControl(screen.getByLabelText("网格 b 取值")), { target: { value: "0" } });
  fireEvent.change(formControl(screen.getByLabelText("探索 Top-K")), { target: { value: "1" } });
  await run();
  expect(mocks.explore).toHaveBeenCalledTimes(4);
  expect(mocks.encode).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/本类别没有正例标注/)).toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("标注 a")), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "参数 k1=2 b=0 RRF=60" }));
  expect(screen.getByText(/当前结果 BM25：k1=2 · b=0/)).toBeInTheDocument();
  expect(formControl(screen.getByLabelText("标注 a"))).toHaveValue("3");
  expect(screen.getByRole("table", { name: "参数变化 Query" })).toHaveTextContent("1");
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  const data = mocks.export.mock.calls[0][0];
  expect(data.parameterSets).toHaveLength(4);
  expect(data.sensitivity).toHaveLength(3);
  expect(data.documents.map((d: { id: string }) => d.id)).toEqual(["a", "b"]);
});
it("rejects an oversized grid before any model or retrieval work", async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 BM25 参数网格" }));
  fireEvent.change(formControl(screen.getByLabelText("网格 k1 取值")), { target: { value: "0,1,2,3,4" } });
  fireEvent.change(formControl(screen.getByLabelText("网格 b 取值")), { target: { value: "0,0.1,0.2,1" } });
  fireEvent.change(formControl(screen.getByLabelText("探索 Query")), { target: { value: "query" } });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("最多 25 组");
  expect(mocks.encode).not.toHaveBeenCalled();
  expect(mocks.explore).not.toHaveBeenCalled();
});
it("adds a relevant corpus document outside all results and updates joint misses and zero-grade coverage", async () => {
  mocks.read.mockResolvedValue({
    ...dataset,
    rows: [...dataset.rows, { ...dataset.rows[0], id: "c", line: 3, text: "遗漏的相关文档" }],
  });
  mocks.explore.mockResolvedValue({ ...result(), documents: 3, searched: 3 });
  render(<Harness />);
  await run();
  fireEvent.change(formControl(screen.getByLabelText("标注 a")), { target: { value: "0" } });
  expect(screen.getByRole("table", { name: "Top-K 标注覆盖" })).toHaveTextContent("100%");
  fireEvent.change(formControl(screen.getByLabelText("查找补标文档")), { target: { value: "遗漏" } });
  fireEvent.change(formControl(screen.getByLabelText("语料标注 c")), { target: { value: "3" } });
  expect(screen.getByRole("table", { name: "三路排名差异" })).toHaveTextContent("已标正例共同漏检");
  expect(formControl(screen.getByLabelText("标注 c"))).toHaveValue("3");
  fireEvent.click(screen.getByRole("button", { name: "导出 Query 与标注" }));
  expect(JSON.parse(mocks.export.mock.calls[0][0]).relevance).toEqual({ a: 0, c: 3 });
  expect(mocks.explore).toHaveBeenCalledTimes(1);
});
it("keeps the previous complete result if a later grid parameter fails", async () => {
  render(<Harness />);
  await run();
  mocks.explore.mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error("parameter failed"));
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 BM25 参数网格" }));
  fireEvent.change(formControl(screen.getByLabelText("网格 b 取值")), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  expect(await screen.findByText(/parameter failed/)).toBeInTheDocument();
  expect(screen.queryByLabelText("当前探索参数")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  expect(mocks.export.mock.calls[0][0].parameterSets).toHaveLength(1);
});
it("cancels a pending grid without launching remaining combinations or publishing late results", async () => {
  render(<Harness />);
  await run();
  let finish!: (r: RetrievalResult) => void;
  mocks.explore.mockImplementationOnce(
    () =>
      new Promise<RetrievalResult>((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 BM25 参数网格" }));
  fireEvent.change(formControl(screen.getByLabelText("网格 b 取值")), { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "运行当前探索" }));
  await waitFor(() => expect(mocks.explore).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "取消探索" }));
  finish(result());
  await waitFor(() => expect(screen.getByRole("button", { name: "运行当前探索" })).toBeEnabled());
  expect(mocks.explore).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "导出当前结果" }));
  expect(mocks.export.mock.calls[0][0].parameterSets).toHaveLength(1);
});
it("only searches the captured eligible corpus when adding judgments", async () => {
  mocks.read.mockResolvedValue({
    ...dataset,
    rows: [...dataset.rows, { ...dataset.rows[0], id: "excluded", line: 3, label: "其他", text: "筛选外文档" }],
  });
  render(<Harness />);
  fireEvent.change(formControl(screen.getByLabelText("探索标签筛选")), { target: { value: "技术" } });
  await run();
  fireEvent.change(formControl(screen.getByLabelText("查找补标文档")), { target: { value: "筛选外" } });
  expect(screen.queryByLabelText("语料标注 excluded")).not.toBeInTheDocument();
  expect(screen.getByText(/找到 0 条/)).toBeInTheDocument();
});

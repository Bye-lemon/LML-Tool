import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EmbeddingLabPage from "@/pages/nlp/EmbeddingLabPage";
import { EMBEDDING_MODELS } from "@/lib/nlp-embedding";
import { setNlpText } from "@/lib/nlp-workspace";
import type { VectorAnalysis, VectorCollection, VectorDataset } from "@/lib/nlp-vector-lab";
import {
  getEmbeddingExperiments,
  updateEmbeddingExperiments,
  runEmbeddingLabTask,
  flushEmbeddingExperiments,
} from "@/lib/nlp-embedding-experiments";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), encode: vi.fn(), ready: true, desktop: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => mocks.desktop }));
vi.mock("@/lib/nlp-embedding-batch", () => ({ encodeEmbeddingBatch: mocks.encode }));
vi.mock("@/lib/nlp-embedding-models", () => ({
  getEmbeddingModelOptions: () => EMBEDDING_MODELS,
  useEmbeddingSession: () => ({ model: null, busy: false }),
  unloadEmbeddingSession: vi.fn(),
  importEmbeddingModel: vi.fn(),
  useEmbeddingModels: () => ({
    models: mocks.ready
      ? [{ model: "Xenova/multilingual-e5-small", ready: true, bytes: 1024, files: [], revision: "test" }]
      : [],
    loading: false,
    error: "",
  }),
  useEmbeddingOwner: () => "",
  refreshEmbeddingCache: vi.fn().mockResolvedValue([]),
  removeEmbeddingModel: vi.fn(),
  downloadEmbeddingModel: vi.fn(),
}));
vi.mock("@/hooks/useDesktopTask", () => ({ useDesktopTask: () => {} }));
vi.mock("@/components/nlp/VectorCharts", () => ({
  Metric: () => null,
  RetrievalScoreChart: () => <div>检索分数图</div>,
  VectorAnalysisCharts: () => <div>分析图</div>,
  VectorNeighborhoodTable: () => null,
  VectorProjection: () => <div>PCA 图</div>,
}));
const collection: VectorCollection = {
  id: "test-collection",
  name: "语料库",
  model: EMBEDDING_MODELS[0].id,
  revision: EMBEDDING_MODELS[0].revision,
  count: 2,
  dimensions: 384,
  createdAt: "2026-09-06T00:00:00Z",
  source: "test",
  truncated: 0,
};
const vector = [1, ...Array<number>(383).fill(0)];
const dataset: VectorDataset = {
  collection,
  rows: [
    { line: 1, text: "语料甲", label: "甲", vector, tokens: 4, usedTokens: 4 },
    { line: 3, text: "语料乙", label: "乙", vector, tokens: 4, usedTokens: 4 },
  ],
};
const report = {
  collection,
  projection: { center: Array(384).fill(0), components: [vector, vector], points: [{ line: 1 }], explained: 1 },
} as VectorAnalysis;
const initialExperiments = structuredClone(getEmbeddingExperiments());
beforeEach(async () => {
  collection.id = `test-${crypto.randomUUID()}`;
  setNlpText("");
  mocks.ready = true;
  mocks.desktop = true;
  mocks.invoke.mockReset();
  mocks.encode.mockReset();
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "nlp_vector_list") return [collection];
    if (command === "nlp_vector_read") return dataset;
    if (command === "nlp_vector_page") return { ...dataset, snapshot: "test-snapshot", nextOffset: null };
    if (command === "nlp_vector_analyze") return report;
    if (command === "nlp_vector_create") return { ...collection, id: "new" };
    if (command === "nlp_vector_search")
      return { hits: [{ rank: 1, line: 1, text: "语料甲", label: "甲", score: 0.9 }], searched: 2, searchMs: 1 };
  });
  mocks.encode.mockImplementation(async (items: { text: string; index: number }[]) => ({
    revision: collection.revision,
    inferenceMs: 2,
    units: items.map((r) => ({ ...r, vector, tokens: 5, usedTokens: 5, inputIds: [], encodedText: r.text })),
  }));
  updateEmbeddingExperiments(() => structuredClone(initialExperiments));
  await runEmbeddingLabTask(async () => {});
  mocks.invoke.mockClear();
});
afterEach(async () => {
  cleanup();
  await flushEmbeddingExperiments();
  vi.restoreAllMocks();
});
it("provides four tabs, blank inputs and only cached model selection for building", async () => {
  mocks.ready = false;
  render(<EmbeddingLabPage />);
  for (const title of ["模型管理", "语料建库", "向量库分析", "模拟检索"])
    expect(screen.getByRole("button", { name: title })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "语料建库" }));
  expect(screen.getByLabelText("逐行语料")).toHaveValue("");
  expect(screen.getByRole("button", { name: "向量化并保存" })).toBeDisabled();
  expect(screen.getByLabelText("建库模型")).toHaveTextContent("暂无完整缓存");
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_list"));
});
it("builds passages once with source-line metadata and persists only completed vectors", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "语料建库" }));
  fireEvent.change(screen.getByLabelText("逐行语料"), { target: { value: "第一行\n\n第三行" } });
  fireEvent.change(screen.getByLabelText("向量库名称"), { target: { value: "新的库" } });
  fireEvent.click(screen.getByRole("button", { name: "向量化并保存" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith(
      "nlp_vector_create",
      expect.objectContaining({
        input: expect.objectContaining({
          name: "新的库",
          model: collection.model,
          rows: [
            expect.objectContaining({ line: 1, text: "第一行" }),
            expect.objectContaining({ line: 3, text: "第三行" }),
          ],
        }),
      }),
    ),
  );
  expect(mocks.encode).toHaveBeenCalledWith(
    [
      { text: "第一行", index: 0 },
      { text: "第三行", index: 2 },
    ],
    collection.model,
    "passage",
    false,
    expect.any(AbortSignal),
    expect.any(Function),
  );
});
it("does not persist partial data when model encoding fails", async () => {
  mocks.encode.mockRejectedValue(new Error("语料源行 1 超过预算"));
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "语料建库" }));
  fireEvent.change(screen.getByLabelText("逐行语料"), { target: { value: "语料" } });
  fireEvent.change(screen.getByLabelText("向量库名称"), { target: { value: "库" } });
  fireEvent.click(screen.getByRole("button", { name: "向量化并保存" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("超过预算");
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_create")).toBe(false);
});
it("uses the collection model for query and marks modified input as a historical snapshot", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "模拟检索" }));
  const input = await screen.findByLabelText("检索 Query");
  fireEvent.change(input, { target: { value: "查询甲" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "检索" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "检索" }));
  expect(await screen.findByText("检索分数图")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("检索完成"));
  expect(mocks.invoke).toHaveBeenCalledWith(
    "nlp_vector_search",
    expect.objectContaining({
      id: collection.id,
      model: collection.model,
      revision: collection.revision,
      topK: 10,
      threshold: -1,
      label: null,
      vector,
    }),
  );
  expect(mocks.encode.mock.calls[0][2]).toBe("query");
  fireEvent.change(input, { target: { value: "另一条 Query" } });
  expect(screen.getByRole("alert")).toHaveTextContent("上一次 Query");
  expect(screen.getByText(/Query：查询甲/)).toBeInTheDocument();
});
it("requires a concrete impact confirmation before deleting a collection", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "向量库分析" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "删除向量库" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "删除向量库" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("2 条文本、标签和向量");
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_remove")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_remove")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "删除向量库" }));
  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_remove", { id: collection.id, expectedCount: 2 }),
  );
});
it("shows explicit desktop requirement while preserving browser input validation", async () => {
  mocks.desktop = false;
  render(<EmbeddingLabPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Windows 桌面应用");
  fireEvent.click(screen.getByRole("button", { name: "语料建库" }));
  fireEvent.change(screen.getByLabelText("逐行语料"), { target: { value: "x\n".repeat(5001) } });
  expect(await screen.findByText(/每次最多 5000 条/)).toBeInTheDocument();
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it("keeps successful retrieval usable when independent projection analysis fails", async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command: string, args: unknown) =>
    command === "nlp_vector_analyze" ? Promise.reject(new Error("分析资源不足")) : original(command, args),
  );
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "模拟检索" }));
  fireEvent.change(await screen.findByLabelText("检索 Query"), { target: { value: "查询" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "检索" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "检索" }));
  expect(await screen.findByText("检索分数图")).toBeInTheDocument();
  expect(await screen.findByText(/检索已成功，空间分析未完成/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "检索" })).toBeEnabled();
});
it("continues a captured build after leaving the page and preserves the saved collection", async () => {
  let finish!: (value: unknown) => void;
  mocks.encode.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "语料建库" }));
  fireEvent.change(screen.getByLabelText("逐行语料"), { target: { value: "后台语料" } });
  fireEvent.change(screen.getByLabelText("向量库名称"), { target: { value: "后台库" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "向量化并保存" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "向量化并保存" }));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalled());
  const signal = mocks.encode.mock.calls[0][4] as AbortSignal;
  view.unmount();
  expect(signal.aborted).toBe(false);
  finish({
    revision: collection.revision,
    inferenceMs: 1,
    units: [{ text: "后台语料", index: 0, tokens: 1, usedTokens: 1, vector }],
  });
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_create", expect.anything()));
  await waitFor(() => expect(getEmbeddingExperiments().draft.collectionId).toBe("new"));
});

import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EmbeddingLabPage from "@/pages/nlp/EmbeddingLabPage";
import { EMBEDDING_MODELS, type EmbeddingModel } from "@/lib/nlp-embedding";
import { setNlpText } from "@/lib/nlp-workspace";
import type { VectorAnalysis, VectorCollection, VectorDataset } from "@/lib/nlp-vector-lab";
import { vectorReport } from "./data/diagnostic-tables-data";
import {
  getEmbeddingExperiments,
  updateEmbeddingExperiments,
  runEmbeddingLabTask,
  flushEmbeddingExperiments,
} from "@/lib/nlp-embedding-experiments";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  encode: vi.fn(),
  ready: true,
  desktop: true,
  models: null as EmbeddingModel[] | null,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => mocks.desktop }));
vi.mock("@/lib/nlp-embedding-batch", async () => {
  const { vectorRows } = await import("@/lib/nlp-vector-lab");
  return {
    createEmbeddingCollection: async (
      options: Parameters<typeof import("@/lib/nlp-embedding-batch").createEmbeddingCollection>[0],
    ) => {
      const encoded = await mocks.encode(
        options.rows.map((row) => ({ text: row.text, index: row.line - 1 })),
        options.model,
        "passage",
        options.allowTruncation,
        options.signal,
        options.progress,
        options.executionDevice,
      );
      options.signal.throwIfAborted();
      options.committing();
      return mocks.invoke("nlp_vector_create", {
        input: {
          name: options.name,
          source: options.source,
          model: options.model,
          revision: encoded.revision,
          fingerprint: encoded.fingerprint,
          embeddingConfig: encoded.modelSpec,
          rows: vectorRows(options.rows, encoded.units),
        },
      });
    },
  };
});
vi.mock("@/lib/nlp-embedding-models", () => ({
  getEmbeddingModelOptions: () => mocks.models ?? EMBEDDING_MODELS,
  useEmbeddingSession: () => ({ model: null, busy: false }),
  unloadEmbeddingSession: vi.fn(),
  importEmbeddingModel: vi.fn(),
  useEmbeddingModels: () => ({
    models:
      mocks.models?.map((model) => ({
        model: model.id,
        descriptor: model,
        ready: true,
        bytes: 1024,
        files: [],
        revision: model.revision,
      })) ??
      (mocks.ready
        ? [{ model: "Xenova/multilingual-e5-small", ready: true, bytes: 1024, files: [], revision: "test" }]
        : []),
    loading: false,
    error: "",
  }),
  useEmbeddingOwner: () => "",
  refreshEmbeddingCache: vi.fn().mockResolvedValue([]),
  removeEmbeddingModel: vi.fn(),
  downloadEmbeddingModel: vi.fn(),
  verifyEmbeddingModel: vi.fn(),
}));
vi.mock("@/hooks/useDesktopTask", () => ({ useDesktopTask: () => {} }));
vi.mock("@/components/nlp/VectorCharts", () => ({
  Metric: () => null,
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
  mocks.models = null;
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
it("updates the token limit and truncation policy for each selected model including an HF registration", async () => {
  const custom: EmbeddingModel = {
    ...EMBEDDING_MODELS[0],
    id: `local/${"b".repeat(64)}`,
    label: "HF custom",
    maxTokens: 1024,
    local: true,
    hub: { repository: "team/custom", revision: "c".repeat(40), weightFile: "onnx/model_q8.onnx" },
  };
  mocks.models = [...EMBEDDING_MODELS, custom];
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  const select = formControl(await screen.findByLabelText("建库模型"));
  for (const model of [EMBEDDING_MODELS[1], EMBEDDING_MODELS[0], custom]) {
    fireEvent.change(select, { target: { value: model.id } });
    expect(screen.getByText(new RegExp(`当前模型每条有效上限为 ${model.maxTokens} Tokens`))).toBeInTheDocument();
  }
  const truncate = screen.getByRole("checkbox", { name: "允许超长语料截断并记录" });
  if (truncate.getAttribute("aria-checked") === "true") fireEvent.click(truncate);
  expect(screen.getByText(/超过上限时停止建库，并报告源行位置/)).toBeInTheDocument();
  fireEvent.click(truncate);
  expect(screen.getByText(/超出部分不参与向量计算，原文保留/)).toBeInTheDocument();
});
it("provides three workspaces, blank inputs and only cached model selection for building", async () => {
  mocks.ready = false;
  render(<EmbeddingLabPage />);
  for (const title of ["向量建库", "向量库分析", "检索探索"])
    expect(screen.getByRole("radio", { name: title })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  expect(formControl(screen.getByLabelText("逐行语料"))).toHaveValue("");
  expect(screen.getByRole("button", { name: "向量化并保存" })).toBeDisabled();
  expect(formControl(screen.getByLabelText("建库模型"))).toHaveTextContent("暂无完整缓存");
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_list", undefined, undefined));
});
it("builds passages once with source-line metadata and persists only completed vectors", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  fireEvent.change(formControl(screen.getByLabelText("逐行语料")), { target: { value: "第一行\n\n第三行" } });
  fireEvent.change(formControl(screen.getByLabelText("向量库名称")), { target: { value: "新的库" } });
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
    "CPU",
  );
});
it("does not persist partial data when model encoding fails", async () => {
  mocks.encode.mockRejectedValue(new Error("语料源行 1 超过预算"));
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  fireEvent.change(formControl(screen.getByLabelText("逐行语料")), { target: { value: "语料" } });
  fireEvent.change(formControl(screen.getByLabelText("向量库名称")), { target: { value: "库" } });
  fireEvent.click(screen.getByRole("button", { name: "向量化并保存" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("超过预算");
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_create")).toBe(false);
});
it("opens current exploration without a historical comparison entry", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "检索探索" }));
  expect(await screen.findByLabelText("探索 Query")).toHaveValue("");
  expect(screen.queryByRole("radio", { name: "批量评测与对比" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("检索历史")).not.toBeInTheDocument();
});
it("exposes legacy per-group analysis coverage with a direct keyboard scroll region", async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((command: string, args: unknown) =>
    command === "nlp_vector_analyze"
      ? Promise.resolve({
          ...vectorReport,
          collection,
          groupCoverage: [{ group: "分组甲", total: 2, sampled: 1, coverage: 0.5 }],
        })
      : original(command, args),
  );
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量库分析" }));
  const analyze = await screen.findByRole("button", { name: "分析向量库" });
  await waitFor(() => expect(analyze).toBeEnabled());
  fireEvent.click(analyze);
  await screen.findByText("各分组抽样覆盖");
  fireEvent.click(screen.getByText("各分组抽样覆盖"));
  const region = screen.getByRole("region", { name: "各分组抽样覆盖，可键盘滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("table", { name: "各分组抽样覆盖" }).parentElement).toBe(region);
});
it("requires a concrete impact confirmation before deleting a collection", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量库分析" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "删除向量库" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "删除向量库" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("2 条文本、标签和向量");
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_remove")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_remove")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "删除向量库" }));
  fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_remove", { id: collection.id, expectedCount: 2 }, undefined),
  );
});
it("shows explicit desktop requirement while preserving browser input validation", async () => {
  mocks.desktop = false;
  render(<EmbeddingLabPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("Windows 桌面应用");
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  fireEvent.change(formControl(screen.getByLabelText("逐行语料")), { target: { value: "x\n".repeat(5001) } });
  expect(await screen.findByText(/每次最多 5000 条/)).toBeInTheDocument();
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it("keeps exploration independent of vector projection", async () => {
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "检索探索" }));
  expect(await screen.findByLabelText("探索 Query")).toBeInTheDocument();
  expect(mocks.invoke.mock.calls.some(([name]) => name === "nlp_vector_analyze")).toBe(false);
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
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  fireEvent.change(formControl(screen.getByLabelText("逐行语料")), { target: { value: "后台语料" } });
  fireEvent.change(formControl(screen.getByLabelText("向量库名称")), { target: { value: "后台库" } });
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

it.each(["models", "build"] as const)("opens legacy %s draft in the merged model and corpus workspace", async (tab) => {
  updateEmbeddingExperiments((data) => ({ ...data, draft: { ...data.draft, tab } }));
  render(<EmbeddingLabPage />);
  expect(screen.getByRole("radio", { name: "向量建库" })).toHaveAttribute("aria-checked", "true");
  expect(screen.queryByRole("region", { name: "Embedding 模型管理" })).not.toBeInTheDocument();
  expect(formControl(screen.getByLabelText("逐行语料"))).toBeInTheDocument();
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_list", undefined, undefined));
  expect(mocks.encode).not.toHaveBeenCalled();
});

it("selects a cached model without exposing management controls", async () => {
  mocks.models = [...EMBEDDING_MODELS];
  render(<EmbeddingLabPage />);
  fireEvent.click(screen.getByRole("radio", { name: "向量建库" }));
  fireEvent.change(formControl(screen.getByLabelText("逐行语料")), { target: { value: "保留的语料" } });
  expect(screen.queryByRole("region", { name: "Embedding 模型管理" })).not.toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("建库模型")), { target: { value: EMBEDDING_MODELS[1].id } });
  expect(formControl(screen.getByLabelText("建库模型"))).toHaveValue(EMBEDDING_MODELS[1].id);
  expect(formControl(screen.getByLabelText("逐行语料"))).toHaveValue("保留的语料");
  expect(mocks.encode).not.toHaveBeenCalled();
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_list", undefined, undefined));
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetrievalEvaluation } from "@/components/nlp/RetrievalEvaluation";
import { EMBEDDING_MODELS } from "@/lib/nlp-embedding";
import {
  flushEmbeddingExperiments,
  getEmbeddingExperiments,
  loadEmbeddingExperiments,
  runEmbeddingLabTask,
  updateEmbeddingExperiments,
  useEmbeddingLabTask,
} from "@/lib/nlp-embedding-experiments";
import type { VectorCollection, VectorDataset } from "@/lib/nlp-vector-lab";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), encode: vi.fn(), replay: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, isTauri: () => true }));
vi.mock("@/lib/nlp-embedding-batch", () => ({ encodeEmbeddingBatch: mocks.encode }));
vi.mock("@/lib/nlp-embedding-models", () => ({
  useEmbeddingModels: () => ({
    models: EMBEDDING_MODELS.map((model) => ({ model: model.id, ready: true, revision: model.revision })),
    loading: false,
    error: "",
  }),
  useEmbeddingOwner: () => "",
}));

const collections: VectorCollection[] = EMBEDDING_MODELS.map((model, index) => ({
  id: `library-${index}`,
  name: index === 0 ? "模型甲语料库" : "模型乙语料库",
  model: model.id,
  revision: model.revision,
  fingerprint: model.fingerprint,
  dimensions: model.dimensions,
  count: 4,
  source: "shared-corpus.jsonl",
  createdAt: "2026-09-06T00:00:00Z",
  truncated: 0,
}));
const documents = [
  { id: "doc-a", text: "苹果的栽培资料" },
  { id: "doc-b", text: "香蕉的栽培资料" },
  { id: "doc-c", text: "苹果的病害资料" },
  { id: "doc-d", text: "道路施工说明" },
];
const queryText = [
  { id: "q-apple", query: "寻找苹果资料", relevance: { "doc-a": 3, "doc-c": 1 } },
  { id: "q-banana", query: "寻找香蕉资料", relevance: { "doc-b": 2 } },
]
  .map((query) => JSON.stringify(query))
  .join("\n");
let datasets: Record<string, VectorDataset>;
const initialJournal = structuredClone(getEmbeddingExperiments());

function encoded(items: { text: string; index: number }[], model: string) {
  const spec = EMBEDDING_MODELS.find((entry) => entry.id === model)!;
  return {
    revision: spec.revision,
    fingerprint: spec.fingerprint,
    modelSpec: spec,
    inferenceMs: 2,
    units: items.map((item) => ({
      ...item,
      vector: [item.text.includes("苹果") ? 1 : 0, item.text.includes("苹果") ? 0 : 1, ...Array<number>(382).fill(0)],
      tokens: 6,
      usedTokens: 6,
      encodedText: item.text,
      inputIds: [1, 2, 3],
    })),
  };
}

// The containing lab page displays the shared task status; keep the real task store in this harness.
function TaskStatus() {
  const task = useEmbeddingLabTask();
  return (
    <>
      {task.running && <p role="status">评测任务运行中</p>}
      {task.error && <p role="alert">{task.error}</p>}
    </>
  );
}
function evaluation() {
  return render(
    <>
      <TaskStatus />
      <RetrievalEvaluation collections={collections} onReplay={mocks.replay} />
    </>,
  );
}
async function saveQueries(value = queryText) {
  await waitFor(() => expect(screen.getByLabelText("批量 Query")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Query 文件格式"), { target: { value: "jsonl" } });
  fireEvent.change(screen.getByLabelText("批量 Query"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "保存 Query 评测集" }));
}
function selectLibraries(count = 2) {
  for (const collection of collections.slice(0, count))
    fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(collection.name) }));
  fireEvent.change(screen.getByLabelText("评测 Top-K"), { target: { value: "2" } });
}
async function runModels(count = 2) {
  selectLibraries(count);
  fireEvent.click(screen.getByRole("button", { name: "运行批量检索评测" }));
  await waitFor(() => expect(getEmbeddingExperiments().evaluation.runs).toHaveLength(count));
  await waitFor(() => expect(screen.getByRole("button", { name: "运行批量检索评测" })).toBeEnabled());
}
beforeEach(async () => {
  mocks.invoke.mockReset();
  mocks.encode.mockReset();
  mocks.replay.mockReset();
  datasets = Object.fromEntries(
    collections.map((collection, libraryIndex) => [
      collection.id,
      {
        collection,
        rows: documents.map((document, rowIndex) => ({
          ...document,
          line: 1 + rowIndex * 2 + libraryIndex * 20,
          label: null,
          tokens: 6,
          usedTokens: 6,
          vector: [1, ...Array<number>(383).fill(0)],
        })),
      },
    ]),
  );
  mocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "nlp_vector_state_load") return null;
    if (command === "nlp_vector_state_save") return;
    if (command === "nlp_vector_read") return structuredClone(datasets[String(args!.id)]);
    if (command === "nlp_vector_search") {
      const dataset = datasets[String(args!.id)];
      const apple = (args!.vector as number[])[0] === 1;
      const firstModel = dataset.collection.id === collections[0].id;
      const ids = apple
        ? firstModel
          ? ["doc-a", "doc-b"]
          : ["doc-c", "doc-a"]
        : firstModel
          ? ["doc-d", "doc-b"]
          : ["doc-b", "doc-d"];
      return {
        searched: dataset.rows.length,
        searchMs: 1,
        hits: ids.map((id, index) => {
          const row = dataset.rows.find((entry) => entry.id === id)!;
          return { id, line: row.line, text: row.text, label: null, rank: index + 1, score: 0.95 - index * 0.1 };
        }),
      };
    }
    throw new Error(`Unexpected test command: ${command}`);
  });
  mocks.encode.mockImplementation(async (items: { text: string; index: number }[], model: string) =>
    encoded(items, model),
  );
  await loadEmbeddingExperiments();
  updateEmbeddingExperiments(() => structuredClone(initialJournal));
  await runEmbeddingLabTask(async () => {});
  mocks.invoke.mockClear();
});
afterEach(async () => {
  cleanup();
  await flushEmbeddingExperiments();
});

it("saves a named Query suite through the real experiment journal without starting inference", async () => {
  evaluation();
  fireEvent.change(screen.getByLabelText("评测集名称"), { target: { value: "水果资料检索" } });
  await saveQueries();
  expect(getEmbeddingExperiments().evaluation).toMatchObject({
    name: "水果资料检索",
    queries: [
      { id: "q-apple", text: "寻找苹果资料", relevance: { "doc-a": 3, "doc-c": 1 } },
      { id: "q-banana", text: "寻找香蕉资料", relevance: { "doc-b": 2 } },
    ],
  });
  expect(screen.getByText(/已保存 2 条/u)).toBeInTheDocument();
  expect(mocks.encode).not.toHaveBeenCalled();
  await act(async () => {
    await flushEmbeddingExperiments();
  });
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_state_save", {
    value: expect.objectContaining({
      evaluation: expect.objectContaining({ name: "水果资料检索", queries: expect.any(Array) }),
    }),
  });
});

it("compares two models on stable corpus IDs, computes real metrics and rescores changed judgments without encoding", async () => {
  evaluation();
  await saveQueries();
  await runModels();
  const runs = getEmbeddingExperiments().evaluation.runs;
  const first = runs.find((run) => run.collectionId === collections[0].id)!;
  const second = runs.find((run) => run.collectionId === collections[1].id)!;
  expect(first.metrics?.recall).toBe(0.75);
  expect(first.metrics?.mrr).toBe(0.75);
  expect(first.queries[0].metrics?.ndcg).toBeCloseTo(7 / (7 + 1 / Math.log2(3)));
  expect(second.metrics?.recall).toBe(1);
  expect(second.metrics?.mrr).toBe(1);
  expect(first.corpusFingerprint).toBe(second.corpusFingerprint);
  expect(second.queries[0].hits[0]).toMatchObject({ id: "doc-c", line: 25, rank: 1 });
  expect(mocks.encode).toHaveBeenCalledTimes(4);
  expect(mocks.encode.mock.calls.map((call) => call[1])).toEqual([
    collections[0].model,
    collections[0].model,
    collections[1].model,
    collections[1].model,
  ]);
  expect(
    mocks.invoke.mock.calls
      .filter(([command]) => command === "nlp_vector_search")
      .every(([, args]) => args.label === null && args.topK === 2 && !!args.fingerprint),
  ).toBe(true);
  const table = screen.getAllByRole("table")[0];
  expect(within(table).getByText("Recall@K")).toBeInTheDocument();
  expect(within(table).getAllByText("0.7500")).toHaveLength(2);
  fireEvent.change(await screen.findByLabelText("相关性 doc-b"), { target: { value: "3" } });
  await screen.findByText(/Query 或标注已变化/u);
  fireEvent.click(screen.getByRole("button", { name: "按当前标注重新评分" }));
  await waitFor(() => {
    const all = getEmbeddingExperiments().evaluation.runs;
    expect(all).toHaveLength(4);
    const updated = all.slice(0, 2);
    expect(updated.every((run) => Math.abs(run.queries[0].metrics!.recall - 2 / 3) < 1e-10)).toBe(true);
    expect(updated.every((run) => run.queryFingerprint !== first.queryFingerprint)).toBe(true);
    expect(all.slice(2).every((run) => run.queryFingerprint === first.queryFingerprint)).toBe(true);
  });
  expect(mocks.encode).toHaveBeenCalledTimes(4);
});

it("rejects different source text before encoding or searching either model", async () => {
  datasets[collections[1].id].rows[0].text = "已经变化的语料";
  evaluation();
  await saveQueries();
  selectLibraries();
  fireEvent.click(screen.getByRole("button", { name: "运行批量检索评测" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("不能作为同语料模型对照");
  expect(mocks.encode).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls.some(([command]) => command === "nlp_vector_search")).toBe(false);
  expect(getEmbeddingExperiments().evaluation.runs).toEqual([]);
});

it("filters to missed Queries across compared runs and keeps missed relevant documents available for review", async () => {
  evaluation();
  await saveQueries();
  await runModels();
  fireEvent.change(screen.getByLabelText("评测 Query"), { target: { value: "q-banana" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "仅显示漏检 Query" }));
  const selector = screen.getByLabelText("评测 Query");
  expect(selector).toHaveValue("q-apple");
  expect(within(selector).getAllByRole("option")).toHaveLength(1);
  expect(within(selector).getByRole("option")).toHaveTextContent("寻找苹果资料");
  expect(await screen.findByLabelText("相关性 doc-c")).toHaveValue("1");
  const missed = screen.getByRole("button", { name: `${collections[0].name} · 未召回` });
  fireEvent.click(missed);
  expect(mocks.replay).toHaveBeenCalledWith(collections[0].id, "寻找苹果资料", undefined);
});

it("keeps an active run and its completed results across component unmount and remount", async () => {
  let release!: (value: ReturnType<typeof encoded>) => void;
  const pending = new Promise<ReturnType<typeof encoded>>((resolve) => {
    release = resolve;
  });
  mocks.encode.mockImplementationOnce(() => pending);
  const view = evaluation();
  await saveQueries();
  selectLibraries(1);
  fireEvent.click(screen.getByRole("button", { name: "运行批量检索评测" }));
  await waitFor(() => expect(mocks.encode).toHaveBeenCalledTimes(1));
  view.unmount();
  evaluation();
  expect(screen.getByRole("status")).toHaveTextContent("评测任务运行中");
  expect(screen.getByRole("button", { name: "运行批量检索评测" })).toBeDisabled();
  expect(screen.getByText(/已保存 2 条/u)).toBeInTheDocument();
  await act(async () => {
    release(encoded([{ text: "寻找苹果资料", index: 0 }], collections[0].model));
  });
  await waitFor(() => expect(getEmbeddingExperiments().evaluation.runs).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "运行批量检索评测" })).toBeEnabled());
  expect(getEmbeddingExperiments().evaluation.runs[0].queries).toHaveLength(2);
  await act(async () => {
    await flushEmbeddingExperiments();
  });
  expect(mocks.invoke).toHaveBeenCalledWith("nlp_vector_state_save", {
    value: expect.objectContaining({
      evaluation: expect.objectContaining({ runs: [expect.objectContaining({ evaluated: 2 })] }),
    }),
  });
});

it("refuses to relabel a previous run as a larger Query set when rescoring", async () => {
  evaluation();
  await saveQueries();
  await runModels(1);
  const previous = structuredClone(getEmbeddingExperiments().evaluation.runs[0]);
  await saveQueries(`${queryText}\n${JSON.stringify({ id: "q-new", query: "新查询", relevance: { "doc-d": 1 } })}`);
  fireEvent.click(screen.getByRole("button", { name: "按当前标注重新评分" }));
  await waitFor(() =>
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.startsWith("Error:"))).toBe(true),
  );
  expect(getEmbeddingExperiments().evaluation.runs[0].queryFingerprint).toBe(previous.queryFingerprint);
  expect(getEmbeddingExperiments().evaluation.runs[0].queries).toHaveLength(2);
  expect(mocks.encode).toHaveBeenCalledTimes(2);
});

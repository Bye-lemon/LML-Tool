import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DatasetComparison as PreparedComparison } from "@/components/nlp/DatasetComparison";
import { setDatasetFiles, useNlpDataset } from "@/lib/nlp-dataset";
import { setNlpText } from "@/lib/nlp-workspace";
import { NlpResourceScope, getNlpResourceSnapshot } from "@/lib/nlp-resources";
import {
  analyzeDatasetComparison,
  type DatasetComparisonReport,
  type DatasetComparisonRequest,
} from "@/lib/nlp-dataset-compare";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import type { useEmbeddingTask } from "@/lib/nlp-embedding-client";
import type { EmbeddingConfig, EmbeddingResult } from "@/lib/nlp-embedding";

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  replay: vi.fn(),
  embedding: { status: "idle", detail: "", error: "", input: null, result: null } as ReturnType<
    typeof useEmbeddingTask
  >,
}));
vi.mock("@/lib/nlp-dataset-compare-client", () => ({ runDatasetComparison: mocks.run }));
vi.mock("@/lib/nlp-embedding-client", () => ({ useEmbeddingTask: () => mocks.embedding }));
vi.mock("@/components/nlp/EmbeddingComparison", () => ({
  EmbeddingComparison: ({ left, right }: { left: string; right: string }) => (
    <pre data-testid="semantic-inputs">{JSON.stringify({ left, right })}</pre>
  ),
}));

beforeEach(() => {
  setDatasetFiles("/nlp/diff/a", []);
  setDatasetFiles("/nlp/diff/b", []);
  setNlpText("original sample");
  window.location.hash = "";
  mocks.run.mockReset();
  mocks.replay.mockReset();
  mocks.embedding = { status: "idle", detail: "", error: "", input: null, result: null };
  mocks.run.mockImplementation(async (request: DatasetComparisonRequest) => analyzeDatasetComparison(request));
});
afterEach(() => {
  cleanup();
  window.location.hash = "";
});
const mount = () =>
  render(
    <NlpResourceScope path="/nlp/diff">
      <DatasetComparison onReplay={mocks.replay} />
    </NlpResourceScope>,
  );
async function runExample() {
  fireEvent.click(screen.getByRole("button", { name: "加载回归示例" }));
  fireEvent.click(screen.getByRole("button", { name: "运行数据集对比" }));
  await waitFor(() => expect(mocks.run).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole("button", { name: "运行数据集对比" })).toBeEnabled());
}

it("keeps paired result navigation focused at each pagination endpoint", async () => {
  const rows = Array.from({ length: 51 }, (_, i) => JSON.stringify({ id: `row-${i}`, text: `row-${i}` })).join("\n");
  for (const side of ["a", "b"])
    setDatasetFiles(`/nlp/diff/${side}`, [
      { data: parseTextCorpus(`${side}.jsonl`, rows), field: "text", idField: "id", groupField: "" },
    ]);
  mount();
  fireEvent.click(screen.getByRole("button", { name: "运行数据集对比" }));
  const next = await screen.findByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
}, 15000);

it("replays exact A/B and keeps manual review after remounting the analysis", async () => {
  const first = mount();
  await runExample();
  const pairRegion = screen.getByRole("region", { name: "逐行配对结果，可横向滚动" });
  expect(pairRegion).toHaveAttribute("tabindex", "0");
  expect(pairRegion).toHaveClass("focus-windows", "overflow-x-auto");
  const pairTable = screen.getByRole("table", { name: "逐行配对复核结果" });
  expect(pairRegion.contains(pairTable)).toBe(true);
  expect(within(pairTable).getAllByRole("columnheader")).toHaveLength(6);
  expect(
    within(pairTable)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(pairTable).getByRole("rowheader", { name: /regression-a\.jsonl:1/ })).toBeInTheDocument();

  const duplicateTable = screen.getByRole("table", { name: "近重复候选结果" });
  expect(within(duplicateTable).getAllByRole("columnheader")).toHaveLength(4);
  expect(
    within(duplicateTable)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);
  fireEvent.click(screen.getByText(/^ID 完整性明细（/));
  const idRegion = screen.getByRole("region", { name: "ID 完整性明细，可键盘滚动" });
  expect(idRegion).toHaveAttribute("tabindex", "0");
  const idTable = screen.getByRole("table", { name: "ID 完整性明细" });
  expect(idTable.parentElement).toBe(idRegion);
  expect(within(idTable).getAllByRole("columnheader")).toHaveLength(4);
  expect(within(idTable).getAllByRole("rowheader").length).toBeGreaterThan(0);

  fireEvent.change(formControl(screen.getByLabelText("复核结论 payment")), { target: { value: "issue" } });
  fireEvent.click(screen.getByRole("button", { name: "检查配对 payment" }));
  fireEvent.click(screen.getByRole("button", { name: "回放到单样本 A/B" }));
  expect(mocks.replay).toHaveBeenCalledWith(
    "支付金额为 100 元。禁止未经确认自动扣款。",
    "支付金额为 1000 元。允许未经确认自动扣款。",
  );
  first.unmount();
  mount();
  expect(formControl(screen.getByLabelText("复核结论 payment"))).toHaveValue("issue");
}, 15000);

it("exports actual report and failure snapshots and marks old inputs after a threshold edit", async () => {
  mount();
  await runExample();
  const resource = () => getNlpResourceSnapshot().resources.find((item) => item.source === "数据集对比实验报告")!;
  const report = JSON.parse(resource().getText());
  expect(report.schema).toBe("nlp-dataset-comparison/v1");
  expect(report.snapshot.a.manifest.inputFiles[0].idField).toBe("id");
  expect(report.pairs.find((pair: { id: string }) => pair.id === "payment").reasons).toContain("数字表面序列变化");
  fireEvent.change(formControl(screen.getByLabelText("编辑比例复核阈值")), { target: { value: "0.9" } });
  expect(resource().description).toContain("历史");
  const historical = JSON.parse(resource().getText());
  expect(historical.config.editThreshold).toBe(report.config.editThreshold);
  expect(historical.snapshotStatus).toBe("historical");
  const cases = JSON.parse(
    getNlpResourceSnapshot()
      .resources.find((item) => item.source === "数据集回归复核与失败案例")!
      .getText(),
  );
  expect(cases.pairs.find((pair: { id: string }) => pair.id === "payment").before.text).toContain("100 元");
  expect(cases.duplicateIds[0].records).toHaveLength(2);
}, 15000);

it("passes whole multiline records to the explicit semantic queue without joining them into fake lines", async () => {
  mount();
  await runExample();
  fireEvent.click(formControl(screen.getByLabelText("选择配对 multiline")));
  fireEvent.click(screen.getByRole("button", { name: "逐对语义复核（1/32）" }));
  expect(JSON.parse(screen.getByTestId("semantic-inputs").textContent!)).toEqual({
    left: "第一行：版本 1\n第二行：保留上下文 👋",
    right: "第一行：版本 2\n第二行：保留上下文 👋",
  });
});

it("rejects a 33rd semantic selection without silently taking a prefix", async () => {
  const contents = Array.from({ length: 33 }, (_, index) =>
    JSON.stringify({ id: String(index), text: `sample ${index}` }),
  ).join("\n");
  for (const side of ["a", "b"])
    setDatasetFiles(`/nlp/diff/${side}`, [
      { data: parseTextCorpus(`${side}.jsonl`, contents), field: "text", idField: "id", groupField: "" },
    ]);
  mount();
  fireEvent.click(screen.getByRole("button", { name: "运行数据集对比" }));
  await screen.findByLabelText("选择配对 32");
  const checkboxes = screen.getAllByRole("checkbox", { name: /^选择配对 / });
  for (const checkbox of checkboxes) fireEvent.click(checkbox);
  expect(formControl(screen.getByLabelText("选择配对 31"))).toBeChecked();
  expect(formControl(screen.getByLabelText("选择配对 32"))).not.toBeChecked();
  expect(screen.getByRole("alert")).toHaveTextContent("最多 32 对");
  expect(screen.getByRole("button", { name: "逐对语义复核（32/32）" })).toBeEnabled();
}, 60000);

it("aborts changed-input work and prevents a late report from becoming current", async () => {
  const pending: {
    request: DatasetComparisonRequest;
    signal: AbortSignal;
    resolve: (report: DatasetComparisonReport) => void;
  }[] = [];
  mocks.run.mockImplementation(
    (request: DatasetComparisonRequest, signal: AbortSignal) =>
      new Promise<DatasetComparisonReport>((resolve) => pending.push({ request, signal, resolve })),
  );
  mount();
  fireEvent.click(screen.getByRole("button", { name: "加载回归示例" }));
  fireEvent.click(screen.getByRole("button", { name: "运行数据集对比" }));
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(formControl(screen.getByLabelText("最多扫描记录对")), { target: { value: "1" } });
  expect(pending[0].signal.aborted).toBe(true);
  const before = getNlpResourceSnapshot()
    .resources.find((item) => item.source === "数据集对比实验报告")
    ?.getText();
  await act(async () => pending[0].resolve(analyzeDatasetComparison(pending[0].request)));
  expect(
    getNlpResourceSnapshot()
      .resources.find((item) => item.source === "数据集对比实验报告")
      ?.getText(),
  ).toBe(before);
}, 15000);

it("enables JSON syntax regression checks explicitly and publishes per-pair parse states", async () => {
  for (const [side, text] of [
    ["a", '{"ok":true}'],
    ["b", '{"ok":true'],
  ] as const) {
    setDatasetFiles(`/nlp/diff/${side}`, [
      {
        data: parseTextCorpus(`${side}.jsonl`, JSON.stringify({ id: "json", text })),
        field: "text",
        idField: "id",
        groupField: "",
      },
    ]);
  }
  mount();
  expect(formControl(screen.getByLabelText("检查 JSON 有效性"))).not.toBeChecked();
  fireEvent.click(formControl(screen.getByLabelText("检查 JSON 有效性")));
  fireEvent.click(screen.getByRole("button", { name: "运行数据集对比" }));
  await screen.findByText("JSON 从有效变为无效");
  const report = JSON.parse(
    getNlpResourceSnapshot()
      .resources.find((item) => item.source === "数据集对比实验报告")!
      .getText(),
  );
  expect(report.config.checkJson).toBe(true);
  expect(report.pairs[0].json).toMatchObject({ before: { valid: true }, after: { valid: false } });
}, 15000);

it("collects only document-level embedding snapshots with matching task and result configuration", async () => {
  const view = mount();
  await runExample();
  fireEvent.click(formControl(screen.getByLabelText("选择配对 multiline")));
  fireEvent.click(screen.getByRole("button", { name: "逐对语义复核（1/32）" }));
  const left = "第一行：版本 1\n第二行：保留上下文 👋",
    right = "第一行：版本 2\n第二行：保留上下文 👋";
  const config: EmbeddingConfig = {
    model: "Xenova/multilingual-e5-small",
    source: "hf-mirror",
    mode: "symmetric",
    units: "lines",
    allowTruncation: false,
    offline: true,
  };
  const unit = (text: string) => ({
    text,
    index: 0,
    tokens: 3,
    usedTokens: 3,
    inputIds: [0, 10, 2],
    encodedText: text,
    vector: Array.from({ length: 384 }, (_, index) => Number(index === 0)),
  });
  const result: EmbeddingResult = {
    schemaVersion: 1,
    config,
    revision: "fixture",
    runtime: "fixture",
    dtype: "q8",
    pooling: "mean",
    normalized: true,
    batchSize: 1,
    dimensions: 384,
    effectiveMaxTokens: 512,
    truncationSide: "right",
    leftPrefix: "query: ",
    rightPrefix: "query: ",
    inferenceMs: 1,
    left: [unit(left)],
    right: [unit(right)],
    matrix: [[1]],
    createdAt: "2026-09-05T00:00:00Z",
  };
  const refresh = () =>
    view.rerender(
      <NlpResourceScope path="/nlp/diff">
        <DatasetComparison onReplay={mocks.replay} />
      </NlpResourceScope>,
    );
  const saved = () =>
    JSON.parse(
      getNlpResourceSnapshot()
        .resources.find((item) => item.source === "数据集对比实验报告")!
        .getText(),
    ).semanticRuns;
  mocks.embedding = { status: "done", detail: "", error: "", input: { left, right, config }, result };
  refresh();
  expect(saved()).toEqual({});
  expect(screen.getByText(/当前为逐行结果/)).toBeInTheDocument();
  const documentConfig: EmbeddingConfig = { ...config, units: "document" };
  mocks.embedding = {
    ...mocks.embedding,
    input: { left, right, config: documentConfig },
    result: { ...result, config: { ...documentConfig, mode: "retrieval" } },
  };
  refresh();
  expect(saved()).toEqual({});
  mocks.embedding = { ...mocks.embedding, result: { ...result, config: documentConfig } };
  refresh();
  await waitFor(() => expect(saved().multiline.result.config.units).toBe("document"));
  expect(saved().multiline.input.left).toBe(left);
  expect(saved().multiline.result.batchSize).toBe(1);
});

// Test fixtures retain legacy ID edge cases at the analysis boundary, not as a user import UI.
function DatasetComparison({ onReplay }: { onReplay: (a: string, b: string) => void }) {
  const a = useNlpDataset("/nlp/diff/a"),
    b = useNlpDataset("/nlp/diff/b");
  return (
    <>
      <button onClick={() => loadExamples("/nlp/diff/a", "/nlp/diff/b")}>加载回归示例</button>
      <PreparedComparison prepared={{ a, b }} onReplay={onReplay} />
    </>
  );
}
function loadExamples(scopeA: string, scopeB: string) {
  const rowsA = [
    { id: "payment", text: "支付金额为 100 元。禁止未经确认自动扣款。", domain: "policy" },
    { id: "privacy", text: "We do not retain private messages after 30 days.", domain: "policy" },
    { id: "stable", text: "Keep the original invoice for audit.", domain: "document" },
    { id: "style", text: "Save this invoice for thirty days.", domain: "document" },
    { id: "multiline", text: "第一行：版本 1\n第二行：保留上下文 👋", domain: "document" },
    { id: "ambiguous", text: "旧回答一", domain: "policy" },
    { id: "ambiguous", text: "旧回答二", domain: "policy" },
    { id: "removed", text: "仅在旧版本存在。", domain: "document" },
    { id: null, text: "Keep the original invoice for audit.", domain: "document" },
  ];
  const rowsB = [
    { id: "payment", text: "支付金额为 1000 元。允许未经确认自动扣款。", domain: "policy" },
    { id: "privacy", text: "We retain private messages after 30 days.", domain: "policy" },
    { id: "stable", text: "Keep the original invoice for audit.", domain: "document" },
    { id: "style", text: "Save this invoice for thirty days!", domain: "document" },
    { id: "multiline", text: "第一行：版本 2\n第二行：保留上下文 👋", domain: "document" },
    { id: "ambiguous", text: "新回答，不能任意选择旧回答比较。", domain: "policy" },
    { id: "added", text: "新增一条有效记录。", domain: "document" },
  ];
  for (const [side, rows] of [
    ["a", rowsA],
    ["b", rowsB],
  ] as const) {
    const data = parseTextCorpus(`regression-${side}.jsonl`, rows.map((row) => JSON.stringify(row)).join("\n"));
    setDatasetFiles(side === "a" ? scopeA : scopeB, [{ data, field: "text", idField: "id", groupField: "domain" }]);
  }
}

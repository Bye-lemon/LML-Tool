import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmbeddingComparison } from "@/components/nlp/EmbeddingComparison";
import { EMBEDDING_MODELS, type EmbeddingConfig, type EmbeddingResult, type EmbeddingModel } from "@/lib/nlp-embedding";

type Task = {
  status: "idle" | "running" | "done";
  detail: string;
  error: string;
  progress?: number;
  input: { left: string; right: string; config: EmbeddingConfig } | null;
  result: EmbeddingResult | null;
};
const mocks = vi.hoisted(() => ({
  task: null as unknown as Task,
  start: vi.fn(),
  cancel: vi.fn(),
  ready: true,
  custom: null as EmbeddingModel | null,
}));
vi.mock("@/lib/nlp-embedding-models", () => ({
  useEmbeddingModels: () => ({
    models: mocks.ready
      ? [
          { model: "Xenova/multilingual-e5-small", ready: true },
          ...(mocks.custom ? [{ model: mocks.custom.id, ready: true, descriptor: mocks.custom }] : []),
        ]
      : [],
    error: "",
  }),
  useEmbeddingOwner: () => "",
  getEmbeddingModelOptions: (models: { model: string; descriptor?: EmbeddingModel }[]) =>
    models
      .map((cache) => cache.descriptor ?? EMBEDDING_MODELS.find((model) => model.id === cache.model))
      .filter(Boolean),
}));
vi.mock("@/lib/nlp-embedding-client", () => ({
  useEmbeddingTask: () => mocks.task,
  startEmbedding: mocks.start,
  cancelEmbedding: mocks.cancel,
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false }));
const config: EmbeddingConfig = {
  model: EMBEDDING_MODELS[0].id,
  source: "hf-mirror",
  mode: "symmetric",
  units: "document",
  allowTruncation: false,
  offline: true,
};
function report(): EmbeddingResult {
  const a = Array<number>(384).fill(0),
    b = Array<number>(384).fill(0);
  a[0] = 1;
  b[0] = 0.6;
  b[1] = 0.8;
  return {
    schemaVersion: 1,
    config: { ...config, allowTruncation: true },
    revision: EMBEDDING_MODELS[0].revision,
    runtime: "test-runtime",
    dtype: "q8",
    pooling: "mean",
    normalized: true,
    batchSize: 1,
    dimensions: 384,
    effectiveMaxTokens: 4,
    truncationSide: "right",
    leftPrefix: "query: ",
    rightPrefix: "query: ",
    inferenceMs: 12,
    left: [
      {
        text: "original left",
        index: 0,
        tokens: 9,
        usedTokens: 4,
        inputIds: [0, 10, 11, 12],
        encodedText: "<s>query: original",
        vector: a,
      },
    ],
    right: [
      {
        text: "original right",
        index: 0,
        tokens: 3,
        usedTokens: 3,
        inputIds: [0, 13, 2],
        encodedText: "<s>right</s>",
        vector: b,
      },
    ],
    matrix: [[0.6]],
    createdAt: "2026-09-05T00:00:00.000Z",
  };
}
beforeEach(() => {
  mocks.ready = true;
  mocks.custom = null;
  mocks.task = { status: "idle", detail: "", error: "", input: null, result: null };
  mocks.start.mockReset().mockResolvedValue(undefined);
  mocks.cancel.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("selects a registered local model from the laboratory cache", async () => {
  mocks.custom = {
    ...EMBEDDING_MODELS[0],
    id: "local/registered-model",
    label: "本地模型包",
    dimensions: 768,
    pooling: "cls",
    local: true,
  };
  render(<EmbeddingComparison left="left input" right="right input" />);
  fireEvent.change(formControl(screen.getByLabelText("Embedding 模型")), { target: { value: mocks.custom.id } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "计算本地语义表征" })));
  expect(mocks.start).toHaveBeenCalledWith(
    "left input",
    "right input",
    expect.objectContaining({ model: mocks.custom.id, offline: true }),
  );
});

it("uses only shared model cache and passes retrieval, line and truncation settings", () => {
  render(<EmbeddingComparison left={"A1\nA2"} right={"B1\nB2"} />);
  expect(screen.queryByLabelText("Embedding 下载源")).not.toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("Embedding 任务")), { target: { value: "retrieval" } });
  fireEvent.change(formControl(screen.getByLabelText("Embedding 比较单位")), { target: { value: "lines" } });
  fireEvent.click(formControl(screen.getByLabelText("允许超长输入截断并记录")));
  fireEvent.click(screen.getByRole("button", { name: "计算本地语义表征" }));
  expect(mocks.start).toHaveBeenCalledWith("A1\nA2", "B1\nB2", {
    ...config,
    source: "hf-mirror",
    mode: "retrieval",
    units: "lines",
    allowTruncation: true,
    offline: true,
    executionDevice: "CPU",
  });
});

it("treats an omitted CPU default as unchanged and marks edited source as a stale snapshot without relabeling old vectors", () => {
  const result = report();
  mocks.task = {
    status: "done",
    detail: "本地推理完成",
    error: "",
    result,
    input: { left: "original left", right: "original right", config: result.config },
  };
  const view = render(<EmbeddingComparison left="original left" right="original right" />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(/4 \/ 9 Tokens.*已截断/)).toBeInTheDocument();
  view.rerender(<EmbeddingComparison left="edited left" right="original right" />);
  expect(screen.getByRole("alert")).toHaveTextContent("上一份实验快照");
  expect(screen.getByText("original left", { selector: "pre" })).toBeInTheDocument();
  expect(screen.queryByText("edited left", { selector: "pre" })).not.toBeInTheDocument();
});

it("keeps an explicit GPU snapshot fresh until the inference device changes", () => {
  mocks.custom = {
    ...EMBEDDING_MODELS[0],
    id: "local/snapshot-gguf",
    label: "本地 GGUF",
    local: true,
    protocol: {
      version: 1,
      runtime: "lml-native-1",
      backend: "gguf",
      files: ["model.gguf"],
      weightFile: "model.gguf",
      normalized: true,
      device: "cpu",
      batchSize: 1,
      truncationSide: "right",
    },
  };
  const result = report();
  result.config = { ...result.config, model: mocks.custom.id, executionDevice: "GPU" };
  mocks.task = {
    status: "done",
    detail: "本地推理完成",
    error: "",
    result,
    input: { left: "original left", right: "original right", config: result.config },
  };
  render(<EmbeddingComparison left="original left" right="original right" />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  const device = formControl(screen.getByRole("combobox", { name: "GGUF 推理设备" }));
  fireEvent.change(device, { target: { value: "CPU" } });
  expect(screen.getByRole("alert")).toHaveTextContent("上一份实验快照");
  expect(result.config.executionDevice).toBe("GPU");
  fireEvent.change(device, { target: { value: "GPU" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("exports the exact snapshot, token IDs, truncation policy, vectors and threshold-dependent alignment", async () => {
  vi.useFakeTimers();
  let payload = "",
    filename = "";
  const RealBlob = Blob,
    RealURL = URL;
  vi.stubGlobal(
    "Blob",
    class extends RealBlob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        payload = String(parts[0]);
      }
    },
  );
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends RealURL {
      static override createObjectURL() {
        return "blob:embedding-report";
      }
      static override revokeObjectURL = revoke;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    filename = this.download;
  });
  const result = report();
  mocks.task = {
    status: "done",
    detail: "",
    error: "",
    result,
    input: { left: "original left", right: "original right", config: result.config },
  };
  render(<EmbeddingComparison left="new edited left" right="original right" />);
  fireEvent.change(formControl(screen.getByLabelText("语义覆盖阈值")), { target: { value: "0.5" } });
  fireEvent.click(screen.getByRole("button", { name: "导出向量与实验 JSON" }));
  const exported = JSON.parse(payload);
  expect(filename).toBe("embedding-experiment.json");
  expect(exported.original.left).toBe("original left");
  expect(exported).toMatchObject({
    revision: result.revision,
    effectiveMaxTokens: 4,
    truncationSide: "right",
    dtype: "q8",
    pooling: "mean",
    normalized: true,
    batchSize: 1,
    leftPrefix: "query: ",
    alignmentThreshold: 0.5,
    alignment: { leftCoverage: 1, rightCoverage: 1 },
  });
  expect(exported.left[0]).toMatchObject({
    usedTokens: 4,
    inputIds: [0, 10, 11, 12],
    encodedText: "<s>query: original",
    vector: result.left[0].vector,
  });
  expect(exported.matrix).toEqual([[0.6]]);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(revoke).toHaveBeenCalledWith("blob:embedding-report");
});

it("keeps the running task when the panel unmounts and exposes explicit cancellation", () => {
  mocks.task = {
    status: "running",
    detail: "正在推理",
    progress: 0.5,
    error: "",
    result: null,
    input: { left: "left", right: "right", config },
  };
  const view = render(<EmbeddingComparison left="left" right="right" />);
  expect(formControl(screen.getByLabelText("Embedding 模型"))).toBeDisabled();
  expect(formControl(screen.getByLabelText("Embedding 进度"))).toHaveAttribute("aria-valuenow", "0.5");
  view.unmount();
  expect(mocks.cancel).not.toHaveBeenCalled();
  render(<EmbeddingComparison left="left" right="right" />);
  fireEvent.click(screen.getByRole("button", { name: "取消推理" }));
  expect(mocks.cancel).toHaveBeenCalledOnce();
});

it("blocks comparison until the lab has a complete model cache", () => {
  mocks.ready = false;
  render(<EmbeddingComparison left="left" right="right" />);
  expect(screen.getByRole("button", { name: "计算本地语义表征" })).toBeDisabled();
  expect(screen.getByText(/请先在资产中心的模型仓库中下载模型/)).toBeInTheDocument();
});

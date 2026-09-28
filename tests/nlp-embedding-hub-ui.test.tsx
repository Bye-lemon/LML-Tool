import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmbeddingHubDialog } from "@/components/nlp/EmbeddingHubDialog";
import { runEmbeddingLabTask } from "@/lib/nlp-embedding-experiments";
import type { EmbeddingHubPreview } from "@/lib/nlp-embedding-hub";

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/nlp-embedding-hub", () => ({
  inspectEmbeddingHub: mocks.inspect,
  downloadEmbeddingHub: mocks.download,
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
const preview: EmbeddingHubPreview = {
  backend: "wasm",
  repository: "team/custom-model",
  revision: "a".repeat(40),
  architecture: "bert",
  dimensions: 384,
  maxTokens: 256,
  pooling: "mean",
  queryPrefix: "query: ",
  passagePrefix: "passage: ",
  weightFile: "onnx/model_quantized.onnx",
  weightBytes: 1024,
  warnings: [],
};
beforeEach(async () => {
  await runEmbeddingLabTask(async () => {});
  mocks.inspect.mockReset().mockResolvedValue(preview);
  mocks.download
    .mockReset()
    .mockResolvedValue({ model: "local/hash", descriptor: { label: preview.repository }, ready: true });
});
afterEach(cleanup);

async function openAndCheck() {
  await userEvent.setup().click(screen.getByRole("button", { name: "从 Hugging Face 添加" }));
  fireEvent.change(formControl(screen.getByLabelText("HF 模型仓库")), {
    target: { value: "https://huggingface.co/team/custom-model" },
  });
  fireEvent.change(formControl(screen.getByLabelText("HF 模型版本")), { target: { value: "release-v1" } });
  fireEvent.click(screen.getByRole("button", { name: "检查仓库" }));
  await screen.findByLabelText("HF Pooling");
  await waitFor(() => expect(screen.getByRole("button", { name: "检查仓库" })).toBeEnabled());
}

it("keeps the form collapsed and downloads the inspected commit with exact prefixes", async () => {
  render(<EmbeddingHubDialog disabled={false} source="huggingface" />);
  expect(screen.queryByLabelText("HF 模型仓库")).not.toBeInTheDocument();
  await openAndCheck();
  expect(mocks.inspect).toHaveBeenCalledWith(
    "https://huggingface.co/team/custom-model",
    "release-v1",
    "huggingface",
    expect.any(AbortSignal),
    expect.any(Function),
    "",
  );
  expect(formControl(screen.getByLabelText("HF Query 前缀"))).toHaveValue("query: ");
  fireEvent.click(screen.getByRole("button", { name: "下载并验证" }));
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(
      {
        repository: preview.repository,
        weightFile: preview.weightFile,
        revision: preview.revision,
        source: "huggingface",
        maxTokens: 256,
        pooling: "mean",
        queryPrefix: "query: ",
        passagePrefix: "passage: ",
      },
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("requires an explicit pooling choice when unavailable and bounds the selected token budget", async () => {
  mocks.inspect.mockResolvedValue({ ...preview, pooling: null, weightBytes: null });
  render(<EmbeddingHubDialog disabled={false} source="hf-mirror" />);
  await openAndCheck();
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
  fireEvent.change(formControl(screen.getByLabelText("HF Pooling")), { target: { value: "cls" } });
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeEnabled();
  fireEvent.change(formControl(screen.getByLabelText("HF Token 上限")), { target: { value: "257" } });
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
  fireEvent.change(formControl(screen.getByLabelText("HF Token 上限")), { target: { value: "128" } });
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeEnabled();
  fireEvent.change(formControl(screen.getByLabelText("HF 模型仓库")), { target: { value: "team/other" } });
  expect(screen.queryByLabelText("HF Pooling")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
});

it("allows large GGUF weights and last pooling and invalidates a changed weight selection", async () => {
  mocks.inspect.mockResolvedValue({
    ...preview,
    backend: "gguf",
    weightFile: "model-q4.gguf",
    weightBytes: 2 * 1024 ** 3,
    pooling: "last",
  });
  render(<EmbeddingHubDialog disabled={false} source="huggingface" />);
  await openAndCheck();
  expect(formControl(screen.getByLabelText("HF Pooling"))).toHaveValue("last");
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeEnabled();
  fireEvent.change(formControl(screen.getByLabelText("HF 权重文件")), { target: { value: "model-q4.gguf" } });
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "检查仓库" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "下载并验证" })).toBeEnabled());
  expect(mocks.inspect.mock.calls.at(-1)?.at(-1)).toBe("model-q4.gguf");
  fireEvent.click(screen.getByRole("button", { name: "下载并验证" }));
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({ weightFile: "model-q4.gguf", pooling: "last" }),
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  );
});

it("invalidates previews when the download source changes", async () => {
  const { rerender } = render(<EmbeddingHubDialog disabled={false} source="huggingface" />);
  await openAndCheck();
  rerender(<EmbeddingHubDialog disabled={false} source="hf-mirror" />);
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
  expect(screen.queryByLabelText("HF Pooling")).not.toBeInTheDocument();
});

it("cancels an in-flight inspection without enabling download", async () => {
  mocks.inspect.mockImplementation(
    (_repo, _revision, _source, signal: AbortSignal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
      }),
  );
  render(<EmbeddingHubDialog disabled={false} source="huggingface" />);
  fireEvent.click(screen.getByRole("button", { name: "从 Hugging Face 添加" }));
  fireEvent.change(formControl(screen.getByLabelText("HF 模型仓库")), { target: { value: "team/custom" } });
  fireEvent.click(screen.getByRole("button", { name: "检查仓库" }));
  await waitFor(() => expect(mocks.inspect).toHaveBeenCalledOnce());
  expect(formControl(screen.getByLabelText("HF 模型仓库"))).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "取消任务" }));
  await waitFor(() => expect(formControl(screen.getByLabelText("HF 模型仓库"))).toBeEnabled());
  expect(screen.getByRole("button", { name: "下载并验证" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("已取消");
});

it("keeps the dialog and selected settings available after a failed inference validation", async () => {
  mocks.download.mockRejectedValue(new Error("模型已缓存，但推理验证失败"));
  render(<EmbeddingHubDialog disabled={false} source="huggingface" />);
  await openAndCheck();
  fireEvent.click(screen.getByRole("button", { name: "下载并验证" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("推理验证失败");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "下载并验证" })).toBeEnabled());
});

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ModelMemoryPage from "@/pages/ModelMemoryPage";
import type { MemoryEstimate } from "@/lib/model-memory";
import { formControl } from "./helpers/form-control";

const api = vi.hoisted(() => vi.fn());
const localApi = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => vi.fn());
vi.mock("@/lib/model-memory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  modelMemoryEstimate: api,
  modelMemoryEstimateLocal: localApi,
  modelMemoryFiles: files,
}));

const GIB = 1024 ** 3;
const estimate: MemoryEstimate = {
  source: "huggingface",
  repository: "Qwen/Qwen3-8B",
  revision: "a".repeat(40),
  format: "safetensors",
  quantization: null,
  modelType: "qwen3",
  architecture: "Qwen3ForCausalLM",
  generative: true,
  parameters: 8_200_000_000,
  tensors: 400,
  contextLength: 32768,
  batchSize: 1,
  weightDtype: "auto",
  weights: {
    bytes: 16 * GIB,
    parameters: 8_200_000_000,
    dtypes: [{ dtype: "BF16", bytes: 16 * GIB, parameters: 8_200_000_000 }],
  },
  kvCache: { bytes: 2 * GIB, dtype: "BF16", tokens: 32768, batchSize: 1, fullLayers: 36, otherLayers: 0 },
  overhead: { bytes: GIB, activations: GIB / 2, graphs: GIB / 4, runtime: GIB / 4, encoder: 0 },
  total: 19 * GIB,
  recommendedGpuMemory: 22 * GIB,
  utilization: 0.9,
  gpuMemoryBytes: 24 * GIB,
  usableGpuMemoryBytes: 21.6 * GIB,
  fits: true,
  warnings: ["仓库包含视觉塔；图像/音频编码器开销未计入，多模态输入会更高。"],
  notes: ["权重按 Safetensors 头部统计；权重精度转换只在浮点张量上生效。"],
};

afterEach(cleanup);
beforeEach(() => {
  api.mockReset();
  localApi.mockReset();
  files.mockReset();
});

function renderPage() {
  render(
    <MemoryRouter>
      <ModelMemoryPage />
    </MemoryRouter>,
  );
}

it("submits the workload and renders weights, cache, overhead and fit", async () => {
  api.mockResolvedValue(estimate);
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Qwen/Qwen3-8B" } });
  fireEvent.change(screen.getByRole("textbox", { name: "GPU 显存（GiB）" }), { target: { value: "24" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));

  expect(api).toHaveBeenCalledWith({
    source: "huggingface",
    repository: "Qwen/Qwen3-8B",
    revision: "main",
    weightFiles: undefined,
    contextLength: undefined,
    batchSize: 1,
    weightDtype: "auto",
    kvCacheDtype: "auto",
    gpuMemory: 24,
  });
  const resultRegion = await screen.findByRole("region", { name: "估算结果" });
  expect(resultRegion).toBeInTheDocument();
  expect(screen.getByText("19.00 GiB")).toBeInTheDocument();
  expect(within(resultRegion).getByText(/推荐显存/)).toHaveTextContent("22.00 GiB");
  expect(screen.getByText("可放入 24.00 GiB 显存")).toBeInTheDocument();
  expect(screen.getAllByText(/8.20B 参数/).length).toBeGreaterThan(0);
  expect(screen.getByText(/BF16 · 32,768 tokens × 1/)).toBeInTheDocument();
  expect(screen.getByText(/视觉塔/)).toBeInTheDocument();
});

it("rejects a context below 32 without calling the backend", async () => {
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Qwen/Qwen3-8B" } });
  fireEvent.change(screen.getByRole("textbox", { name: "上下文长度" }), { target: { value: "8" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  expect(await screen.findByText(/上下文长度需为不小于 32 的整数/)).toBeInTheDocument();
  expect(api).not.toHaveBeenCalled();
});

it("shows backend errors and clears a previous estimate", async () => {
  api.mockResolvedValueOnce(estimate).mockRejectedValueOnce(new Error("仓库中没有 Safetensors 权重"));
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Qwen/Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await screen.findByRole("region", { name: "估算结果" });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() => expect(screen.getByText("仓库中没有 Safetensors 权重")).toBeInTheDocument());
  expect(screen.queryByRole("region", { name: "估算结果" })).not.toBeInTheDocument();
});

it("submits the chosen weight file group and shows its quantization", async () => {
  files.mockResolvedValue({
    files: [
      {
        id: "dense",
        label: "model-00001-of-00002.safetensors",
        format: "safetensors",
        bytes: 16 * GIB,
        shards: ["model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"],
      },
      { id: "q4", label: "model-Q4_K_M.gguf", format: "gguf", bytes: 5 * GIB, shards: ["model-Q4_K_M.gguf"] },
    ],
    defaultId: "dense",
  });
  api.mockResolvedValue({ ...estimate, format: "gguf", quantization: "Q4_K_M" });
  const user = userEvent.setup();
  renderPage();

  const picker = () => screen.getByRole("combobox", { name: "权重文件" });
  expect(picker()).toBeDisabled();

  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Qwen/Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "读取权重文件" }));

  expect(files).toHaveBeenCalledWith({ source: "huggingface", repository: "Qwen/Qwen3-8B", revision: "main" });
  await waitFor(() => expect(picker()).toBeEnabled());
  expect(picker()).toHaveTextContent("自动");

  fireEvent.change(formControl(picker()), { target: { value: "q4" } });
  expect(picker()).toHaveTextContent("model-Q4_K_M.gguf · 5.00 GiB");

  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ weightFiles: ["model-Q4_K_M.gguf"] })),
  );
  expect(await screen.findByRole("region", { name: "估算结果" })).toHaveTextContent("32,768 tokens × 1 · Q4_K_M");

  fireEvent.change(screen.getByRole("textbox", { name: "版本" }), { target: { value: "v2" } });
  expect(picker()).toBeDisabled();
  expect(picker()).toHaveTextContent("自动");
});
it("estimates a local directory without a repository", async () => {
  localApi.mockResolvedValue({
    ...estimate,
    source: "local",
    repository: "D:\\models\\Qwen3-8B",
    revision: "local",
  });
  const user = userEvent.setup();
  renderPage();

  fireEvent.change(formControl(screen.getByRole("combobox", { name: "来源" })), {
    target: { value: "local" },
  });
  fireEvent.change(await screen.findByRole("textbox", { name: "本地目录" }), {
    target: { value: "D:\\models\\Qwen3-8B" },
  });
  await user.click(screen.getByRole("button", { name: "估算显存" }));

  expect(localApi).toHaveBeenCalledWith({
    path: "D:\\models\\Qwen3-8B",
    contextLength: undefined,
    batchSize: 1,
    weightDtype: "auto",
    kvCacheDtype: "auto",
    gpuMemory: undefined,
  });
  expect(api).not.toHaveBeenCalled();
  expect(await screen.findByRole("region", { name: "估算结果" })).toHaveTextContent("D:\\models\\Qwen3-8B");
});

it("renders Diffusers image size, components and assumptions", async () => {
  api.mockResolvedValue({
    ...estimate,
    format: "diffusers",
    modelType: "StableDiffusionXLPipeline",
    architecture: "StableDiffusionXLPipeline",
    contextLength: 0,
    imageSize: 1024,
    components: [
      { name: "unet", class: "UNet2DConditionModel", bytes: 10 * GIB },
      { name: "vae", class: "AutoencoderKL", bytes: GIB },
    ],
    assumptions: ["Diffusers 峰值无法仅凭仓库元数据唯一确定；本结果是工程估算，不是实测。"],
    kvCache: { bytes: 0, dtype: "—", tokens: 0, batchSize: 1, fullLayers: 0, otherLayers: 0 },
  });
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), {
    target: { value: "stabilityai/stable-diffusion-xl-base-1.0" },
  });
  await user.click(screen.getByRole("button", { name: "估算显存" }));

  expect(await screen.findByRole("region", { name: "估算结果" })).toHaveTextContent("1,024 px × 1");
  expect(screen.getByText("unet · UNet2DConditionModel")).toBeInTheDocument();
  expect(screen.getByText(/工程估算，不是实测/)).toBeInTheDocument();
});

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ModelMemoryPage from "@/pages/ModelMemoryPage";
import type { MemoryEstimate } from "@/lib/model-memory";
import { formControl } from "./helpers/form-control";

const api = vi.hoisted(() => vi.fn());
const localApi = vi.hoisted(() => vi.fn());
const sweepApi = vi.hoisted(() => vi.fn());
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock("@/lib/toast", () => ({ toast: { info: toastInfo, error: vi.fn(), success: vi.fn(), loading: vi.fn() } }));
const files = vi.hoisted(() => vi.fn());
vi.mock("@/lib/model-memory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  modelMemoryEstimate: api,
  modelMemoryEstimateLocal: localApi,
  modelMemorySweep: sweepApi,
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
  kvCache: {
    bytes: 2 * GIB,
    dtype: "BF16",
    tokens: 32768,
    batchSize: 1,
    fullLayers: 36,
    otherLayers: 0,
    pageSize: 16,
    perTokenBytes: 65536,
    kvHeads: 8,
    headDim: 128,
    layers: 36,
  },
  shape: { hidden: 4096, layers: 36, heads: 32, kvHeads: 8, headDim: 128, intermediate: 12288, vocab: 151936 },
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
  window.localStorage.clear();
  api.mockReset();
  localApi.mockReset();
  sweepApi.mockReset();
  sweepApi.mockResolvedValue({ declaredTokens: 0, points: [] });
  toastInfo.mockReset();
  files.mockReset();
});

function renderPage() {
  render(
    <MemoryRouter>
      <ModelMemoryPage />
    </MemoryRouter>,
  );
}

const repoBox = () => screen.getByRole("textbox", { name: "模型仓库" });

async function estimateWithQwen() {
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  return user;
}

it("submits the workload and renders total, recommendation and breakdown", async () => {
  api.mockResolvedValue(estimate);
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  const gpuBox = screen.getByRole("textbox", { name: "GPU 显存" });
  fireEvent.change(gpuBox, { target: { value: "24" } });
  fireEvent.blur(gpuBox);
  await user.click(screen.getByRole("button", { name: "估算显存" }));

  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      source: "huggingface",
      repository: "Qwen/Qwen3-8B",
      revision: "main",
      contextLength: undefined,
      batchSize: 1,
      gpuMemory: 24,
      engine: "vllm",
      tensorParallel: 1,
    }),
  );
  const region = await screen.findByRole("region", { name: "估算结果" });
  expect(region).toHaveTextContent("19.00");
  expect(region).toHaveTextContent("22.00 GiB");
  expect(region).toHaveTextContent("可放入 24 GiB");
  expect(region).toHaveTextContent("16.00");
  expect(region).toHaveTextContent("KV 缓存");
  expect(region).toHaveTextContent(/视觉塔/);
  expect(screen.getByRole("button", { name: "复制结论" })).toBeInTheDocument();
});

it("clamps a context below the lower bound instead of failing", async () => {
  api.mockResolvedValue(estimate);
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  const contextBox = screen.getByRole("textbox", { name: "上下文长度" });
  fireEvent.change(contextBox, { target: { value: "8" } });
  fireEvent.blur(contextBox);
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.objectContaining({ contextLength: 512 })));
});

it("shows backend errors and clears a previous estimate", async () => {
  api.mockResolvedValueOnce(estimate).mockRejectedValueOnce(new Error("仓库中没有 Safetensors 权重"));
  const user = await estimateWithQwen();
  await screen.findByRole("region", { name: "估算结果" });
  await user.click(screen.getByRole("button", { name: "重新估算" }));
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
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "读取" }));
  expect(files).toHaveBeenCalledWith({ source: "huggingface", repository: "Qwen/Qwen3-8B", revision: "main" });
  await waitFor(() => expect(picker()).toBeEnabled());
  fireEvent.change(formControl(picker()), { target: { value: "q4" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ weightFiles: ["model-Q4_K_M.gguf"] })),
  );
  expect(await screen.findByRole("region", { name: "估算结果" })).toHaveTextContent("Q4_K_M");

  fireEvent.change(screen.getByRole("textbox", { name: "版本" }), { target: { value: "v2" } });
  expect(picker()).toBeDisabled();
});

it("estimates a local directory after switching the source", async () => {
  localApi.mockResolvedValue({ ...estimate, source: "local", repository: "D:\\models\\Qwen3-8B", revision: "local" });
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole("button", { name: "改用本地目录" }));
  fireEvent.change(screen.getByRole("textbox", { name: "本地目录" }), { target: { value: "D:\\models\\Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));

  expect(localApi).toHaveBeenCalledWith(
    expect.objectContaining({ path: "D:\\models\\Qwen3-8B", batchSize: 1, engine: "vllm", tensorParallel: 1 }),
  );
  expect(api).not.toHaveBeenCalled();
  expect(await screen.findByRole("region", { name: "估算结果" })).toHaveTextContent("Qwen3-8B");
});

it("passes the engine, tensor parallel and draft tokens to the backend", async () => {
  api.mockResolvedValue({ ...estimate, engine: "SGLang", tensorParallel: 4 });
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  fireEvent.change(formControl(screen.getByRole("combobox", { name: "推理引擎" })), { target: { value: "sglang" } });
  for (const [name, value] of [
    ["张量并行", "4"],
    ["训批 token", "4096"],
    ["投机解码", "2"],
  ] as const) {
    const box = screen.getByRole("textbox", { name });
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);
  }
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      engine: "sglang",
      tensorParallel: 4,
      maxNumBatchedTokens: 4096,
      numSpeculativeTokens: 2,
    }),
  );
  const region = await screen.findByRole("region", { name: "估算结果" });
  expect(region).toHaveTextContent("SGLang");
  expect(screen.getAllByText("4 卡").length).toBeGreaterThan(0);
});

it("clamps a tensor parallel degree below one", async () => {
  api.mockResolvedValue(estimate);
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  const tp = screen.getByRole("textbox", { name: "张量并行" });
  fireEvent.change(tp, { target: { value: "0" } });
  fireEvent.blur(tp);
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.objectContaining({ tensorParallel: 1 })));
});

it("applies the tensor-parallel chips and offers a copy action", async () => {
  api.mockResolvedValue({ ...estimate, engine: "vLLM", tensorParallel: 4 });
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  await user.click(screen.getByRole("button", { name: "TP 4" }));
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  expect(api).toHaveBeenCalledWith(expect.objectContaining({ tensorParallel: 4 }));
  const region = await screen.findByRole("region", { name: "估算结果" });
  expect(within(region).getByRole("button", { name: "复制结论" })).toBeInTheDocument();
});

it("marks the estimate as stale after a parameter changes", async () => {
  api.mockResolvedValue(estimate);
  const user = await estimateWithQwen();
  await screen.findByRole("region", { name: "估算结果" });
  const batchBox = screen.getByRole("textbox", { name: "批大小" });
  fireEvent.change(batchBox, { target: { value: "4" } });
  fireEvent.blur(batchBox);
  expect(await screen.findByText("参数已修改")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重新估算" })).toBeInTheDocument();
  expect(user).toBeTruthy();
});

it("re-estimates automatically after a parameter changes", async () => {
  api.mockResolvedValue(estimate);
  await estimateWithQwen();
  await screen.findByRole("region", { name: "估算结果" });
  expect(api).toHaveBeenCalledTimes(1);
  const batchBox = screen.getByRole("textbox", { name: "批大小" });
  fireEvent.change(batchBox, { target: { value: "4" } });
  fireEvent.blur(batchBox);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2), { timeout: 4000 });
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ batchSize: 4 }));
});

it("exposes sliders for the workload and re-estimates on a context change", async () => {
  api.mockResolvedValue({ ...estimate, maxTokens: 131072 });
  await estimateWithQwen();
  await screen.findByRole("region", { name: "估算结果" });
  expect(screen.getAllByRole("slider").length).toBeGreaterThanOrEqual(4);
  const contextBox = screen.getByRole("textbox", { name: "上下文长度" });
  fireEvent.change(contextBox, { target: { value: "8192" } });
  fireEvent.blur(contextBox);
  await waitFor(() => expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ contextLength: 8192 })), {
    timeout: 4000,
  });
});

it("draws the context curve from the sweep endpoint", async () => {
  api.mockResolvedValue(estimate);
  sweepApi.mockResolvedValue({
    declaredTokens: 32768,
    points: [
      { tokens: 8192, total: 16 * GIB, kv: GIB },
      { tokens: 32768, total: 19 * GIB, kv: 2 * GIB },
    ],
  });
  await estimateWithQwen();
  expect(await screen.findByText("合计随上下文变化")).toBeInTheDocument();
  expect(sweepApi).toHaveBeenCalledWith(expect.objectContaining({ repository: "Qwen/Qwen3-8B" }));
});

it("remembers the last parameters across mounts", async () => {
  const user = userEvent.setup();
  const first = render(
    <MemoryRouter>
      <ModelMemoryPage />
    </MemoryRouter>,
  );
  fireEvent.change(repoBox(), { target: { value: "Qwen/Qwen3-8B" } });
  const gpuBox = screen.getByRole("textbox", { name: "GPU 显存" });
  fireEvent.change(gpuBox, { target: { value: "80" } });
  fireEvent.blur(gpuBox);
  await waitFor(() => expect(window.localStorage.getItem("model-memory:params")).toContain("Qwen/Qwen3-8B"));
  first.unmount();
  renderPage();
  expect(screen.getByRole("textbox", { name: "模型仓库" })).toHaveValue("Qwen/Qwen3-8B");
  expect(screen.getByRole("textbox", { name: "GPU 显存" })).toHaveValue("80");
  await user.tab();
});

it("announces the HF-Mirror fallback once instead of pinning a banner", async () => {
  api.mockResolvedValue({ ...estimate, source: "hf-mirror", fallback: "hf-mirror" });
  await estimateWithQwen();
  const region = await screen.findByRole("region", { name: "估算结果" });
  expect(toastInfo).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/已自动回退到 HF-Mirror/)).not.toBeInTheDocument();
  expect(region).toHaveTextContent("HF-Mirror");
  const batchBox = screen.getByRole("textbox", { name: "批大小" });
  fireEvent.change(batchBox, { target: { value: "2" } });
  fireEvent.blur(batchBox);
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2), { timeout: 4000 });
  expect(toastInfo).toHaveBeenCalledTimes(1);
});

it("opens the calculation breakdown when a composition row is clicked", async () => {
  api.mockResolvedValue(estimate);
  const user = await estimateWithQwen();
  const region = await screen.findByRole("region", { name: "估算结果" });
  expect(region).toHaveTextContent("构成");
  await user.click(within(within(region).getByRole("table")).getByRole("button", { name: /KV 缓存/ }));
  expect((await screen.findAllByText("计算过程")).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/每层每 token/).length).toBeGreaterThan(0);
  await user.click(screen.getAllByRole("button", { name: "关闭计算过程" })[0]);
  expect(screen.queryAllByText(/每层每 token/).length).toBe(0);
});

it("opens the limits dialog from the explain panel", async () => {
  api.mockResolvedValue(estimate);
  const user = await estimateWithQwen();
  await screen.findByRole("region", { name: "估算结果" });
  await user.click(screen.getAllByRole("button", { name: "口径与限制" })[0]);
  expect(await screen.findByText(/权重按 Safetensors 头部统计/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "知道了" }));
  await waitFor(() => expect(screen.queryByText(/权重按 Safetensors 头部统计/)).not.toBeInTheDocument());
});

it("expands a composition row into its second level and drills into a child", async () => {
  api.mockResolvedValue(estimate);
  const user = await estimateWithQwen();
  const region = await screen.findByRole("region", { name: "估算结果" });
  const table = within(region).getByRole("table");

  // 运行时开销 expands into 激活 / 计算图 / 运行时预留 by default.
  expect(within(table).getByText("激活")).toBeInTheDocument();
  expect(within(table).getByText("计算图")).toBeInTheDocument();
  expect(within(table).getByText("运行时预留")).toBeInTheDocument();

  await user.click(within(table).getByRole("button", { name: /^激活$/ }));
  expect(await screen.findAllByText(/运行时开销 · 激活/)).not.toHaveLength(0);
  expect(screen.getAllByRole("button", { name: /返回运行时开销/ }).length).toBeGreaterThan(0);

  await user.click(screen.getAllByRole("button", { name: /返回运行时开销/ })[0]);
  expect(screen.queryAllByText(/运行时开销 · 激活/)).not.toHaveLength(1);
});

it("keeps the composition table collapsible", async () => {
  api.mockResolvedValue(estimate);
  const user = await estimateWithQwen();
  const region = await screen.findByRole("region", { name: "估算结果" });
  const table = within(region).getByRole("table");
  expect(within(table).getByText("激活")).toBeInTheDocument();
  await user.click(within(table).getByRole("button", { name: /收起运行时开销的二级构成/ }));
  expect(within(table).queryByText("激活")).not.toBeInTheDocument();
  await user.click(within(table).getByRole("button", { name: /展开运行时开销的二级构成/ }));
  expect(within(table).getByText("激活")).toBeInTheDocument();
});

it("explains which bound clamped a typed value", async () => {
  api.mockResolvedValue(estimate);
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Qwen/Qwen3-8B" } });

  const contextBox = screen.getByRole("textbox", { name: "上下文长度" });
  fireEvent.change(contextBox, { target: { value: "8" } });
  fireEvent.blur(contextBox);
  expect(await screen.findByText(/已限制为 512（下限）/)).toBeInTheDocument();

  fireEvent.change(contextBox, { target: { value: "9999999" } });
  fireEvent.blur(contextBox);
  expect(await screen.findByText(/（上限）/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.objectContaining({ contextLength: 262144 })));
});

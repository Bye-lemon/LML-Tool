import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterAll, expect, it, vi } from "vitest";
import ModelMemoryPage from "@/pages/ModelMemoryPage";
import type { MemoryEstimate, MemorySweep } from "@/lib/model-memory";

const api = vi.hoisted(() => vi.fn());
const localApi = vi.hoisted(() => vi.fn());
const sweepApi = vi.hoisted(() => vi.fn());
vi.mock("@/lib/model-memory", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  modelMemoryEstimate: api,
  modelMemoryEstimateLocal: localApi,
  modelMemorySweep: sweepApi,
  modelMemorySweepLocal: vi.fn(),
  modelMemoryFiles: vi.fn().mockResolvedValue({ files: [], defaultId: null }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), loading: vi.fn() },
}));

const GIB = 1024 ** 3;
const base: MemoryEstimate = {
  source: "huggingface",
  repository: "Nanbeige/Nanbeige4.3-3B",
  revision: "963be8dceaa1",
  format: "safetensors",
  quantization: null,
  modelType: "nanbeige",
  architecture: "NanbeigeForCausalLM",
  generative: true,
  parameters: 4_170_000_000,
  tensors: 400,
  contextLength: 524288,
  maxTokens: 1048576,
  batchSize: 1,
  weightDtype: "auto",
  engine: "vLLM",
  tensorParallel: 1,
  weights: {
    bytes: 7.77 * GIB,
    totalBytes: 7.77 * GIB,
    parameters: 4_170_000_000,
    dtypes: [{ dtype: "BF16", bytes: 7.77 * GIB, parameters: 4_170_000_000 }],
  },
  kvCache: {
    bytes: 44 * GIB,
    dtype: "BF16",
    tokens: 524288,
    batchSize: 1,
    fullLayers: 32,
    otherLayers: 0,
    stateLayers: 0,
    pageSize: 16,
    perTokenBytes: 131072,
    kvHeads: 8,
    headDim: 128,
    layers: 32,
  },
  shape: { hidden: 2560, layers: 32, heads: 32, kvHeads: 8, headDim: 128, intermediate: 8192, vocab: 151936 },
  overhead: { bytes: 22.11 * GIB, activations: 20.84 * GIB, graphs: 0.32 * GIB, runtime: 0.95 * GIB, encoder: 0 },
  total: 73.88 * GIB,
  recommendedGpuMemory: 82.09 * GIB,
  utilization: 0.9,
  gpuMemoryBytes: 80 * GIB,
  usableGpuMemoryBytes: 72 * GIB,
  fits: false,
  warnings: [],
  notes: ["权重按 Safetensors 头部统计；权重精度转换只在浮点张量上生效。"],
};

const sweep: MemorySweep = {
  declaredTokens: 524288,
  points: [65536, 131072, 196608, 262144, 327680, 393216, 458752, 524288].map((tokens) => ({
    tokens,
    total: (14 + (tokens / 524288) * 60) * GIB,
    kv: (tokens / 524288) * 44 * GIB,
  })),
};

function shell(html: string) {
  const files = readdirSync("dist/assets").filter((name) => name.endsWith(".css"));
  const css = files.map((name) => readFileSync(join("dist/assets", name), "utf8")).join("\n");
  const head =
    '<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><style>' +
    css +
    "</style><style>body{margin:0;background:var(--background,#1b1b1b)}.preview{max-width:1440px;margin:0 auto;padding:20px}</style></head>";
  return head + '<body class="bg-background text-foreground"><div class="preview">' + html + "</div></body></html>";
}

function save(name: string, html: string) {
  mkdirSync(".tmp/preview", { recursive: true });
  writeFileSync(join(".tmp/preview", name + ".html"), shell(html), "utf8");
}

afterAll(cleanup);

it("renders every state into standalone preview files", async () => {
  const user = userEvent.setup();
  const renderPage = () =>
    render(
      <MemoryRouter>
        <ModelMemoryPage />
      </MemoryRouter>,
    );

  let view = renderPage();
  save("01-empty", document.body.innerHTML);
  view.unmount();
  window.localStorage.clear();

  api.mockResolvedValue(base);
  sweepApi.mockResolvedValue(sweep);
  view = renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Nanbeige/Nanbeige4.3-3B" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await screen.findByRole("region", { name: "估算结果" });
  await waitFor(() => expect(sweepApi).toHaveBeenCalled());
  save("02-result", document.body.innerHTML);

  await user.click(within(screen.getByRole("table")).getByRole("button", { name: /KV 缓存/ }));
  await screen.findAllByText("计算过程");
  await screen.findAllByText(/KV 缓存 · /);
  save("03-calc", document.body.innerHTML);
  view.unmount();
  window.localStorage.clear();

  api.mockResolvedValue({ ...base, source: "hf-mirror", fallback: "hf-mirror" });
  view = renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "Nanbeige/Nanbeige4.3-3B" } });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await screen.findByRole("region", { name: "估算结果" });
  save("04-fallback", document.body.innerHTML);
  view.unmount();
  window.localStorage.clear();

  view.unmount();
  window.localStorage.clear();

  localApi.mockResolvedValue({
    ...base,
    source: "local",
    repository: "D:\\models\\Qwen3-8B",
    revision: "local",
    total: 19.42 * GIB,
    fits: true,
  });
  view = renderPage();
  await user.click(screen.getByRole("button", { name: "改用本地目录" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "本地目录" }), {
    target: { value: "D:\\models\\Qwen3-8B" },
  });
  await user.click(screen.getByRole("button", { name: "估算显存" }));
  await screen.findByRole("region", { name: "估算结果" });
  save("05-local", document.body.innerHTML);
  view.unmount();
}, 30000);

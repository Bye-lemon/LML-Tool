import { beforeEach, expect, it, vi } from "vitest";
import { modelMemoryEstimate, modelMemoryFiles } from "@/lib/model-memory";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: native.invoke,
  Channel: class {
    onmessage?: (value: unknown) => void;
  },
}));
vi.mock("@/lib/model-toolchain-command", () => ({ requireModelToolchainDesktop: () => {} }));

beforeEach(() => {
  native.invoke.mockReset();
});

it("sends memory-estimate through the shared command with its progress channel", async () => {
  native.invoke.mockResolvedValue({ total: 1 });
  await modelMemoryEstimate({
    source: "hf-mirror",
    repository: "Qwen/Qwen3-8B",
    revision: "main",
    weightFiles: ["model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"],
    contextLength: 32768,
    batchSize: 2,
    weightDtype: "bf16",
    kvCacheDtype: "fp8",
    gpuMemory: 24,
  });
  expect(native.invoke).toHaveBeenCalledTimes(1);
  const [command, args] = native.invoke.mock.calls[0];
  expect(command).toBe("model_resources");
  expect(args.request).toEqual({
    action: "memory-estimate",
    source: "hf-mirror",
    repository: "Qwen/Qwen3-8B",
    revision: "main",
    weightFiles: ["model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"],
    contextLength: 32768,
    batchSize: 2,
    weightDtype: "bf16",
    kvCacheDtype: "fp8",
    gpuMemory: 24,
  });
  expect(args.onProgress).toBeInstanceOf(Object);
  expect(args.onProgress.onmessage).toBeTypeOf("function");
});

it("sends memory-files through the shared command with its progress channel", async () => {
  native.invoke.mockResolvedValue({ files: [], defaultId: null });
  await modelMemoryFiles({ source: "modelscope", repository: "Qwen/Qwen3-8B", revision: "master" });
  expect(native.invoke).toHaveBeenCalledTimes(1);
  const [command, args] = native.invoke.mock.calls[0];
  expect(command).toBe("model_resources");
  expect(args.request).toEqual({
    action: "memory-files",
    source: "modelscope",
    repository: "Qwen/Qwen3-8B",
    revision: "master",
  });
  expect(args.onProgress).toBeInstanceOf(Object);
  expect(args.onProgress.onmessage).toBeTypeOf("function");
});

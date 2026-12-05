import { Channel } from "@tauri-apps/api/core";
import { invokeModelToolchain } from "@/lib/model-toolchain-command";
import type { HubSource } from "@/lib/model-resources";

export type WeightDtype = "auto" | "bf16" | "fp16" | "fp32";
export type KvCacheDtype = "auto" | "bf16" | "fp16" | "fp8";

export interface MemoryEstimateRequest {
  source: HubSource;
  repository: string;
  revision: string;
  /** Shard names of one group from `modelMemoryFiles`; omitted lets the backend pick. */
  weightFiles?: string[];
  contextLength?: number;
  batchSize?: number;
  weightDtype?: WeightDtype;
  kvCacheDtype?: KvCacheDtype;
  /** GiB per GPU. */
  gpuMemory?: number;
  /** Diffusers output side length in pixels. */
  imageSize?: number;
}

export interface MemoryDtype {
  dtype: string;
  bytes: number;
  parameters: number;
}

export type MemorySource = HubSource | "local";

export interface MemoryEstimate {
  source: MemorySource;
  repository: string;
  revision: string;
  format: string;
  /** Quantization tag reported for quantized formats such as GGUF. */
  quantization?: string | null;
  modelType: string;
  architecture: string;
  generative: boolean;
  parameters: number;
  tensors: number;
  contextLength: number;
  batchSize: number;
  /** Diffusers output side length; absent for text and weight-only models. */
  imageSize?: number;
  weightDtype: WeightDtype;
  weights: { bytes: number; parameters: number; dtypes: MemoryDtype[] };
  /** Per-component bytes for Diffusers pipelines. */
  components?: { name: string; class: string; bytes: number }[];
  /** Explicit assumptions behind a Diffusers activation estimate. */
  assumptions?: string[];
  kvCache: {
    bytes: number;
    dtype: string;
    tokens: number;
    batchSize: number;
    fullLayers: number;
    otherLayers: number;
  };
  overhead: { bytes: number; activations: number; graphs: number; runtime: number; encoder: number };
  total: number;
  recommendedGpuMemory: number;
  utilization: number;
  gpuMemoryBytes: number | null;
  usableGpuMemoryBytes: number | null;
  fits: boolean | null;
  warnings: string[];
  notes: string[];
}

export type WeightFileFormat = "safetensors" | "gguf" | "onnx";

export interface MemoryWeightFile {
  id: string;
  label: string;
  format: WeightFileFormat;
  /** Total bytes across `shards`. */
  bytes: number;
  shards: string[];
}

export interface MemoryFilesRequest {
  source: HubSource;
  repository: string;
  revision: string;
}

export interface MemoryEstimateLocalRequest {
  path: string;
  contextLength?: number;
  batchSize?: number;
  weightDtype?: WeightDtype;
  kvCacheDtype?: KvCacheDtype;
  /** GiB per GPU. */
  gpuMemory?: number;
  /** Ignored by local text/weight estimators; reserved for local Diffusers. */
  imageSize?: number;
}

export interface MemoryFiles {
  files: MemoryWeightFile[];
  defaultId: string | null;
}

export async function modelMemoryEstimate(request: MemoryEstimateRequest): Promise<MemoryEstimate> {
  // The shared model_resources command takes a progress channel even when it emits nothing.
  const onProgress = new Channel<unknown>();
  onProgress.onmessage = () => {};
  return invokeModelToolchain<MemoryEstimate>("model_resources", {
    request: { action: "memory-estimate", ...request },
    onProgress,
  });
}

export async function modelMemoryEstimateLocal(request: MemoryEstimateLocalRequest): Promise<MemoryEstimate> {
  // The shared model_resources command takes a progress channel even when it emits nothing.
  const onProgress = new Channel<unknown>();
  onProgress.onmessage = () => {};
  return invokeModelToolchain<MemoryEstimate>("model_resources", {
    request: { action: "memory-estimate-local", ...request },
    onProgress,
  });
}

export async function modelMemoryFiles(request: MemoryFilesRequest): Promise<MemoryFiles> {
  // The shared model_resources command takes a progress channel even when it emits nothing.
  const onProgress = new Channel<unknown>();
  onProgress.onmessage = () => {};
  return invokeModelToolchain<MemoryFiles>("model_resources", {
    request: { action: "memory-files", ...request },
    onProgress,
  });
}

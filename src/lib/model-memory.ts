import { Channel } from "@tauri-apps/api/core";
import { invokeModelToolchain } from "@/lib/model-toolchain-command";
import type { HubSource } from "@/lib/model-resources";

export type WeightDtype = "auto" | "bf16" | "fp16" | "fp32";
export type KvCacheDtype = "auto" | "bf16" | "fp16" | "fp8";
export type InferenceEngine = "vllm" | "sglang";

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
  /** Inference engine whose cache layout is assumed. */
  engine?: InferenceEngine;
  /** Tensor-parallel ranks; weights and KV are reported per GPU. */
  tensorParallel?: number;
  /** Prefill batch size, which bounds the live sliding-window tokens. */
  maxNumBatchedTokens?: number;
  /** Speculative draft tokens that need extra cache slots. */
  numSpeculativeTokens?: number;
  /** SGLang state slots for hybrid models. */
  stateCapacity?: number;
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
  /** Declared context ceiling from the checkpoint, when it publishes one. */
  maxTokens?: number | null;
  batchSize: number;
  weightDtype: WeightDtype;
  /** Source the request fell back to when the primary Hub was unreachable. */
  fallback?: string | null;
  /** Engine label the cache geometry stands for. */
  engine?: string;
  tensorParallel?: number;
  maxNumBatchedTokens?: number;
  weights: {
    bytes: number;
    totalBytes?: number;
    parameters: number;
    dtypes: MemoryDtype[];
    /** Per-GPU bytes of routed experts after expert parallelism. */
    expertBytes?: number;
    /** Cluster-wide bytes of routed experts. */
    expertTotalBytes?: number;
    expertParameters?: number;
    /** Total routed experts declared by the checkpoint. */
    experts?: number;
    /** Expert-parallel size standing in for the ranks; 1 when experts are not sharded. */
    expertParallel?: number;
  };
  kvCache: {
    bytes: number;
    dtype: string;
    tokens: number;
    batchSize: number;
    fullLayers: number;
    otherLayers: number;
    /** Linear-attention layers whose state cache is now counted. */
    stateLayers?: number;
    /** Cache page size in tokens, used for the page-aligned formula. */
    pageSize?: number;
    /** Average bytes per token across every layer and the batch. */
    perTokenBytes?: number;
    kvHeads?: number;
    headDim?: number;
    layers?: number;
    slidingWindow?: number | null;
  };
  /** Model geometry used to explain a calculation. */
  shape?: {
    hidden: number;
    layers: number;
    heads: number;
    kvHeads: number;
    headDim: number;
    intermediate: number;
    vocab: number;
    mlaRank?: number | null;
    ropeDim?: number;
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
  engine?: InferenceEngine;
  tensorParallel?: number;
  maxNumBatchedTokens?: number;
  numSpeculativeTokens?: number;
  stateCapacity?: number;
}

export interface MemoryFiles {
  files: MemoryWeightFile[];
  defaultId: string | null;
}

export interface MemorySweepPoint {
  tokens: number;
  total: number;
  kv: number;
}

export interface MemorySweep {
  points: MemorySweepPoint[];
  declaredTokens: number;
  recommendedGpuMemory?: number;
}

export async function modelMemorySweep(request: MemoryEstimateRequest): Promise<MemorySweep> {
  const onProgress = new Channel<unknown>();
  onProgress.onmessage = () => {};
  return invokeModelToolchain<MemorySweep>("model_resources", {
    request: { action: "memory-sweep", ...request },
    onProgress,
  });
}

export async function modelMemorySweepLocal(request: MemoryEstimateLocalRequest): Promise<MemorySweep> {
  const onProgress = new Channel<unknown>();
  onProgress.onmessage = () => {};
  return invokeModelToolchain<MemorySweep>("model_resources", {
    request: { action: "memory-sweep-local", ...request },
    onProgress,
  });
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

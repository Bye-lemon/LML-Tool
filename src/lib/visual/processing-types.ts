import type { CvOpType, CvPipeline } from "@/lib/cv-bench/ops";

export interface VisualStepReport {
  /** Zero-based recipe index, including disabled operations. */
  index: number;
  opId: string;
  type: CvOpType;
  status: "running" | "completed" | "skipped";
  input: { width: number; height: number };
  output?: { width: number; height: number };
  durationMs: number;
  backend: "opencv";
}

export interface VisualPipelineResult {
  image: ImageData;
  preview: ImageData;
  steps: VisualStepReport[];
}

export interface VisualProcessingOptions {
  signal?: AbortSignal;
  onProgress?: (step: VisualStepReport) => void;
  previewMaxSide?: number;
}

export interface VisualProcessingRequest {
  width: number;
  height: number;
  pixels: ArrayBuffer;
  pipeline: CvPipeline;
  previewMaxSide: number;
}

export type VisualProcessingMessage =
  | { kind: "progress"; step: VisualStepReport }
  | { kind: "result"; result: VisualPipelineResult }
  | { kind: "error"; error: { message: string; stepIndex?: number; opId?: string; opType?: CvOpType } };

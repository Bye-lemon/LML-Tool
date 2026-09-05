import { PipelineStepError } from "@/lib/cv-bench/ops";
import { executeVisualPipeline } from "./processing-kernel";
import type { VisualProcessingMessage, VisualProcessingRequest } from "./processing-types";

const send = (message: VisualProcessingMessage, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer });

self.onmessage = async (event: MessageEvent<VisualProcessingRequest>) => {
  try {
    const { width, height, pixels, pipeline, previewMaxSide } = event.data;
    const image = new ImageData(new Uint8ClampedArray(pixels), width, height);
    const result = await executeVisualPipeline(image, pipeline, {
      previewMaxSide,
      onProgress: (step) => send({ kind: "progress", step }),
    });
    const buffers = new Set([result.image.data.buffer, result.preview.data.buffer]);
    send({ kind: "result", result }, [...buffers] as ArrayBuffer[]);
  } catch (error) {
    send({
      kind: "error",
      error: {
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof PipelineStepError
          ? { stepIndex: error.stepIndex, opId: error.opId, opType: error.opType }
          : {}),
      },
    });
  }
};

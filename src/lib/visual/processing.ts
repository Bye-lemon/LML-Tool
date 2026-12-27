import { assertVisualDimensions } from "@/lib/cv-bench/allocation";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { validatePipeline } from "@/lib/cv-bench/schema";
import { runWorkerTask } from "@/lib/worker-task";
import type {
  VisualPipelineResult,
  VisualProcessingMessage,
  VisualProcessingOptions,
  VisualProcessingRequest,
} from "./processing-types";

export type { VisualPipelineResult, VisualProcessingOptions, VisualStepReport } from "./processing-types";

const VISUAL_TIMEOUT_MS = 120_000;

/** Each cancellable job owns a Worker; terminating it also interrupts synchronous/WASM loops. */
export async function processVisualPipeline(
  image: ImageData,
  pipeline: CvPipeline,
  options: VisualProcessingOptions = {},
): Promise<VisualPipelineResult> {
  if (options.signal?.aborted) {
    throw new DOMException("图像处理已取消", "AbortError");
  }
  const validated = validatePipeline(pipeline);
  assertVisualDimensions(image.width, image.height);
  if (typeof Worker === "undefined") {
    throw new Error("当前环境不支持后台图像处理，请在桌面应用或支持 Worker 的浏览器中运行");
  }
  // Transfer a copy. The caller's original and its undo history stay intact.
  const pixels = new Uint8ClampedArray(image.data).buffer;
  const request: VisualProcessingRequest = {
    width: image.width,
    height: image.height,
    pixels,
    pipeline: validated,
    previewMaxSide: options.previewMaxSide ?? 1024,
  };
  return runWorkerTask<VisualPipelineResult, VisualProcessingMessage>(
    () => new Worker(new URL("./processing.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal: options.signal,
      timeoutMs: VISUAL_TIMEOUT_MS,
      transfer: [pixels],
      cancelled: () => new DOMException("图像处理已取消", "AbortError"),
      timedOut: "后台图像处理超时，请缩小图像或简化步骤",
      failed: (event) => `后台图像处理失败：${event.message || "Worker 加载或执行失败"}`,
      messageError: "后台图像结果无法读取",
      onMessage: (message, finish) => {
        if (message.kind === "progress") {
          options.onProgress?.(message.step);
          return;
        }
        if (message.kind === "error") {
          finish(
            undefined,
            Object.assign(new Error(message.error.message), message.error, { name: "VisualProcessingError" }),
          );
        } else {
          finish(message.result);
        }
      },
    },
  );
}

export async function processVisualImage(
  image: ImageData,
  pipeline: CvPipeline,
  options?: VisualProcessingOptions,
): Promise<ImageData> {
  return (await processVisualPipeline(image, pipeline, options)).image;
}

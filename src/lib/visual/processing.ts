import { assertVisualDimensions } from "@/lib/cv-bench/allocation";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { validatePipeline } from "@/lib/cv-bench/schema";
import type {
  VisualPipelineResult,
  VisualProcessingMessage,
  VisualProcessingOptions,
  VisualProcessingRequest,
} from "./processing-types";

export type { VisualPipelineResult, VisualProcessingOptions, VisualStepReport } from "./processing-types";

/** Each cancellable job owns a Worker; terminating it also interrupts synchronous/WASM loops. */
export function processVisualPipeline(
  image: ImageData,
  pipeline: CvPipeline,
  options: VisualProcessingOptions = {},
): Promise<VisualPipelineResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException("图像处理已取消", "AbortError"));
      return;
    }
    let validated: CvPipeline;
    try {
      validated = validatePipeline(pipeline);
      assertVisualDimensions(image.width, image.height);
    } catch (error) {
      reject(error);
      return;
    }
    if (typeof Worker === "undefined") {
      reject(new Error("当前环境不支持后台图像处理，请在桌面应用或支持 Worker 的浏览器中运行"));
      return;
    }
    const worker = new Worker(new URL("./processing.worker.ts", import.meta.url), { type: "module" });
    let finished = false;
    const cleanup = () => {
      finished = true;
      options.signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      if (finished) return;
      cleanup();
      reject(new DOMException("图像处理已取消", "AbortError"));
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<VisualProcessingMessage>) => {
      if (finished) return;
      const message = event.data;
      if (message.kind === "progress") {
        try {
          options.onProgress?.(message.step);
        } catch (error) {
          cleanup();
          reject(error);
        }
        return;
      }
      cleanup();
      if (message.kind === "error") {
        reject(Object.assign(new Error(message.error.message), message.error, { name: "VisualProcessingError" }));
      } else {
        resolve(message.result);
      }
    };
    worker.onerror = (event) => {
      if (finished) return;
      cleanup();
      reject(new Error(`后台图像处理失败：${event.message || "Worker 加载或执行失败"}`));
    };
    worker.onmessageerror = () => {
      if (finished) return;
      cleanup();
      reject(new Error("后台图像结果无法读取"));
    };
    try {
      // Transfer a copy. The caller's original and its undo history stay intact.
      const pixels = new Uint8ClampedArray(image.data).buffer;
      const request: VisualProcessingRequest = {
        width: image.width,
        height: image.height,
        pixels,
        pipeline: validated,
        previewMaxSide: options.previewMaxSide ?? 1024,
      };
      worker.postMessage(request, [pixels]);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function processVisualImage(
  image: ImageData,
  pipeline: CvPipeline,
  options?: VisualProcessingOptions,
): Promise<ImageData> {
  return (await processVisualPipeline(image, pipeline, options)).image;
}

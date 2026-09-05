import { assertOperationAllocation, assertVisualDimensions } from "@/lib/cv-bench/allocation";
import { PipelineStepError, type CvPipeline } from "@/lib/cv-bench/ops";
import { validatePipeline } from "@/lib/cv-bench/schema";
import { createOpenCvSession } from "./opencv-operations";
import { downsampleForPreview } from "./preview";
import type { VisualPipelineResult, VisualProcessingOptions, VisualStepReport } from "./processing-types";

/** Runs in the Worker. Display downsampling happens only after all original-coordinate operations. */
export async function executeVisualPipeline(
  image: ImageData,
  rawPipeline: CvPipeline,
  options: VisualProcessingOptions = {},
): Promise<VisualPipelineResult> {
  const pipeline = validatePipeline(rawPipeline);
  assertVisualDimensions(image.width, image.height);
  const maxSide = options.previewMaxSide ?? 1024;
  if (!Number.isInteger(maxSide) || maxSide < 1 || maxSide > 8192) throw new Error("预览尺寸须在 1–8192");
  options.signal?.throwIfAborted();
  const session = await createOpenCvSession(image);
  const steps: VisualStepReport[] = [];
  try {
    for (const [index, op] of pipeline.ops.entries()) {
      options.signal?.throwIfAborted();
      const started = performance.now();
      const input = session.dimensions();
      const report: VisualStepReport = {
        index,
        opId: op.id,
        type: op.type,
        input,
        durationMs: 0,
        status: op.enabled ? "running" : "skipped",
        backend: "opencv",
      };
      if (op.enabled) {
        options.onProgress?.(report);
        options.signal?.throwIfAborted();
        try {
          assertOperationAllocation(input, op);
          session.run(op);
        } catch (error) {
          throw new PipelineStepError(index, op, error);
        }
        options.signal?.throwIfAborted();
      }
      const completed: VisualStepReport = {
        ...report,
        status: op.enabled ? "completed" : "skipped",
        durationMs: performance.now() - started,
        output: session.dimensions(),
      };
      steps.push(completed);
      options.onProgress?.(completed);
    }
    options.signal?.throwIfAborted();
    const current = session.toImageData();
    return { image: current, preview: downsampleForPreview(current, maxSide).image, steps };
  } finally {
    session.dispose();
  }
}

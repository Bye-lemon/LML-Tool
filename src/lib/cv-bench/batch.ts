import { runPipeline, type CvPipeline } from "./ops";
import { validatePipeline } from "./schema";
import { processVisualImage } from "@/lib/visual/processing";

export interface PipelineBatchItem {
  label: string;
  imageData: ImageData;
}

export interface PipelineBatchResult {
  label: string;
  filename: string;
  imageData: ImageData;
}

/** Match single-export naming: result_<stem>.png */
export function resultExportFilename(label: string): string {
  return `result_${label.replace(/\.[^.]+$/, "")}.png`;
}

/** Run the current pipeline on every image (pure; no I/O). */
export async function runPipelineOnAll(
  images: ReadonlyArray<PipelineBatchItem>,
  pipeline: CvPipeline,
): Promise<PipelineBatchResult[]> {
  const validated = validatePipeline(pipeline);
  const results: PipelineBatchResult[] = [];
  for (const image of images)
    results.push({
      label: image.label,
      filename: resultExportFilename(image.label),
      imageData: await runPipeline(image.imageData, validated),
    });
  return results;
}

export interface PipelineBatchSource {
  label: string;
  /** Decode only when this item reaches the front of the queue. */
  load: () => Promise<ImageData>;
}

export interface PipelineBatchSummary {
  succeeded: number;
  failures: Array<{ index: number; label: string; error: string }>;
}

/** Backpressure: finish saving each output before decoding/processing the next input. */
export async function runPipelineBatch(
  sources: ReadonlyArray<PipelineBatchSource>,
  pipeline: CvPipeline,
  options: {
    signal?: AbortSignal;
    onResult: (result: PipelineBatchResult, index: number) => Promise<void>;
    onProgress?: (completed: number, total: number) => void;
    continueOnError?: boolean;
  },
): Promise<PipelineBatchSummary> {
  const validated = validatePipeline(pipeline);
  const summary: PipelineBatchSummary = { succeeded: 0, failures: [] };
  const filenames = new Set<string>();
  for (const [index, source] of sources.entries()) {
    options.signal?.throwIfAborted();
    let filename = resultExportFilename(source.label);
    const stem = filename.slice(0, -4);
    let suffix = 2;
    while (filenames.has(filename.toLocaleLowerCase())) filename = `${stem}_${suffix++}.png`;
    filenames.add(filename.toLocaleLowerCase());
    try {
      const input = await source.load();
      options.signal?.throwIfAborted();
      const imageData = await processVisualImage(input, validated, { signal: options.signal });
      options.signal?.throwIfAborted();
      await options.onResult({ label: source.label, filename, imageData }, index);
      summary.succeeded++;
    } catch (error) {
      options.signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      if (options.continueOnError === false) throw error;
      summary.failures.push({ index, label: source.label, error: message });
    }
    options.onProgress?.(index + 1, sources.length);
  }
  return summary;
}

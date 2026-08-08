import { runPipeline, type CvPipeline } from "./ops";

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
export function runPipelineOnAll(
  images: ReadonlyArray<PipelineBatchItem>,
  pipeline: CvPipeline,
): PipelineBatchResult[] {
  return images.map((image) => ({
    label: image.label,
    filename: resultExportFilename(image.label),
    imageData: runPipeline(image.imageData, pipeline),
  }));
}

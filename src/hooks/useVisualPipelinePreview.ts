import { useEffect, useMemo, useState } from "react";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline, type VisualStepReport } from "@/lib/visual/processing";

interface PreviewState {
  result: ImageData | null;
  preview: ImageData | null;
  computing: boolean;
  error: string | null;
  progress: VisualStepReport | null;
}

const EMPTY: PreviewState = { result: null, preview: null, computing: false, error: null, progress: null };

/** Full-resolution processing off the UI thread; stale jobs are cancelled, never exported. */
export function useVisualPipelinePreview(
  source: ImageData | null,
  pipeline: CvPipeline,
  options: { enabled?: boolean; previewMaxSide?: number; debounceMs?: number } = {},
): PreviewState {
  const { enabled = true, previewMaxSide = 1024, debounceMs = 120 } = options;
  const serialized = JSON.stringify(pipeline);
  const stablePipeline = useMemo(() => JSON.parse(serialized) as CvPipeline, [serialized]);
  const [state, setState] = useState<
    PreviewState & {
      source?: ImageData;
      pipeline?: CvPipeline;
      previewMaxSide?: number;
    }
  >(EMPTY);

  useEffect(() => {
    if (!source || !enabled) {
      setState(EMPTY);
      return;
    }
    const controller = new AbortController();
    const request = { source, pipeline: stablePipeline, previewMaxSide };
    setState({ ...EMPTY, ...request, computing: true });
    const timer = setTimeout(
      () => {
        void processVisualPipeline(source, stablePipeline, {
          signal: controller.signal,
          previewMaxSide,
          onProgress: (progress) => {
            if (!controller.signal.aborted) setState((prev) => ({ ...prev, progress }));
          },
        })
          .then((output) => {
            if (!controller.signal.aborted)
              setState({
                ...request,
                result: output.image,
                preview: output.preview,
                computing: false,
                error: null,
                progress: output.steps.at(-1) ?? null,
              });
          })
          .catch((error: unknown) => {
            if (!controller.signal.aborted)
              setState({
                ...EMPTY,
                ...request,
                error: error instanceof Error ? error.message : String(error),
              });
          });
      },
      Math.max(0, debounceMs),
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, stablePipeline, enabled, previewMaxSide, debounceMs]);

  if (!source || !enabled) return EMPTY;
  // Invalidate during render, before effects run: never expose an old image/recipe's export.
  return state.source === source && state.pipeline === stablePipeline && state.previewMaxSide === previewMaxSide
    ? state
    : { ...EMPTY, computing: true };
}

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import type { VisualPipelineResult, VisualProcessingOptions } from "@/lib/visual/processing-types";

const processing = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/visual/processing", () => ({ processVisualPipeline: processing.run }));

afterEach(() => {
  processing.run.mockReset();
});

describe("visual preview request lifecycle", () => {
  it("starts a fresh request after disabling and re-enabling the same image", async () => {
    const jobs: Array<(result: VisualPipelineResult) => void> = [];
    processing.run.mockImplementation(
      () =>
        new Promise<VisualPipelineResult>((resolve) => {
          jobs.push(resolve);
        }),
    );
    const image = new ImageData(1, 1);
    const pipeline: CvPipeline = { version: 1, ops: [] };
    const { result, rerender } = renderHook(
      ({ enabled }) => useVisualPipelinePreview(image, pipeline, { enabled, debounceMs: 0 }),
      { initialProps: { enabled: true } },
    );
    await waitFor(() => expect(jobs).toHaveLength(1));
    act(() => jobs[0]({ image, preview: image, steps: [] }));
    await waitFor(() => expect(result.current.result).toBe(image));
    rerender({ enabled: false });
    expect(result.current.result).toBeNull();
    rerender({ enabled: true });
    expect(result.current.result).toBeNull();
    expect(result.current.computing).toBe(true);
    await waitFor(() => expect(jobs).toHaveLength(2));
  });
  it("hides a previous result immediately and aborts an obsolete Worker request", async () => {
    const jobs: Array<{ signal: AbortSignal; resolve: (result: VisualPipelineResult) => void }> = [];
    processing.run.mockImplementation(
      (_image: ImageData, _pipeline: CvPipeline, options: VisualProcessingOptions) =>
        new Promise<VisualPipelineResult>((resolve) => {
          jobs.push({ signal: options.signal!, resolve });
        }),
    );
    const a = new ImageData(1, 1);
    const b = new ImageData(2, 1);
    const pipeline: CvPipeline = { version: 1, ops: [] };
    const { result, rerender, unmount } = renderHook(
      ({ source }) => useVisualPipelinePreview(source, pipeline, { debounceMs: 0 }),
      { initialProps: { source: a } },
    );
    await waitFor(() => expect(jobs).toHaveLength(1));
    act(() => jobs[0].resolve({ image: a, preview: a, steps: [] }));
    await waitFor(() => expect(result.current.result).toBe(a));
    rerender({ source: b });
    expect(result.current.result).toBeNull();
    expect(result.current.computing).toBe(true);
    expect(jobs[0].signal.aborted).toBe(true);
    await waitFor(() => expect(jobs).toHaveLength(2));
    unmount();
    expect(jobs[1].signal.aborted).toBe(true);
  });

  it("does not restart expensive work for an equivalent newly allocated pipeline", async () => {
    const image = new ImageData(1, 1);
    processing.run.mockResolvedValue({ image, preview: image, steps: [] });
    const { rerender } = renderHook(() => useVisualPipelinePreview(image, { version: 1, ops: [] }, { debounceMs: 0 }));
    await waitFor(() => expect(processing.run).toHaveBeenCalledOnce());
    rerender();
    expect(processing.run).toHaveBeenCalledOnce();
  });
});

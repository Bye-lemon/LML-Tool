import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/visual/opencv-loader", async () => {
  const { createRequire } = await import("node:module");
  const cv = await createRequire(import.meta.url)("@techstark/opencv-js");
  return { initializeOpenCv: async () => cv };
});
import { parsePipelineJson, PipelineStepError, runPipeline, type CvPipeline } from "@/lib/cv-bench/ops";
import { validatePipeline } from "@/lib/cv-bench/schema";
import { assertOperationAllocation } from "@/lib/cv-bench/allocation";
import { executeVisualPipeline } from "@/lib/visual/processing-kernel";
import { processVisualPipeline } from "@/lib/visual/processing";
import type { VisualProcessingMessage, VisualProcessingRequest } from "@/lib/visual/processing-types";

const gray: CvPipeline = { version: 1, ops: [{ id: "gray", type: "grayscale", enabled: true }] };

describe("strict visual pipeline contract", () => {
  it.each([
    { version: 2, ops: [] },
    { version: 1, ops: [{ id: "x", type: "unknown", enabled: true }] },
    { version: 1, ops: [{ id: "x", type: "crop", enabled: true, x: 0, y: 0, width: -1, height: 1 }] },
    { version: 1, ops: [{ id: "x", type: "gamma", enabled: true, gamma: Infinity }] },
    { version: 1, ops: [{ id: "x", type: "grayscale", enabled: "true" }] },
    { version: 1, ops: [{ id: "x", type: "grayscale", enabled: true, unexpected: true }] },
    { version: 1, ops: [gray.ops[0], gray.ops[0]] },
    { version: 1, ops: Array.from({ length: 65 }, (_, i) => ({ ...gray.ops[0], id: String(i) })) },
    { version: 1, ops: [{ id: "x", type: "perspectiveWarp", enabled: true, points: [], outW: 10, outH: 10 }] },
    { version: 1, ops: [{ id: "x", type: "morphOpen", enabled: true, kernel: 2, iterations: 1 }] },
  ])("rejects malformed recipes instead of coercing them", (raw) => {
    expect(parsePipelineJson(raw)).toBeNull();
    expect(() => validatePipeline(raw)).toThrow("管线参数无效");
  });

  it("accepts HSV hue wrapping but rejects inverted saturation/value intervals", async () => {
    const recipe = {
      version: 1,
      ops: [
        {
          id: "h",
          type: "hsvInRange",
          enabled: true,
          range: { hmin: 170, hmax: 10, smin: 20, smax: 255, vmin: 20, vmax: 255 },
        },
      ],
    };
    expect(parsePipelineJson(recipe)).not.toBeNull();
    recipe.ops[0].range.smin = 256;
    expect(parsePipelineJson(recipe)).toBeNull();
  });

  it("reports the exact failing step instead of silently skipping reinterpret", async () => {
    const pipeline: CvPipeline = {
      version: 1,
      ops: [
        ...gray.ops,
        {
          id: "reshape",
          type: "reshape",
          enabled: true,
          mode: "reinterpret",
          width: 3,
          height: 3,
          fillR: 0,
          fillG: 0,
          fillB: 0,
        },
      ],
    };
    await expect(runPipeline(new ImageData(2, 2), pipeline)).rejects.toThrow(PipelineStepError);
    await expect(runPipeline(new ImageData(2, 2), pipeline)).rejects.toThrow(/第 2 步 reshape.*reinterpret/);
  });

  it("rejects output allocations before a large scaling operation", async () => {
    expect(() =>
      assertOperationAllocation(
        { width: 8000, height: 6000 },
        {
          id: "large",
          type: "resize",
          enabled: true,
          mode: "scale",
          width: 640,
          height: 480,
          scale: 8,
          interp: "bilinear",
          keepAspect: true,
        },
      ),
    ).toThrow("超出处理上限");
  });
});

describe("full-resolution visual execution", () => {
  it("crops original coordinates then downsamples the finished result", async () => {
    const image = new ImageData(2048, 2);
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 2048; x++) {
        image.data.set([x < 1024 ? 10 : 200, 0, 0, 87], (y * 2048 + x) * 4);
      }
    const pipeline: CvPipeline = {
      version: 1,
      ops: [{ id: "roi", type: "crop", enabled: true, x: 512, y: 0, width: 100, height: 1 }],
    };
    const onProgress = vi.fn();
    const result = await executeVisualPipeline(image, pipeline, { previewMaxSide: 50, onProgress });
    expect(result.image.width).toBe(100);
    expect(result.preview.width).toBe(50);
    expect(result.image.data[0]).toBe(10);
    expect(result.preview.data[0]).toBe(10);
    expect(result.preview.data[3]).toBe(87);
    expect(result.image.data).toEqual((await runPipeline(image, pipeline)).data);
    expect(onProgress.mock.calls.map(([step]) => step.status)).toEqual(["running", "completed"]);
    expect(result.steps[0].input).toEqual({ width: 2048, height: 2 });
  });

  it("cancels before invoking another operation", async () => {
    const controller = new AbortController();
    const completed = vi.fn(() => controller.abort());
    await expect(
      executeVisualPipeline(
        new ImageData(1, 1),
        { version: 1, ops: [gray.ops[0], { ...gray.ops[0], id: "second" }] },
        {
          signal: controller.signal,
          onProgress: (step) => {
            if (step.status === "completed") completed();
          },
        },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(completed).toHaveBeenCalledTimes(1);
  });
});

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<VisualProcessingMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
}

describe("Worker lifecycle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeWorker.instances = [];
  });

  it("transfers a copy and immediately terminates computation on abort", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const image = new ImageData(new Uint8ClampedArray([4, 5, 6, 7]), 1, 1);
    const controller = new AbortController();
    const promise = processVisualPipeline(image, gray, { signal: controller.signal });
    const worker = FakeWorker.instances[0];
    const request = worker.postMessage.mock.calls[0][0] as VisualProcessingRequest;
    expect(request.pixels).not.toBe(image.data.buffer);
    expect([...new Uint8ClampedArray(request.pixels)]).toEqual([4, 5, 6, 7]);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect([...image.data]).toEqual([4, 5, 6, 7]);
  });

  it("propagates worker step errors and releases its worker", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const promise = processVisualPipeline(new ImageData(1, 1), gray);
    const worker = FakeWorker.instances[0];
    worker.onmessage?.({
      data: { kind: "error", error: { message: "第 1 步失败", stepIndex: 0, opId: "gray", opType: "grayscale" } },
    } as MessageEvent<VisualProcessingMessage>);
    await expect(promise).rejects.toMatchObject({ stepIndex: 0, opId: "gray", message: "第 1 步失败" });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("does not silently run on the main thread when Workers are unavailable", async () => {
    vi.stubGlobal("Worker", undefined);
    await expect(processVisualPipeline(new ImageData(1, 1), gray)).rejects.toThrow("不支持后台图像处理");
  });
});

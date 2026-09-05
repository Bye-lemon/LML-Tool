import { beforeEach, describe, expect, it, vi } from "vitest";
import { runPipelineBatch } from "@/lib/cv-bench/batch";

const worker = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock("@/lib/visual/processing", () => ({ processVisualImage: worker.process }));

describe("streaming visual batch", () => {
  beforeEach(() => {
    worker.process.mockReset();
    worker.process.mockImplementation(async (image: ImageData) => image);
  });

  it("awaits output persistence before decoding the next image", async () => {
    const image = new ImageData(1, 1);
    const firstLoad = vi.fn(async () => image);
    const secondLoad = vi.fn(async () => image);
    let release!: () => void;
    const persisted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onResult = vi.fn(async (_result, index) => {
      if (index === 0) await persisted;
    });
    const job = runPipelineBatch(
      [
        { label: "photo.jpg", load: firstLoad },
        { label: "photo.png", load: secondLoad },
      ],
      { version: 1, ops: [] },
      { onResult },
    );
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(firstLoad).toHaveBeenCalledOnce();
    expect(secondLoad).not.toHaveBeenCalled();
    release();
    expect(await job).toEqual({ succeeded: 2, failures: [] });
    expect(onResult.mock.calls.map(([item]) => item.filename)).toEqual(["result_photo.png", "result_photo_2.png"]);
  });

  it("reports individual failures and continues without retaining all outputs", async () => {
    const onResult = vi.fn(async () => {});
    const summary = await runPipelineBatch(
      [
        {
          label: "bad.png",
          load: async () => {
            throw new Error("解码失败");
          },
        },
        { label: "ok.png", load: async () => new ImageData(1, 1) },
      ],
      { version: 1, ops: [] },
      { onResult },
    );
    expect(summary).toEqual({ succeeded: 1, failures: [{ index: 0, label: "bad.png", error: "解码失败" }] });
    expect(onResult).toHaveBeenCalledOnce();
    expect(summary).not.toHaveProperty("images");
  });

  it("does not start another image after cancellation", async () => {
    const controller = new AbortController();
    const nextLoad = vi.fn(async () => new ImageData(1, 1));
    const job = runPipelineBatch(
      [
        { label: "first.png", load: async () => new ImageData(1, 1) },
        { label: "second.png", load: nextLoad },
      ],
      { version: 1, ops: [] },
      {
        signal: controller.signal,
        onResult: async () => {
          controller.abort();
        },
      },
    );
    await expect(job).rejects.toMatchObject({ name: "AbortError" });
    expect(nextLoad).not.toHaveBeenCalled();
  });
});

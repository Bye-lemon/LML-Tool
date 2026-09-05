import { describe, expect, it } from "vitest";
import {
  claimVisualTransfer,
  finishVisualTransfer,
  getPendingVisualTransfer,
  getVisualTransfers,
  listVisualAssets,
  materializeVisualResource,
  queueVisualTransfer,
  registerVisualAsset,
  registerVisualWorkbench,
} from "@/lib/visual/workspace";
import { compatibleVisualDestinations, isVisualShareShortcut } from "@/lib/visual/workbenches";
import { visualAssetToEditMask } from "@/lib/visual/image-gen-bridge";

const pixels = (width = 4) => new ImageData(new Uint8ClampedArray(width * 4).fill(255), width, 1);
const details = { label: "test", kind: "image" as const, sourceTool: "source", parentIds: [] };

describe("visual resource boundaries", () => {
  it("uses a captured result recipe and parents after the workbench draft changes", async () => {
    const source = pixels(8);
    registerVisualWorkbench("snapshot", () => ({
      toolId: "snapshot",
      inputs: [],
      params: { prompt: "new draft" },
      resources: [
        { id: "source", label: "new input", kind: "image", image: pixels(2) },
        {
          id: "result",
          label: "previous result",
          kind: "image",
          image: pixels(8),
          params: { prompt: "original request" },
          parents: [{ id: "source", label: "original input", kind: "image", image: source }],
        },
      ],
    }));
    const result = await materializeVisualResource("snapshot", "result", new AbortController().signal);
    expect(result.params).toEqual({ prompt: "original request" });
    expect(listVisualAssets().find((asset) => asset.id === result.parentIds[0])?.label).toBe("original input");
  });
  it("snapshots original pixels and recipe metadata once and keeps input ancestry", async () => {
    const original = pixels(2048);
    const output = pixels(2048);
    const recipe = { threshold: 20 };
    registerVisualWorkbench("test", () => ({
      toolId: "test",
      inputs: [],
      params: recipe,
      resources: [
        { id: "source", label: "original", image: original, kind: "image" },
        { id: "result", label: "mask", image: output, kind: "binary-mask", preview: pixels(10) },
      ],
    }));
    const result = await materializeVisualResource("test", "result", new AbortController().signal);
    expect(result.image.width).toBe(2048);
    expect(result.parentIds).toHaveLength(1);
    const parent = listVisualAssets().find((asset) => asset.id === result.parentIds[0])!;
    expect(parent.image.width).toBe(2048);
    original.data[0] = 0;
    output.data[0] = 0;
    recipe.threshold = 90;
    expect(parent.image.data[0]).toBe(255);
    expect(result.image.data[0]).toBe(255);
    expect(result.params).toEqual({ threshold: 20 });
    expect(registerVisualAsset(result.image, { ...details, kind: "binary-mask" })).toBe(result);
  });

  it("prepares lazy full-size output and rejects results arriving after cancellation", async () => {
    const abort = new AbortController();
    registerVisualWorkbench("lazy", () => ({
      toolId: "lazy",
      inputs: [],
      resources: [
        {
          id: "result",
          label: "lazy",
          kind: "image",
          preview: pixels(2),
          prepare: async () => {
            abort.abort();
            return pixels(8);
          },
        },
      ],
    }));
    await expect(materializeVisualResource("lazy", "result", abort.signal)).rejects.toThrow();
    expect(listVisualAssets()).toHaveLength(0);
  });

  it("keeps dual inputs independent, then records both as result parents", async () => {
    registerVisualWorkbench("two", () => ({
      toolId: "two",
      inputs: [],
      resources: [
        { id: "a", label: "A", kind: "image", image: pixels() },
        { id: "b", label: "B", kind: "image", image: pixels() },
        { id: "result", label: "diff", kind: "image", image: pixels() },
      ],
    }));
    const input = await materializeVisualResource("two", "a", new AbortController().signal);
    expect(input.parentIds).toEqual([]);
    const result = await materializeVisualResource("two", "result", new AbortController().signal);
    expect(result.parentIds).toHaveLength(2);
  });

  it("retains failed deliveries without blocking a later retry", () => {
    const asset = registerVisualAsset(pixels(), details);
    const transfer = queueVisualTransfer(asset, "image-diff", "b");
    expect(claimVisualTransfer(transfer.id)).toBe(true);
    expect(claimVisualTransfer(transfer.id)).toBe(false);
    expect(() => queueVisualTransfer(asset, "image-diff", "a")).toThrow("待接收");
    finishVisualTransfer(transfer.id, "decode failed");
    expect(getPendingVisualTransfer("image-diff")).toBeUndefined();
    expect(getVisualTransfers()[0]).toMatchObject({ status: "failed", slot: "b", error: "decode failed" });
    const retry = queueVisualTransfer(asset, "image-diff", "b");
    finishVisualTransfer(retry.id);
    expect(getVisualTransfers()[0].status).toBe("received");
  });

  it("filters incompatible destinations and respects enabled features and distinct input slots", () => {
    const images = compatibleVisualDestinations("image", new Set(["image-diff", "image-gen"]));
    expect(images.filter((item) => item.toolId === "image-diff").map((item) => item.slot)).toEqual(["a", "b"]);
    expect(images.find((item) => item.slot === "mask")).toBeUndefined();
    expect(compatibleVisualDestinations("alpha-mask").map((item) => item.slot)).toEqual(["mask"]);
    expect(compatibleVisualDestinations("image", new Set())).toEqual([]);
  });

  it("does not hijack composing, repeating or unrelated shortcuts", () => {
    const event = { code: "Space", ctrlKey: true, shiftKey: true, altKey: false, repeat: false, isComposing: false };
    expect(isVisualShareShortcut(event)).toBe(true);
    for (const change of [
      { repeat: true },
      { isComposing: true },
      { altKey: true },
      { shiftKey: false },
      { code: "KeyK" },
    ]) {
      expect(isVisualShareShortcut({ ...event, ...change })).toBe(false);
    }
  });

  it("converts binary foreground to editable transparency while preserving explicit alpha masks", () => {
    const input = new ImageData(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1);
    const mask = visualAssetToEditMask({ image: input, kind: "binary-mask" });
    expect(Array.from(mask.data)).toEqual([0, 0, 0, 0, 0, 0, 0, 255]);
    expect(input.data[3]).toBe(255);
    input.data[3] = 64;
    expect(visualAssetToEditMask({ image: input, kind: "alpha-mask" }).data[3]).toBe(64);
  });
});

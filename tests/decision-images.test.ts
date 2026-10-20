import { afterEach, expect, it, vi } from "vitest";
import { readDecisionImage } from "@/lib/decision-images";

afterEach(() => vi.unstubAllGlobals());
function png() {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0]);
  const file = new File([bytes], "photo.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer, configurable: true });
  return file;
}
it("imports validated images with a unique reference and releases the decoded bitmap", async () => {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 280, height: 1568, close }));
  const first = await readDecisionImage(png(), "systemone");
  const second = await readDecisionImage(png(), "systemone");
  expect(first.dataUrl).toMatch(/^data:image\/png;base64,/);
  expect(first.reference).toMatch(/^image_/);
  expect(first.reference).not.toBe(second.reference);
  expect(close).toHaveBeenCalledTimes(2);
});
it("rejects dimensions outside the supported range without retaining a bitmap", async () => {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 279, height: 800, close }));
  await expect(readDecisionImage(png(), "systemone")).rejects.toThrow("280–1568");
  expect(close).toHaveBeenCalledOnce();
});
it("rejects animated PNG before decoding", async () => {
  const file = png();
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes.set([97, 99, 84, 76], 12);
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer, configurable: true });
  await expect(readDecisionImage(file, "systemone")).rejects.toThrow("动画 PNG");
});
it("rejects unsupported content even when its filename says PNG", async () => {
  const file = new File(["invalid"], "photo.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode("invalid").buffer });
  await expect(readDecisionImage(file, "systemone")).rejects.toThrow("仅支持");
});

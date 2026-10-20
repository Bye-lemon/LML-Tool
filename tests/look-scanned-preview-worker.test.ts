import { afterEach, expect, it, vi } from "vitest";
import { processScanImage, hashScanBytes } from "@/lib/look-scanned/preview-client";
import { defaultScanParams } from "@/lib/look-scanned/params";
class PreviewWorker {
  static all: PreviewWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() {
    PreviewWorker.all.push(this);
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  PreviewWorker.all = [];
});
it("terminates an obsolete request and preserves the source buffer for the next preview", async () => {
  vi.stubGlobal("Worker", PreviewWorker);
  const image = new ImageData(new Uint8ClampedArray([1, 2, 3, 255]), 1, 1),
    old = new AbortController();
  const first = processScanImage(image, defaultScanParams(), "old", old.signal);
  old.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(PreviewWorker.all[0].terminate).toHaveBeenCalledOnce();
  const second = processScanImage(image, defaultScanParams(), "latest", new AbortController().signal);
  PreviewWorker.all[1].onmessage?.({
    data: { pixels: new Uint8ClampedArray([9, 9, 9, 255]).buffer, width: 1, height: 1 },
  } as MessageEvent);
  expect((await second).data[0]).toBe(9);
  expect(image.data[0]).toBe(1);
  expect(PreviewWorker.all[1].terminate).toHaveBeenCalledOnce();
});
it("hashes content in the Worker without detaching the document bytes", async () => {
  vi.stubGlobal("Worker", PreviewWorker);
  const bytes = new Uint8Array([1, 2, 3]);
  const pending = hashScanBytes(bytes, new AbortController().signal);
  expect(PreviewWorker.all[0].postMessage.mock.calls[0][0].kind).toBe("hash");
  PreviewWorker.all[0].onmessage?.({ data: { seed: "123" } } as MessageEvent);
  expect(await pending).toBe("123");
  expect(bytes[0]).toBe(1);
  expect(PreviewWorker.all[0].terminate).toHaveBeenCalledOnce();
});

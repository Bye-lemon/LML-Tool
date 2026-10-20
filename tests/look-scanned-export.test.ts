import { afterEach, expect, it, vi } from "vitest";
import { exportScannedPdf } from "@/lib/look-scanned/export-client";
import { defaultScanParams } from "@/lib/look-scanned/params";
import type { ScanPage } from "@/lib/look-scanned/load";

class ExportWorker {
  static current: ExportWorker;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  messages: { kind: string; pixels?: ArrayBuffer }[] = [];
  hold = false;
  constructor() {
    ExportWorker.current = this;
  }
  postMessage(message: { kind: string; pixels?: ArrayBuffer }) {
    this.messages.push(message);
    if (!this.hold)
      queueMicrotask(() =>
        this.onmessage?.({
          data: message.kind === "finish" ? { bytes: new Uint8Array([37, 80, 68, 70]).buffer } : { completed: true },
        } as MessageEvent),
      );
  }
}
const page = (): ScanPage => ({
  imageData: { width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) } as ImageData,
  widthPt: 72,
  heightPt: 72,
  label: "page",
});
afterEach(() => vi.unstubAllGlobals());
it("processes one copied page at a time and terminates after assembling the result", async () => {
  vi.stubGlobal("Worker", ExportWorker);
  const pages = [page(), page()];
  const progress = vi.fn();
  const result = await exportScannedPdf(pages, defaultScanParams(), "seed", new AbortController().signal, progress);
  expect(result).toEqual(new Uint8Array([37, 80, 68, 70]));
  expect(ExportWorker.current.messages.map((message) => message.kind)).toEqual(["page", "page", "finish"]);
  expect(ExportWorker.current.messages[0].pixels).not.toBe(pages[0].imageData.data.buffer);
  expect(pages[0].imageData.data[0]).toBe(1);
  expect(progress.mock.calls).toEqual([
    [1, 2],
    [2, 2],
  ]);
  expect(ExportWorker.current.terminate).toHaveBeenCalled();
});
it("cancels a pending page without producing a PDF and releases the Worker", async () => {
  class PendingWorker extends ExportWorker {
    override hold = true;
  }
  vi.stubGlobal("Worker", PendingWorker);
  const controller = new AbortController();
  const pending = exportScannedPdf([page()], defaultScanParams(), "seed", controller.signal, vi.fn());
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(ExportWorker.current.messages).toHaveLength(1);
  expect(ExportWorker.current.terminate).toHaveBeenCalled();
});

it.each(["startup", "message"])("rejects a %s failure while waiting for the first raster", async (kind) => {
  class FailedWorker extends ExportWorker {
    constructor() {
      super();
      queueMicrotask(() => {
        if (kind === "startup") this.onerror?.({ message: "Worker module failed to load" } as ErrorEvent);
        else this.onmessageerror?.();
      });
    }
  }
  vi.stubGlobal("Worker", FailedWorker);
  let rasterSignal!: AbortSignal;
  const pending = exportScannedPdf(
    {
      count: 1,
      cachedPages: 0,
      get: (_index, signal) => {
        rasterSignal = signal;
        return new Promise<ScanPage>(() => {});
      },
      dispose: async () => {},
    },
    defaultScanParams(),
    "seed",
    new AbortController().signal,
    vi.fn(),
  );
  await expect(pending).rejects.toThrow(kind === "startup" ? "Worker module failed to load" : "无法读取扫描导出结果");
  expect(rasterSignal.aborted).toBe(true);
  expect(ExportWorker.current.messages).toHaveLength(0);
  expect(ExportWorker.current.terminate).toHaveBeenCalled();
});

it("cancels while a raster is pending even if its provider does not settle", async () => {
  vi.stubGlobal("Worker", ExportWorker);
  const controller = new AbortController();
  const progress = vi.fn();
  let finish!: (page: ScanPage) => void;
  const pending = exportScannedPdf(
    {
      count: 1,
      cachedPages: 0,
      get: () =>
        new Promise<ScanPage>((resolve) => {
          finish = resolve;
        }),
      dispose: async () => {},
    },
    defaultScanParams(),
    "seed",
    controller.signal,
    progress,
  );
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  finish(page());
  await Promise.resolve();
  expect(ExportWorker.current.messages).toHaveLength(0);
  expect(progress).not.toHaveBeenCalled();
});

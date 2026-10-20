import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openScanPageSource, SCAN_PREVIEW_PIXELS } from "@/lib/look-scanned/page-source";
import { createPdfDocument } from "@/lib/look-scanned/load";
const mock = vi.hoisted(() => ({ document: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/pdfjs", () => ({ loadPdfJs: mock.load, validatePdfInputSize: vi.fn() }));
const context = { getImageData: vi.fn((_x, _y, width, height) => new ImageData(width, height)) };
beforeEach(() => {
  vi.clearAllMocks();
  mock.load.mockResolvedValue({ getDocument: mock.document });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
});
afterEach(() => vi.restoreAllMocks());
function fixture(render = Promise.resolve()) {
  const cancel = vi.fn(),
    cleanup = vi.fn();
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: vi.fn((_options: unknown) => ({ promise: render, cancel })),
    cleanup,
  };
  const getPage = vi.fn().mockResolvedValue(page),
    destroy = vi.fn().mockResolvedValue(undefined);
  mock.document.mockReturnValue({ promise: Promise.resolve({ numPages: 20, getPage }), destroy });
  return { page, getPage, destroy, cancel, cleanup };
}
it("opens metadata without rasterizing and limits twenty-page preview traversal to two bounded rasters", async () => {
  const task = fixture(),
    signal = new AbortController().signal;
  const source = await openScanPageSource(createPdfDocument(new Uint8Array([1]), "test"), 300, signal);
  expect(source.count).toBe(20);
  expect(task.getPage).not.toHaveBeenCalled();
  for (let index = 0; index < source.count; index++) {
    const page = await source.get(index, signal, true);
    expect(page.imageData.width * page.imageData.height).toBeLessThanOrEqual(SCAN_PREVIEW_PIXELS);
    expect(source.cachedPages).toBeLessThanOrEqual(2);
  }
  const previous = task.getPage.mock.calls.length;
  await source.get(19, signal, true);
  expect(task.getPage).toHaveBeenCalledTimes(previous);
  const full = await source.get(19, signal);
  expect(full.widthPt).toBe(600);
  expect(full.imageData.width).toBe(2500);
  expect(source.cachedPages).toBe(2);
  await source.dispose();
  await source.dispose();
  expect(task.destroy).toHaveBeenCalledOnce();
  expect(source.cachedPages).toBe(0);
  for (const [options] of task.page.render.mock.calls)
    expect((options as { canvas: HTMLCanvasElement }).canvas.width).toBe(0);
});
it("releases a failed document load", async () => {
  const destroy = vi.fn().mockResolvedValue(undefined);
  mock.document.mockReturnValue({ promise: Promise.reject(new Error("invalid PDF")), destroy });
  await expect(
    openScanPageSource(createPdfDocument(new Uint8Array([1]), "test"), 72, new AbortController().signal),
  ).rejects.toThrow("invalid PDF");
  expect(destroy).toHaveBeenCalledOnce();
});
it("cancels one active render while keeping the decoder usable for the next request", async () => {
  let fail!: (error: Error) => void;
  const rendering = new Promise<void>((_resolve, reject) => {
    fail = reject;
  });
  const task = fixture(rendering),
    signal = new AbortController().signal;
  task.cancel.mockImplementation(() => fail(new Error("render cancelled")));
  const source = await openScanPageSource(createPdfDocument(new Uint8Array([1]), "test"), 72, signal);
  const abort = new AbortController();
  const pending = source.get(0, abort.signal, true);
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(task.page.render).toHaveBeenCalled());
  abort.abort();
  await rejected;
  task.page.render.mockReturnValue({ promise: Promise.resolve(), cancel: task.cancel });
  expect((await source.get(1, signal, true)).label).toBe("第 2 页");
  expect(task.destroy).not.toHaveBeenCalled();
  await source.dispose();
});
it("shares immutable image pixels and changes physical dimensions without duplicating them", async () => {
  const image = new ImageData(2, 3);
  const source = await openScanPageSource(
    { kind: "images", imagePages: [image], seedBytes: new Uint8Array(), baseName: "image" },
    144,
    new AbortController().signal,
  );
  const page = await source.get(0, new AbortController().signal);
  expect(page.imageData).toBe(image);
  expect(page.widthPt).toBe(1);
  await source.dispose();
  await expect(source.get(0, new AbortController().signal)).rejects.toThrow("已释放");
});

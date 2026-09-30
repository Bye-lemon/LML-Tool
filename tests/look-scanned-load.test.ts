import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildPagesFromDocument, createPdfDocument, rasterizePdfPages } from "@/lib/look-scanned/load";

const mock = vi.hoisted(() => ({
  getDocument: vi.fn<(options: { data: Uint8Array }) => { promise: Promise<unknown>; destroy: () => Promise<void> }>(),
  load: vi.fn(),
}));
vi.mock("@/lib/pdfjs", () => ({ loadPdfJs: mock.load }));
const context = { getImageData: vi.fn(() => new ImageData(2, 3)) };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.load.mockResolvedValue({ getDocument: mock.getDocument });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
});
afterEach(() => vi.restoreAllMocks());
function fixture(render = Promise.resolve()) {
  const cancel = vi.fn();
  const cleanup = vi.fn();
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 2 * scale, height: 3 * scale }),
    render: vi.fn((_options: unknown) => ({ promise: render, cancel })),
    cleanup,
  };
  const getPage = vi.fn().mockResolvedValue(page);
  const destroy = vi.fn().mockResolvedValue(undefined);
  mock.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage }), destroy });
  return { cancel, cleanup, getPage, destroy, page };
}
it("destroys the owned loading task and releases page canvases after success", async () => {
  const task = fixture();
  const bytes = new Uint8Array([1, 2]);
  const result = await rasterizePdfPages(bytes, 72);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({ widthPt: 2, heightPt: 3 });
  expect(mock.getDocument.mock.calls[0][0].data).not.toBe(bytes);
  expect(task.destroy).toHaveBeenCalledOnce();
  expect(task.cleanup).toHaveBeenCalledTimes(2);
  for (const [options] of task.page.render.mock.calls) {
    expect((options as { canvas: HTMLCanvasElement }).canvas.width).toBe(0);
  }
});
it("destroys a loading task whose document promise rejects", async () => {
  const destroy = vi.fn().mockResolvedValue(undefined);
  mock.getDocument.mockReturnValue({ promise: Promise.reject(new Error("invalid PDF")), destroy });
  await expect(rasterizePdfPages(new Uint8Array([1]), 72)).rejects.toThrow("invalid PDF");
  expect(destroy).toHaveBeenCalledOnce();
});
it("releases the task and page when rendering fails", async () => {
  const task = fixture(Promise.reject(new Error("render failed")));
  await expect(rasterizePdfPages(new Uint8Array([1]), 72)).rejects.toThrow("render failed");
  expect(task.destroy).toHaveBeenCalledOnce();
  expect(task.cleanup).toHaveBeenCalledOnce();
});
it("cancels an active render, destroys only once and stops remaining pages", async () => {
  const rendering = deferred<void>();
  const task = fixture(rendering.promise);
  task.cancel.mockImplementation(() => rendering.reject(new Error("render cancelled")));
  const controller = new AbortController();
  const promise = rasterizePdfPages(new Uint8Array([1]), 72, controller.signal);
  const rejection = expect(promise).rejects.toThrow();
  await vi.waitFor(() => expect(task.page.render).toHaveBeenCalledOnce());
  controller.abort();
  await rejection;
  expect(task.cancel).toHaveBeenCalledOnce();
  expect(task.destroy).toHaveBeenCalledOnce();
  expect(task.getPage).toHaveBeenCalledTimes(1);
});
it("cancels loading and avoids creating a worker for pre-cancelled input", async () => {
  const loading = deferred<unknown>();
  const destroy = vi.fn(async () => {
    loading.reject(new Error("loading cancelled"));
  });
  mock.getDocument.mockReturnValue({ promise: loading.promise, destroy });
  const controller = new AbortController();
  const promise = rasterizePdfPages(new Uint8Array([1]), 72, controller.signal);
  const rejection = expect(promise).rejects.toThrow();
  await vi.waitFor(() => expect(mock.getDocument).toHaveBeenCalledOnce());
  controller.abort();
  await rejection;
  expect(destroy).toHaveBeenCalledOnce();
  await expect(rasterizePdfPages(new Uint8Array([1]), 72, controller.signal)).rejects.toThrow();
  expect(mock.getDocument).toHaveBeenCalledOnce();
});
it("reuses image pixels for DPI changes and owns one PDF byte copy", async () => {
  const image = new ImageData(200, 100);
  const doc = { kind: "images" as const, imagePages: [image], seedBytes: new Uint8Array(), baseName: "image" };
  const first = await buildPagesFromDocument(doc, 100);
  const second = await buildPagesFromDocument(doc, 200);
  expect(first[0].imageData).toBe(image);
  expect(second[0].imageData).toBe(image);
  expect(first[0].widthPt).toBe(144);
  expect(second[0].widthPt).toBe(72);
  const bytes = new Uint8Array([1, 2]);
  const pdf = createPdfDocument(bytes, "test.pdf");
  bytes[0] = 9;
  expect(pdf.pdfBytes?.[0]).toBe(1);
  expect(pdf.seedBytes).toBe(pdf.pdfBytes);
});

import { loadPdfJs, validatePdfInputSize, type RenderTask } from "@/lib/pdfjs";
import type { ScanDocument, ScanPage } from "./load";

export interface ScanPageSource {
  readonly count: number;
  readonly cachedPages: number;
  get(index: number, signal: AbortSignal, preview?: boolean): Promise<ScanPage>;
  dispose(): Promise<void>;
}
export const SCAN_PREVIEW_PIXELS = 1_000_000;
const MAX_PAGE_PIXELS = 64_000_000;

/** Owns the PDF decoder, two preview rasters, and at most one active render. */
export async function openScanPageSource(
  document: ScanDocument,
  dpi: number,
  signal: AbortSignal,
): Promise<ScanPageSource> {
  signal.throwIfAborted();
  if (!Number.isFinite(dpi) || dpi <= 0) throw new Error("无效的页面 DPI");
  if (document.kind === "images") {
    const images = document.imagePages ?? [];
    let disposed = false;
    const previews = new Map<number, ImageData>();
    return {
      count: images.length,
      get cachedPages() {
        return previews.size;
      },
      async get(index, requestSignal, preview = false) {
        requestSignal.throwIfAborted();
        signal.throwIfAborted();
        if (disposed || !images[index]) throw new Error("图像页已释放或不存在");
        const original = images[index];
        let imageData = original;
        if (preview && original.width * original.height > SCAN_PREVIEW_PIXELS) {
          const cached = previews.get(index);
          if (cached) {
            previews.delete(index);
            previews.set(index, cached);
            imageData = cached;
          } else {
            const scale = Math.sqrt(SCAN_PREVIEW_PIXELS / (original.width * original.height));
            const width = Math.max(1, Math.floor(original.width * scale)),
              height = Math.max(1, Math.floor(original.height * scale));
            const bitmap = await createImageBitmap(original, {
              resizeWidth: width,
              resizeHeight: height,
              resizeQuality: "high",
            });
            const canvas = globalThis.document.createElement("canvas");
            try {
              requestSignal.throwIfAborted();
              signal.throwIfAborted();
              if (disposed) throw new DOMException("图像已释放", "AbortError");
              canvas.width = width;
              canvas.height = height;
              const context = canvas.getContext("2d");
              if (!context) throw new Error("无法创建缩略图上下文");
              context.drawImage(bitmap, 0, 0);
              imageData = context.getImageData(0, 0, width, height);
              previews.set(index, imageData);
              while (previews.size > 2) previews.delete(previews.keys().next().value!);
            } finally {
              bitmap.close();
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        }
        return {
          imageData,
          widthPt: (original.width * 72) / dpi,
          heightPt: (original.height * 72) / dpi,
          label: `图片 ${index + 1}`,
        };
      },
      async dispose() {
        disposed = true;
        previews.clear();
      },
    };
  }
  if (!document.pdfBytes) throw new Error("缺少 PDF 数据");
  validatePdfInputSize(document.pdfBytes.byteLength);
  const pdfjs = await loadPdfJs();
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data: document.pdfBytes.slice() });
  let disposed = false;
  let cleanup: Promise<void> | undefined;
  let active: RenderTask | undefined;
  const cache = new Map<number, ScanPage>();
  const dispose = () => {
    disposed = true;
    active?.cancel();
    cache.clear();
    signal.removeEventListener("abort", abort);
    return (cleanup ??= task.destroy());
  };
  const abort = () => {
    void dispose().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const pdf = await task.promise;
    signal.throwIfAborted();
    let queue: Promise<unknown> = Promise.resolve();
    return {
      count: pdf.numPages,
      get cachedPages() {
        return cache.size;
      },
      get(index, requestSignal, preview = false) {
        const render = async () => {
          requestSignal.throwIfAborted();
          signal.throwIfAborted();
          if (disposed) throw new DOMException("页面已释放", "AbortError");
          if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages) throw new Error("页面不存在");
          const cached = preview ? cache.get(index) : undefined;
          if (cached) {
            cache.delete(index);
            cache.set(index, cached);
            return cached;
          }
          const page = await pdf.getPage(index + 1);
          let canvas: HTMLCanvasElement | undefined;
          const cancel = () => active?.cancel();
          requestSignal.addEventListener("abort", cancel, { once: true });
          try {
            requestSignal.throwIfAborted();
            signal.throwIfAborted();
            const pt = page.getViewport({ scale: 1 });
            const requested = dpi / 72;
            const scale = preview
              ? Math.min(requested, Math.sqrt(SCAN_PREVIEW_PIXELS / (pt.width * pt.height)))
              : requested;
            const viewport = page.getViewport({ scale });
            const width = Math.max(1, Math.floor(viewport.width)),
              height = Math.max(1, Math.floor(viewport.height));
            if (!Number.isSafeInteger(width * height) || width * height > MAX_PAGE_PIXELS)
              throw new Error("单页像素超过容量限制，请降低 DPI");
            canvas = globalThis.document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (!context) throw new Error("无法创建 Canvas 上下文");
            active = page.render({ canvas, canvasContext: context, viewport });
            await active.promise;
            requestSignal.throwIfAborted();
            signal.throwIfAborted();
            if (disposed) throw new DOMException("页面已释放", "AbortError");
            const result = {
              imageData: context.getImageData(0, 0, width, height),
              widthPt: pt.width,
              heightPt: pt.height,
              label: `第 ${index + 1} 页`,
            };
            if (preview) {
              cache.set(index, result);
              while (cache.size > 2) cache.delete(cache.keys().next().value!);
            }
            return result;
          } finally {
            requestSignal.removeEventListener("abort", cancel);
            active = undefined;
            page.cleanup();
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        };
        const pending = queue.then(render);
        queue = pending.catch(() => {});
        return pending;
      },
      dispose,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

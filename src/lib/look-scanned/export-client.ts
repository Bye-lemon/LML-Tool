import type { ScanPage } from "./load";
import type { ScanParams } from "./params";
import type { ScanPageSource } from "./page-source";

/** One page at a time; termination cancels synchronous effects and PDF assembly. */
export async function exportScannedPdf(
  pages: ScanPage[] | ScanPageSource,
  params: ScanParams,
  seed: string,
  signal: AbortSignal,
  progress: (completed: number, total: number) => void,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const count = Array.isArray(pages) ? pages.length : pages.count;
  if (!count) throw new Error("没有可导出的页面");
  const worker = new Worker(new URL("./export.worker.ts", import.meta.url), { type: "module" });
  const lifetime = new AbortController();
  let failure: Error | undefined;
  let rejectPending: ((error: Error) => void) | undefined;
  const fail = (error: Error) => {
    failure ??= error;
    lifetime.abort(failure);
    rejectPending?.(failure);
    worker.terminate();
  };
  // Startup can fail while the first page is still rendering.
  worker.onerror = (event) => fail(new Error(event.message || "扫描导出 Worker 失败"));
  worker.onmessageerror = () => fail(new Error("无法读取扫描导出结果"));
  const abort = () => {
    fail(new DOMException("已取消扫描 PDF 导出", "AbortError"));
  };
  signal.addEventListener("abort", abort, { once: true });
  const request = (message: object, transfer: Transferable[] = []) =>
    new Promise<ArrayBuffer | undefined>((resolve, reject) => {
      signal.throwIfAborted();
      if (failure) throw failure;
      rejectPending = reject;
      worker.onmessage = (event: MessageEvent<{ error?: string; bytes?: ArrayBuffer }>) => {
        rejectPending = undefined;
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data.bytes);
      };
      worker.postMessage(message, transfer);
    });
  try {
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      const page = Array.isArray(pages)
        ? pages[index]
        : await new Promise<ScanPage>((resolve, reject) => {
            rejectPending = reject;
            void pages.get(index, AbortSignal.any([signal, lifetime.signal])).then(resolve, reject);
          });
      if (failure) throw failure;
      const pixels = new Uint8ClampedArray(page.imageData.data).buffer;
      await request(
        {
          kind: "page",
          pixels,
          width: page.imageData.width,
          height: page.imageData.height,
          widthPt: page.widthPt,
          heightPt: page.heightPt,
          params,
          seed: `${seed}:page:${index}`,
        },
        [pixels],
      );
      progress(index + 1, count);
    }
    const bytes = await request({ kind: "finish" });
    signal.throwIfAborted();
    if (!bytes) throw new Error("扫描 PDF 导出结果为空");
    return new Uint8Array(bytes);
  } catch (error) {
    throw failure ?? error;
  } finally {
    signal.removeEventListener("abort", abort);
    rejectPending = undefined;
    lifetime.abort();
    worker.terminate();
  }
}

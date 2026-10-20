import type { ScanParams } from "./params";
/** Callers abort obsolete requests; terminating the worker also stops synchronous effects. */
export function processScanImage(
  image: ImageData,
  params: ScanParams,
  seed: string,
  signal: AbortSignal,
): Promise<ImageData> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("扫描预览已取消", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{ pixels: ArrayBuffer; width: number; height: number; error?: string }>,
    ) => {
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else {
        try {
          resolve(new ImageData(new Uint8ClampedArray(event.data.pixels), event.data.width, event.data.height));
        } catch (error) {
          reject(error);
        }
      }
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "扫描预览 Worker 失败"));
    };
    worker.onmessageerror = () => {
      cleanup();
      reject(new Error("无法读取扫描预览"));
    };
    try {
      const pixels = new Uint8ClampedArray(image.data).buffer;
      worker.postMessage({ kind: "image", pixels, width: image.width, height: image.height, params, seed }, [pixels]);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function hashScanBytes(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new DOMException("默认种子计算已取消", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ seed?: string; error?: string }>) => {
      cleanup();
      if (event.data.seed) resolve(event.data.seed);
      else reject(new Error(event.data.error || "默认种子计算失败"));
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "默认种子 Worker 失败"));
    };
    worker.onmessageerror = () => {
      cleanup();
      reject(new Error("无法读取默认种子"));
    };
    try {
      const pixels = bytes.slice().buffer;
      worker.postMessage({ kind: "hash", pixels }, [pixels]);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

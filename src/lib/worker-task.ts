type WorkerReply<T> = { result?: T; report?: T; error?: string; done?: number };
interface WorkerTaskOptions {
  signal?: AbortSignal;
  timeoutMs: number;
  cancelled: string | (() => Error);
  timedOut: string;
  failed: string | ((event: ErrorEvent) => string);
  resultKey?: "result" | "report";
  onProgress?: (done: number) => void;
}

/** Own a single Worker until its result, cancellation, deadline or failure. */
export function runWorkerTask<T>(createWorker: () => Worker, request: unknown, options: WorkerTaskOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const { signal } = options;
    const cancelled = () =>
      typeof options.cancelled === "string" ? new Error(options.cancelled) : options.cancelled();
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const worker = createWorker();
    let settled = false;
    const finish = (result?: T, error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (error !== undefined) reject(error);
      else resolve(result as T);
    };
    const abort = () => finish(undefined, cancelled());
    const timer = setTimeout(() => finish(undefined, new Error(options.timedOut)), options.timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<WorkerReply<T>>) => {
      if (settled) return;
      try {
        if (data.done !== undefined) options.onProgress?.(data.done);
        if (data.error) finish(undefined, new Error(data.error));
        else if (data[options.resultKey ?? "result"] !== undefined) finish(data[options.resultKey ?? "result"]);
        else if (data.done === undefined) finish(undefined, new Error("后台任务未返回有效报告。"));
      } catch (error) {
        finish(undefined, error);
      }
    };
    worker.onerror = (event) =>
      finish(undefined, new Error(typeof options.failed === "string" ? options.failed : options.failed(event)));
    try {
      if (signal?.aborted) abort();
      else worker.postMessage(request);
    } catch (error) {
      finish(undefined, error);
    }
  });
}

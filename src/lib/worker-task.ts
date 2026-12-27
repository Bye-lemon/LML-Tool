type WorkerReply<T> = { result?: T; report?: T; error?: string; done?: number };
interface WorkerTaskOptions<T, M = WorkerReply<T>> {
  signal?: AbortSignal;
  timeoutMs: number;
  cancelled: string | (() => Error);
  timedOut: string;
  failed: string | ((event: ErrorEvent) => string);
  messageError?: string;
  resultKey?: "result" | "report";
  transfer?: Transferable[];
  onProgress?: (done: number) => void;
  onMessage?: (message: M, finish: (result?: T, error?: unknown) => void) => void;
}

/** Own a single Worker until its result, cancellation, deadline or failure. */
export function runWorkerTask<T, M = WorkerReply<T>>(
  createWorker: () => Worker,
  request: unknown,
  options: WorkerTaskOptions<T, M>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const { signal } = options;
    const cancelled = () =>
      typeof options.cancelled === "string" ? new Error(options.cancelled) : options.cancelled();
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    let worker: Worker;
    try {
      worker = createWorker();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    let settled = false;
    const finish = (result?: T, error?: unknown) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if (error !== undefined) reject(error);
      else resolve(result as T);
    };
    const abort = () => finish(undefined, cancelled());
    const timer =
      options.timeoutMs > 0
        ? setTimeout(() => finish(undefined, new Error(options.timedOut)), options.timeoutMs)
        : undefined;
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<M>) => {
      if (settled) return;
      try {
        if (options.onMessage) {
          options.onMessage(data, finish);
          return;
        }
        const reply = data as WorkerReply<T>;
        if (reply.done !== undefined) options.onProgress?.(reply.done);
        if (reply.error) finish(undefined, new Error(reply.error));
        else if (reply[options.resultKey ?? "result"] !== undefined) finish(reply[options.resultKey ?? "result"]);
        else if (reply.done === undefined) finish(undefined, new Error("后台任务未返回有效报告。"));
      } catch (error) {
        finish(undefined, error);
      }
    };
    worker.onerror = (event) =>
      finish(undefined, new Error(typeof options.failed === "string" ? options.failed : options.failed(event)));
    worker.onmessageerror = () => finish(undefined, new Error(options.messageError ?? "后台任务结果无法读取。"));
    try {
      if (signal?.aborted) abort();
      else if (options.transfer?.length) worker.postMessage(request, options.transfer);
      else worker.postMessage(request);
    } catch (error) {
      finish(undefined, error);
    }
  });
}

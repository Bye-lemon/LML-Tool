import type { WorkerRequest, WorkerValue } from "./types";

export class FontLabClient {
  private worker: Worker;
  private nextId = 0;
  private pending = new Map<
    number,
    { resolve: (value: WorkerValue) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  constructor(private onFatal: (message: string) => void) {
    this.worker = new Worker(new URL("./font.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; value: WorkerValue; error?: string }>) => {
      const task = this.pending.get(data.id);
      if (!task) return;
      clearTimeout(task.timer);
      this.pending.delete(data.id);
      if (data.error) task.reject(new Error(data.error));
      else task.resolve(data.value);
    };
    this.worker.onerror = () => this.fail("字体引擎异常，请重新载入字体");
  }
  request<T extends WorkerValue>(request: WorkerRequest): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => this.fail("字体处理超过 30 秒，已停止引擎；请重新载入字体"), 30000);
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
      this.worker.postMessage({ ...request, id }, request.type === "load" ? [request.buffer] : []);
    });
  }
  private fail(message: string) {
    this.dispose();
    this.onFatal(message);
  }
  dispose() {
    this.worker.terminate();
    this.pending.forEach(({ reject, timer }) => {
      clearTimeout(timer);
      reject(new Error("字体任务已结束"));
    });
    this.pending.clear();
  }
}

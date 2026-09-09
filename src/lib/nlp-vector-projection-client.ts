import type { UmapCoordinate, UmapInput, UmapParameters } from "./nlp-vector-umap-engine";

type Pending = {
  resolve: (points: UmapCoordinate[]) => void;
  reject: (error: Error) => void;
  progress?: (epoch: number, total: number) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** One fitted model per view. Disposing cancels initialization, fitting, and transform work. */
export class UmapProjectionSession {
  private readonly worker: Worker;
  private nextId = 0;
  private pending = new Map<number, Pending>();
  private disposed = false;
  constructor() {
    this.worker = new Worker(new URL("./nlp-vector-projection.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (
      event: MessageEvent<{
        id: number;
        type: "result" | "progress" | "error";
        points: UmapCoordinate[];
        epoch: number;
        total: number;
        error: string;
      }>,
    ) => {
      if (this.disposed) return;
      const message = event.data;
      const request = this.pending.get(message.id);
      if (!request) return;
      if (message.type === "progress") request.progress?.(message.epoch, message.total);
      else {
        clearTimeout(request.timer);
        this.pending.delete(message.id);
        if (message.type === "result") request.resolve(message.points);
        else request.reject(new Error(message.error || "投影失败。"));
      }
    };
    this.worker.onerror = (event) => this.dispose(new Error(event.message || "投影 Worker 启动失败。"));
  }
  fit(inputs: UmapInput[], parameters: UmapParameters, progress?: (epoch: number, total: number) => void) {
    return this.request({ type: "fit", inputs, parameters }, progress);
  }
  transform(inputs: UmapInput[]) {
    return this.request({ type: "transform", inputs });
  }
  dispose(reason: Error = new DOMException("已取消 UMAP 投影。", "AbortError")) {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.terminate();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(reason);
    }
    this.pending.clear();
  }
  private request(
    message: { type: "fit" | "transform"; inputs: UmapInput[]; parameters?: UmapParameters },
    progress?: Pending["progress"],
  ) {
    if (this.disposed) return Promise.reject(new DOMException("投影会话已取消，请重新计算。", "AbortError"));
    const id = ++this.nextId;
    return new Promise<UmapCoordinate[]>((resolve, reject) => {
      const timer = setTimeout(
        () => this.dispose(new Error("投影计算超过 5 分钟，已停止。可减少抽样数量或训练轮数后重试。")),
        300000,
      );
      this.pending.set(id, { resolve, reject, progress, timer });
      try {
        this.worker.postMessage({ ...message, id });
      } catch (error) {
        this.dispose(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}

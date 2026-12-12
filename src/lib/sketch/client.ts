import { sketchPack } from "@/lib/materials";
import { dropStaleSketchIndexes, readSketchIndex, writeSketchIndex } from "./cache";
import type {
  SketchMatch,
  SketchProgress,
  SketchStroke,
  SketchStyleFilter,
  WorkerRequest,
  WorkerResponse,
} from "./types";

type Pending = {
  resolve: (message: WorkerResponse) => void;
  reject: (error: Error) => void;
};

type MatchesResponse = Extract<WorkerResponse, { type: "matches" }>;
type BuiltResponse = Extract<WorkerResponse, { type: "built" }>;

/**
 * 主线程侧的手绘索引客户端。
 *
 * 索引在 Worker 里建立，二进制按「集合@版本」写 IndexedDB；页面只负责提问。
 * 查询在 Worker 里跑（31,246 个图标约 8–15 ms），所以画板抬笔不会卡住界面。
 */
class SketchClient {
  private worker: Worker | null = null;
  private rid = 0;
  private pending = new Map<number, Pending>();
  private loaded = new Map<string, string>();
  private preparing = new Map<string, Promise<void>>();

  get ready(): boolean {
    return this.loaded.size > 0;
  }

  /** 确保某个集合的索引已经就绪；同一集合的并发请求合并成一次。 */
  async ensure(collection: string, version: string, notify: (progress: SketchProgress) => void): Promise<void> {
    if (this.loaded.get(collection) === version) return;
    const running = this.preparing.get(collection);
    if (running) return running;
    const task = this.prepare(collection, version, notify).finally(() => {
      this.preparing.delete(collection);
    });
    this.preparing.set(collection, task);
    return task;
  }

  async query(
    strokes: readonly SketchStroke[],
    style: SketchStyleFilter,
    limit: number,
  ): Promise<{ matches: SketchMatch[]; ms: number }> {
    if (!this.loaded.size) return { matches: [], ms: 0 };
    const message = await this.request<MatchesResponse>({
      type: "query",
      rid: this.next(),
      strokes: strokes.map((stroke) => stroke.map((point) => [point[0], point[1]] as [number, number])),
      style,
      limit,
    });
    return { matches: message.matches, ms: message.ms };
  }

  async similar(id: string, style: SketchStyleFilter, limit: number): Promise<{ matches: SketchMatch[]; ms: number }> {
    if (!this.loaded.size) return { matches: [], ms: 0 };
    const message = await this.request<MatchesResponse>({
      type: "similar",
      rid: this.next(),
      id,
      style,
      limit,
    });
    return { matches: message.matches, ms: message.ms };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.loaded.clear();
    this.preparing.clear();
    this.failAll(new Error("手绘索引已关闭"));
  }

  private next(): number {
    this.rid += 1;
    return this.rid;
  }

  private async prepare(
    collection: string,
    version: string,
    notify: (progress: SketchProgress) => void,
  ): Promise<void> {
    const key = `${collection}@${version}`;
    const cached = await readSketchIndex(key);
    if (cached) {
      try {
        await this.request<Extract<WorkerResponse, { type: "loaded" }>>(
          { type: "load", rid: this.next(), collection, version, index: cached.index, meta: cached.meta },
          [cached.index],
        );
        this.loaded.set(collection, version);
        return;
      } catch {
        // 缓存与当前库二进制不兼容时当作未命中，下面重建并覆盖。
      }
    }
    notify({ collection, phase: "exporting" });
    const pack = await sketchPack(collection);
    // Tauri 的原始响应是 ArrayBuffer；万一回退成数字数组也能建索引。
    const bytes = pack instanceof ArrayBuffer ? pack : new Uint8Array(pack as unknown as number[]).buffer;
    notify({ collection, phase: "building" });
    const built = await this.request<BuiltResponse>(
      { type: "build", rid: this.next(), collection, version, pack: bytes },
      [bytes],
    );
    notify({ collection, phase: "caching" });
    await writeSketchIndex(key, { index: built.index, meta: built.meta });
    await dropStaleSketchIndexes(collection, key);
    this.loaded.set(collection, version);
  }

  private request<T extends WorkerResponse>(message: WorkerRequest, transfer: Transferable[] = []): Promise<T> {
    const worker = this.spawn();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(message.rid, {
        resolve: resolve as (value: WorkerResponse) => void,
        reject,
      });
      try {
        worker.postMessage(message, transfer);
      } catch (error) {
        this.pending.delete(message.rid);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private spawn(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.settle(event.data);
    worker.onerror = () => this.failAll(new Error("手绘索引进程异常退出，请重试"));
    this.worker = worker;
    return worker;
  }

  private settle(message: WorkerResponse) {
    if (message.type === "error" && message.rid === undefined) {
      this.failAll(new Error(message.message));
      return;
    }
    const pending = this.pending.get(message.rid ?? -1);
    if (!pending) return;
    this.pending.delete(message.rid ?? -1);
    if (message.type === "error") pending.reject(new Error(message.message));
    else pending.resolve(message);
  }

  private failAll(error: Error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

export const sketchClient = new SketchClient();

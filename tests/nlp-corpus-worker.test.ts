import { afterEach, expect, it, vi } from "vitest";
import { readCorpusInWorker } from "@/lib/nlp-corpus-worker";
const instances: TestWorker[] = [];
class TestWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() {
    instances.push(this);
  }
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  instances.length = 0;
});
it("rejects a timed-out parser and terminates its thread", async () => {
  vi.stubGlobal("Worker", TestWorker);
  vi.useFakeTimers();
  const promise = readCorpusInWorker(new File(["data"], "file.parquet"));
  const rejection = expect(promise).rejects.toThrow("45 秒");
  await vi.advanceTimersByTimeAsync(45000);
  await rejection;
  expect(instances[0].terminate).toHaveBeenCalledOnce();
});
it("cancels an import and ignores a late result without reusing its thread", async () => {
  vi.stubGlobal("Worker", TestWorker);
  const controller = new AbortController();
  const promise = readCorpusInWorker(new File(["data"], "file.jsonl"), controller.signal);
  const rejection = expect(promise).rejects.toThrow("取消");
  controller.abort();
  instances[0].onmessage?.({ data: { result: { name: "late" } } } as MessageEvent);
  await rejection;
  expect(instances[0].terminate).toHaveBeenCalledOnce();
});
it("does not start a new parser for an already cancelled import", async () => {
  vi.stubGlobal("Worker", TestWorker);
  const controller = new AbortController();
  controller.abort();
  await expect(readCorpusInWorker(new File([], "file.txt"), controller.signal)).rejects.toThrow("取消");
  expect(instances).toHaveLength(0);
});

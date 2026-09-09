import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UmapProjectionSession } from "@/lib/nlp-vector-projection-client";
import type { UmapParameters } from "@/lib/nlp-vector-umap-engine";
class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
beforeEach(() => {
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => vi.unstubAllGlobals());
const parameters: UmapParameters = { dimensions: 3, neighbors: 5, minDist: 0.1, epochs: 60, seed: 42 };
it("keeps the fitted worker for subsequent query transforms and correlates replies", async () => {
  const session = new UmapProjectionSession(),
    progress = vi.fn();
  const fit = session.fit([], parameters, progress),
    worker = TestWorker.instances[0];
  worker.emit({ id: 1, type: "progress", epoch: 10, total: 60 });
  worker.emit({ id: 1, type: "result", points: [{ key: "7", x: 1, y: 2, z: 3 }] });
  await expect(fit).resolves.toHaveLength(1);
  expect(progress).toHaveBeenCalledWith(10, 60);
  const transform = session.transform([{ key: "query", vector: [1, 0, 0] }]);
  expect(TestWorker.instances).toHaveLength(1);
  expect(worker.postMessage).toHaveBeenLastCalledWith({
    id: 2,
    type: "transform",
    inputs: [{ key: "query", vector: [1, 0, 0] }],
  });
  worker.emit({ id: 1, type: "result", points: [] });
  worker.emit({ id: 2, type: "result", points: [{ key: "query", x: 4, y: 5, z: 6 }] });
  await expect(transform).resolves.toMatchObject([{ key: "query" }]);
  expect(worker.terminate).not.toHaveBeenCalled();
  session.dispose();
  expect(worker.terminate).toHaveBeenCalledOnce();
});
it("cancels initialization/fitting by terminating the worker and ignores late results", async () => {
  const session = new UmapProjectionSession();
  const fit = session.fit([], parameters),
    worker = TestWorker.instances[0];
  const rejected = expect(fit).rejects.toMatchObject({ name: "AbortError" });
  session.dispose();
  worker.emit({ id: 1, type: "result", points: [] });
  await rejected;
  await expect(session.transform([])).rejects.toMatchObject({ name: "AbortError" });
  expect(worker.terminate).toHaveBeenCalledOnce();
});

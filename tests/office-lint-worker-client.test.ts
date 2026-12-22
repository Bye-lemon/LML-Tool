import { afterEach, describe, expect, it, vi } from "vitest";
import { detectOfficeFormatInWorker, fixOfficeFileInWorker, lintOfficeFileInWorker } from "@/lib/office-lint/client";
import type { OfficeLintRequest, OfficeLintResponse } from "@/lib/office-lint/worker-protocol";

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<OfficeLintResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: OfficeLintRequest[] = [];
  terminated = 0;

  constructor(
    readonly url: string | URL,
    readonly options?: WorkerOptions,
  ) {
    FakeWorker.instances.push(this);
  }

  postMessage(request: OfficeLintRequest): void {
    this.posted.push(request);
  }

  terminate(): void {
    this.terminated += 1;
  }

  emit(message: OfficeLintResponse): void {
    this.onmessage?.({ data: message } as MessageEvent<OfficeLintResponse>);
  }
}

function stubWorker(): void {
  vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
}

afterEach(() => {
  FakeWorker.instances = [];
  vi.unstubAllGlobals();
});

describe("office-lint worker client", () => {
  it("forwards progress and resolves the result, then terminates the worker", async () => {
    stubWorker();
    const progress = vi.fn();
    const pending = lintOfficeFileInWorker(new Uint8Array([1, 2, 3]), "sample.xlsx", ["xlsx-gridlines"], {
      onProgress: progress,
    });
    const worker = FakeWorker.instances[0]!;
    expect(worker.posted[0]).toMatchObject({
      kind: "lint",
      fileName: "sample.xlsx",
      enabledRuleIds: ["xlsx-gridlines"],
    });
    worker.emit({ kind: "progress", progress: { phase: "rules", completed: 1, total: 2, label: "检查" } });
    expect(progress).toHaveBeenCalledWith({ phase: "rules", completed: 1, total: 2, label: "检查" });
    worker.emit({ kind: "result", result: { format: "xlsx", issues: [] } as never });
    await expect(pending).resolves.toMatchObject({ format: "xlsx" });
    expect(worker.terminated).toBe(1);
  });

  it("rejects with AbortError and terminates the running worker when aborted", async () => {
    stubWorker();
    const controller = new AbortController();
    const pending = fixOfficeFileInWorker(new Uint8Array([1]), "sample.docx", [], { signal: controller.signal });
    const worker = FakeWorker.instances[0]!;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(1);
  });

  it("does not start a worker when the signal is already aborted", async () => {
    stubWorker();
    const controller = new AbortController();
    controller.abort();
    await expect(
      lintOfficeFileInWorker(new Uint8Array([1]), "sample.xlsx", [], { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it("detects the format in the worker and supports aborting detection", async () => {
    stubWorker();
    const detected = detectOfficeFormatInWorker(new Uint8Array([1]), "unknown.bin");
    FakeWorker.instances[0]!.emit({ kind: "result", result: "pdf" });
    await expect(detected).resolves.toBe("pdf");
    expect(FakeWorker.instances[0]!.posted[0]).toMatchObject({ kind: "detect", fileName: "unknown.bin" });

    const controller = new AbortController();
    const pending = detectOfficeFormatInWorker(new Uint8Array([1]), "unknown.bin", { signal: controller.signal });
    const worker = FakeWorker.instances[1]!;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminated).toBe(1);
  });

  it("surfaces worker error responses with their name", async () => {
    stubWorker();
    const pending = lintOfficeFileInWorker(new Uint8Array([1]), "sample.docx", []);
    FakeWorker.instances[0]!.emit({ kind: "error", name: "RangeError", message: "坏文件" });
    await expect(pending).rejects.toMatchObject({ name: "RangeError", message: "坏文件" });
    expect(FakeWorker.instances[0]!.terminated).toBe(1);
  });
});

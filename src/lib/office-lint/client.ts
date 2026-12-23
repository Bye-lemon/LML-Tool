import { detectFormat, fixOfficeFile, lintOfficeFile, type LintProgress } from "./engine";
import type { FileFormat, FixResult, LintReport } from "./types";
import type { UnifiedFonts } from "./unified-fonts";
import type { OfficeLintRequest, OfficeLintResponse } from "./worker-protocol";

export interface OfficeLintRunOptions {
  signal?: AbortSignal;
  onProgress?: (progress: LintProgress) => void;
  fonts?: Partial<UnifiedFonts>;
}

const ABORT_MESSAGE = "文档处理已取消。";

function createAbortError(): Error {
  const error = new Error(ABORT_MESSAGE);
  error.name = "AbortError";
  return error;
}

function hasWorker(): boolean {
  return typeof Worker !== "undefined";
}

function runInWorker<T>(request: OfficeLintRequest, options: OfficeLintRunOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const { signal, onProgress } = options;
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL("./office-lint.worker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    let settled = false;
    const finish = (value?: T, error?: unknown) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
      if (error !== undefined) reject(error);
      else resolve(value as T);
    };
    const onAbort = () => finish(undefined, createAbortError());
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<OfficeLintResponse>) => {
      if (settled) return;
      const message = event.data;
      if (message.kind === "progress") {
        onProgress?.(message.progress);
        return;
      }
      if (message.kind === "result") {
        finish(message.result as T);
        return;
      }
      const error = new Error(message.message);
      error.name = message.name || "Error";
      finish(undefined, error);
    };
    worker.onerror = (event) => {
      finish(undefined, new Error(event.message || "后台检查线程失败。"));
    };
    try {
      worker.postMessage(request);
    } catch (error) {
      finish(undefined, error);
    }
  });
}

/** Detects the file format on the Worker thread; falls back to the current thread when unavailable. */
export async function detectOfficeFormatInWorker(
  bytes: Uint8Array,
  fileName: string,
  options: OfficeLintRunOptions = {},
): Promise<FileFormat | null> {
  if (!hasWorker()) {
    if (options.signal?.aborted) throw createAbortError();
    return detectFormat(bytes, fileName);
  }
  return runInWorker<FileFormat | null>({ kind: "detect", bytes, fileName }, options);
}

/** Runs rule checks on the Worker thread; falls back to the current thread when unavailable. */
export async function lintOfficeFileInWorker(
  bytes: Uint8Array,
  fileName: string,
  enabledRuleIds: string[],
  options: OfficeLintRunOptions = {},
): Promise<LintReport> {
  if (!hasWorker()) {
    return lintOfficeFile(bytes, fileName, enabledRuleIds, options);
  }
  return runInWorker<LintReport>(
    { kind: "lint", bytes, fileName, enabledRuleIds, ...(options.fonts ? { fonts: options.fonts } : {}) },
    options,
  );
}

/** Applies fixes and saves the copy on the Worker thread; falls back when unavailable. */
export async function fixOfficeFileInWorker(
  bytes: Uint8Array,
  fileName: string,
  enabledRuleIds: string[],
  options: OfficeLintRunOptions = {},
): Promise<FixResult> {
  if (!hasWorker()) {
    return fixOfficeFile(bytes, fileName, enabledRuleIds, options);
  }
  return runInWorker<FixResult>(
    { kind: "fix", bytes, fileName, enabledRuleIds, ...(options.fonts ? { fonts: options.fonts } : {}) },
    options,
  );
}

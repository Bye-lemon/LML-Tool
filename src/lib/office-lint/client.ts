import { runWorkerTask } from "@/lib/worker-task";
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
const OFFICE_LINT_TIMEOUT_MS = 180_000;

function createAbortError(): Error {
  const error = new Error(ABORT_MESSAGE);
  error.name = "AbortError";
  return error;
}

function hasWorker(): boolean {
  return typeof Worker !== "undefined";
}

function runInWorker<T>(request: OfficeLintRequest, options: OfficeLintRunOptions = {}): Promise<T> {
  return runWorkerTask<T, OfficeLintResponse>(
    () => new Worker(new URL("./office-lint.worker.ts", import.meta.url), { type: "module" }),
    request,
    {
      signal: options.signal,
      timeoutMs: OFFICE_LINT_TIMEOUT_MS,
      cancelled: createAbortError,
      timedOut: "文档处理超时，请缩小文件或重试。",
      failed: (event) => event.message || "后台检查线程失败。",
      onMessage: (message, finish) => {
        if (message.kind === "progress") {
          options.onProgress?.(message.progress);
          return;
        }
        if (message.kind === "result") {
          finish(message.result as T);
          return;
        }
        const error = new Error(message.message);
        error.name = message.name || "Error";
        finish(undefined, error);
      },
    },
  );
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

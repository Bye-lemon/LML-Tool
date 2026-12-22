import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lintOfficeFile, type LintProgress } from "@/lib/office-lint/engine";
import { detectOfficeFormatInWorker, fixOfficeFileInWorker, lintOfficeFileInWorker } from "@/lib/office-lint/client";
import { xlsxBytes } from "./ux-acceptance-helpers";

const REPO_ROOT = process.cwd();
const SOURCE_ROOT = path.join(REPO_ROOT, "src");
const OFFICE_LINT_DIR = path.join(SOURCE_ROOT, "lib", "office-lint");
const PAGE_FILE = path.join(SOURCE_ROOT, "pages", "DocLintPage.tsx");

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}

function relative(file: string): string {
  return path.relative(REPO_ROOT, file).replace(/\\/g, "/");
}

function resolveImport(fromFile: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = path.join(SOURCE_ROOT, specifier.slice(2));
  else if (specifier.startsWith(".")) base = path.resolve(path.dirname(fromFile), specifier);
  else return null;
  base = base.replace(/[?#].*$/, "");
  const candidates = [
    base,
    base + ".ts",
    base + ".tsx",
    base + ".js",
    base + ".jsx",
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) ?? null;
}

function reachableFiles(startFile: string): string[] {
  const seen = new Set<string>();
  const queue = [startFile];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, "utf8");
    const pattern = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const resolved = resolveImport(file, match[1]);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return Array.from(seen);
}

const officeLintFiles = walk(OFFICE_LINT_DIR);

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
}

describe("AC-19 解析移入 Web Worker", () => {
  it("AC-19 office-lint 源码不再引用 DOMParser 或 XMLSerializer", () => {
    const offending = officeLintFiles.filter((file) => {
      const code = stripComments(fs.readFileSync(file, "utf8"));
      return /\bDOMParser\b|\bXMLSerializer\b/.test(code);
    });
    expect(offending.map(relative)).toEqual([]);
  });

  it("AC-19 存在不依赖 DOM 的 Worker 入口", () => {
    const workerFiles = officeLintFiles.filter((file) => /worker/i.test(path.basename(file)));
    expect(workerFiles.length, "src/lib/office-lint 下应存在文件名含 worker 的入口").toBeGreaterThan(0);

    const entries = workerFiles.filter((file) => {
      const code = stripComments(fs.readFileSync(file, "utf8"));
      const handlesMessages = /onmessage|addEventListener\s*\(\s*["']message["']/.test(code);
      return /postMessage/.test(code) && handlesMessages;
    });
    expect(entries.length, "Worker 入口应处理 message 并 postMessage 结果").toBeGreaterThan(0);

    for (const file of entries) {
      const code = stripComments(fs.readFileSync(file, "utf8"));
      expect(code, relative(file)).not.toMatch(/(?<![\w$.])document\s*\./);
      expect(code, relative(file)).not.toMatch(/(?<![\w$.])window\s*\./);
      expect(code, relative(file)).not.toMatch(/\bDOMParser\b|\bXMLSerializer\b/);
    }
  });

  it("AC-19 页面通过 office-lint 的 Worker 路径执行解析、检查与修复", () => {
    const files = reachableFiles(PAGE_FILE);
    const officeLintReachable = files.filter((file) => file.startsWith(OFFICE_LINT_DIR + path.sep));
    expect(officeLintReachable.length, "DocLintPage 应引用 office-lint 模块").toBeGreaterThan(0);
    const workerUsers = officeLintReachable.filter((file) => {
      const code = fs.readFileSync(file, "utf8");
      return /new\s+Worker\s*\(/.test(code) || /[?&]worker\b/.test(code);
    });
    expect(workerUsers.map(relative), "DocLintPage 的依赖图应包含为 office-lint 创建 Worker 的模块").not.toEqual([]);
  });

  it("AC-19 进度与取消语义保持：AbortError 且不产出报告", async () => {
    const bytes = await xlsxBytes();
    const ids = ["xlsx-uniform-zoom", "xlsx-default-sheet-name", "xlsx-gridlines"];
    const events: LintProgress[] = [];
    const controller = new AbortController();
    const error = await rejection(
      lintOfficeFile(bytes, "sample.xlsx", ids, {
        signal: controller.signal,
        onProgress: (progress) => {
          events.push(progress);
          if (progress.phase === "rules" && progress.completed === 1) controller.abort();
        },
      }),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
    expect(events[0]).toEqual({ phase: "parse", completed: 0, total: 1, label: "解析文件" });
    expect(events.some((event) => event.phase === "rules" && event.completed > 0)).toBe(true);
    expect(events.filter((event) => event.phase === "rules" && event.completed > 0)).toHaveLength(1);
  });
});

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
  emit(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent);
  }
}

describe("AC-19 Worker 客户端生命周期", () => {
  const ids = ["xlsx-uniform-zoom", "xlsx-default-sheet-name", "xlsx-gridlines"];
  const bytes = new Uint8Array([1, 2, 3, 4]);

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeWorker.instances = [];
  });

  it("AC-19 请求经 postMessage 发出，进度按顺序回调，result 完成后 resolve 并 terminate", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const events: LintProgress[] = [];
    const promise = lintOfficeFileInWorker(bytes, "sample.xlsx", ids, {
      onProgress: (progress) => events.push(progress),
    });

    expect(FakeWorker.instances).toHaveLength(1);
    const worker = FakeWorker.instances[0];
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.postMessage.mock.calls[0][0]).toMatchObject({
      fileName: "sample.xlsx",
      enabledRuleIds: ids,
    });

    const parse: LintProgress = { phase: "parse", completed: 0, total: 1, label: "解析文件" };
    const rules: LintProgress = { phase: "rules", completed: 1, total: 2, label: "第一条" };
    const result = {
      format: "xlsx",
      fileName: "sample.xlsx",
      issues: [],
      ruleCount: 2,
      fixableCount: 0,
      counts: { error: 0, warning: 0, info: 0 },
      durationMs: 1,
    };

    worker.emit({ kind: "progress", progress: parse });
    worker.emit({ kind: "progress", progress: rules });
    expect(events).toEqual([parse, rules]);
    expect(worker.terminate).not.toHaveBeenCalled();

    worker.emit({ kind: "result", result });
    await expect(promise).resolves.toBe(result);
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    worker.emit({ kind: "progress", progress: { ...parse, label: "迟到进度" } });
    expect(events).toHaveLength(2);
  });

  it("AC-19 Worker error 消息序列化 name 与 message 并拒绝，且 terminate", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const promise = lintOfficeFileInWorker(bytes, "sample.xlsx", ids);
    const worker = FakeWorker.instances[0];

    worker.emit({ kind: "error", name: "RangeError", message: "解析失败" });

    await expect(promise).rejects.toMatchObject({ name: "RangeError", message: "解析失败" });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("AC-19 Worker 线程错误时拒绝并 terminate", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const promise = lintOfficeFileInWorker(bytes, "sample.xlsx", ids);
    const worker = FakeWorker.instances[0];

    worker.onerror?.({ message: "后台线程失败" } as ErrorEvent);

    await expect(promise).rejects.toThrow("后台线程失败");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("AC-19 AbortSignal 触发时 terminate 并拒绝为 AbortError，预取消不创建 Worker", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const controller = new AbortController();
    const promise = lintOfficeFileInWorker(bytes, "sample.xlsx", ids, { signal: controller.signal });
    const worker = FakeWorker.instances[0];

    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      lintOfficeFileInWorker(bytes, "sample.xlsx", ids, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("AC-19 每个任务创建独立 Worker，连续请求结果互不覆盖", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const first = lintOfficeFileInWorker(new Uint8Array([1]), "first.xlsx", ids);
    const second = lintOfficeFileInWorker(new Uint8Array([2]), "second.xlsx", ids);

    expect(FakeWorker.instances).toHaveLength(2);
    const [firstWorker, secondWorker] = FakeWorker.instances;
    expect(firstWorker.postMessage.mock.calls[0][0]).toMatchObject({ fileName: "first.xlsx" });
    expect(secondWorker.postMessage.mock.calls[0][0]).toMatchObject({ fileName: "second.xlsx" });

    const firstResult = { fileName: "first.xlsx" };
    const secondResult = { fileName: "second.xlsx" };
    secondWorker.emit({ kind: "result", result: secondResult });
    firstWorker.emit({ kind: "result", result: firstResult });

    await expect(second).resolves.toBe(secondResult);
    await expect(first).resolves.toBe(firstResult);
    expect(firstWorker.terminate).toHaveBeenCalledTimes(1);
    expect(secondWorker.terminate).toHaveBeenCalledTimes(1);
  });

  it("AC-19 detect 与 fix 同样经 Worker 请求并返回各自结果", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const detect = detectOfficeFormatInWorker(bytes, "sample.xlsx");
    const detectWorker = FakeWorker.instances[0];
    detectWorker.emit({ kind: "result", result: "xlsx" });
    await expect(detect).resolves.toBe("xlsx");

    const fixed = { bytes: new Uint8Array([9]), changes: [] };
    const fix = fixOfficeFileInWorker(bytes, "sample.xlsx", ids);
    const fixWorker = FakeWorker.instances[1];
    fixWorker.emit({ kind: "result", result: fixed });
    await expect(fix).resolves.toBe(fixed);

    expect(detectWorker.postMessage.mock.calls[0][0]).toMatchObject({ fileName: "sample.xlsx" });
    expect(fixWorker.postMessage.mock.calls[0][0]).toMatchObject({
      fileName: "sample.xlsx",
      enabledRuleIds: ids,
    });
  });
});

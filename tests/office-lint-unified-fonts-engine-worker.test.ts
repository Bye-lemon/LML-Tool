import { afterEach, describe, expect, it, vi } from "vitest";
import { DocxDocument } from "@/lib/office-lint/docx";
import { RULE_BY_ID, fixOfficeFile, lintOfficeFile, type RunOptions } from "@/lib/office-lint/engine";
import { fixOfficeFileInWorker, lintOfficeFileInWorker, type OfficeLintRunOptions } from "@/lib/office-lint/client";
import type { OfficeLintRequest, OfficeLintResponse } from "@/lib/office-lint/worker-protocol";
import { DEFAULT_UNIFIED_FONTS, type UnifiedFonts } from "@/lib/office-lint/unified-fonts";
import {
  CHINESE_SAMPLE_TEXT,
  CJK_CUSTOM_FONT,
  ENGLISH_SAMPLE_TEXT,
  LATIN_CUSTOM_FONT,
  fontRun,
  packedFontDocx,
  runsParagraph,
} from "./unified-fonts-fixtures";

const DEFAULT_LATIN = "Arial";
const DEFAULT_CJK = "阿里巴巴普惠体";
const CUSTOM_FONTS = { latin: LATIN_CUSTOM_FONT, cjk: CJK_CUSTOM_FONT };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expectTarget(message: string, font: string): void {
  expect(message).toMatch(new RegExp("应为[：:\\s]*" + escapeRegExp(font)));
}

interface FakeWorkerInstance {
  onmessage: ((event: MessageEvent<OfficeLintResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  readonly posted: OfficeLintRequest[];
  terminated: number;
  postMessage(request: OfficeLintRequest): void;
  terminate(): void;
  emit(message: OfficeLintResponse): void;
}

const fakeWorkers: FakeWorkerInstance[] = [];

class FakeWorker implements FakeWorkerInstance {
  static instances: FakeWorkerInstance[] = fakeWorkers;
  onmessage: ((event: MessageEvent<OfficeLintResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: OfficeLintRequest[] = [];
  terminated = 0;

  constructor(
    readonly url: string | URL,
    readonly options?: WorkerOptions,
  ) {
    fakeWorkers.push(this);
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

function stubFakeWorker(): void {
  vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
}

function sampleDocx(): Promise<Uint8Array> {
  return packedFontDocx(
    runsParagraph(
      fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Times New Roman", hAnsi: "Times New Roman" }),
      fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "SimSun" }),
    ),
  );
}

function writtenFontOptions(fonts: Partial<UnifiedFonts>): RunOptions {
  return { fonts };
}

function clientOptions(fonts: Partial<UnifiedFonts>): OfficeLintRunOptions {
  return { fonts };
}

interface FakeWorkerSelf {
  onmessage?: (event: MessageEvent<OfficeLintRequest>) => void;
  postMessage: (message: OfficeLintResponse) => void;
}

function runWorkerEntry(request: OfficeLintRequest): Promise<OfficeLintResponse[]> {
  return new Promise((resolve, reject) => {
    const messages: OfficeLintResponse[] = [];
    const timer = setTimeout(() => reject(new Error("Worker 入口在 10 秒内没有返回结果")), 10000);
    const fakeSelf: FakeWorkerSelf = {
      postMessage: (message) => {
        messages.push(message);
        if (message.kind === "result" || message.kind === "error") {
          clearTimeout(timer);
          resolve(messages);
        }
      },
    };
    vi.stubGlobal("self", fakeSelf);
    vi.resetModules();
    import("@/lib/office-lint/office-lint.worker")
      .then(() => {
        const handler = fakeSelf.onmessage;
        if (typeof handler !== "function") {
          clearTimeout(timer);
          reject(new Error("Worker 入口没有注册 onmessage"));
          return;
        }
        handler({ data: request } as MessageEvent<OfficeLintRequest>);
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
  });
}

function resultOf(messages: OfficeLintResponse[]): Extract<OfficeLintResponse, { kind: "result" }>["result"] {
  const message = messages.find((candidate) => candidate.kind === "result");
  if (!message || message.kind !== "result") {
    const failure = messages.find((candidate) => candidate.kind === "error");
    throw new Error("Worker 没有返回结果：" + (failure && failure.kind === "error" ? failure.message : "unknown"));
  }
  return message.result;
}

afterEach(() => {
  fakeWorkers.length = 0;
  vi.unstubAllGlobals();
});

describe("AC-05 引擎统一字体配置", () => {
  it("AC-05 引擎带 fonts 生效，部分字段、空串与未传时回退默认，旧版字段忽略", async () => {
    const source = await sampleDocx();
    const ids = ["docx-font-family"];

    const baseline = await lintOfficeFile(source, "fonts.docx", ids);
    expect(baseline.issues).toHaveLength(1);
    expectTarget(baseline.issues[0].message, DEFAULT_LATIN);
    expectTarget(baseline.issues[0].message, DEFAULT_CJK);

    const custom = await lintOfficeFile(source, "fonts.docx", ids, writtenFontOptions(CUSTOM_FONTS));
    expect(custom.issues).toHaveLength(1);
    expectTarget(custom.issues[0].message, LATIN_CUSTOM_FONT);
    expectTarget(custom.issues[0].message, CJK_CUSTOM_FONT);
    expect(custom.issues[0].message).not.toContain(DEFAULT_LATIN);
    expect(custom.issues[0].message).not.toContain(DEFAULT_CJK);

    const partial = await lintOfficeFile(source, "fonts.docx", ids, writtenFontOptions({ cjk: "Noto Sans SC" }));
    expect(partial.issues).toHaveLength(1);
    expectTarget(partial.issues[0].message, DEFAULT_LATIN);
    expectTarget(partial.issues[0].message, "Noto Sans SC");

    const blank = await lintOfficeFile(source, "fonts.docx", ids, writtenFontOptions({ latin: "   ", cjk: "" }));
    expect(blank.issues).toEqual(baseline.issues);

    const explicitDefault = await lintOfficeFile(source, "fonts.docx", ids, writtenFontOptions(DEFAULT_UNIFIED_FONTS));
    expect(explicitDefault.issues).toEqual(baseline.issues);

    const legacy = { chinese: "思源黑体", japanese: "Meiryo" } as unknown as Partial<UnifiedFonts>;
    const legacyResult = await lintOfficeFile(source, "fonts.docx", ids, writtenFontOptions(legacy));
    expect(legacyResult.issues).toEqual(baseline.issues);
  });

  it("AC-05 fixOfficeFile 按配置修复，重检清零；旧版字段回退默认目标", async () => {
    const source = await sampleDocx();
    const options = writtenFontOptions(CUSTOM_FONTS);

    const fixed = await fixOfficeFile(source, "fonts.docx", ["docx-font-family"], options);
    expect(fixed.changes).toHaveLength(1);
    expect(fixed.changes[0].message).toContain(LATIN_CUSTOM_FONT);
    expect(fixed.changes[0].message).toContain(CJK_CUSTOM_FONT);

    const fixedDoc = await DocxDocument.open(fixed.bytes);
    const runs = (await fixedDoc.paragraphs()).flatMap((paragraph) => paragraph.runs);
    expect(runs[0].fonts).toEqual({
      ascii: LATIN_CUSTOM_FONT,
      hAnsi: LATIN_CUSTOM_FONT,
      eastAsia: null,
    });
    expect(runs[1].fonts).toEqual({ ascii: null, hAnsi: null, eastAsia: CJK_CUSTOM_FONT });

    const after = await lintOfficeFile(fixed.bytes, "fonts.docx", ["docx-font-family"], options);
    expect(after.issues).toEqual([]);

    const legacy = { chinese: "思源黑体", japanese: "Meiryo" } as unknown as Partial<UnifiedFonts>;
    const legacyFixed = await fixOfficeFile(source, "fonts.docx", ["docx-font-family"], writtenFontOptions(legacy));
    expect(changesText(legacyFixed.changes)).toContain(DEFAULT_LATIN);
    expect(changesText(legacyFixed.changes)).toContain(DEFAULT_CJK);
  });

  it("AC-05 引擎把规范化后的完整字体配置传给规则的 run 与 fix", async () => {
    const source = await sampleDocx();
    const runRule = RULE_BY_ID.get("docx-metadata");
    const fixRule = RULE_BY_ID.get("docx-fullwidth-alnum");
    expect(runRule).toBeDefined();
    expect(fixRule).toBeDefined();
    const originalRun = runRule?.run as ((doc: unknown, context?: unknown) => unknown) | undefined;
    const originalFix = fixRule?.fix as ((doc: unknown, context?: unknown) => unknown) | undefined;
    if (!runRule || !fixRule || !originalRun || !originalFix) throw new Error("缺少用于观测的规则");

    const seenRun: unknown[] = [];
    const seenFix: unknown[] = [];
    runRule.run = ((doc: unknown, context?: unknown) => {
      seenRun.push(context);
      return Reflect.apply(originalRun, runRule, [doc, context]);
    }) as unknown as typeof runRule.run;
    fixRule.fix = ((doc: unknown, context?: unknown) => {
      seenFix.push(context);
      return Reflect.apply(originalFix, fixRule, [doc, context]);
    }) as unknown as typeof fixRule.fix;

    try {
      await lintOfficeFile(source, "fonts.docx", ["docx-metadata"], writtenFontOptions({ cjk: "Noto Sans SC" }));
      await fixOfficeFile(source, "fonts.docx", ["docx-fullwidth-alnum"], writtenFontOptions({ latin: "Calibri" }));
    } finally {
      runRule.run = originalRun as unknown as typeof runRule.run;
      fixRule.fix = originalFix as unknown as NonNullable<typeof fixRule.fix>;
    }

    expect(seenRun).toEqual([{ fonts: { latin: DEFAULT_LATIN, cjk: "Noto Sans SC" } }]);
    expect(seenFix).toEqual([{ fonts: { latin: "Calibri", cjk: DEFAULT_CJK } }]);
  });
});

function changesText(changes: Array<{ message: string }>): string {
  return changes.map((change) => change.message).join("\n");
}

describe("AC-05 Worker 协议与客户端透传", () => {
  it("AC-05 client 把 fonts 透传给 Worker 的 lint/fix 请求", async () => {
    stubFakeWorker();
    const bytes = await sampleDocx();
    const fonts = CUSTOM_FONTS;

    const lintPending = lintOfficeFileInWorker(bytes, "fonts.docx", ["docx-font-family"], clientOptions(fonts));
    const lintWorker = fakeWorkers[0];
    expect(lintWorker).toBeDefined();
    expect(lintWorker.posted[0]).toMatchObject({ kind: "lint", fonts });
    lintWorker.emit({
      kind: "result",
      result: {
        format: "docx",
        fileName: "fonts.docx",
        issues: [],
        ruleCount: 1,
        fixableCount: 0,
        counts: { error: 0, warning: 0, info: 0 },
        durationMs: 1,
      },
    });
    await lintPending;
    expect(lintWorker.terminated).toBe(1);

    const fixPending = fixOfficeFileInWorker(bytes, "fonts.docx", ["docx-font-family"], clientOptions(fonts));
    const fixWorker = fakeWorkers[1];
    expect(fixWorker).toBeDefined();
    expect(fixWorker.posted[0]).toMatchObject({ kind: "fix", fonts });
    fixWorker.emit({ kind: "result", result: { bytes: new Uint8Array([1]), changes: [] } });
    await fixPending;
    expect(fixWorker.terminated).toBe(1);
  });

  it("AC-05 无 Worker 时 client 回退主线程并把 fonts 传给引擎", async () => {
    vi.stubGlobal("Worker", undefined);
    const bytes = await sampleDocx();

    const report = await lintOfficeFileInWorker(bytes, "fonts.docx", ["docx-font-family"], clientOptions(CUSTOM_FONTS));
    expect(report.issues).toHaveLength(1);
    expectTarget(report.issues[0].message, LATIN_CUSTOM_FONT);
    expectTarget(report.issues[0].message, CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFileInWorker(bytes, "fonts.docx", ["docx-font-family"], clientOptions(CUSTOM_FONTS));
    expect(fixed.changes).toHaveLength(1);
    expect(changesText(fixed.changes)).toContain(LATIN_CUSTOM_FONT);
    const fixedDoc = await DocxDocument.open(fixed.bytes);
    const runs = (await fixedDoc.paragraphs()).flatMap((paragraph) => paragraph.runs);
    expect(runs[0].fonts.ascii).toBe(LATIN_CUSTOM_FONT);
    expect(runs[1].fonts.eastAsia).toBe(CJK_CUSTOM_FONT);
  });

  it("AC-05 Worker 入口按请求 fonts 检查与修复，结果与主线程引擎一致；未传时使用默认值，旧版字段忽略", async () => {
    const source = await sampleDocx();
    const fonts = CUSTOM_FONTS;

    const workerLintRequest: OfficeLintRequest = {
      kind: "lint",
      bytes: source,
      fileName: "fonts.docx",
      enabledRuleIds: ["docx-font-family"],
      fonts,
    };
    const workerLintMessages = await runWorkerEntry(workerLintRequest);
    expect(workerLintMessages.some((message) => message.kind === "progress")).toBe(true);
    const workerReport = resultOf(workerLintMessages) as Awaited<ReturnType<typeof lintOfficeFile>>;
    const engineReport = await lintOfficeFile(source, "fonts.docx", ["docx-font-family"], writtenFontOptions(fonts));
    expect(workerReport.issues).toEqual(engineReport.issues);
    expectTarget(workerReport.issues[0].message, LATIN_CUSTOM_FONT);
    expectTarget(workerReport.issues[0].message, CJK_CUSTOM_FONT);

    const workerFixRequest: OfficeLintRequest = {
      kind: "fix",
      bytes: source,
      fileName: "fonts.docx",
      enabledRuleIds: ["docx-font-family"],
      fonts,
    };
    const workerFixMessages = await runWorkerEntry(workerFixRequest);
    const workerFixed = resultOf(workerFixMessages) as Awaited<ReturnType<typeof fixOfficeFile>>;
    const engineFixed = await fixOfficeFile(source, "fonts.docx", ["docx-font-family"], writtenFontOptions(fonts));
    expect(workerFixed.changes).toEqual(engineFixed.changes);
    const relint = await lintOfficeFile(
      workerFixed.bytes,
      "fonts.docx",
      ["docx-font-family"],
      writtenFontOptions(fonts),
    );
    expect(relint.issues).toEqual([]);

    const defaultMessages = await runWorkerEntry({
      kind: "lint",
      bytes: source,
      fileName: "fonts.docx",
      enabledRuleIds: ["docx-font-family"],
    });
    const defaultReport = resultOf(defaultMessages) as Awaited<ReturnType<typeof lintOfficeFile>>;
    expectTarget(defaultReport.issues[0].message, DEFAULT_LATIN);
    expectTarget(defaultReport.issues[0].message, DEFAULT_CJK);

    const legacy = { chinese: "思源黑体", japanese: "Meiryo" } as unknown as Partial<UnifiedFonts>;
    const legacyMessages = await runWorkerEntry({
      kind: "lint",
      bytes: source,
      fileName: "fonts.docx",
      enabledRuleIds: ["docx-font-family"],
      fonts: legacy,
    });
    const legacyReport = resultOf(legacyMessages) as Awaited<ReturnType<typeof lintOfficeFile>>;
    expect(legacyReport.issues).toEqual(defaultReport.issues);
  });
});

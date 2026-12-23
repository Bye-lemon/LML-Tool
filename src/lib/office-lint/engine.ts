import type { FixResult, FileFormat, LintIssue, LintReport, RuleDefinition, RuleRunContext, Severity } from "./types";
import { normalizeUnifiedFonts, type UnifiedFonts } from "./unified-fonts";
import { DocxDocument } from "./docx";
import { XlsxDocument } from "./excel";
import { PdfDocument } from "./pdf";
import { PptxDocument } from "./pptx";
import { DOCX_RULES } from "./rules/docx";
import { XLSX_RULES } from "./rules/excel";
import { PDF_RULES } from "./rules/pdf";
import { PPTX_RULES } from "./rules/pptx";
import { summarizeDocumentStyles } from "./style-summary";
import { parseXml } from "./xml";
import { ZipArchive } from "./zip";

export type AnyRule = RuleDefinition<unknown>;

export const RULE_CATALOG: AnyRule[] = [...XLSX_RULES, ...PPTX_RULES, ...DOCX_RULES, ...PDF_RULES] as AnyRule[];

export const RULE_BY_ID = new Map(RULE_CATALOG.map((rule) => [rule.id, rule]));

/** Progress reported while a lint/fix run yields between documents and rules. */
export interface LintProgress {
  phase: "parse" | "rules" | "fix" | "save";
  completed: number;
  total: number;
  label?: string;
}

export interface RunOptions {
  /** Cancels the run between parsing, rules and saving; the promise rejects with an "AbortError". */
  signal?: AbortSignal;
  /** Called synchronously as each step finishes; keep it cheap and non-blocking. */
  onProgress?: (progress: LintProgress) => void;
  /** Unified Latin/CJK target fonts; missing or blank fields fall back to defaults. */
  fonts?: Partial<UnifiedFonts>;
}

const XLSX_EXTENSIONS = new Set(["xlsx", "xlsm", "xltx", "xltm"]);
const PPTX_EXTENSIONS = new Set(["pptx", "pptm", "potx", "potm", "ppsx", "ppsm"]);
const DOCX_EXTENSIONS = new Set(["docx", "docm", "dotx", "dotm"]);

const ABORT_MESSAGE = "文档处理已取消。";

function createAbortError(): Error {
  // A plain Error keeps "error instanceof Error" true in every runtime (the page checks that
  // alongside name === "AbortError"), unlike DOMException in some non-browser environments.
  const error = new Error(ABORT_MESSAGE);
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw createAbortError();
}

/**
 * Yields to the event loop so the UI can repaint and cancellation can be observed.
 * The scheduler.yield() API is used when available; otherwise a macrotask works everywhere.
 */
function yieldToMainThread(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.yield === "function") return scheduler.yield();
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function reportProgress(options: RunOptions | undefined, progress: LintProgress): void {
  options?.onProgress?.(progress);
}

export function formatFromName(fileName: string): FileFormat | null {
  const extension = fileName.toLowerCase().split(".").pop() ?? "";
  if (XLSX_EXTENSIONS.has(extension)) return "xlsx";
  if (PPTX_EXTENSIONS.has(extension)) return "pptx";
  if (DOCX_EXTENSIONS.has(extension)) return "docx";
  if (extension === "pdf") return "pdf";
  return null;
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

export async function detectFormat(bytes: Uint8Array, fileName = ""): Promise<FileFormat | null> {
  const byName = formatFromName(fileName);
  if (byName) return byName;
  if (isPdfBytes(bytes)) return "pdf";
  const zip = await ZipArchive.read(bytes);
  if (zip.has("xl/workbook.xml")) return "xlsx";
  if (zip.has("ppt/presentation.xml")) return "pptx";
  if (zip.has("word/document.xml")) return "docx";
  return null;
}

export function rulesForFormat(format: FileFormat): AnyRule[] {
  if (format === "xlsx") return XLSX_RULES as AnyRule[];
  if (format === "pptx") return PPTX_RULES as AnyRule[];
  if (format === "docx") return DOCX_RULES as AnyRule[];
  return PDF_RULES as AnyRule[];
}

export function defaultRuleIds(format: FileFormat): string[] {
  return rulesForFormat(format)
    .filter((rule) => rule.defaultOn)
    .map((rule) => rule.id);
}

export async function openOfficeDocument(
  bytes: Uint8Array,
  format: FileFormat,
): Promise<XlsxDocument | PptxDocument | DocxDocument | PdfDocument> {
  if (format === "xlsx") return XlsxDocument.open(bytes);
  if (format === "pptx") return PptxDocument.open(bytes);
  if (format === "docx") return DocxDocument.open(bytes);
  return PdfDocument.open(bytes);
}

async function openForRun(
  bytes: Uint8Array,
  fileName: string,
  options: RunOptions | undefined,
): Promise<{ format: FileFormat; doc: Awaited<ReturnType<typeof openOfficeDocument>> }> {
  reportProgress(options, { phase: "parse", completed: 0, total: 1, label: "解析文件" });
  throwIfAborted(options?.signal);
  const format = await detectFormat(bytes, fileName);
  if (!format) throw new Error("仅支持 .xlsx / .pptx / .docx / .pdf 格式的文件。");
  const doc = await openOfficeDocument(bytes, format);
  throwIfAborted(options?.signal);
  reportProgress(options, { phase: "parse", completed: 1, total: 1, label: "解析文件" });
  return { format, doc };
}

export async function lintOfficeFile(
  bytes: Uint8Array,
  fileName: string,
  enabledRuleIds: Iterable<string>,
  options?: RunOptions,
): Promise<LintReport> {
  const started = performance.now();
  const selected = new Set(enabledRuleIds);
  const { format, doc } = await openForRun(bytes, fileName, options);
  const rules = rulesForFormat(format).filter((rule) => selected.has(rule.id));
  const context: RuleRunContext = { fonts: normalizeUnifiedFonts(options?.fonts) };
  const issues: LintIssue[] = [];
  reportProgress(options, { phase: "rules", completed: 0, total: rules.length });
  for (let index = 0; index < rules.length; index += 1) {
    await yieldToMainThread();
    throwIfAborted(options?.signal);
    const rule = rules[index];
    try {
      const findings = await rule.run(doc, context);
      for (const finding of findings) {
        const { sheet, cell, slide, shape, part, ...rest } = finding;
        const location = sheet || cell || slide || shape || part ? { sheet, cell, slide, shape, part } : undefined;
        issues.push({ ruleId: rule.id, ...rest, location });
      }
    } catch (error) {
      issues.push({
        ruleId: rule.id,
        severity: "warning",
        message: "规则执行失败：" + (error instanceof Error ? error.message : String(error)),
      });
    }
    reportProgress(options, { phase: "rules", completed: index + 1, total: rules.length, label: rule.label });
  }
  throwIfAborted(options?.signal);
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  const fixableCount = issues.filter((issue) => RULE_BY_ID.get(issue.ruleId)?.fixable).length;
  const styleSummary = format === "pdf" ? undefined : await summarizeDocumentStyles(doc);
  throwIfAborted(options?.signal);
  return {
    format,
    fileName,
    issues,
    ruleCount: rules.length,
    fixableCount,
    counts,
    durationMs: performance.now() - started,
    ...(styleSummary ? { styleSummary } : {}),
  };
}

export async function fixOfficeFile(
  bytes: Uint8Array,
  fileName: string,
  enabledRuleIds: Iterable<string>,
  options?: RunOptions,
): Promise<FixResult> {
  const selected = new Set(enabledRuleIds);
  const { format, doc } = await openForRun(bytes, fileName, options);
  const rules = rulesForFormat(format).filter(
    (rule) => selected.has(rule.id) && rule.fixable && typeof rule.fix === "function",
  );
  const context: RuleRunContext = { fonts: normalizeUnifiedFonts(options?.fonts) };
  const changes = [];
  reportProgress(options, { phase: "fix", completed: 0, total: rules.length });
  for (let index = 0; index < rules.length; index += 1) {
    await yieldToMainThread();
    throwIfAborted(options?.signal);
    const rule = rules[index];
    if (!rule.fix) continue;
    try {
      const applied = await rule.fix(doc, context);
      for (const change of applied) changes.push({ ruleId: rule.id, ...change });
    } catch (error) {
      changes.push({
        ruleId: rule.id,
        message: "修复失败：" + (error instanceof Error ? error.message : String(error)),
      });
    }
    reportProgress(options, { phase: "fix", completed: index + 1, total: rules.length, label: rule.label });
  }
  // Never persist a partially fixed document: the abort check must run before save().
  throwIfAborted(options?.signal);
  reportProgress(options, { phase: "save", completed: 0, total: 1, label: "保存文件" });
  const savedBytes = await doc.save();
  throwIfAborted(options?.signal);
  await validateSavedPackage(savedBytes, format);
  throwIfAborted(options?.signal);
  reportProgress(options, { phase: "save", completed: 1, total: 1, label: "保存文件" });
  return { bytes: savedBytes, changes };
}

/** Reject a damaged export instead of handing the user a file Excel/Office must repair. */
async function validateSavedPackage(bytes: Uint8Array, format: FileFormat): Promise<void> {
  if (format === "pdf") return;
  const zip = await ZipArchive.read(bytes);
  if (!zip.has("[Content_Types].xml")) {
    throw new Error("修复结果缺少 [Content_Types].xml，已阻止导出。");
  }
  for (const name of zip.names()) {
    if (!/\.(?:xml|rels)$/i.test(name)) continue;
    try {
      parseXml(await zip.text(name));
    } catch (error) {
      throw new Error(
        "修复结果中的 " +
          name +
          " 无法解析，已阻止导出以免文件损坏：" +
          (error instanceof Error ? error.message : String(error)),
        { cause: error },
      );
    }
  }
}

export function suggestedFixName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return fileName + "-fixed";
  return fileName.slice(0, dot) + "-fixed" + fileName.slice(dot);
}

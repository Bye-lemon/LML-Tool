import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";
import type { PdfDocument } from "../pdf";
import type { RuleDefinition, RuleFinding } from "../types";
import { compactList } from "./common";

const LONG_DOCUMENT_PAGES = 10;
const SIZE_TOLERANCE_POINTS = 1;
const MAX_REPORTED_PAGES = 12;
const IMAGE_TOTAL_LIMIT = 16 * 1024 * 1024;
const IMAGE_SINGLE_LIMIT = 5 * 1024 * 1024;
const MAX_FORM_DEPTH = 8;

const BYTES_PER_MEGABYTE = 1024 * 1024;

const DETAIL_MAX_LINES = 8;
const DETAIL_MAX_CHARS = 600;

/**
 * Multiline finding detail with concrete values: at most 8 lines / 600 characters.
 * Rows beyond either limit collapse into a final "等 N 项" line.
 */
function detailOf(rows: string[], total = rows.length): string | undefined {
  if (rows.length === 0 || total <= 0) return undefined;
  const shown: string[] = [];
  let used = 0;
  for (const row of rows) {
    if (shown.length >= DETAIL_MAX_LINES) break;
    const next = used + (shown.length > 0 ? 1 : 0) + row.length;
    if (next > DETAIL_MAX_CHARS) break;
    shown.push(row);
    used = next;
  }
  if (total > shown.length) {
    // Reserve the last line for the truncation marker so detail never exceeds 8 lines.
    const reserve = ("等 " + total + " 项").length + 1;
    while (shown.length >= DETAIL_MAX_LINES) {
      used -= (shown.pop() as string).length + (shown.length > 0 ? 1 : 0);
    }
    while (shown.length > 0 && used + reserve > DETAIL_MAX_CHARS) {
      used -= (shown.pop() as string).length + (shown.length > 0 ? 1 : 0);
    }
    shown.push("等 " + (total - shown.length) + " 项");
  }
  return shown.length === 0 ? undefined : shown.join("\n");
}

const CATALOG_NAMES_KEY = "Names";
const NAMES_ARRAY_KEY = "Names";
const EMBEDDED_FILES_KEY = "EmbeddedFiles";
const JAVASCRIPT_KEY = "JavaScript";
const ASSOCIATED_FILES_KEY = "AF";
const OPEN_ACTION_KEY = "OpenAction";
const ADDITIONAL_ACTIONS_KEY = "AA";
const ACTION_TYPE_KEY = "S";
const ACRO_FORM_KEY = "AcroForm";
const SIG_FLAGS_KEY = "SigFlags";
const FIELDS_KEY = "Fields";
const KIDS_KEY = "Kids";
const FIELD_TYPE_KEY = "FT";
const SIGNATURE_FIELD_TYPE = "Sig";
const PERMS_KEY = "Perms";
const DOC_MDP_KEY = "DocMDP";
const MAX_NAME_TREE_DEPTH = 8;
const MAX_ACTION_DEPTH = 6;

/** A4 and US Letter in points; printing pipelines expect one of them. */
const A4_PAGE = { width: 595, height: 842 };
const LETTER_PAGE = { width: 612, height: 792 };
const STANDARD_PAGE_TOLERANCE = 3;

/** Content-stream operators that actually paint pixels or glyphs. */
const DISPLAY_OPERATORS = new Set([
  "Tj",
  "TJ",
  "'",
  '"',
  "S",
  "s",
  "f",
  "F",
  "f*",
  "B",
  "B*",
  "b",
  "b*",
  "Do",
  "sh",
  "BI",
]);

/** PDF whitespace bytes (PDF 1.7 §7.2.2). */
const PDF_WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
/** PDF delimiter bytes (PDF 1.7 §7.2.2). */
const PDF_DELIMITERS = new Set([0x25, 0x28, 0x29, 0x2f, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d]);

/** Standard 14 fonts never contain an embedded font program, so readers substitute them. */
const STANDARD_14_FONTS = new Set([
  "Helvetica",
  "Helvetica-Bold",
  "Helvetica-Oblique",
  "Helvetica-BoldOblique",
  "Courier",
  "Courier-Bold",
  "Courier-Oblique",
  "Courier-BoldOblique",
  "Times-Roman",
  "Times-Bold",
  "Times-Italic",
  "Times-BoldItalic",
  "Symbol",
  "ZapfDingbats",
]);

const FONT_FILE_KEYS = ["FontFile", "FontFile2", "FontFile3"];

/** Annotation subtypes that represent reviewer comments rather than links or form widgets. */
const COMMENT_ANNOTATION_SUBTYPES = new Set([
  "Text",
  "FreeText",
  "Highlight",
  "Underline",
  "StrikeOut",
  "Squiggly",
  "Ink",
  "Square",
  "Circle",
  "Line",
  "Polygon",
  "PolyLine",
  "Stamp",
  "Caret",
  "FileAttachment",
  "Sound",
  "Popup",
  "Redact",
]);

function resolveObject(context: PDFContext, value: PDFObject | undefined): PDFObject | undefined {
  if (!value) return undefined;
  return context.lookup(value);
}

function asDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFDict ? resolved : undefined;
}

function asArray(context: PDFContext, value: PDFObject | undefined): PDFArray | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFArray ? resolved : undefined;
}

function asStream(context: PDFContext, value: PDFObject | undefined): PDFStream | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFStream ? resolved : undefined;
}

function asName(context: PDFContext, value: PDFObject | undefined): string | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFName ? resolved.decodeText() : undefined;
}

function dictionaryEntries(context: PDFContext, dict: PDFDict | undefined): PDFDict[] {
  if (!dict) return [];
  const entries: PDFDict[] = [];
  for (const [, value] of dict.entries()) {
    const entry = asDict(context, value);
    if (entry) entries.push(entry);
  }
  return entries;
}

function baseFontName(context: PDFContext, font: PDFDict): string {
  const raw = asName(context, font.get(PDFName.of("BaseFont"))) ?? "";
  const subsetSeparator = raw.indexOf("+");
  const name = subsetSeparator === 6 ? raw.slice(subsetSeparator + 1) : raw;
  return name || "未命名字体";
}

function hasEmbeddedProgram(context: PDFContext, font: PDFDict): boolean {
  const descriptor = asDict(context, font.get(PDFName.of("FontDescriptor")));
  if (!descriptor) return false;
  return FONT_FILE_KEYS.some((key) => resolveObject(context, descriptor.get(PDFName.of(key))) !== undefined);
}

function fontIsEmbedded(context: PDFContext, font: PDFDict, depth = 0): boolean {
  if (depth > 3) return true;
  const subtype = asName(context, font.get(PDFName.of("Subtype")));
  // Type3 glyphs live in the CharProcs streams of the font itself, so they need no font file.
  if (subtype === "Type3") return true;
  if (subtype === "Type0") {
    const descendants = asArray(context, font.get(PDFName.of("DescendantFonts")));
    if (!descendants) return false;
    for (let index = 0; index < descendants.size(); index += 1) {
      const descendant = asDict(context, descendants.get(index));
      if (descendant && fontIsEmbedded(context, descendant, depth + 1)) return true;
    }
    return false;
  }
  return hasEmbeddedProgram(context, font);
}

interface FontPageFinding {
  page: number;
  standardFonts: string[];
  missingFonts: string[];
}

function fontFindings(doc: PdfDocument): RuleFinding[] {
  const pages: FontPageFinding[] = [];
  const context = doc.context;
  for (let index = 0; index < doc.pageCount && pages.length < MAX_REPORTED_PAGES; index += 1) {
    const resources = doc.pageResources(index);
    if (!resources) continue;
    const fonts = dictionaryEntries(context, asDict(context, resources.get(PDFName.of("Font"))));
    if (fonts.length === 0) continue;
    const standardFonts = new Set<string>();
    const missingFonts = new Set<string>();
    for (const font of fonts) {
      if (fontIsEmbedded(context, font)) continue;
      const name = baseFontName(context, font);
      if (STANDARD_14_FONTS.has(name)) standardFonts.add(name);
      else missingFonts.add(name);
    }
    if (standardFonts.size === 0 && missingFonts.size === 0) continue;
    pages.push({
      page: index + 1,
      standardFonts: Array.from(standardFonts),
      missingFonts: Array.from(missingFonts),
    });
  }
  return pages.map((entry) => {
    const details: string[] = [];
    if (entry.standardFonts.length > 0) {
      details.push("标准 14 字体 " + compactList(entry.standardFonts) + " 未嵌入");
    }
    if (entry.missingFonts.length > 0) {
      details.push("字体 " + compactList(entry.missingFonts) + " 未嵌入文件");
    }
    const detailRows: string[] = [];
    if (entry.standardFonts.length > 0) {
      detailRows.push("第 " + entry.page + " 页 标准 14 字体：" + entry.standardFonts.join("、"));
    }
    if (entry.missingFonts.length > 0) {
      detailRows.push("第 " + entry.page + " 页 未嵌入字体：" + entry.missingFonts.join("、"));
    }
    return {
      severity: "warning" as const,
      message: `第 ${entry.page} 页的 ${details.join("；")}，在缺少对应字体的设备上打开或打印时可能出现替换字体或缺字。`,
      part: `page:${entry.page}`,
      detail: detailOf(detailRows, detailRows.length),
    };
  });
}

function annotationFindings(doc: PdfDocument): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const context = doc.context;
  for (let index = 0; index < doc.pageCount && findings.length < MAX_REPORTED_PAGES; index += 1) {
    const page = doc.pages[index];
    let annotations: PDFArray | undefined;
    try {
      annotations = page.node.Annots();
    } catch {
      continue;
    }
    if (!annotations) continue;
    let count = 0;
    const kinds = new Set<string>();
    for (let entry = 0; entry < annotations.size(); entry += 1) {
      const annotation = asDict(context, annotations.get(entry));
      if (!annotation) continue;
      const subtype = asName(context, annotation.get(PDFName.of("Subtype")));
      if (!subtype || !COMMENT_ANNOTATION_SUBTYPES.has(subtype)) continue;
      count += 1;
      kinds.add(subtype);
    }
    if (count === 0) continue;
    findings.push({
      severity: "warning",
      message: `第 ${index + 1} 页包含 ${count} 处批注/标记（${compactList(Array.from(kinds))}），对外发送前建议确认是否需要保留。`,
      part: `page:${index + 1}`,
    });
  }
  return findings;
}

function formatPoints(size: { width: number; height: number }): string {
  const round = (value: number) => Math.round(value * 10) / 10;
  return `${round(size.width)}×${round(size.height)}pt`;
}

function pageSizeFindings(doc: PdfDocument): RuleFinding[] {
  if (doc.pageCount < 2) return [];
  let reference: { width: number; height: number };
  try {
    reference = doc.pages[0].getSize();
  } catch {
    return [];
  }
  const mismatched: string[] = [];
  for (let index = 1; index < doc.pageCount; index += 1) {
    let size: { width: number; height: number };
    try {
      size = doc.pages[index].getSize();
    } catch {
      continue;
    }
    const widthDiffers = Math.abs(size.width - reference.width) > SIZE_TOLERANCE_POINTS;
    const heightDiffers = Math.abs(size.height - reference.height) > SIZE_TOLERANCE_POINTS;
    if (!widthDiffers && !heightDiffers) continue;
    mismatched.push(`第 ${index + 1} 页 ${formatPoints(size)}`);
  }
  if (mismatched.length === 0) return [];
  return [
    {
      severity: "warning",
      message:
        `页面尺寸不一致：第 1 页为 ${formatPoints(reference)}，` +
        `${compactList(mismatched)}。打印、装订或合并时可能出现页面缩放与留白。`,
      part: "catalog",
    },
  ];
}

interface ImageUsage {
  total: number;
  largest: number;
  count: number;
}

function collectImages(
  context: PDFContext,
  resources: PDFDict,
  seen: Set<PDFStream>,
  usage: ImageUsage,
  depth: number,
): void {
  if (depth > MAX_FORM_DEPTH) return;
  const xobjects = asDict(context, resources.get(PDFName.of("XObject")));
  if (!xobjects) return;
  for (const [, value] of xobjects.entries()) {
    const stream = asStream(context, value);
    // The same image or Form may be referenced from several pages; count it once.
    if (!stream || seen.has(stream)) continue;
    seen.add(stream);
    const subtype = asName(context, stream.dict.get(PDFName.of("Subtype")));
    if (subtype === "Image") {
      const size = stream.getContentsSize();
      usage.total += size;
      usage.count += 1;
      usage.largest = Math.max(usage.largest, size);
      continue;
    }
    if (subtype !== "Form") continue;
    const nested = asDict(context, stream.dict.get(PDFName.of("Resources")));
    if (nested) collectImages(context, nested, seen, usage, depth + 1);
  }
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`;
}

function imageWeightFindings(doc: PdfDocument): RuleFinding[] {
  const context = doc.context;
  const seen = new Set<PDFStream>();
  const usage: ImageUsage = { total: 0, largest: 0, count: 0 };
  for (let index = 0; index < doc.pageCount; index += 1) {
    const resources = doc.pageResources(index);
    if (resources) collectImages(context, resources, seen, usage, 0);
  }
  if (usage.count === 0) return [];
  const singleTooLarge = usage.largest > IMAGE_SINGLE_LIMIT;
  const totalTooLarge = usage.total > IMAGE_TOTAL_LIMIT;
  if (!singleTooLarge && !totalTooLarge) return [];
  const reasons: string[] = [];
  if (singleTooLarge) reasons.push("单张超过 5 MB");
  if (totalTooLarge) reasons.push("合计超过 16 MB");
  return [
    {
      severity: "warning",
      message:
        `PDF 图片体积偏大：共 ${usage.count} 张，合计 ${formatMegabytes(usage.total)}，` +
        `最大单张 ${formatMegabytes(usage.largest)}（${reasons.join("，")}）。建议压缩图片后重新导出。`,
      part: "resources",
    },
  ];
}

function nameTreeEntryCount(context: PDFContext, value: PDFObject | undefined, depth = 0): number {
  if (depth > MAX_NAME_TREE_DEPTH) return 0;
  const tree = asDict(context, value);
  if (!tree) return 0;
  let count = 0;
  const names = asArray(context, tree.get(PDFName.of(NAMES_ARRAY_KEY)));
  if (names) count += Math.floor(names.size() / 2);
  const kids = asArray(context, tree.get(PDFName.of(KIDS_KEY)));
  if (kids) {
    for (let index = 0; index < kids.size(); index += 1) {
      count += nameTreeEntryCount(context, kids.get(index), depth + 1);
    }
  }
  return count;
}

function actionIsJavaScript(context: PDFContext, value: PDFObject | undefined, depth = 0): boolean {
  if (depth > MAX_ACTION_DEPTH) return false;
  const action = asDict(context, value);
  if (action) return asName(context, action.get(PDFName.of(ACTION_TYPE_KEY))) === JAVASCRIPT_KEY;
  const chain = asArray(context, value);
  if (!chain) return false;
  for (let index = 0; index < chain.size(); index += 1) {
    if (actionIsJavaScript(context, chain.get(index), depth + 1)) return true;
  }
  return false;
}

function signatureFieldCount(context: PDFContext, fields: PDFArray | undefined, depth = 0): number {
  if (!fields || depth > MAX_FORM_DEPTH) return 0;
  let count = 0;
  for (let index = 0; index < fields.size(); index += 1) {
    const field = asDict(context, fields.get(index));
    if (!field) continue;
    if (asName(context, field.get(PDFName.of(FIELD_TYPE_KEY))) === SIGNATURE_FIELD_TYPE) count += 1;
    const kids = asArray(context, field.get(PDFName.of(KIDS_KEY)));
    if (kids) count += signatureFieldCount(context, kids, depth + 1);
  }
  return count;
}

function matchesPageSize(
  size: { width: number; height: number },
  standard: { width: number; height: number },
): boolean {
  const near = (actual: number, expected: number) => Math.abs(actual - expected) <= STANDARD_PAGE_TOLERANCE;
  return (
    (near(size.width, standard.width) && near(size.height, standard.height)) ||
    (near(size.width, standard.height) && near(size.height, standard.width))
  );
}

function isStandardPageSize(size: { width: number; height: number }): boolean {
  return matchesPageSize(size, A4_PAGE) || matchesPageSize(size, LETTER_PAGE);
}

function isWhitespaceByte(byte: number): boolean {
  return PDF_WHITESPACE.has(byte);
}

function isDelimiterByte(byte: number): boolean {
  return PDF_DELIMITERS.has(byte);
}

function skipLiteralString(bytes: Uint8Array, start: number): number {
  let depth = 1;
  let index = start;
  while (index < bytes.length) {
    const byte = bytes[index];
    if (byte === 0x5c) {
      index += 2;
      continue;
    }
    if (byte === 0x28) depth += 1;
    if (byte === 0x29) {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return index;
}

function skipHexString(bytes: Uint8Array, start: number): number {
  let index = start;
  while (index < bytes.length && bytes[index] !== 0x3e) index += 1;
  return index < bytes.length ? index + 1 : index;
}

/**
 * True when a decoded content stream contains an operator that paints glyphs, paths, images or
 * shadings. Whitespace, comments, state-only operators (q / Q / cm / Tf ...) do not count.
 */
function hasDisplayOperator(bytes: Uint8Array): boolean {
  let index = 0;
  while (index < bytes.length) {
    const byte = bytes[index];
    if (isWhitespaceByte(byte)) {
      index += 1;
      continue;
    }
    if (byte === 0x25) {
      // Comment: skip to the end of the line.
      while (index < bytes.length && bytes[index] !== 0x0a && bytes[index] !== 0x0d) index += 1;
      continue;
    }
    if (byte === 0x28) {
      index = skipLiteralString(bytes, index + 1);
      continue;
    }
    if (byte === 0x3c) {
      // "<" starts a hex string; "<<" opens a dictionary, whose contents are scanned normally.
      if (bytes[index + 1] === 0x3c) {
        index += 2;
        continue;
      }
      index = skipHexString(bytes, index + 1);
      continue;
    }
    if (byte === 0x3e || byte === 0x5b || byte === 0x5d || byte === 0x7b || byte === 0x7d || byte === 0x29) {
      index += 1;
      continue;
    }
    if (byte === 0x2f) {
      // Name object: names never act as operators.
      index += 1;
      while (index < bytes.length && !isWhitespaceByte(bytes[index]) && !isDelimiterByte(bytes[index])) index += 1;
      continue;
    }
    const start = index;
    while (index < bytes.length && !isWhitespaceByte(bytes[index]) && !isDelimiterByte(bytes[index])) index += 1;
    if (index === start) {
      index += 1;
      continue;
    }
    let token = "";
    for (let cursor = start; cursor < index; cursor += 1) token += String.fromCharCode(bytes[cursor]);
    if (DISPLAY_OPERATORS.has(token)) return true;
  }
  return false;
}

function decodeContentStream(stream: PDFStream): Uint8Array | undefined {
  try {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
    if (stream instanceof PDFContentStream) return stream.getUnencodedContents();
  } catch {
    // Unsupported filters or damaged streams: report nothing instead of guessing.
    return undefined;
  }
  return undefined;
}

function pageContentStreams(doc: PdfDocument, index: number): PDFStream[] | undefined {
  if (index < 0 || index >= doc.pageCount) return undefined;
  let contents: PDFStream | PDFArray | undefined;
  try {
    contents = doc.pages[index].node.Contents();
  } catch {
    return undefined;
  }
  if (!contents) return [];
  if (contents instanceof PDFStream) return [contents];
  const streams: PDFStream[] = [];
  for (let entry = 0; entry < contents.size(); entry += 1) {
    const resolved = doc.context.lookup(contents.get(entry));
    if (resolved instanceof PDFStream) streams.push(resolved);
  }
  return streams;
}

function xmpMetadataFindings(doc: PdfDocument): RuleFinding[] {
  if (!doc.xmpMetadata()) return [];
  return [
    {
      severity: "warning",
      message:
        "文档带有 XMP 元数据流（catalog /Metadata），可能记录作者、创建软件、设备或编辑历史。" +
        "对外发送前建议移除（Info 文档属性中的标题不受影响）。",
      part: "catalog",
    },
  ];
}

/** Visible file names carried by an EmbeddedFiles name tree (leaf /Names key strings). */
function nameTreeFileNames(context: PDFContext, value: PDFObject | undefined, names: string[], depth = 0): void {
  if (depth > MAX_NAME_TREE_DEPTH) return;
  const tree = asDict(context, value);
  if (!tree) return;
  const entries = asArray(context, tree.get(PDFName.of(NAMES_ARRAY_KEY)));
  if (entries) {
    for (let index = 0; index + 1 < entries.size(); index += 2) {
      const key = resolveObject(context, entries.get(index));
      if (!(key instanceof PDFString) && !(key instanceof PDFHexString)) continue;
      const name = key.decodeText().trim();
      if (name) names.push(name);
    }
  }
  const kids = asArray(context, tree.get(PDFName.of(KIDS_KEY)));
  if (kids) {
    for (let index = 0; index < kids.size(); index += 1) {
      nameTreeFileNames(context, kids.get(index), names, depth + 1);
    }
  }
}

/** File name of one file specification dictionary (/UF first, then /F). */
function fileSpecName(context: PDFContext, value: PDFObject | undefined): string {
  const spec = asDict(context, value);
  if (!spec) return "未命名附件";
  for (const key of ["UF", "F", "DOS", "Mac", "Unix"]) {
    const resolved = resolveObject(context, spec.get(PDFName.of(key)));
    if (resolved instanceof PDFString || resolved instanceof PDFHexString) {
      const name = resolved.decodeText().trim();
      if (name) return name;
    }
    if (resolved instanceof PDFName) {
      const name = resolved.decodeText().trim();
      if (name) return name;
    }
  }
  return "未命名附件";
}

function attachmentFindings(doc: PdfDocument): RuleFinding[] {
  const context = doc.context;
  const names = asDict(context, doc.catalog.get(PDFName.of(CATALOG_NAMES_KEY)));
  const embeddedNames: string[] = [];
  nameTreeFileNames(context, names?.get(PDFName.of(EMBEDDED_FILES_KEY)), embeddedNames);
  const embeddedFiles = nameTreeEntryCount(context, names?.get(PDFName.of(EMBEDDED_FILES_KEY)));
  const associated = asArray(context, doc.catalog.get(PDFName.of(ASSOCIATED_FILES_KEY)));
  const associatedCount = associated ? associated.size() : 0;
  if (embeddedFiles === 0 && associatedCount === 0) return [];
  const details: string[] = [];
  if (embeddedFiles > 0) details.push(`文件附件 ${embeddedFiles} 个`);
  if (associatedCount > 0) details.push(`关联文件（/AF）${associatedCount} 个`);
  const detailRows: string[] = [];
  for (const name of embeddedNames.slice(0, DETAIL_MAX_LINES)) detailRows.push("附件：" + name);
  for (let index = 0; index < associatedCount && detailRows.length < DETAIL_MAX_LINES; index += 1) {
    detailRows.push("关联文件：" + fileSpecName(context, associated?.get(index)));
  }
  return [
    {
      severity: "warning",
      message: `PDF 内嵌${details.join("，")}，可能包含未计划外发的原始文件。对外发送前建议确认是否需要保留。`,
      part: "catalog",
      detail: detailOf(detailRows, embeddedFiles + associatedCount),
    },
  ];
}

function javascriptFindings(doc: PdfDocument): RuleFinding[] {
  const context = doc.context;
  const sources: string[] = [];
  if (actionIsJavaScript(context, doc.catalog.get(PDFName.of(OPEN_ACTION_KEY)))) {
    sources.push("打开文档动作（/OpenAction）");
  }
  const names = asDict(context, doc.catalog.get(PDFName.of(CATALOG_NAMES_KEY)));
  if (nameTreeEntryCount(context, names?.get(PDFName.of(JAVASCRIPT_KEY))) > 0) {
    sources.push("文档级 JavaScript 名称树");
  }
  const actionPages: string[] = [];
  for (let index = 0; index < doc.pageCount; index += 1) {
    const actions = asDict(context, doc.pages[index].node.get(PDFName.of(ADDITIONAL_ACTIONS_KEY)));
    if (actions) actionPages.push(`第 ${index + 1} 页`);
  }
  if (actionPages.length > 0) sources.push(`${compactList(actionPages)}的附加动作（/AA）`);
  if (sources.length === 0) return [];
  return [
    {
      severity: "warning",
      message:
        `PDF 包含 JavaScript 动作：${sources.join("；")}。打开或交互时可能执行脚本，存在安全风险，` +
        "对外发送前建议移除。",
      part: "catalog",
    },
  ];
}

function standardPageSizeFindings(doc: PdfDocument): RuleFinding[] {
  const nonStandard: string[] = [];
  for (let index = 0; index < doc.pageCount && nonStandard.length < MAX_REPORTED_PAGES; index += 1) {
    let size: { width: number; height: number };
    try {
      size = doc.pages[index].getSize();
    } catch {
      continue;
    }
    if (isStandardPageSize(size)) continue;
    nonStandard.push(`第 ${index + 1} 页 ${formatPoints(size)}`);
  }
  if (nonStandard.length === 0) return [];
  return [
    {
      severity: "info",
      message:
        `页面尺寸不是 A4（595×842pt）或 Letter（612×792pt）：${compactList(nonStandard)}。` +
        "如需打印或归档，建议统一为常用纸张尺寸。",
      part: "pages",
      detail: detailOf(nonStandard, nonStandard.length),
    },
  ];
}

function signatureFindings(doc: PdfDocument): RuleFinding[] {
  const context = doc.context;
  const reasons: string[] = [];
  const acroForm = asDict(context, doc.catalog.get(PDFName.of(ACRO_FORM_KEY)));
  if (acroForm?.get(PDFName.of(SIG_FLAGS_KEY)) !== undefined) {
    reasons.push("表单签名字段标志（/SigFlags）已设置");
  }
  const fields = acroForm ? asArray(context, acroForm.get(PDFName.of(FIELDS_KEY))) : undefined;
  const signatures = signatureFieldCount(context, fields);
  if (signatures > 0) reasons.push(`包含 ${signatures} 个签名字段`);
  const perms = asDict(context, doc.catalog.get(PDFName.of(PERMS_KEY)));
  if (perms?.get(PDFName.of(DOC_MDP_KEY)) !== undefined) {
    reasons.push("文档权限字典包含 /DocMDP（已认证签名）");
  }
  if (reasons.length === 0) return [];
  return [
    {
      severity: "warning",
      message: `PDF 已包含数字签名：${reasons.join("；")}。修改并另存会使签名失效，对外发送前建议确认。`,
      part: "catalog",
    },
  ];
}

function blankPageFindings(doc: PdfDocument): RuleFinding[] {
  const blankPages: string[] = [];
  for (let index = 0; index < doc.pageCount && blankPages.length < MAX_REPORTED_PAGES; index += 1) {
    const streams = pageContentStreams(doc, index);
    if (!streams) continue;
    let decodable = true;
    let draws = false;
    for (const stream of streams) {
      const bytes = decodeContentStream(stream);
      if (!bytes) {
        decodable = false;
        break;
      }
      if (hasDisplayOperator(bytes)) {
        draws = true;
        break;
      }
    }
    // Streams with unsupported filters or damage are skipped instead of guessed.
    if (!decodable) continue;
    if (!draws) blankPages.push(`第 ${index + 1} 页`);
  }
  if (blankPages.length === 0) return [];
  return [
    {
      severity: "info",
      message:
        `文档包含空白页：${compactList(blankPages)}。这些页面的内容流为空、仅含空白/注释，或没有绘制与文本操作，` +
        "对外发送前建议确认是否需要保留。",
      part: "pages",
    },
  ];
}

function rotationFindings(doc: PdfDocument): RuleFinding[] {
  if (doc.pageCount < 2) return [];
  const groups = new Map<number, string[]>();
  for (let index = 0; index < doc.pageCount; index += 1) {
    let angle: number;
    try {
      angle = doc.pages[index].getRotation().angle;
    } catch {
      continue;
    }
    const normalized = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
    const pages = groups.get(normalized) ?? [];
    pages.push(`第 ${index + 1} 页`);
    groups.set(normalized, pages);
  }
  if (groups.size < 2) return [];
  const details = Array.from(groups.entries())
    .sort((left, right) => left[0] - right[0])
    .map(([angle, pages]) => `${angle}°：${compactList(pages)}`)
    .join("；");
  return [
    {
      severity: "info",
      message: `页面旋转角度不一致（${details}）。阅读器可能对不同页采用不同方向显示，建议统一。`,
      part: "pages",
    },
  ];
}

export const PDF_RULES: RuleDefinition<PdfDocument>[] = [
  {
    id: "pdf-metadata",
    label: "文档属性泄露",
    description: "检查 PDF 信息字典中的作者、创建工具、主题与关键词，可清空这些字段并保留标题。",
    category: "content",
    format: "pdf",
    fixable: true,
    defaultOn: true,
    run(doc) {
      // Info strings of encrypted PDFs cannot be decoded by pdf-lib.
      if (doc.encrypted) return [];
      const entries = doc.metadataEntries();
      if (entries.length === 0) return [];
      return [
        {
          severity: "warning",
          message:
            `文档属性中包含可识别的来源信息：${compactList(entries.map((entry) => `${entry.field} ${entry.value}`))}。` +
            "对外发送前建议清空（标题会保留）。",
          part: "info",
          detail: detailOf(
            entries.map((entry) => entry.field + "：" + entry.value),
            entries.length,
          ),
        },
      ];
    },
    fix(doc) {
      if (doc.encrypted) return [];
      const cleared = doc.clearMetadata();
      if (cleared.length === 0) return [];
      return [{ message: `清空文档属性中的 ${compactList(cleared)}（保留标题）` }];
    },
  },
  {
    id: "pdf-embedded-fonts",
    label: "字体未嵌入",
    description: "检查页面资源中的字体是否嵌入字体文件；标准 14 字体也会提示，仅检查不修复。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return fontFindings(doc);
    },
  },
  {
    id: "pdf-bookmarks",
    label: "缺少书签导航",
    description: "页数超过 10 页但文档目录没有有效书签时提示，仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      if (doc.pageCount <= LONG_DOCUMENT_PAGES || doc.hasBookmarks()) return [];
      return [
        {
          severity: "warning",
          message: `文档共 ${doc.pageCount} 页，但目录中没有书签，读者难以快速定位章节。建议补充书签。`,
          part: "catalog",
        },
      ];
    },
  },
  {
    id: "pdf-initial-view",
    label: "未启用书签栏",
    description: "页数超过 10 页且打开时的页面模式不是 /UseOutlines 时提示；有书签时可一键启用。",
    category: "format",
    format: "pdf",
    fixable: true,
    defaultOn: true,
    run(doc) {
      if (doc.pageCount <= LONG_DOCUMENT_PAGES || doc.pageMode() === "UseOutlines") return [];
      return [
        {
          severity: "warning",
          message:
            `文档共 ${doc.pageCount} 页，但打开时未显示书签导航栏（PageMode 不是 /UseOutlines）。` +
            (doc.hasBookmarks() ? "建议启用书签栏。" : "需先添加书签，修复才有意义。"),
          part: "catalog",
        },
      ];
    },
    fix(doc) {
      // Encrypted output cannot be produced safely, and without bookmarks the setting has no effect.
      if (doc.encrypted || doc.pageCount <= LONG_DOCUMENT_PAGES || !doc.hasBookmarks()) return [];
      if (!doc.setPageMode("UseOutlines")) return [];
      return [{ message: "设置打开文档时显示书签导航栏（PageMode=/UseOutlines）" }];
    },
  },
  {
    id: "pdf-annotations",
    label: "批注与标记",
    description: "检查页面 /Annots 中的批注、高亮、便签等审阅标记，仅检查不删除。",
    category: "content",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return annotationFindings(doc);
    },
  },
  {
    id: "pdf-mixed-page-size",
    label: "页面尺寸不一致",
    description: "检查文档内页面尺寸是否统一（容差 1pt），仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return pageSizeFindings(doc);
    },
  },
  {
    id: "pdf-image-weight",
    label: "图片体积过大",
    description: "统计页面资源（含 Form XObject 内）的图片流体积：单张超过 5 MB 或合计超过 16 MB 时提示，仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return imageWeightFindings(doc);
    },
  },
  {
    id: "pdf-encrypted",
    label: "PDF 已加密",
    description: "检测加密 PDF；不尝试解密或修复。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      if (!doc.encrypted) return [];
      return [
        {
          severity: "error",
          message: "PDF 已加密，无法在不输入口令的情况下检查内容，也不会生成修复副本。",
          part: "trailer",
        },
      ];
    },
  },
  {
    id: "pdf-xmp-metadata",
    label: "XMP 元数据残留",
    description:
      "检查文档目录中的 XMP 元数据流（/Metadata），可移除；只删除 catalog 引用，不改动 Info 文档属性（标题保留）。",
    category: "content",
    format: "pdf",
    fixable: true,
    defaultOn: true,
    run(doc) {
      return xmpMetadataFindings(doc);
    },
    fix(doc) {
      // Re-serializing an encrypted document would corrupt it, so never touch it.
      if (doc.encrypted) return [];
      if (!doc.clearXmpMetadata()) return [];
      return [{ message: "移除文档目录中的 XMP 元数据流（Info 文档属性不受影响）" }];
    },
  },
  {
    id: "pdf-attachments",
    label: "内嵌附件",
    description: "检查 catalog /Names /EmbeddedFiles 名称树与 /AF 关联文件，仅检查。",
    category: "content",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return attachmentFindings(doc);
    },
  },
  {
    id: "pdf-javascript",
    label: "JavaScript 动作",
    description: "检查打开文档动作（/OpenAction）、文档级 JavaScript 名称树与页面附加动作（/AA），仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return javascriptFindings(doc);
    },
  },
  {
    id: "pdf-standard-page-size",
    label: "非标准纸张尺寸",
    description: "检查 MediaBox 是否为 A4（595×842pt）或 Letter（612×792pt）的任一方向（容差 3pt），仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return standardPageSizeFindings(doc);
    },
  },
  {
    id: "pdf-signature",
    label: "数字签名",
    description: "检测表单 /SigFlags、/FT /Sig 签名字段与 catalog /Perms /DocMDP；修改副本会使签名失效，仅检查。",
    category: "content",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return signatureFindings(doc);
    },
  },
  {
    id: "pdf-blank-page",
    label: "空白页",
    description:
      "解码页面内容流，检查是否为空、仅含空白/注释，或没有任何绘制与文本操作；损坏或未知编码的流跳过，仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return blankPageFindings(doc);
    },
  },
  {
    id: "pdf-page-rotation",
    label: "页面旋转不一致",
    description: "检查不同页面的 /Rotate 值是否一致，仅检查。",
    category: "format",
    format: "pdf",
    fixable: false,
    defaultOn: true,
    run(doc) {
      return rotationFindings(doc);
    },
  },
];

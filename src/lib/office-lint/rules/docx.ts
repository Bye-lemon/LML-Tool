import {
  MAIN_DOCUMENT_PART,
  PPR_ORDER,
  SECTPR_ORDER,
  SETTINGS_ORDER,
  TBLPR_ORDER,
  TRPR_ORDER,
  WORD_NAMESPACE,
  createWordElement,
  docxText,
  paragraphHasDrawing,
  paragraphHasPageBreak,
  paragraphText,
  paragraphTextElements,
  setWordAttribute,
  trailingPageBreaks,
  wordAttribute,
  wordOn,
  type DocxDocument,
  type DocxRunInfo,
  type DocxSectionInfo,
  type DocxTableInfo,
} from "../docx";
import {
  NS,
  children,
  elements,
  firstChild,
  firstElement,
  insertChildOrdered,
  parseXml,
  relationshipsPath,
  resolvePartPath,
  serializeXml,
} from "../xml";
import {
  addCjkLatinSpacing,
  hasCjkLatinGap,
  hasFullwidthAlnum,
  isCompliantFont,
  isSymbolFont,
  toHalfwidthAlnum,
} from "../text";
import { normalizeUnifiedFonts, type UnifiedFonts } from "../unified-fonts";
import { isBlueHue, isNeutralColor, parseRgb, toHex, type Rgb } from "../color";
import type { RuleDefinition, RuleFinding } from "../types";
import {
  clearMetadata,
  compactList,
  hasConfidentialMark,
  metadataFindings,
  textElements,
  transformTextElements,
} from "./common";
import { findSensitiveInfo, maskSensitiveValue, summarizeSensitiveMatches, type SensitiveMatch } from "../sensitive";

const SNIPPET_LIMIT = 18;

function snippet(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > SNIPPET_LIMIT ? text.slice(0, SNIPPET_LIMIT) + "…" : text;
}

const DETAIL_MAX_LINES = 8;
const DETAIL_MAX_CHARS = 600;
const DETAIL_SNIPPET_LIMIT = 80;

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

/** One-line snippet of a Word run value; sensitive candidates are masked before display. */
function safeText(value: string, limit = DETAIL_SNIPPET_LIMIT): string {
  let text = value.replace(/\s+/g, " ").trim();
  if (text.length > limit) text = text.slice(0, limit) + "…";
  for (const match of findSensitiveInfo(text)) {
    text = text.split(match.value).join(maskSensitiveValue(match.kind, match.value));
  }
  return text;
}

function ensureParagraphProperties(doc: Document, paragraph: Element): Element {
  const existing = firstChild(paragraph, "pPr");
  if (existing) return existing;
  const properties = createWordElement(doc, "pPr");
  paragraph.insertBefore(properties, paragraph.firstChild);
  return properties;
}

function ensureRowProperties(doc: Document, row: Element): Element {
  const existing = firstChild(row, "trPr");
  if (existing) return existing;
  const properties = createWordElement(doc, "trPr");
  const leading = row.firstChild;
  // Schema order is tblPrEx?, trPr?, tc*. Keep trPr after an existing row exception.
  if (leading && leading.nodeType === 1 && (leading as Element).localName === "tblPrEx") {
    row.insertBefore(properties, leading.nextSibling);
  } else {
    row.insertBefore(properties, leading);
  }
  return properties;
}

type DocxFontSlot = "ascii" | "hAnsi" | "eastAsia";

interface BadDocxFontSlot {
  slot: DocxFontSlot;
  font: string;
  target: string;
}

/** Explicit run slots that are present, non-symbol and non-theme, but do not match their target. */
function badFontSlots(run: DocxRunInfo, fonts: UnifiedFonts): BadDocxFontSlot[] {
  const bad: BadDocxFontSlot[] = [];
  for (const slot of ["ascii", "hAnsi", "eastAsia"] as const) {
    const font = run.fonts[slot];
    if (!font) continue;
    const trimmed = font.trim();
    if (!trimmed || trimmed.startsWith("+") || isSymbolFont(trimmed)) continue;
    const target = slot === "eastAsia" ? fonts.cjk : fonts.latin;
    if (!isCompliantFont(trimmed, target)) bad.push({ slot, font: trimmed, target });
  }
  return bad;
}

const LEADING_SPACE = /^[\u0020\u00a0\u3000]+/;

function hasFirstLineIndent(properties: Element): boolean {
  const indentation = firstChild(properties, "ind");
  if (!indentation) return false;
  const firstLine = Number(
    wordAttribute(indentation, "firstLine") ?? wordAttribute(indentation, "firstLineChars") ?? 0,
  );
  const hanging = Number(wordAttribute(indentation, "hanging") ?? wordAttribute(indentation, "hangingChars") ?? 0);
  return firstLine > 0 || hanging > 0;
}

interface TrailingBlocks {
  lastBlock: Element | null;
  /** Paragraphs after the last content block, before the body section properties. */
  trailing: Element[];
}

function trailingBlocks(doc: DocxDocument): TrailingBlocks {
  const blocks = doc.bodyBlocks();
  const sectionIndex = blocks.findIndex((block) => block.localName === "sectPr");
  const scope = sectionIndex >= 0 ? blocks.slice(0, sectionIndex) : blocks;
  let lastContent = -1;
  for (let index = 0; index < scope.length; index += 1) {
    const block = scope[index];
    if (block.localName !== "p") {
      lastContent = index;
      continue;
    }
    // A paragraph that carries a section break is structural: never delete it as trailing blank.
    const properties = firstChild(block, "pPr");
    const sectionBreak = Boolean(properties && firstChild(properties, "sectPr"));
    if (sectionBreak || paragraphText(block).trim() || paragraphHasDrawing(block)) lastContent = index;
  }
  return {
    lastBlock: lastContent >= 0 ? scope[lastContent] : null,
    trailing: scope.slice(lastContent + 1).filter((block) => block.localName === "p"),
  };
}

function pageBreakElements(element: Element): Element[] {
  return elements(element, "br").filter((br) => wordAttribute(br, "type") === "page");
}

function hasTocField(document: Document): boolean {
  for (const element of elements(document, "instrText")) {
    if (/\bTOC\b/i.test(element.textContent ?? "")) return true;
  }
  for (const element of elements(document, "fldSimple")) {
    if (/\bTOC\b/i.test(wordAttribute(element, "instr") ?? "")) return true;
  }
  return false;
}

const CAPTION_TEXT = /^(?:图|表|Figure|Table|Fig\.?|図)\s*[0-9０-９一二三四五六七八九十]/i;

function isCaptionParagraph(paragraph: Element): boolean {
  if (CAPTION_TEXT.test(paragraphText(paragraph).trim())) return true;
  for (const element of elements(paragraph, "instrText")) {
    if (/\bSEQ\b/i.test(element.textContent ?? "")) return true;
  }
  for (const element of elements(paragraph, "fldSimple")) {
    if (/\bSEQ\b/i.test(wordAttribute(element, "instr") ?? "")) return true;
  }
  const properties = firstChild(paragraph, "pPr");
  const styleId = wordAttribute(properties ? firstChild(properties, "pStyle") : null, "val");
  return Boolean(styleId && /caption|题注|キャプション/i.test(styleId));
}

function hasNearbyCaption(blocks: Element[], index: number): boolean {
  for (const offset of [-2, -1, 1, 2]) {
    const block = blocks[index + offset];
    if (!block || block.localName !== "p") continue;
    if (isCaptionParagraph(block)) return true;
  }
  return false;
}

const SECTION_MARGIN_TOLERANCE = 20;
const TABLE_WIDTH_TOLERANCE = 20;
const BLANK_RUN_MIN = 3;
const FONT_SIZE_LIMIT = 5;
const PAGE_NUMBER_MIN_PARAGRAPHS = 40;
const EMU_PER_TWIP = 635;
const IMAGE_WIDTH_TOLERANCE_EMU = 635;
const PAGE_FIELD_PATTERN = /\bPAGE\b/i;

const SECTION_MARGIN_KEYS = [
  ["top", "上"],
  ["right", "右"],
  ["bottom", "下"],
  ["left", "左"],
] as const;

function twipsToCm(value: number): string {
  return (value / 567).toFixed(1) + " cm";
}

/** Four page margins as "上 2.0 cm、右…" for finding details. */
function marginsText(margins: DocxSectionInfo["margins"]): string {
  return SECTION_MARGIN_KEYS.map(([key, label]) => label + " " + twipsToCm(margins[key])).join("、");
}

/** Declared table width with its unit, falling back to the grid width. */
function tableWidthText(table: DocxTableInfo): string {
  const type = table.widthType ?? (table.width !== null && table.width > 0 ? "dxa" : "auto");
  if (type === "pct" && table.width !== null) return table.width / 50 + "%（pct）";
  if (type === "dxa" && table.width !== null) return twipsToCm(table.width) + "（dxa）";
  return table.gridWidth !== null ? "网格 " + twipsToCm(table.gridWidth) : "未声明";
}

/** Declared grid column widths in centimetres, or "未声明". */
function tableColumnWidths(table: DocxTableInfo): string {
  const grid = firstChild(table.element, "tblGrid");
  const columns = grid ? elements(grid, "gridCol") : [];
  const widths = columns
    .map((column) => Number(wordAttribute(column, "w")))
    .filter((value) => Number.isFinite(value) && value > 0);
  return widths.length > 0 ? widths.map((width) => twipsToCm(width)).join("、") : "未声明";
}

/** A body paragraph that renders as a blank line: no text, image, nested table, page break or section break. */
function isBlankBodyParagraph(paragraph: Element): boolean {
  if (paragraphText(paragraph).trim()) return false;
  if (paragraphHasDrawing(paragraph)) return false;
  if (elements(paragraph, "tbl").length > 0) return false;
  if (paragraphHasPageBreak(paragraph)) return false;
  const properties = firstChild(paragraph, "pPr");
  return !properties || !firstChild(properties, "sectPr");
}

/** Runs of at least BLANK_RUN_MIN consecutive blank body paragraphs; tables and section breaks interrupt a run. */
function blankParagraphRuns(doc: DocxDocument): Element[][] {
  const runs: Element[][] = [];
  let current: Element[] = [];
  for (const block of doc.bodyBlocks()) {
    if (block.localName === "p" && isBlankBodyParagraph(block)) {
      current.push(block);
      continue;
    }
    if (current.length >= BLANK_RUN_MIN) runs.push(current);
    current = [];
  }
  if (current.length >= BLANK_RUN_MIN) runs.push(current);
  return runs;
}

const IGNORED_PAGE_START_ELEMENTS = new Set([
  "pPr",
  "rPr",
  "bookmarkStart",
  "bookmarkEnd",
  "proofErr",
  "lastRenderedPageBreak",
  "commentRangeStart",
  "commentRangeEnd",
  "permStart",
  "permEnd",
]);

const PAGE_START_CONTENT_ELEMENTS = new Set([
  "drawing",
  "pict",
  "object",
  "tab",
  "sym",
  "instrText",
  "fldChar",
  "fldSimple",
  "footnoteReference",
  "endnoteReference",
  "commentReference",
  "cr",
  "noBreakHyphen",
  "softHyphen",
  "delText",
  "del",
  "moveFrom",
]);

/** Page breaks that occur before any visible content of a paragraph. */
function leadingPageBreaks(paragraph: Element): Element[] {
  const breaks: Element[] = [];
  let stopped = false;
  const visit = (node: Node) => {
    if (stopped || node.nodeType !== 1) return;
    const element = node as Element;
    const name = element.localName;
    if (IGNORED_PAGE_START_ELEMENTS.has(name)) return;
    if (name === "br") {
      if (wordAttribute(element, "type") === "page") {
        breaks.push(element);
        return;
      }
      stopped = true;
      return;
    }
    if (name === "t") {
      if ((element.textContent ?? "").trim()) stopped = true;
      return;
    }
    if (PAGE_START_CONTENT_ELEMENTS.has(name)) {
      stopped = true;
      return;
    }
    for (const child of Array.from(element.childNodes)) visit(child);
  };
  for (const child of Array.from(paragraph.childNodes)) visit(child);
  return breaks;
}

function hasPageBreakBefore(paragraph: Element): boolean {
  const properties = firstChild(paragraph, "pPr");
  return wordOn(properties ? firstChild(properties, "pageBreakBefore") : null);
}

function hasSectionProperties(paragraph: Element): boolean {
  const properties = firstChild(paragraph, "pPr");
  return Boolean(properties && firstChild(properties, "sectPr"));
}

interface ManualBreakGroup {
  blanks: Element[];
  following: Element;
}

/** Consecutive blank body paragraphs directly before a page-break-starting paragraph. */
function manualPageBreakGroups(doc: DocxDocument): ManualBreakGroup[] {
  const groups: ManualBreakGroup[] = [];
  let blanks: Element[] = [];
  for (const block of doc.bodyBlocks()) {
    if (block.localName === "p" && isBlankBodyParagraph(block)) {
      blanks.push(block);
      continue;
    }
    if (blanks.length > 0) {
      if (
        block.localName === "p" &&
        !hasSectionProperties(block) &&
        (hasPageBreakBefore(block) || leadingPageBreaks(block).length > 0)
      ) {
        groups.push({ blanks, following: block });
      }
      blanks = [];
    }
  }
  return groups;
}

function marginDifferences(first: DocxSectionInfo, section: DocxSectionInfo): string[] {
  const differences: string[] = [];
  for (const [key, label] of SECTION_MARGIN_KEYS) {
    if (Math.abs(first.margins[key] - section.margins[key]) <= SECTION_MARGIN_TOLERANCE) continue;
    differences.push(label + " " + section.margins[key] + " / " + first.margins[key] + " twip");
  }
  return differences;
}

/** Why a table is wider than the text area, or null when it fits. */
function tableOverflowReason(table: DocxTableInfo, textWidth: number): string | null {
  const width = table.width;
  const type = table.widthType ?? (width !== null && width > 0 ? "dxa" : "auto");
  if (type === "dxa") {
    if (width !== null && width > textWidth + TABLE_WIDTH_TOLERANCE) {
      return "表格宽 " + twipsToCm(width) + "，正文宽 " + twipsToCm(textWidth);
    }
    return null;
  }
  if (type === "pct") {
    return width !== null && width > 5000 ? "表格宽 " + width / 50 + "%（超过 100%）" : null;
  }
  if (table.gridWidth !== null && table.gridWidth > textWidth + TABLE_WIDTH_TOLERANCE) {
    return "缺少有效表格宽度，网格宽 " + twipsToCm(table.gridWidth) + "，正文宽 " + twipsToCm(textWidth);
  }
  return null;
}

interface OversizedImage {
  drawing: Element;
  extent: Element;
  cx: number;
  cy: number;
}

/** Inline DrawingML pictures whose displayed width (wp:extent/@cx) exceeds the text area. */
function oversizedImages(doc: DocxDocument, textWidthEmu: number): OversizedImage[] {
  const images: OversizedImage[] = [];
  for (const drawing of elements(doc.document, "drawing")) {
    if (elements(drawing, "blip").length === 0) continue;
    const extent = firstElement(drawing, "extent");
    if (!extent) continue;
    const cx = Number(extent.getAttribute("cx"));
    const cy = Number(extent.getAttribute("cy"));
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) continue;
    if (cx <= textWidthEmu + IMAGE_WIDTH_TOLERANCE_EMU) continue;
    images.push({ drawing, extent, cx, cy });
  }
  return images;
}

const FOOTER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";
const FOOTER_RELATIONSHIP_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer";

function referenceId(element: Element): string | null {
  const namespaced = element.getAttributeNS(NS.relationships, "id");
  if (namespaced !== null) return namespaced;
  return element.hasAttribute("r:id") ? element.getAttribute("r:id") : null;
}

function hasPageField(footerDoc: Document): boolean {
  for (const element of elements(footerDoc, "instrText")) {
    if (PAGE_FIELD_PATTERN.test(element.textContent ?? "")) return true;
  }
  for (const element of elements(footerDoc, "fldSimple")) {
    if (PAGE_FIELD_PATTERN.test(wordAttribute(element, "instr") ?? "")) return true;
  }
  return false;
}

function createFooterXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:ftr xmlns:w="' +
    WORD_NAMESPACE +
    '" xmlns:r="' +
    NS.relationships +
    '">' +
    '<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>' +
    "</w:ftr>"
  );
}

function createRelationshipsXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="' +
    NS.packageRelationships +
    '"></Relationships>'
  );
}

function appendPageField(footerDoc: Document): void {
  if (hasPageField(footerDoc)) return;
  const paragraph = createWordElement(footerDoc, "p");
  const field = createWordElement(footerDoc, "fldSimple");
  setWordAttribute(field, "instr", " PAGE ");
  const run = createWordElement(footerDoc, "r");
  const text = createWordElement(footerDoc, "t");
  text.textContent = "1";
  run.appendChild(text);
  field.appendChild(run);
  paragraph.appendChild(field);
  footerDoc.documentElement.appendChild(paragraph);
}

async function ensureFooterContentType(doc: DocxDocument, part: string): Promise<void> {
  const contentTypes = await doc.package.optionalXml("[Content_Types].xml");
  if (!contentTypes) return;
  const target = "/" + part;
  const exists = elements(contentTypes, "Override").some((element) => element.getAttribute("PartName") === target);
  if (exists) return;
  const override = contentTypes.createElementNS(NS.contentTypes, "Override");
  override.setAttribute("PartName", target);
  override.setAttribute("ContentType", FOOTER_CONTENT_TYPE);
  contentTypes.documentElement.appendChild(override);
  doc.package.setXml("[Content_Types].xml", contentTypes);
}

function nextRelationshipId(relationships: Document): string {
  const used = new Set(
    elements(relationships, "Relationship").map((relationship) => relationship.getAttribute("Id") ?? ""),
  );
  let index = 1;
  while (used.has("rId" + index)) index += 1;
  return "rId" + index;
}

function addFooterRelationship(relationships: Document, part: string): string {
  const id = nextRelationshipId(relationships);
  const relationship = relationships.createElementNS(NS.packageRelationships, "Relationship");
  relationship.setAttribute("Id", id);
  relationship.setAttribute("Type", FOOTER_RELATIONSHIP_TYPE);
  relationship.setAttribute("Target", part.startsWith("word/") ? part.slice("word/".length) : part);
  relationships.documentElement.appendChild(relationship);
  return id;
}

function addFooterReference(document: Document, section: Element, relationshipId: string): void {
  const reference = createWordElement(document, "footerReference");
  setWordAttribute(reference, "type", "default");
  const root = document.documentElement;
  if (root && root.getAttribute("xmlns:r") === null) {
    root.setAttribute("xmlns:r", NS.relationships);
  }
  reference.setAttributeNS(NS.relationships, "r:id", relationshipId);
  insertChildOrdered(section, reference, SECTPR_ORDER);
}

function ensureDecimalPageNumbers(document: Document, section: Element): void {
  if (firstChild(section, "pgNumType")) return;
  const pageNumbers = createWordElement(document, "pgNumType");
  setWordAttribute(pageNumbers, "fmt", "decimal");
  insertChildOrdered(section, pageNumbers, SECTPR_ORDER);
}

async function isPageNumberDocument(doc: DocxDocument): Promise<boolean> {
  return (await doc.paragraphs()).length > PAGE_NUMBER_MIN_PARAGRAPHS;
}

/** Current section properties only: paragraph-level breaks and the final body sectPr, ignoring revision history. */
function currentSectionElements(doc: DocxDocument): Element[] {
  const sections: Element[] = [];
  for (const block of doc.bodyBlocks()) {
    if (block.localName === "sectPr") {
      sections.push(block);
      continue;
    }
    if (block.localName !== "p") continue;
    const properties = firstChild(block, "pPr");
    const section = properties ? firstChild(properties, "sectPr") : null;
    if (section) sections.push(section);
  }
  return sections;
}

/** Explicit default-type header or footer reference of a section; first/even types are not defaults. */
function defaultReference(element: Element, localName: "headerReference" | "footerReference"): Element | null {
  for (const reference of children(element, localName)) {
    const type = wordAttribute(reference, "type");
    if (!type || type === "default") return reference;
  }
  return null;
}

function referencePart(reference: Element | null, relationshipTargets: Map<string, string>): string | null {
  if (!reference) return null;
  const id = referenceId(reference);
  if (!id) return null;
  const target = relationshipTargets.get(id);
  return target ? resolvePartPath(MAIN_DOCUMENT_PART, target) : null;
}

function setFooterReferenceId(document: Document, reference: Element, relationshipId: string): void {
  const root = document.documentElement;
  if (root && root.getAttribute("xmlns:r") === null) {
    root.setAttribute("xmlns:r", NS.relationships);
  }
  reference.setAttributeNS(NS.relationships, "r:id", relationshipId);
}

export const DOCX_RULES: RuleDefinition<DocxDocument>[] = [
  {
    id: "docx-metadata",
    label: "文档属性",
    description: "清除作者、最后修改者、公司与经理等可能泄露来源的属性。",
    category: "content",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      return metadataFindings(doc.package);
    },
    async fix(doc) {
      return clearMetadata(doc.package);
    },
  },
  {
    id: "docx-font-family",
    label: "字体规范",
    description: "按统一字体设置检查正文的西文字体与 CJK 字体槽位，跳过符号字体与主题引用。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      const latinBad = new Set<string>();
      const cjkBad = new Set<string>();
      const examples: string[] = [];
      for (const paragraph of await doc.paragraphs()) {
        for (const run of paragraph.runs) {
          const bad = badFontSlots(run, fonts);
          if (bad.length === 0) continue;
          for (const entry of bad) {
            const bucket = entry.slot === "eastAsia" ? cjkBad : latinBad;
            bucket.add(entry.font);
          }
          const example = bad.find((entry) => entry.slot === "eastAsia") ?? bad[0];
          examples.push(example.font + "「" + safeText(run.text, 30) + "」");
        }
      }
      if (latinBad.size === 0 && cjkBad.size === 0) return [];
      const details: string[] = [];
      if (latinBad.size > 0) {
        details.push("西文字体 " + compactList(Array.from(latinBad)) + "（应为 " + fonts.latin + "）");
      }
      if (cjkBad.size > 0) {
        details.push("CJK 字体 " + compactList(Array.from(cjkBad)) + "（应为 " + fonts.cjk + "）");
      }
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "字体不符合材料规范：" + details.join("；"),
          detail: detailOf(examples, examples.length),
        },
      ];
    },
    async fix(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      let changed = 0;
      for (const paragraph of await doc.paragraphs()) {
        for (const run of paragraph.runs) {
          for (const entry of badFontSlots(run, fonts)) {
            const properties = firstChild(run.element, "rPr");
            const fontsElement = properties ? firstChild(properties, "rFonts") : null;
            if (!fontsElement) continue;
            setWordAttribute(fontsElement, entry.slot, entry.target);
            changed += 1;
          }
        }
      }
      if (changed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message: "将 " + changed + " 处字体改为 西文字体 " + fonts.latin + "、CJK 字体 " + fonts.cjk,
        },
      ];
    },
  },
  {
    id: "docx-fullwidth-alnum",
    label: "全角字母数字",
    description: "英文和数字使用半角字符，汉字和假名使用全角。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const bad = textElements(doc.document).filter((element) => hasFullwidthAlnum(element.textContent ?? ""));
      if (bad.length === 0) return [];
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "正文中有 " +
            bad.length +
            " 处全角字母或数字：" +
            compactList(
              bad.map((element) => element.textContent ?? ""),
              4,
            ),
        },
      ];
    },
    async fix(doc) {
      const count = transformTextElements(doc.document, toHalfwidthAlnum);
      if (count === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [{ message: "转换 " + count + " 处全角字母或数字" }];
    },
  },
  {
    id: "docx-cjk-latin-space",
    label: "中西文间距",
    description: "中日文与英文、数字之间补充半角空格，改善混排阅读。",
    category: "suggestion",
    format: "docx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const bad = textElements(doc.document).filter((element) => hasCjkLatinGap(element.textContent ?? ""));
      if (bad.length === 0) return [];
      return [
        {
          severity: "info",
          part: MAIN_DOCUMENT_PART,
          message:
            "正文中有 " +
            bad.length +
            " 处中西文缺少空格：" +
            compactList(
              bad.map((element) => element.textContent ?? ""),
              3,
            ),
        },
      ];
    },
    async fix(doc) {
      const count = transformTextElements(doc.document, addCjkLatinSpacing);
      if (count === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [{ message: "为 " + count + " 处中西文混排补充空格" }];
    },
  },
  {
    id: "docx-trailing-blank-page",
    label: "文末空白页",
    description: "删除文末多余的空段落与分页符，保留正文表格、图片与节属性。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const { lastBlock, trailing } = trailingBlocks(doc);
      const keepFirst = lastBlock?.localName === "tbl" && trailing.length > 0;
      const removable = keepFirst ? trailing.length - 1 : trailing.length;
      if (removable > 0) {
        const pageBreaks = trailing.filter(paragraphHasPageBreak).length;
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "文末有 " +
            removable +
            " 个多余空段落" +
            (pageBreaks > 0 ? "（其中 " + pageBreaks + " 个含分页符）" : "") +
            "，会留下空白页或多余留白。",
        });
      }
      if (keepFirst && paragraphHasPageBreak(trailing[0])) {
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "表格后的空段落包含分页符，文末会多出空白页。",
        });
      }
      if (lastBlock && lastBlock.localName === "p") {
        const breaks = trailingPageBreaks(lastBlock);
        if (breaks.length > 0) {
          findings.push({
            severity: "warning",
            part: MAIN_DOCUMENT_PART,
            message: "正文最后一段末尾有 " + breaks.length + " 个分页符，会多出空白页。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      const { lastBlock, trailing } = trailingBlocks(doc);
      const keepFirst = lastBlock?.localName === "tbl" && trailing.length > 0;
      let changed = 0;
      for (let index = keepFirst ? 1 : 0; index < trailing.length; index += 1) {
        trailing[index].parentNode?.removeChild(trailing[index]);
        changed += 1;
      }
      if (keepFirst) {
        for (const br of pageBreakElements(trailing[0])) {
          br.parentNode?.removeChild(br);
          changed += 1;
        }
      }
      if (lastBlock && lastBlock.localName === "p") {
        for (const br of trailingPageBreaks(lastBlock)) {
          br.parentNode?.removeChild(br);
          changed += 1;
        }
      }
      if (changed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [{ message: "删除文末 " + changed + " 处多余空段落或分页符" }];
    },
  },
  {
    id: "docx-space-indent",
    label: "段首空格缩进",
    description: "段首用空格排版改为真正的首行缩进（firstLineChars=200）。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const indented = (await doc.paragraphs()).filter(
        (paragraph) => paragraph.text.trim() && LEADING_SPACE.test(paragraph.text),
      );
      if (indented.length === 0) return [];
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "有 " +
            indented.length +
            " 个段落用段首空格缩进：" +
            compactList(
              indented.map((paragraph) => "第 " + (paragraph.index + 1) + " 段「" + snippet(paragraph.text) + "」"),
              4,
            ),
        },
      ];
    },
    async fix(doc) {
      const body = doc.body();
      let stripped = 0;
      let indented = 0;
      for (const paragraph of await doc.paragraphs()) {
        if (!paragraph.text.trim() || !LEADING_SPACE.test(paragraph.text)) continue;
        let leading = true;
        for (const textElement of paragraphTextElements(paragraph.element)) {
          if (!leading) break;
          const value = textElement.textContent ?? "";
          const match = LEADING_SPACE.exec(value);
          if (!match) {
            break;
          }
          const rest = value.slice(match[0].length);
          textElement.textContent = rest;
          stripped += 1;
          if (rest.length > 0) leading = false;
        }
        if (!body || paragraph.element.parentNode !== body || paragraph.heading) continue;
        const properties = ensureParagraphProperties(doc.document, paragraph.element);
        if (hasFirstLineIndent(properties)) continue;
        const indentation = createWordElement(doc.document, "ind");
        setWordAttribute(indentation, "firstLineChars", "200");
        insertChildOrdered(properties, indentation, PPR_ORDER);
        indented += 1;
      }
      if (stripped === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message: "清理 " + stripped + " 段段首空格" + (indented > 0 ? "，并为 " + indented + " 段设置首行缩进" : ""),
        },
      ];
    },
  },
  {
    id: "docx-toc-update",
    label: "目录更新",
    description: "存在目录域时要求打开文件自动更新，settings.xml 缺失时跳过修复。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      if (!hasTocField(doc.document)) return [];
      const settings = await doc.settings();
      if (!settings) {
        return [
          {
            severity: "warning",
            part: MAIN_DOCUMENT_PART,
            message: "文档包含目录域，但缺少 word/settings.xml，无法设置自动更新目录。",
          },
        ];
      }
      const updateFields = firstChild(settings.documentElement, "updateFields");
      if (wordOn(updateFields)) return [];
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "文档包含目录域，但未要求打开文件时更新目录（w:updateFields）。",
        },
      ];
    },
    async fix(doc) {
      if (!hasTocField(doc.document)) return [];
      const settings = await doc.settings();
      if (!settings) return [];
      let updateFields = firstChild(settings.documentElement, "updateFields");
      if (updateFields && wordOn(updateFields)) return [];
      if (!updateFields) {
        updateFields = createWordElement(settings, "updateFields");
        insertChildOrdered(settings.documentElement, updateFields, SETTINGS_ORDER);
      }
      setWordAttribute(updateFields, "val", "true");
      doc.package.setXml("word/settings.xml", settings);
      return [{ message: "设置打开文档时自动更新目录域" }];
    },
  },
  {
    id: "docx-table-header",
    label: "表格跨页标题",
    description: "多行表格首行重复标题行，各行禁止跨页断行。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const table of await doc.tables()) {
        if (table.rows.length < 2) continue;
        const missingHeader = !table.rows[0].header;
        const splitRows = table.rows.filter((row) => !row.cantSplit).length;
        if (!missingHeader && splitRows === 0) continue;
        const details: string[] = [];
        if (missingHeader) details.push("首行未设置标题行重复");
        if (splitRows > 0) details.push(splitRows + " 行未禁止跨页断行");
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "第 " + (table.index + 1) + " 个多行表格" + details.join("，") + "。",
        });
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const table of await doc.tables()) {
        if (table.rows.length < 2) continue;
        for (const row of table.rows) {
          const properties = ensureRowProperties(doc.document, row.element);
          if (row.index === 0 && !row.header) {
            const header = createWordElement(doc.document, "tblHeader");
            setWordAttribute(header, "val", "true");
            insertChildOrdered(properties, header, TRPR_ORDER);
            changed += 1;
          }
          if (!row.cantSplit) {
            const cantSplit = createWordElement(doc.document, "cantSplit");
            setWordAttribute(cantSplit, "val", "true");
            insertChildOrdered(properties, cantSplit, TRPR_ORDER);
            changed += 1;
          }
        }
      }
      if (changed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [{ message: "为多行表格补全标题行重复与禁止断行设置（" + changed + " 处）" }];
    },
  },
  {
    id: "docx-comments-revisions",
    label: "批注与修订",
    description: "定稿前应处理或删除批注与修订痕迹。",
    category: "content",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const comments = await doc.comments();
      const commentCount = comments ? elements(comments, "comment").length : 0;
      if (commentCount > 0) {
        findings.push({
          severity: "warning",
          part: "word/comments.xml",
          message: "文档包含 " + commentCount + " 条批注，定稿前应处理或删除。",
        });
      }
      const inserted = elements(doc.document, "ins").length;
      const deleted = elements(doc.document, "del").length;
      if (inserted > 0 || deleted > 0) {
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "文档包含修订痕迹：插入 " + inserted + " 处、删除 " + deleted + " 处。",
        });
      }
      return findings;
    },
  },
  {
    id: "docx-broken-reference",
    label: "失效引用",
    description: "正文出现「错误! 未找到引用源」等未能解析的交叉引用占位文本。",
    category: "content",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const pattern =
        /(?:错误[!！]\s*未找到引用源|Error[!！]\s*Reference source not found|未找到引用源|Reference source not found)/gi;
      const matches = docxText(doc.document.documentElement).match(pattern) ?? [];
      if (matches.length === 0) return [];
      return [
        {
          severity: "error",
          part: MAIN_DOCUMENT_PART,
          message: "正文中存在 " + matches.length + " 处失效引用：" + compactList(Array.from(new Set(matches)), 3),
        },
      ];
    },
  },
  {
    id: "docx-heading-style",
    label: "手动标题",
    description: "直接加粗且字号不小于 14pt 的段落应改用标题样式，便于生成目录。",
    category: "suggestion",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const paragraph of await doc.bodyParagraphs()) {
        const text = paragraph.text.trim();
        if (!text || paragraph.heading) continue;
        const runs = paragraph.runs.filter((run) => run.text.trim());
        if (runs.length === 0) continue;
        if (!runs.every((run) => run.bold)) continue;
        const size = Math.max(...runs.map((run) => run.sizePt ?? 0));
        if (size < 14) continue;
        findings.push({
          severity: "info",
          part: MAIN_DOCUMENT_PART,
          message:
            "第 " +
            (paragraph.index + 1) +
            " 段「" +
            snippet(text) +
            "」以 " +
            size +
            "pt 加粗模拟标题，建议改用标题样式。",
        });
      }
      return findings;
    },
  },
  {
    id: "docx-caption",
    label: "图表题注",
    description: "图片与多行表格应有图/表编号或 SEQ 域题注，便于交叉引用。",
    category: "suggestion",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const blocks = doc.bodyBlocks();
      const uncaptioned: string[] = [];
      let figures = 0;
      let tables = 0;
      for (let index = 0; index < blocks.length; index += 1) {
        const block = blocks[index];
        if (block.localName === "p" && paragraphHasDrawing(block)) {
          figures += 1;
          if (!isCaptionParagraph(block) && !hasNearbyCaption(blocks, index)) {
            uncaptioned.push("第 " + figures + " 张图片");
          }
        } else if (block.localName === "tbl") {
          tables += 1;
          if (!hasNearbyCaption(blocks, index)) uncaptioned.push("第 " + tables + " 个表格");
        }
      }
      if (uncaptioned.length === 0) return [];
      return [
        {
          severity: "info",
          part: MAIN_DOCUMENT_PART,
          message:
            "有 " + uncaptioned.length + " 个图片或表格缺少题注（图/表编号或 SEQ 域）：" + compactList(uncaptioned, 4),
        },
      ];
    },
  },
  {
    id: "docx-confidential-mark",
    label: "机密性标识",
    description: "页眉或页脚应包含社外秘、内部资料、Confidential 等标识。",
    category: "content",
    format: "docx",
    fixable: false,
    defaultOn: false,
    async run(doc) {
      const parts = await doc.headerFooterParts();
      if (await hasConfidentialMark(doc.package, parts)) return [];
      return [
        {
          severity: "info",
          part: parts[0] ?? "word/document.xml",
          message: "页眉页脚未发现机密性标识。",
        },
      ];
    },
  },
  {
    id: "docx-sensitive-info",
    label: "客户信息",
    description: "启发式检查正文中的邮箱、电话与公司名，可能误报；仅提示，不自动删除。",
    category: "content",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const matches: SensitiveMatch[] = [];
      for (const paragraph of await doc.paragraphs()) {
        matches.push(...findSensitiveInfo(paragraph.text));
      }
      const summary = summarizeSensitiveMatches(matches);
      if (!summary) return [];
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "正文疑似包含 " + summary + "。启发式检查，可能误报；仅提示，不自动删除。",
        },
      ];
    },
  },
  {
    id: "docx-empty-paragraph-runs",
    label: "连续空段落",
    description: "正文连续 3 个以上的纯空段落会留下多余留白或空白页，修复时折叠为 1 个空段落。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const runs = blankParagraphRuns(doc);
      if (runs.length === 0) return [];
      const total = runs.reduce((sum, run) => sum + run.length, 0);
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "正文有 " +
            runs.length +
            " 处连续 " +
            BLANK_RUN_MIN +
            " 个以上的空段落（共 " +
            total +
            " 段），会留下多余留白或空白页。",
        },
      ];
    },
    async fix(doc) {
      const runs = blankParagraphRuns(doc);
      let removed = 0;
      for (const run of runs) {
        for (const paragraph of run.slice(1)) {
          paragraph.parentNode?.removeChild(paragraph);
          removed += 1;
        }
      }
      if (removed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message: "将 " + runs.length + " 处连续空段落折叠为单个空段落（删除 " + removed + " 段）",
        },
      ];
    },
  },
  {
    id: "docx-manual-page-break",
    label: "空段与分页",
    description: "紧邻分页段落的空段落组应删除，分页改为后续段落的段前分页（pageBreakBefore）。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const groups = manualPageBreakGroups(doc);
      if (groups.length === 0) return [];
      return groups.map((group) => ({
        severity: "info",
        part: MAIN_DOCUMENT_PART,
        message:
          "正文有 " + group.blanks.length + " 个连续空段落紧邻分页段落，空段落会被删除，分页改为后续段落的段前分页。",
      }));
    },
    async fix(doc) {
      const groups = manualPageBreakGroups(doc);
      if (groups.length === 0) return [];
      let removed = 0;
      let converted = 0;
      for (const group of groups) {
        for (const blank of group.blanks) {
          blank.parentNode?.removeChild(blank);
          removed += 1;
        }
        const following = group.following;
        for (const pageBreak of leadingPageBreaks(following)) {
          pageBreak.parentNode?.removeChild(pageBreak);
        }
        let properties = firstChild(following, "pPr");
        if (!properties) {
          properties = createWordElement(doc.document, "pPr");
          following.insertBefore(properties, following.firstChild);
        }
        const pageBreakBefore = firstChild(properties, "pageBreakBefore");
        if (!pageBreakBefore) {
          const created = createWordElement(doc.document, "pageBreakBefore");
          insertChildOrdered(properties, created, PPR_ORDER);
        } else if (!wordOn(pageBreakBefore)) {
          setWordAttribute(pageBreakBefore, "val", "true");
        }
        converted += 1;
      }
      if (removed === 0 && converted === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message: "删除 " + removed + " 个紧邻分页段的空段落，并将 " + converted + " 处分页保留为后续段落的段前分页",
        },
      ];
    },
  },
  {
    id: "docx-section-margins",
    label: "分节页边距",
    description: "多个节的页边距应保持一致（容差 " + SECTION_MARGIN_TOLERANCE + " twip），修复时统一为第一节的页边距。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const sections = doc.sections();
      if (sections.length < 2) return [];
      const first = sections[0];
      const differing = sections
        .slice(1)
        .map((section) => ({ section, differences: marginDifferences(first, section) }))
        .filter((entry) => entry.differences.length > 0);
      if (differing.length === 0) return [];
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "文档有 " +
            sections.length +
            " 个节，其中 " +
            differing.length +
            " 个节的页边距与第 1 节不一致：" +
            compactList(
              differing.map(
                (entry) => "第 " + (entry.section.index + 1) + " 节（" + entry.differences.join("、") + "）",
              ),
              4,
            ),
          detail: detailOf(
            differing.map(
              (entry) =>
                "第 " +
                (entry.section.index + 1) +
                " 节：" +
                marginsText(entry.section.margins) +
                "（第 1 节：" +
                marginsText(first.margins) +
                "）",
            ),
            differing.length,
          ),
        },
      ];
    },
    async fix(doc) {
      const sections = doc.sections();
      if (sections.length < 2) return [];
      const first = sections[0];
      let changed = 0;
      for (const section of sections.slice(1)) {
        if (marginDifferences(first, section).length === 0) continue;
        let pageMargins = firstChild(section.element, "pgMar");
        if (!pageMargins) {
          pageMargins = createWordElement(doc.document, "pgMar");
          insertChildOrdered(section.element, pageMargins, SECTPR_ORDER);
        }
        for (const [key] of SECTION_MARGIN_KEYS) {
          setWordAttribute(pageMargins, key, String(first.margins[key]));
        }
        changed += 1;
      }
      if (changed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message:
            "将 " +
            changed +
            " 个节的页边距统一为第 1 节（上 " +
            twipsToCm(first.margins.top) +
            "、下 " +
            twipsToCm(first.margins.bottom) +
            "、左 " +
            twipsToCm(first.margins.left) +
            "、右 " +
            twipsToCm(first.margins.right) +
            "）",
        },
      ];
    },
  },
  {
    id: "docx-table-width",
    label: "表格宽度",
    description: "表格宽度不应超过正文文本宽度；修复时改为 100% 宽度并允许自动调整布局。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const textWidth = doc.textWidthTwips();
      if (textWidth <= 0) return [];
      const findings: RuleFinding[] = [];
      for (const table of await doc.tables()) {
        if (table.nested) continue;
        const reason = tableOverflowReason(table, textWidth);
        if (!reason) continue;
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "第 " + (table.index + 1) + " 个表格超出正文文本宽度：" + reason + "。",
          detail: detailOf(
            [
              "第 " +
                (table.index + 1) +
                " 个表格：宽 " +
                tableWidthText(table) +
                "；列宽 " +
                tableColumnWidths(table) +
                "；正文宽 " +
                twipsToCm(textWidth),
            ],
            1,
          ),
        });
        if (findings.length >= 6) break;
      }
      return findings;
    },
    async fix(doc) {
      const textWidth = doc.textWidthTwips();
      if (textWidth <= 0) return [];
      let changed = 0;
      for (const table of await doc.tables()) {
        if (table.nested) continue;
        if (!tableOverflowReason(table, textWidth)) continue;
        const tableElement = table.element;
        let properties = firstChild(tableElement, "tblPr");
        if (!properties) {
          properties = createWordElement(doc.document, "tblPr");
          tableElement.insertBefore(properties, tableElement.firstChild);
        }
        let width = firstChild(properties, "tblW");
        if (!width) {
          width = createWordElement(doc.document, "tblW");
          insertChildOrdered(properties, width, TBLPR_ORDER);
        }
        setWordAttribute(width, "type", "pct");
        setWordAttribute(width, "w", "5000");
        let layout = firstChild(properties, "tblLayout");
        if (!layout) {
          layout = createWordElement(doc.document, "tblLayout");
          insertChildOrdered(properties, layout, TBLPR_ORDER);
        }
        setWordAttribute(layout, "type", "autofit");
        changed += 1;
      }
      if (changed === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [{ message: "将 " + changed + " 个超宽表格设为正文宽度的 100% 并允许自动调整布局" }];
    },
  },
  {
    id: "docx-font-size-count",
    label: "字号数量",
    description: "正文显式字号超过 " + FONT_SIZE_LIMIT + " 种时版式容易失控，建议压到 " + FONT_SIZE_LIMIT + " 种以内。",
    category: "format",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const sizes = new Map<number, { count: number; example: string }>();
      for (const paragraph of await doc.bodyParagraphs()) {
        for (const run of paragraph.runs) {
          if (run.sizePt === null || !run.text.trim()) continue;
          const entry = sizes.get(run.sizePt) ?? { count: 0, example: run.text };
          entry.count += 1;
          sizes.set(run.sizePt, entry);
        }
      }
      if (sizes.size <= FONT_SIZE_LIMIT) return [];
      const sorted = Array.from(sizes.keys()).sort((left, right) => left - right);
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "正文使用了 " +
            sizes.size +
            " 种显式字号（" +
            compactList(
              sorted.map((size) => size + "pt"),
              8,
            ) +
            "），建议压到 " +
            FONT_SIZE_LIMIT +
            " 种以内。",
          detail: detailOf(
            sorted.map((size) => {
              const entry = sizes.get(size) as { count: number; example: string };
              return size + "pt（" + entry.count + " 处）：「" + safeText(entry.example, 24) + "」";
            }),
            sorted.length,
          ),
        },
      ];
    },
  },
  {
    id: "docx-color-count",
    label: "颜色数量",
    description: "正文以蓝色系为主，且不超过三种非中性色。",
    category: "format",
    format: "docx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const colors = new Map<string, Rgb>();
      for (const paragraph of await doc.bodyParagraphs()) {
        for (const run of paragraph.runs) {
          if (!run.text.trim()) continue;
          const properties = firstChild(run.element, "rPr");
          const colorElement = properties ? firstChild(properties, "color") : null;
          const value = wordAttribute(colorElement, "val")?.trim();
          if (!value || value.toLowerCase() === "auto" || !/^[0-9a-f]{6}$/i.test(value)) continue;
          const rgb = parseRgb(value);
          if (!rgb || isNeutralColor(rgb)) continue;
          colors.set(toHex(rgb), rgb);
        }
      }
      const findings: RuleFinding[] = [];
      if (colors.size > 3) {
        findings.push({
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message: "正文使用了 " + colors.size + " 种非中性色：" + compactList(Array.from(colors.keys())),
        });
      }
      if (colors.size > 0 && !Array.from(colors.values()).some((rgb) => isBlueHue(rgb))) {
        findings.push({
          severity: "info",
          part: MAIN_DOCUMENT_PART,
          message: "正文没有使用蓝色系主色，默认要求为蓝色系。",
        });
      }
      return findings;
    },
  },
  {
    id: "docx-page-number",
    label: "页码",
    description: "段落超过 " + PAGE_NUMBER_MIN_PARAGRAPHS + " 个的长文档应在页眉页脚放置 PAGE 页码域。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      if (!(await isPageNumberDocument(doc))) return [];
      const fields = await doc.headerFooterFields();
      const hasPageField = fields.some((entry) =>
        entry.instructions.some((instruction) => PAGE_FIELD_PATTERN.test(instruction)),
      );
      if (hasPageField) return [];
      return [
        {
          severity: "warning",
          part: fields[0]?.part ?? MAIN_DOCUMENT_PART,
          message:
            "正文段落超过 " +
            PAGE_NUMBER_MIN_PARAGRAPHS +
            " 个，但页眉页脚中没有 PAGE 页码域，打印或外发后不便引用页码。",
        },
      ];
    },
    async fix(doc) {
      if (!(await isPageNumberDocument(doc))) return [];
      let relationships = await doc.package.relationships(MAIN_DOCUMENT_PART);
      const relationshipTargets = new Map<string, string>();
      if (relationships) {
        for (const relationship of elements(relationships, "Relationship")) {
          const id = relationship.getAttribute("Id");
          const target = relationship.getAttribute("Target");
          if (id && target) relationshipTargets.set(id, target);
        }
      }
      const pageParts = new Set<string>();
      const partHasPageField = async (part: string): Promise<boolean> => {
        if (pageParts.has(part)) return true;
        if (!doc.package.has(part)) return false;
        if (!hasPageField(await doc.xml(part))) return false;
        pageParts.add(part);
        return true;
      };
      const nextFooterPart = (): string => {
        let index = 1;
        while (doc.package.has("word/footer" + index + ".xml")) index += 1;
        return "word/footer" + index + ".xml";
      };
      const addRelationshipsEntry = (part: string): string => {
        if (!relationships) relationships = parseXml(createRelationshipsXml());
        const relationshipId = addFooterRelationship(relationships, part);
        doc.package.setXml(relationshipsPath(MAIN_DOCUMENT_PART), relationships);
        return relationshipId;
      };

      let modifiedSections = 0;
      let createdFooters = 0;
      let reusedFooters = 0;
      let previousHeader: string | null = null;
      let previousFooter: string | null = null;
      for (const element of currentSectionElements(doc)) {
        const headerReference = defaultReference(element, "headerReference");
        const footerReference = defaultReference(element, "footerReference");
        const explicitHeader = referencePart(headerReference, relationshipTargets);
        const explicitFooter = referencePart(footerReference, relationshipTargets);
        const effectiveHeader: string | null = headerReference ? explicitHeader : previousHeader;
        const effectiveFooter: string | null = footerReference ? explicitFooter : previousFooter;

        const headerHasPage = effectiveHeader ? await partHasPageField(effectiveHeader) : false;
        const footerHasPage = effectiveFooter ? await partHasPageField(effectiveFooter) : false;
        if (headerHasPage || footerHasPage) {
          previousHeader = effectiveHeader;
          previousFooter = effectiveFooter;
          continue;
        }

        let activeFooter: string;
        if (footerReference && explicitFooter) {
          const footerDoc = doc.package.has(explicitFooter)
            ? await doc.xml(explicitFooter)
            : parseXml(createFooterXml());
          appendPageField(footerDoc);
          doc.package.setXml(explicitFooter, footerDoc);
          await ensureFooterContentType(doc, explicitFooter);
          activeFooter = explicitFooter;
          reusedFooters += 1;
        } else if (!footerReference && effectiveFooter && doc.package.has(effectiveFooter)) {
          const inheritedFooter = await doc.xml(effectiveFooter);
          const copiedFooter = parseXml(serializeXml(inheritedFooter));
          appendPageField(copiedFooter);
          const part = nextFooterPart();
          doc.package.setXml(part, copiedFooter);
          const relationshipId = addRelationshipsEntry(part);
          await ensureFooterContentType(doc, part);
          addFooterReference(doc.document, element, relationshipId);
          activeFooter = part;
          createdFooters += 1;
        } else {
          const part = nextFooterPart();
          doc.package.setXml(part, parseXml(createFooterXml()));
          const relationshipId = addRelationshipsEntry(part);
          await ensureFooterContentType(doc, part);
          if (footerReference) setFooterReferenceId(doc.document, footerReference, relationshipId);
          else addFooterReference(doc.document, element, relationshipId);
          activeFooter = part;
          createdFooters += 1;
        }
        pageParts.add(activeFooter);
        ensureDecimalPageNumbers(doc.document, element);
        modifiedSections += 1;
        previousHeader = effectiveHeader;
        previousFooter = activeFooter;
      }

      if (modifiedSections === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message:
            "为 " +
            modifiedSections +
            " 个缺少 PAGE 页码域的节补充页脚（新建 " +
            createdFooters +
            " 个页脚，复用 " +
            reusedFooters +
            " 个页脚）",
        },
      ];
    },
  },
  {
    id: "docx-inline-image-width",
    label: "图片宽度",
    description: "内嵌图片不应宽于正文文本宽度；修复时按比例缩放到正文宽度并同步显示尺寸。",
    category: "format",
    format: "docx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const textWidthEmu = doc.textWidthTwips() * EMU_PER_TWIP;
      if (textWidthEmu <= 0) return [];
      const images = oversizedImages(doc, textWidthEmu);
      if (images.length === 0) return [];
      const widest = Math.max(...images.map((image) => image.cx));
      return [
        {
          severity: "warning",
          part: MAIN_DOCUMENT_PART,
          message:
            "有 " +
            images.length +
            " 张内嵌图片宽于正文文本宽度（最宽 " +
            (widest / 914400).toFixed(2) +
            " 英寸，正文宽 " +
            (textWidthEmu / 914400).toFixed(2) +
            " 英寸）。",
          detail: detailOf(
            images.map(
              (image, index) =>
                "第 " +
                (index + 1) +
                " 张：" +
                (image.cx / 914400).toFixed(2) +
                "×" +
                (image.cy / 914400).toFixed(2) +
                " 英寸（正文宽 " +
                (textWidthEmu / 914400).toFixed(2) +
                " 英寸）",
            ),
            images.length,
          ),
        },
      ];
    },
    async fix(doc) {
      const textWidthEmu = doc.textWidthTwips() * EMU_PER_TWIP;
      if (textWidthEmu <= 0) return [];
      const images = oversizedImages(doc, textWidthEmu);
      for (const image of images) {
        const cy = Math.max(1, Math.round((image.cy * textWidthEmu) / image.cx));
        image.extent.setAttribute("cx", String(textWidthEmu));
        image.extent.setAttribute("cy", String(cy));
        for (const ext of elements(image.drawing, "ext")) {
          if (Number(ext.getAttribute("cx")) !== image.cx || Number(ext.getAttribute("cy")) !== image.cy) continue;
          ext.setAttribute("cx", String(textWidthEmu));
          ext.setAttribute("cy", String(cy));
        }
      }
      if (images.length === 0) return [];
      doc.package.setXml(MAIN_DOCUMENT_PART, doc.document);
      return [
        {
          message:
            "将 " +
            images.length +
            " 张超宽图片按比例缩放到正文宽度（" +
            (textWidthEmu / 914400).toFixed(2) +
            " 英寸）",
        },
      ];
    },
  },
];

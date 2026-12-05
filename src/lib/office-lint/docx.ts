import type { OfficeDocument } from "./types";
import { OfficePackage } from "./package";
import { children, elements, firstChild, firstElement, resolvePartPath } from "./xml";

/** WordprocessingML main namespace. */
export const WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** Main document part of a .docx / .docm package. */
export const MAIN_DOCUMENT_PART = "word/document.xml";

const DOCUMENT_POSITION_FOLLOWING = 4;

/**
 * Elements whose text is not part of the visible document flow: field
 * instructions, deleted revisions, phonetic guides and reference anchors.
 */
const SKIPPED_TEXT_ELEMENTS = new Set([
  "instrText",
  "delText",
  "rPh",
  "phoneticPr",
  "del",
  "moveFrom",
  "commentReference",
  "footnoteReference",
  "endnoteReference",
]);

/** Child order of `<w:pPr>` as this module inserts elements into it. */
export const PPR_ORDER = [
  "pStyle",
  "keepNext",
  "keepLines",
  "pageBreakBefore",
  "framePr",
  "widowControl",
  "numPr",
  "suppressLineNumbers",
  "pBdr",
  "shd",
  "tabs",
  "suppressAutoHyphens",
  "kinsoku",
  "wordWrap",
  "overflowPunct",
  "topLinePunct",
  "autoSpaceDE",
  "autoSpaceDN",
  "bidi",
  "adjustRightInd",
  "snapToGrid",
  "spacing",
  "ind",
  "contextualSpacing",
  "mirrorIndents",
  "suppressOverlap",
  "jc",
  "textDirection",
  "textAlignment",
  "textboxTightWrap",
  "outlineLvl",
  "divId",
  "cnfStyle",
  "rPr",
  "sectPr",
  "pPrChange",
];

/** Child order of `<w:rPr>` as this module inserts elements into it. */
export const RPR_ORDER = [
  "rStyle",
  "rFonts",
  "b",
  "bCs",
  "i",
  "iCs",
  "caps",
  "smallCaps",
  "strike",
  "dstrike",
  "outline",
  "shadow",
  "emboss",
  "imprint",
  "noProof",
  "snapToGrid",
  "vanish",
  "webHidden",
  "color",
  "spacing",
  "w",
  "kern",
  "position",
  "sz",
  "szCs",
  "highlight",
  "u",
  "effect",
  "bdr",
  "shd",
  "fitText",
  "vertAlign",
  "rtl",
  "cs",
  "em",
  "lang",
  "eastAsianLayout",
  "specVanish",
  "oMath",
];

/** Child order of `<w:trPr>` as this module inserts elements into it. */
export const TRPR_ORDER = [
  "cnfStyle",
  "divId",
  "gridBefore",
  "gridAfter",
  "wBefore",
  "wAfter",
  "cantSplit",
  "trHeight",
  "tblHeader",
  "tblCellSpacing",
  "jc",
  "hidden",
];

/** Child order of `<w:tblPr>` for the elements this module writes. */
export const TBLPR_ORDER = [
  "tblStyle",
  "tblpPr",
  "tblOverlap",
  "bidiVisual",
  "tblStyleRowBandSize",
  "tblStyleColBandSize",
  "tblW",
  "jc",
  "tblCellSpacing",
  "tblInd",
  "tblBorders",
  "shd",
  "tblLayout",
  "tblCellMar",
  "tblLook",
  "tblCaption",
  "tblDescription",
  "tblPrChange",
];

/** Child order of `<w:sectPr>` for the elements this module writes. */
export const SECTPR_ORDER = [
  "headerReference",
  "footerReference",
  "footnotePr",
  "endnotePr",
  "type",
  "pgSz",
  "pgMar",
  "paperSrc",
  "pgBorders",
  "lnNumType",
  "pgNumType",
  "cols",
  "formProt",
  "vAlign",
  "noEndnote",
  "titlePg",
  "textDirection",
  "bidi",
  "rtlGutter",
  "docGrid",
  "printerSettings",
  "sectPrChange",
];

/** Partial child order of `<w:settings>` for the elements this module writes. */
export const SETTINGS_ORDER = [
  "writeProtection",
  "view",
  "zoom",
  "defaultTabStop",
  "autoHyphenation",
  "characterSpacingControl",
  "updateFields",
  "compat",
  "rsids",
  "mathPr",
  "themeFontLang",
  "clrSchemeMapping",
  "shapeDefaults",
  "decimalSymbol",
  "listSeparator",
];

export interface DocxFontSet {
  ascii: string | null;
  hAnsi: string | null;
  eastAsia: string | null;
}

export interface DocxRunInfo {
  element: Element;
  part: string;
  paragraphIndex: number;
  /** Visible text only: field instructions and deleted revisions are skipped. */
  text: string;
  bold: boolean;
  sizePt: number | null;
  fonts: DocxFontSet;
  hasDrawing: boolean;
}

export interface DocxParagraphInfo {
  element: Element;
  part: string;
  index: number;
  text: string;
  styleId: string | null;
  styleName: string | null;
  heading: boolean;
  hasDrawing: boolean;
  runs: DocxRunInfo[];
}

export interface DocxTableCellInfo {
  element: Element;
  text: string;
  paragraphs: Element[];
}

export interface DocxTableRowInfo {
  element: Element;
  index: number;
  /** First table row is marked to repeat across pages (`<w:tblHeader/>`). */
  header: boolean;
  /** Row is protected from splitting across pages (`<w:cantSplit/>`). */
  cantSplit: boolean;
  cells: DocxTableCellInfo[];
}

export interface DocxTableInfo {
  element: Element;
  part: string;
  index: number;
  rows: DocxTableRowInfo[];
  text: string;
  /** `w:tblW/@w:type`; null when the table has no width declaration. */
  widthType: string | null;
  /** `w:tblW/@w` in twips (dxa) or fiftieths of a percent (pct); null when absent. */
  width: number | null;
  /** Sum of `w:tblGrid/w:gridCol/@w`, or null when the grid is missing. */
  gridWidth: number | null;
  /** `w:tblLayout/@w:type` ("autofit" or "fixed"); null when absent. */
  layoutType: string | null;
  /** True when the table is nested inside a table cell, so its width is relative to the cell. */
  nested: boolean;
}

/** Page margins in twips, as stored by `<w:pgMar>`. */
export interface DocxPageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
  header: number;
  footer: number;
  gutter: number;
}

/** Effective page setup of a section, in twips. */
export interface DocxPageGeometry {
  pageWidth: number;
  pageHeight: number;
  orient: string | null;
  margins: DocxPageMargins;
}

export interface DocxSectionInfo extends DocxPageGeometry {
  element: Element;
  part: string;
  index: number;
}

/** A4 page size and Word's default 1-inch page margin, used when a section omits them. */
export const DEFAULT_PAGE_WIDTH = 11906;
export const DEFAULT_PAGE_HEIGHT = 16838;
export const DEFAULT_PAGE_MARGIN = 1440;
export const DEFAULT_HEADER_FOOTER_DISTANCE = 720;

/** Read a WordprocessingML attribute independent of the prefix used in the part. */
export function wordAttribute(element: Element | null, name: string): string | null {
  if (!element) return null;
  const namespaced = element.getAttributeNS(WORD_NAMESPACE, name);
  if (namespaced !== null) return namespaced;
  return element.hasAttribute("w:" + name) ? element.getAttribute("w:" + name) : null;
}

/** OOXML on/off value: absent `w:val` means true. */
export function wordOn(element: Element | null): boolean {
  if (!element) return false;
  const value = wordAttribute(element, "val");
  if (value === null) return true;
  return value !== "0" && value.toLowerCase() !== "false" && value.toLowerCase() !== "off";
}

export function createWordElement(doc: Document, localName: string): Element {
  return doc.createElementNS(WORD_NAMESPACE, "w:" + localName);
}

export function setWordAttribute(element: Element, name: string, value: string): void {
  element.setAttributeNS(WORD_NAMESPACE, "w:" + name, value);
}

const HEADING_STYLE_ID = /^(?:Heading[1-9]?|Title|Subtitle|标题[1-9]?|見出し[1-9]?|Titre[1-9]?)$/i;
const HEADING_STYLE_NAME = /^(?:heading\s*[1-9]?|title|subtitle|标题\s*[1-9]?|見出し\s*[1-9]?)$/i;

/** Heading-like styles by style id, or by visible style name for localized documents. */
export function isHeadingStyle(styleId: string | null, styleName: string | null): boolean {
  if (styleId && HEADING_STYLE_ID.test(styleId.trim())) return true;
  return Boolean(styleName && HEADING_STYLE_NAME.test(styleName.trim()));
}

export function paragraphHasDrawing(element: Element): boolean {
  return (
    firstElement(element, "drawing") !== null ||
    firstElement(element, "pict") !== null ||
    firstElement(element, "object") !== null
  );
}

export function paragraphHasPageBreak(element: Element): boolean {
  if (elements(element, "br").some((br) => wordAttribute(br, "type") === "page")) return true;
  const properties = firstChild(element, "pPr");
  return wordOn(properties ? firstChild(properties, "pageBreakBefore") : null);
}

/** Page breaks that appear after the last visible content of a paragraph. */
export function trailingPageBreaks(element: Element): Element[] {
  const breaks: Element[] = [];
  const state: { lastContent: Element | null } = { lastContent: null };
  const visit = (node: Node) => {
    if (node.nodeType !== 1) return;
    const current = node as Element;
    if (current.localName === "pPr") return;
    if (current.localName === "t") {
      if ((current.textContent ?? "").trim()) state.lastContent = current;
      return;
    }
    if (paragraphNodeHasContent(current)) {
      state.lastContent = current;
      return;
    }
    if (current.localName === "br" && wordAttribute(current, "type") === "page") {
      breaks.push(current);
      return;
    }
    for (const child of Array.from(current.childNodes)) visit(child);
  };
  for (const child of Array.from(element.childNodes)) visit(child);
  if (!state.lastContent) return [];
  const anchor = state.lastContent;
  return breaks.filter((br) => (anchor.compareDocumentPosition(br) & DOCUMENT_POSITION_FOLLOWING) !== 0);
}

function paragraphNodeHasContent(element: Element): boolean {
  return element.localName === "drawing" || element.localName === "pict" || element.localName === "object";
}

/** Visible text of any WordprocessingML fragment. */
export function docxText(element: Element): string {
  return paragraphTextParts(element, false)
    .map((textElement) => textElement.textContent ?? "")
    .join("");
}

/** Visible text of a paragraph, ignoring paragraphs nested inside text boxes. */
export function paragraphText(element: Element): string {
  return paragraphTextElements(element)
    .map((textElement) => textElement.textContent ?? "")
    .join("");
}

/** `<w:t>` nodes of a paragraph in document order, excluding nested paragraphs. */
export function paragraphTextElements(element: Element): Element[] {
  return paragraphTextParts(element, true);
}

function paragraphTextParts(element: Element, skipNestedParagraphs: boolean): Element[] {
  const result: Element[] = [];
  if (element.localName === "t") {
    result.push(element);
    return result;
  }
  const visit = (node: Node) => {
    if (node.nodeType !== 1) return;
    const current = node as Element;
    if (SKIPPED_TEXT_ELEMENTS.has(current.localName)) return;
    if (current.localName === "t") {
      result.push(current);
      return;
    }
    if (skipNestedParagraphs && current.localName === "p") return;
    for (const child of Array.from(current.childNodes)) visit(child);
  };
  for (const child of Array.from(element.childNodes)) visit(child);
  return result;
}

function owningParagraph(element: Element): Element | null {
  let current: Node | null = element.parentNode;
  while (current) {
    if (current.nodeType === 1 && (current as Element).localName === "p") return current as Element;
    current = current.parentNode;
  }
  return null;
}

function runInfo(part: string, paragraphIndex: number, element: Element): DocxRunInfo {
  const properties = firstChild(element, "rPr");
  const fontsElement = properties ? firstChild(properties, "rFonts") : null;
  const size = Number(wordAttribute(properties ? firstChild(properties, "sz") : null, "val"));
  return {
    element,
    part,
    paragraphIndex,
    text: paragraphText(element),
    bold: wordOn(properties ? firstChild(properties, "b") : null),
    sizePt: Number.isFinite(size) && size > 0 ? size / 2 : null,
    fonts: {
      ascii: wordAttribute(fontsElement, "ascii"),
      hAnsi: wordAttribute(fontsElement, "hAnsi"),
      eastAsia: wordAttribute(fontsElement, "eastAsia"),
    },
    hasDrawing: paragraphHasDrawing(element),
  };
}

function paragraphInfo(part: string, index: number, element: Element, styles: Map<string, string>): DocxParagraphInfo {
  const properties = firstChild(element, "pPr");
  const styleId = wordAttribute(properties ? firstChild(properties, "pStyle") : null, "val");
  const styleName = styleId ? (styles.get(styleId) ?? null) : null;
  const runs: DocxRunInfo[] = [];
  for (const run of elements(element, "r")) {
    if (owningParagraph(run) !== element) continue;
    runs.push(runInfo(part, index, run));
  }
  return {
    element,
    part,
    index,
    text: paragraphText(element),
    styleId,
    styleName,
    heading: isHeadingStyle(styleId, styleName),
    hasDrawing: paragraphHasDrawing(element),
    runs,
  };
}

function numericWordAttribute(element: Element | null, name: string): number | null {
  const value = wordAttribute(element, name);
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasAncestorElement(element: Element, localName: string): boolean {
  let current: Node | null = element.parentNode;
  while (current) {
    if (current.nodeType === 1 && (current as Element).localName === localName) return true;
    current = current.parentNode;
  }
  return false;
}

function tableWidth(element: Element): Pick<DocxTableInfo, "widthType" | "width" | "gridWidth" | "layoutType"> {
  const properties = firstChild(element, "tblPr");
  const width = properties ? firstChild(properties, "tblW") : null;
  const layout = properties ? firstChild(properties, "tblLayout") : null;
  const grid = firstChild(element, "tblGrid");
  let gridWidth: number | null = null;
  if (grid) {
    let sum = 0;
    let columns = 0;
    for (const column of children(grid, "gridCol")) {
      const value = numericWordAttribute(column, "w");
      if (value === null) continue;
      sum += value;
      columns += 1;
    }
    if (columns > 0) gridWidth = sum;
  }
  return {
    widthType: wordAttribute(width, "type"),
    width: numericWordAttribute(width, "w"),
    gridWidth,
    layoutType: wordAttribute(layout, "type"),
  };
}

function tableInfo(part: string, index: number, element: Element): DocxTableInfo {
  const rows = children(element, "tr").map((rowElement, rowIndex) => {
    const properties = firstChild(rowElement, "trPr");
    const cells = children(rowElement, "tc").map((cellElement) => ({
      element: cellElement,
      text: docxText(cellElement),
      paragraphs: children(cellElement, "p"),
    }));
    return {
      element: rowElement,
      index: rowIndex,
      header: wordOn(properties ? firstChild(properties, "tblHeader") : null),
      cantSplit: wordOn(properties ? firstChild(properties, "cantSplit") : null),
      cells,
    };
  });
  return {
    element,
    part,
    index,
    rows,
    text: rows.map((row) => row.cells.map((cell) => cell.text).join(" ")).join("\n"),
    ...tableWidth(element),
    nested: hasAncestorElement(element, "tc"),
  };
}

function sectionInfo(part: string, index: number, element: Element): DocxSectionInfo {
  const pageSize = firstChild(element, "pgSz");
  const pageMargins = firstChild(element, "pgMar");
  const margin = (name: keyof DocxPageMargins, fallback: number) => {
    const value = numericWordAttribute(pageMargins, name);
    return value === null ? fallback : value;
  };
  return {
    element,
    part,
    index,
    pageWidth: numericWordAttribute(pageSize, "w") ?? DEFAULT_PAGE_WIDTH,
    pageHeight: numericWordAttribute(pageSize, "h") ?? DEFAULT_PAGE_HEIGHT,
    orient: wordAttribute(pageSize, "orient"),
    margins: {
      top: margin("top", DEFAULT_PAGE_MARGIN),
      right: margin("right", DEFAULT_PAGE_MARGIN),
      bottom: margin("bottom", DEFAULT_PAGE_MARGIN),
      left: margin("left", DEFAULT_PAGE_MARGIN),
      header: margin("header", DEFAULT_HEADER_FOOTER_DISTANCE),
      footer: margin("footer", DEFAULT_HEADER_FOOTER_DISTANCE),
      gutter: margin("gutter", 0),
    },
  };
}

/**
 * Word (.docx) package model.
 *
 * Parses the main document part on open and exposes paragraphs, runs, tables,
 * sections, header/footer parts, settings and comments to rule modules. Every
 * accessor works on the shared mutable XML tree, so rules can both inspect and
 * rewrite the package.
 */
export class DocxDocument implements OfficeDocument {
  readonly kind = "docx" as const;
  readonly package: OfficePackage;
  document!: Document;

  private readonly partCache = new Map<string, Document>();
  private styleNamesCache: Map<string, string> | null = null;
  private headerFooterCache: string[] | null = null;

  constructor(officePackage: OfficePackage) {
    this.package = officePackage;
  }

  static async open(bytes: Uint8Array): Promise<DocxDocument> {
    const doc = new DocxDocument(await OfficePackage.open(bytes));
    doc.document = await doc.package.xml(MAIN_DOCUMENT_PART);
    return doc;
  }

  async xml(part: string): Promise<Document> {
    const cached = this.partCache.get(part);
    if (cached) return cached;
    const doc = await this.package.xml(part);
    this.partCache.set(part, doc);
    return doc;
  }

  async optionalXml(part: string): Promise<Document | null> {
    return this.package.has(part) ? this.xml(part) : null;
  }

  async save(): Promise<Uint8Array> {
    return this.package.save();
  }

  /** `<w:body>` of the main document part. */
  body(): Element | null {
    return firstChild(this.document.documentElement, "body");
  }

  /** Direct children of the body: paragraphs, tables, content controls and the section properties. */
  bodyBlocks(): Element[] {
    const body = this.body();
    if (!body) return [];
    return Array.from(body.childNodes).filter((node): node is Element => node.nodeType === 1);
  }

  private async partDocument(part: string): Promise<Document> {
    return part === MAIN_DOCUMENT_PART ? this.document : this.xml(part);
  }

  /** Style id to visible style name, from `word/styles.xml`. */
  async styleNames(): Promise<Map<string, string>> {
    if (this.styleNamesCache) return this.styleNamesCache;
    const styles = new Map<string, string>();
    const stylesPart = await this.package.optionalXml("word/styles.xml");
    if (stylesPart) {
      for (const style of elements(stylesPart, "style")) {
        const id = wordAttribute(style, "styleId");
        if (!id) continue;
        styles.set(id, wordAttribute(firstChild(style, "name"), "val") ?? "");
      }
    }
    this.styleNamesCache = styles;
    return styles;
  }

  /** Paragraphs of a part in document order, including paragraphs inside table cells. */
  async paragraphs(part: string = MAIN_DOCUMENT_PART): Promise<DocxParagraphInfo[]> {
    const partDoc = await this.partDocument(part);
    const styles = await this.styleNames();
    return elements(partDoc, "p").map((element, index) => paragraphInfo(part, index, element, styles));
  }

  /** Top-level body paragraphs only (no table-cell or text-box paragraphs). */
  async bodyParagraphs(): Promise<DocxParagraphInfo[]> {
    const styles = await this.styleNames();
    return this.bodyBlocks()
      .filter((block) => block.localName === "p")
      .map((element, index) => paragraphInfo(MAIN_DOCUMENT_PART, index, element, styles));
  }

  /** All runs of a part, flattened out of their paragraphs. */
  async runs(part: string = MAIN_DOCUMENT_PART): Promise<DocxRunInfo[]> {
    const paragraphs = await this.paragraphs(part);
    return paragraphs.flatMap((paragraph) => paragraph.runs);
  }

  /** Tables of a part, including nested tables. */
  async tables(part: string = MAIN_DOCUMENT_PART): Promise<DocxTableInfo[]> {
    const partDoc = await this.partDocument(part);
    return elements(partDoc, "tbl").map((element, index) => tableInfo(part, index, element));
  }

  /** Sections with their effective page size and margins (twips). */
  sections(part: string = MAIN_DOCUMENT_PART): DocxSectionInfo[] {
    return this.sectionProperties(part).map((element, index) => sectionInfo(part, index, element));
  }

  /** Effective page geometry of the first section; falls back to A4 with 1-inch margins. */
  pageGeometry(part: string = MAIN_DOCUMENT_PART): DocxPageGeometry {
    const first = this.sections(part)[0];
    if (first) {
      return {
        pageWidth: first.pageWidth,
        pageHeight: first.pageHeight,
        orient: first.orient,
        margins: { ...first.margins },
      };
    }
    return {
      pageWidth: DEFAULT_PAGE_WIDTH,
      pageHeight: DEFAULT_PAGE_HEIGHT,
      orient: null,
      margins: {
        top: DEFAULT_PAGE_MARGIN,
        right: DEFAULT_PAGE_MARGIN,
        bottom: DEFAULT_PAGE_MARGIN,
        left: DEFAULT_PAGE_MARGIN,
        header: DEFAULT_HEADER_FOOTER_DISTANCE,
        footer: DEFAULT_HEADER_FOOTER_DISTANCE,
        gutter: 0,
      },
    };
  }

  /** Width of the main text area in twips (page width minus the left and right margins). */
  textWidthTwips(part: string = MAIN_DOCUMENT_PART): number {
    const geometry = this.pageGeometry(part);
    return Math.max(0, geometry.pageWidth - geometry.margins.left - geometry.margins.right);
  }

  /** Section properties: the final body section and any paragraph-level section breaks. */
  sectionProperties(part: string = MAIN_DOCUMENT_PART): Element[] {
    const partDoc = part === MAIN_DOCUMENT_PART ? this.document : this.partCache.get(part);
    return partDoc ? elements(partDoc, "sectPr") : [];
  }

  /** Header and footer parts linked from `word/document.xml`. */
  async headerFooterParts(): Promise<string[]> {
    if (this.headerFooterCache) return this.headerFooterCache;
    const parts: string[] = [];
    const relationships = await this.package.relationships(MAIN_DOCUMENT_PART);
    if (relationships) {
      for (const relationship of elements(relationships, "Relationship")) {
        const type = relationship.getAttribute("Type") ?? "";
        if (!/\/(?:header|footer)$/.test(type)) continue;
        const target = relationship.getAttribute("Target");
        if (!target) continue;
        const part = resolvePartPath(MAIN_DOCUMENT_PART, target);
        if (this.package.has(part)) parts.push(part);
      }
    }
    if (parts.length === 0) {
      for (const name of this.package.parts("word/")) {
        if (/\/(?:header|footer)\d*\.xml$/.test(name)) parts.push(name);
      }
    }
    this.headerFooterCache = parts;
    return parts;
  }

  /** Field instructions in headers and footers: `w:instrText` text and `w:fldSimple/@w:instr`. */
  async headerFooterFields(): Promise<Array<{ part: string; instructions: string[] }>> {
    const result: Array<{ part: string; instructions: string[] }> = [];
    for (const part of await this.headerFooterParts()) {
      const partDoc = await this.xml(part);
      const instructions: string[] = [];
      for (const element of elements(partDoc, "instrText")) instructions.push(element.textContent ?? "");
      for (const element of elements(partDoc, "fldSimple")) instructions.push(wordAttribute(element, "instr") ?? "");
      result.push({ part, instructions });
    }
    return result;
  }

  /** Header/footer parts with their raw text. */
  async headerFooterTexts(): Promise<Array<{ part: string; text: string }>> {
    const result: Array<{ part: string; text: string }> = [];
    for (const part of await this.headerFooterParts()) {
      result.push({ part, text: docxText((await this.xml(part)).documentElement) });
    }
    return result;
  }

  async settings(): Promise<Document | null> {
    return this.package.optionalXml("word/settings.xml");
  }

  async comments(): Promise<Document | null> {
    return this.package.optionalXml("word/comments.xml");
  }

  /** True when `word/comments.xml` holds at least one comment. */
  async hasComments(): Promise<boolean> {
    const comments = await this.comments();
    return comments ? elements(comments, "comment").length > 0 : false;
  }

  async partText(part: string): Promise<string> {
    return docxText((await this.partDocument(part)).documentElement);
  }
}

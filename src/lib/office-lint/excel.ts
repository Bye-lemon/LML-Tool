import type { OfficeDocument } from "./types";
import { OfficePackage } from "./package";
import { children, elements, firstChild, firstElement, resolvePartPath, textOf } from "./xml";
import { indexedColor, parseRgb, parseThemeColors, type Rgb } from "./color";

export interface XlsxSheet {
  index: number;
  name: string;
  state: "visible" | "hidden" | "veryHidden";
  relationshipId: string;
  path: string;
}

export interface XlsxFont {
  name: string;
  size: number;
  bold: boolean;
  color: string | null;
  colorRgb: Rgb | null;
}

export interface XlsxFill {
  pattern: string;
  color: string | null;
  colorRgb: Rgb | null;
}

export interface XlsxFormat {
  fontId: number;
  fillId: number;
  numFmtId: number;
  horizontal: string | null;
  vertical: string | null;
  wrapText: boolean;
}

export interface XlsxStyleSheet {
  fonts: XlsxFont[];
  fills: XlsxFill[];
  formats: XlsxFormat[];
  numberFormats: Map<number, string>;
}

export interface XlsxCell {
  sheetIndex: number;
  address: string;
  row: number;
  column: number;
  type: string;
  value: string;
  formula: string;
  styleIndex: number;
}

export interface XlsxRow {
  index: number;
  hidden: boolean;
  cells: XlsxCell[];
}

export interface XlsxUsedRange {
  minRow: number;
  minColumn: number;
  maxRow: number;
  maxColumn: number;
  reference: string;
}

export const BUILTIN_NUMBER_FORMATS: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "mm-dd-yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

export function columnIndex(letters: string): number {
  let index = 0;
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

export function columnLetters(index: number): string {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

export function quoteSheetName(name: string): string {
  return "'" + name.replace(/'/g, "''") + "'";
}

export class XlsxDocument implements OfficeDocument {
  readonly kind = "xlsx" as const;
  readonly package: OfficePackage;
  workbook!: Document;
  sheets: XlsxSheet[] = [];

  private workbookRelationships: Document | null = null;
  private readonly sheetDocs = new Map<string, Document>();
  private readonly rowCache = new Map<number, XlsxRow[]>();
  private styleCache: XlsxStyleSheet | null = null;
  private sharedStringCache: string[] | null = null;
  private themeCache: Rgb[] | null = null;

  constructor(officePackage: OfficePackage) {
    this.package = officePackage;
  }

  static async open(bytes: Uint8Array): Promise<XlsxDocument> {
    const doc = new XlsxDocument(await OfficePackage.open(bytes));
    await doc.load();
    return doc;
  }

  private async load(): Promise<void> {
    this.workbook = await this.package.xml("xl/workbook.xml");
    this.workbookRelationships = await this.package.optionalXml("xl/_rels/workbook.xml.rels");
    const relationships = new Map<string, string>();
    if (this.workbookRelationships) {
      for (const relationship of elements(this.workbookRelationships, "Relationship")) {
        const id = relationship.getAttribute("Id");
        const target = relationship.getAttribute("Target");
        if (id && target) relationships.set(id, resolvePartPath("xl/workbook.xml", target));
      }
    }
    const sheetsElement = firstElement(this.workbook, "sheets");
    const sheetElements = sheetsElement ? children(sheetsElement, "sheet") : [];
    this.sheets = sheetElements.map((sheet, index) => {
      const relationshipId = sheet.getAttribute("r:id") ?? "";
      return {
        index,
        name: sheet.getAttribute("name") ?? "Sheet" + (index + 1),
        state: (sheet.getAttribute("state") as XlsxSheet["state"]) ?? "visible",
        relationshipId,
        path: relationships.get(relationshipId) ?? "xl/worksheets/sheet" + (index + 1) + ".xml",
      };
    });
  }

  async sheetXml(sheet: XlsxSheet): Promise<Document> {
    const cached = this.sheetDocs.get(sheet.path);
    if (cached) return cached;
    const doc = await this.package.xml(sheet.path);
    this.sheetDocs.set(sheet.path, doc);
    return doc;
  }

  invalidateSheet(sheet: XlsxSheet): void {
    this.sheetDocs.delete(sheet.path);
    this.rowCache.delete(sheet.index);
  }

  async styles(): Promise<XlsxStyleSheet> {
    if (this.styleCache) return this.styleCache;
    const doc = await this.package.optionalXml("xl/styles.xml");
    const numberFormats = new Map<number, string>();
    const style: XlsxStyleSheet = { fonts: [], fills: [], formats: [], numberFormats };
    if (doc) {
      const numFmts = firstElement(doc, "numFmts");
      if (numFmts) {
        for (const format of children(numFmts, "numFmt")) {
          const id = Number(format.getAttribute("numFmtId"));
          const code = format.getAttribute("formatCode");
          if (Number.isFinite(id) && code !== null) numberFormats.set(id, code);
        }
      }

      const theme = await this.themeColors();
      const fonts = firstElement(doc, "fonts");
      if (fonts) {
        for (const font of children(fonts, "font")) {
          const name = firstChild(font, "name")?.getAttribute("val") ?? "";
          const size = Number(firstChild(font, "sz")?.getAttribute("val") ?? 0);
          const colorElement = firstChild(font, "color");
          const boldElement = firstChild(font, "b");
          style.fonts.push({
            name,
            size: Number.isFinite(size) ? size : 0,
            bold: boldElement !== null && boldElement.getAttribute("val") !== "0",
            color: colorKey(colorElement),
            colorRgb: colorRgb(colorElement, theme),
          });
        }
      }

      const fills = firstElement(doc, "fills");
      if (fills) {
        for (const fill of children(fills, "fill")) {
          const pattern = firstChild(fill, "patternFill");
          const fg = pattern ? firstChild(pattern, "fgColor") : null;
          style.fills.push({
            pattern: pattern?.getAttribute("patternType") ?? "none",
            color: colorKey(fg),
            colorRgb: colorRgb(fg, theme),
          });
        }
      }

      const xfs = firstElement(doc, "cellXfs");
      if (xfs) {
        for (const xf of children(xfs, "xf")) {
          const alignment = firstChild(xf, "alignment");
          style.formats.push({
            fontId: Number(xf.getAttribute("fontId") ?? 0),
            fillId: Number(xf.getAttribute("fillId") ?? 0),
            numFmtId: Number(xf.getAttribute("numFmtId") ?? 0),
            horizontal: alignment?.getAttribute("horizontal") ?? null,
            vertical: alignment?.getAttribute("vertical") ?? null,
            wrapText: alignment?.getAttribute("wrapText") === "1",
          });
        }
      }
    }
    this.styleCache = style;
    return style;
  }

  refreshStyles(): void {
    this.styleCache = null;
  }

  invalidateSharedStrings(): void {
    this.sharedStringCache = null;
    this.rowCache.clear();
  }

  invalidateRows(): void {
    this.rowCache.clear();
  }

  async sharedStrings(): Promise<string[]> {
    if (this.sharedStringCache) return this.sharedStringCache;
    const doc = await this.package.optionalXml("xl/sharedStrings.xml");
    this.sharedStringCache = doc ? elements(doc, "si").map((item) => textOf(item)) : [];
    return this.sharedStringCache;
  }

  async rows(sheet: XlsxSheet): Promise<XlsxRow[]> {
    const cached = this.rowCache.get(sheet.index);
    if (cached) return cached;
    const doc = await this.sheetXml(sheet);
    const shared = await this.sharedStrings();
    const sheetData = firstElement(doc, "sheetData");
    const result: XlsxRow[] = [];
    if (sheetData) {
      let rowIndex = 0;
      for (const rowElement of children(sheetData, "row")) {
        const declared = Number(rowElement.getAttribute("r"));
        rowIndex = Number.isFinite(declared) && declared > 0 ? declared : rowIndex + 1;
        const cells: XlsxCell[] = [];
        let column = 0;
        for (const cell of children(rowElement, "c")) {
          const ref = cell.getAttribute("r");
          let address = ref ?? "";
          if (ref) {
            const match = /^([A-Z]+)(\d+)$/i.exec(ref);
            if (match) column = columnIndex(match[1]);
          } else {
            address = columnLetters(column) + rowIndex;
          }
          const type = cell.getAttribute("t") ?? "n";
          const valueElement = firstChild(cell, "v");
          const formulaElement = firstChild(cell, "f");
          let value = valueElement?.textContent ?? "";
          if (type === "inlineStr") {
            const inline = firstChild(cell, "is");
            value = inline ? textOf(inline) : "";
          } else if (type === "s") {
            value = shared[Number(value)] ?? "";
          }
          cells.push({
            sheetIndex: sheet.index,
            address,
            row: rowIndex,
            column,
            type,
            value,
            formula: formulaElement?.textContent ?? "",
            styleIndex: Number(cell.getAttribute("s") ?? 0),
          });
          column += 1;
        }
        result.push({ index: rowIndex, hidden: rowElement.getAttribute("hidden") === "1", cells });
      }
    }
    this.rowCache.set(sheet.index, result);
    return result;
  }

  async usedRange(sheet: XlsxSheet): Promise<XlsxUsedRange | null> {
    const rows = await this.rows(sheet);
    let minRow = Infinity;
    let maxRow = 0;
    let minColumn = Infinity;
    let maxColumn = -1;
    for (const row of rows) {
      for (const cell of row.cells) {
        if (!cell.address) continue;
        minRow = Math.min(minRow, cell.row);
        maxRow = Math.max(maxRow, cell.row);
        minColumn = Math.min(minColumn, cell.column);
        maxColumn = Math.max(maxColumn, cell.column);
      }
    }
    if (!Number.isFinite(minRow) || maxColumn < 0) return null;
    return {
      minRow,
      minColumn,
      maxRow,
      maxColumn,
      reference: columnLetters(minColumn) + minRow + ":" + columnLetters(maxColumn) + maxRow,
    };
  }

  async sheetHasContent(sheet: XlsxSheet): Promise<boolean> {
    const rows = await this.rows(sheet);
    for (const row of rows) {
      for (const cell of row.cells) {
        if (cell.value.trim() || cell.formula || cell.styleIndex > 0) return true;
      }
    }
    return false;
  }

  async definedNames(): Promise<Array<{ name: string; localSheetId: number | null; value: string; element: Element }>> {
    const container = firstElement(this.workbook, "definedNames");
    if (!container) return [];
    return children(container, "definedName").map((element) => {
      const local = element.getAttribute("localSheetId");
      return {
        name: element.getAttribute("name") ?? "",
        localSheetId: local === null ? null : Number(local),
        value: element.textContent ?? "",
        element,
      };
    });
  }

  async printArea(sheet: XlsxSheet): Promise<string | null> {
    const names = await this.definedNames();
    const area = names.find((entry) => entry.name === "_xlnm.Print_Area" && entry.localSheetId === sheet.index);
    return area?.value ?? null;
  }

  async numberFormatCode(numFmtId: number): Promise<string> {
    const style = await this.styles();
    return style.numberFormats.get(numFmtId) ?? BUILTIN_NUMBER_FORMATS[numFmtId] ?? "General";
  }

  async themeColors(): Promise<Rgb[]> {
    if (this.themeCache) return this.themeCache;
    const themePart = this.package.parts("xl/theme/").find((name) => name.endsWith(".xml"));
    this.themeCache = themePart ? parseThemeColors(await this.package.xml(themePart)) : [];
    return this.themeCache;
  }

  async ownerPartForSheet(sheet: XlsxSheet): Promise<string> {
    return sheet.path;
  }

  async hasDrawing(sheet: XlsxSheet): Promise<boolean> {
    const rels = await this.package.relationships(sheet.path);
    if (!rels) return false;
    return elements(rels, "Relationship").some((relationship) => {
      const type = relationship.getAttribute("Type") ?? "";
      return /\/drawing$/.test(type) || /\/chart$/.test(type) || /\/image$/.test(type);
    });
  }

  async hiddenColumns(sheet: XlsxSheet): Promise<Array<{ min: number; max: number }>> {
    const doc = await this.sheetXml(sheet);
    const cols = firstElement(doc, "cols");
    if (!cols) return [];
    const hidden: Array<{ min: number; max: number }> = [];
    for (const col of children(cols, "col")) {
      if (col.getAttribute("hidden") !== "1") continue;
      hidden.push({ min: Number(col.getAttribute("min") ?? 0), max: Number(col.getAttribute("max") ?? 0) });
    }
    return hidden;
  }

  async mergedCellCount(sheet: XlsxSheet): Promise<number> {
    const doc = await this.sheetXml(sheet);
    const merges = firstElement(doc, "mergeCells");
    return merges ? children(merges, "mergeCell").length : 0;
  }

  async exists(part: string): Promise<boolean> {
    return this.package.has(part);
  }

  async save(): Promise<Uint8Array> {
    if (normalizeWorkbookOrder(this.workbook)) {
      this.package.setXml("xl/workbook.xml", this.workbook);
    }
    assertWorkbookOrder(this.workbook);
    for (const sheet of this.sheets) {
      assertWorksheetOrder(await this.sheetXml(sheet));
    }
    return this.package.save();
  }
}

/** Schema order for direct workbook children; unknown extension elements are ignored. */
const WORKBOOK_CHILD_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
  "calcPr",
  "oleSize",
  "customWorkbookViews",
  "pivotCaches",
  "smartTagPr",
  "smartTagTypes",
  "webPublishing",
  "fileRecoveryPr",
  "webPublishObjects",
  "extLst",
];

function childIndex(root: Element, target: Element): number {
  return Array.prototype.indexOf.call(root.children, target);
}

/**
 * Older exports could place definedNames before bookViews/sheets when an
 * mc:AlternateContent wrapper sat near the top. Move it back to the schema
 * position so repaired files can be exported again.
 */
function normalizeWorkbookOrder(workbook: Document): boolean {
  const root = workbook.documentElement;
  const definedNames = children(root, "definedNames")[0];
  if (!definedNames) return false;
  const sheets = children(root, "sheets")[0];
  const calcPr = children(root, "calcPr")[0];
  const extLst = children(root, "extLst")[0];
  const definedIndex = childIndex(root, definedNames);
  const outOfOrder =
    (sheets !== undefined && definedIndex < childIndex(root, sheets)) ||
    (calcPr !== undefined && definedIndex > childIndex(root, calcPr));
  if (!outOfOrder) return false;
  root.removeChild(definedNames);
  if (calcPr) root.insertBefore(definedNames, calcPr);
  else if (extLst) root.insertBefore(definedNames, extLst);
  else root.appendChild(definedNames);
  return true;
}

const SHEET_CHILD_ORDER = [
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "scenarios",
  "autoFilter",
  "sortState",
  "dataConsolidate",
  "customSheetViews",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

function assertWorksheetOrder(worksheet: Document): void {
  if (worksheet.documentElement.localName !== "worksheet") return;
  const ranks = new Map(SHEET_CHILD_ORDER.map((name, index) => [name, index]));
  let previousRank = -1;
  for (const child of Array.from(worksheet.documentElement.children)) {
    const rank = ranks.get(child.localName);
    if (rank === undefined) continue;
    if (rank < previousRank) {
      throw new Error("工作表 XML 元素顺序异常（" + child.localName + "），已阻止导出以避免生成损坏的 Excel 文件。");
    }
    previousRank = rank;
  }
}

function assertWorkbookOrder(workbook: Document): void {
  const ranks = new Map(WORKBOOK_CHILD_ORDER.map((name, index) => [name, index]));
  let previousRank = -1;
  for (const child of Array.from(workbook.documentElement.children)) {
    const rank = ranks.get(child.localName);
    if (rank === undefined) continue;
    if (rank < previousRank) {
      throw new Error("工作簿 XML 元素顺序异常（" + child.localName + "），已阻止导出以避免生成损坏的 Excel 文件。");
    }
    previousRank = rank;
  }
}

function colorKey(element: Element | null): string | null {
  if (!element) return null;
  const rgb = element.getAttribute("rgb");
  if (rgb) return "rgb:" + rgb.toUpperCase();
  const theme = element.getAttribute("theme");
  if (theme !== null) return "theme:" + theme + ":" + (element.getAttribute("tint") ?? "0");
  const indexed = element.getAttribute("indexed");
  if (indexed !== null) return "indexed:" + indexed;
  return null;
}

function colorRgb(element: Element | null, theme: Rgb[]): Rgb | null {
  if (!element) return null;
  const rgb = parseRgb(element.getAttribute("rgb"));
  if (rgb) return rgb;
  const themeIndex = element.getAttribute("theme");
  if (themeIndex !== null) return theme[Number(themeIndex)] ?? null;
  const indexed = element.getAttribute("indexed");
  if (indexed !== null) return indexedColor(Number(indexed));
  return null;
}

import {
  BUILTIN_NUMBER_FORMATS,
  columnIndex,
  quoteSheetName,
  XlsxDocument,
  type XlsxCell,
  type XlsxRow,
  type XlsxSheet,
  type XlsxStyleSheet,
  type XlsxUsedRange,
} from "../excel";
import {
  NS,
  children,
  elements,
  firstChild,
  firstElement,
  insertChildOrdered,
  parseXml,
  relationshipsPath,
  textOf,
} from "../xml";
import { isBlueHue, isNeutralColor, toHex } from "../color";
import {
  addCjkLatinSpacing,
  detectLanguage,
  expectedFont,
  hasCjkLatinGap,
  hasFullwidthAlnum,
  isCompliantFont,
  isSymbolFont,
  toHalfwidthAlnum,
  type TextLanguage,
} from "../text";
import type { FixAction, RuleDefinition, RuleFinding } from "../types";
import {
  clearMetadata,
  compactList,
  hasConfidentialMark,
  metadataFindings,
  sheetText,
  transformTextElements,
} from "./common";
import { findSensitiveInfo, maskSensitiveValue, summarizeSensitiveMatches, type SensitiveMatch } from "../sensitive";

const SHEET_ORDER = [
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

const XF_CHILD_ORDER = ["alignment", "protection", "extLst"];

const WORKBOOK_ORDER = [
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

function sheetViewById(sheetDoc: Document): Element | null {
  const views = firstElement(sheetDoc, "sheetViews");
  return views ? (children(views, "sheetView")[0] ?? null) : null;
}

function ensureSheetView(sheetDoc: Document): Element {
  let views = firstElement(sheetDoc, "sheetViews");
  if (!views) {
    views = sheetDoc.createElementNS(NS.spreadsheet, "sheetViews");
    insertChildOrdered(sheetDoc.documentElement, views, SHEET_ORDER);
  }
  let view = children(views, "sheetView")[0];
  if (!view) {
    view = sheetDoc.createElementNS(NS.spreadsheet, "sheetView");
    view.setAttribute("workbookViewId", "0");
    views.appendChild(view);
  }
  return view;
}

function ensureSelection(sheetDoc: Document, view: Element): Element {
  let selection = children(view, "selection")[0];
  if (!selection) {
    selection = sheetDoc.createElementNS(NS.spreadsheet, "selection");
    insertChildOrdered(view, selection, ["pane", "selection", "pivotSelection", "extLst"]);
  }
  return selection;
}

function ensureWorkbookView(workbook: Document): Element {
  let views = firstElement(workbook, "bookViews");
  if (!views) {
    views = workbook.createElementNS(NS.spreadsheet, "bookViews");
    insertChildOrdered(workbook.documentElement, views, WORKBOOK_ORDER);
  }
  let view = children(views, "workbookView")[0];
  if (!view) {
    view = workbook.createElementNS(NS.spreadsheet, "workbookView");
    views.appendChild(view);
  }
  return view;
}

export async function detectDocumentLanguage(doc: XlsxDocument): Promise<TextLanguage> {
  for (const sheet of doc.sheets) {
    const rows = await doc.rows(sheet);
    for (const row of rows) {
      for (const cell of row.cells) {
        if (!cell.value) continue;
        if (detectLanguage(cell.value) === "ja") return "ja";
      }
    }
  }
  return "zh";
}

function textCells(rows: Awaited<ReturnType<XlsxDocument["rows"]>>): XlsxCell[] {
  const result: XlsxCell[] = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.type === "s" || cell.type === "inlineStr" || cell.type === "str") {
        if (cell.value.trim()) result.push(cell);
      }
    }
  }
  return result;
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

/** One-line snippet of a cell value; sensitive candidates are masked before display. */
function safeText(value: string, limit = DETAIL_SNIPPET_LIMIT): string {
  let text = value.replace(/\s+/g, " ").trim();
  if (text.length > limit) text = text.slice(0, limit) + "…";
  for (const match of findSensitiveInfo(text)) {
    text = text.split(match.value).join(maskSensitiveValue(match.kind, match.value));
  }
  return text;
}

async function deleteSheet(doc: XlsxDocument, sheet: XlsxSheet): Promise<void> {
  const sheetsElement = firstElement(doc.workbook, "sheets");
  const sheetElement = sheetsElement
    ? children(sheetsElement, "sheet").find((element) => element.getAttribute("r:id") === sheet.relationshipId)
    : undefined;
  sheetElement?.parentNode?.removeChild(sheetElement);

  const rels = await doc.package.relationships("xl/workbook.xml");
  if (rels) {
    for (const relationship of elements(rels, "Relationship")) {
      if (relationship.getAttribute("Id") === sheet.relationshipId) {
        relationship.parentNode?.removeChild(relationship);
        break;
      }
    }
    doc.package.setXml("xl/_rels/workbook.xml.rels", rels);
  }

  const namesElement = firstElement(doc.workbook, "definedNames");
  if (namesElement) {
    for (const defined of children(namesElement, "definedName")) {
      const local = defined.getAttribute("localSheetId");
      if (local === null) continue;
      const index = Number(local);
      if (index === sheet.index) defined.parentNode?.removeChild(defined);
      else if (index > sheet.index) defined.setAttribute("localSheetId", String(index - 1));
    }
  }

  const view = firstElement(doc.workbook, "bookViews");
  const workbookView = view ? firstElement(view, "workbookView") : null;
  if (workbookView) workbookView.setAttribute("activeTab", "0");

  doc.package.setXml("xl/workbook.xml", doc.workbook);
  doc.package.remove(sheet.path);
  doc.package.remove(relationshipsPath(sheet.path));
  await doc.package.removeContentTypeOverride(sheet.path);
}

async function sheetIsReferenced(doc: XlsxDocument, sheet: XlsxSheet): Promise<boolean> {
  const names = [sheet.name, quoteSheetName(sheet.name)];
  for (const other of doc.sheets) {
    if (other.index === sheet.index) continue;
    const rows = await doc.rows(other);
    for (const row of rows) {
      for (const cell of row.cells) {
        if (!cell.formula) continue;
        if (names.some((name) => cell.formula.includes(name + "!"))) return true;
      }
    }
  }
  for (const defined of await doc.definedNames()) {
    if (names.some((name) => defined.value.includes(name + "!"))) return true;
  }
  return false;
}

const VIEW_CHILD_ORDER = ["pane", "selection", "pivotSelection", "extLst"];
const HEADER_FOOTER_CHILD_ORDER = ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"];
const FOOTER_PAGE_NUMBER_TEXT = "&C第 &P 页 / 共 &N 页";

/** Text that looks like dates must stay text, even when it is technically numeric. */
const DATE_TEXT_PATTERNS = [
  /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/,
  /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/,
  /^\d{4}年\d{1,2}月(?:\d{1,2}日)?$/,
  /^\d{1,2}月\d{1,2}日$/,
  /^\d{1,2}:\d{2}(?::\d{2})?$/,
  /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/,
];

function usedRowCount(range: XlsxUsedRange | null): number {
  return range ? range.maxRow - range.minRow + 1 : 0;
}

function sheetFrozenPane(sheetDoc: Document): Element | null {
  const view = sheetViewById(sheetDoc);
  const pane = view ? children(view, "pane")[0] : undefined;
  if (!pane) return null;
  const state = pane.getAttribute("state");
  return state === "frozen" || state === "frozenSplit" ? pane : null;
}

function footerText(sheetDoc: Document): string {
  const headerFooter = firstElement(sheetDoc, "headerFooter");
  if (!headerFooter) return "";
  return ["oddFooter", "evenFooter", "firstFooter"]
    .flatMap((name) => elements(headerFooter, name))
    .map((footer) => textOf(footer))
    .join(" ");
}

async function hasPrintTitles(doc: XlsxDocument, sheet: XlsxSheet): Promise<boolean> {
  return (await doc.definedNames()).some(
    (entry) => entry.name === "_xlnm.Print_Titles" && entry.localSheetId === sheet.index,
  );
}

function ensureDefinedNames(workbook: Document): Element {
  let names = firstElement(workbook, "definedNames");
  if (!names) {
    names = workbook.createElementNS(NS.spreadsheet, "definedNames");
    insertChildOrdered(workbook.documentElement, names, WORKBOOK_ORDER);
  }
  return names;
}

/** Numeric value of a text cell, or null when the text is not a plain number. */
function numericTextValue(value: string): string | null {
  const text = value.trim();
  if (!text || DATE_TEXT_PATTERNS.some((pattern) => pattern.test(text))) return null;
  // Leading-zero identifiers such as 00123 must stay text.
  if (/^[+-]?0\d/.test(text)) return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  // Integers beyond double precision would be corrupted by the conversion.
  const integerDigits = text.replace(/^[+-]/, "").split(/[.eE]/)[0];
  if (integerDigits.length > 15) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? String(parsed) : null;
}

/** Address -> <c> element map that mirrors how XlsxDocument.rows parses cells. */
function sheetCellElements(sheetDoc: Document): Map<string, Element> {
  const result = new Map<string, Element>();
  const sheetData = firstElement(sheetDoc, "sheetData");
  if (!sheetData) return result;
  let rowIndex = 0;
  for (const row of children(sheetData, "row")) {
    const declared = Number(row.getAttribute("r"));
    rowIndex = Number.isFinite(declared) && declared > 0 ? declared : rowIndex + 1;
    let column = 0;
    for (const cell of children(row, "c")) {
      const ref = cell.getAttribute("r");
      let address = ref ?? "";
      if (ref) {
        const match = /^([A-Z]+)(\d+)$/i.exec(ref);
        if (match) column = columnIndex(match[1]);
      } else {
        address = columnLettersSafe(column) + rowIndex;
      }
      result.set(address, cell);
      column += 1;
    }
  }
  return result;
}

/** Rewrite a text cell as a numeric cell, keeping the style index untouched. */
function writeCellNumber(sheetDoc: Document, cell: Element, numeric: string): void {
  cell.removeAttribute("t");
  const inline = firstChild(cell, "is");
  if (inline) cell.removeChild(inline);
  let value = firstChild(cell, "v");
  if (!value) {
    value = sheetDoc.createElementNS(NS.spreadsheet, "v");
    insertChildOrdered(cell, value, ["f", "v", "is", "extLst"]);
  }
  value.textContent = numeric;
}

export const XLSX_RULES: RuleDefinition<XlsxDocument>[] = [
  {
    id: "xlsx-active-sheet-a1",
    label: "活动页与 A1 光标",
    description: "保存时停留在第一个工作表，所有工作表的活动单元格归位到 A1。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const bookViews = firstElement(doc.workbook, "bookViews");
      const workbookView = bookViews ? firstElement(bookViews, "workbookView") : null;
      const activeTab = workbookView?.getAttribute("activeTab");
      const firstSheet = workbookView?.getAttribute("firstSheet");
      if (activeTab !== null && activeTab !== undefined && activeTab !== "0") {
        findings.push({
          severity: "warning",
          message: "打开文件时停留在第 " + (Number(activeTab) + 1) + " 个工作表，而不是第一个。",
        });
      }
      if (firstSheet !== null && firstSheet !== undefined && firstSheet !== "0") {
        findings.push({ severity: "warning", message: "工作簿的起始工作表不是第一个工作表。" });
      }
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const view = sheetViewById(xml);
        if (!view) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: "工作表缺少视图设置，活动单元格无法确认在 A1。",
          });
          continue;
        }
        if (sheet.index === 0 && view.getAttribute("tabSelected") !== "1") {
          findings.push({ severity: "info", sheet: sheet.name, message: "打开文件时第一个工作表没有处于选中状态。" });
        }
        if (sheet.index > 0 && view.getAttribute("tabSelected") === "1") {
          findings.push({ severity: "warning", sheet: sheet.name, message: "非第一个工作表被设为选中状态。" });
        }
        const selection = children(view, "selection")[0];
        const activeCell = selection?.getAttribute("activeCell");
        if (activeCell !== "A1") {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            cell: activeCell ?? undefined,
            message: "活动单元格是 " + (activeCell ?? "未设置") + "，不是 A1。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      const view = ensureWorkbookView(doc.workbook);
      view.setAttribute("activeTab", "0");
      view.setAttribute("firstSheet", "0");
      doc.package.setXml("xl/workbook.xml", doc.workbook);
      changes.push({ message: "工作簿改为打开第一个工作表" });
      let moved = 0;
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const sheetView = ensureSheetView(xml);
        sheetView.setAttribute("tabSelected", sheet.index === 0 ? "1" : "0");
        const selection = ensureSelection(xml, sheetView);
        if (selection.getAttribute("activeCell") !== "A1" || selection.getAttribute("sqref") !== "A1") moved += 1;
        selection.setAttribute("activeCell", "A1");
        selection.setAttribute("sqref", "A1");
        doc.package.setXml(sheet.path, xml);
      }
      if (moved > 0) changes.push({ message: moved + " 个工作表的活动单元格归位到 A1" });
      return changes;
    },
  },
  {
    id: "xlsx-uniform-zoom",
    label: "统一缩放比例",
    description: "所有工作表的视图缩放比例保持一致。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const zooms = new Map<string, string[]>();
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const zoom = sheetViewById(xml)?.getAttribute("zoomScale") ?? "100";
        zooms.set(zoom, [...(zooms.get(zoom) ?? []), sheet.name]);
      }
      if (zooms.size <= 1) return [];
      return [
        {
          severity: "warning",
          message:
            "工作表使用了 " +
            zooms.size +
            " 种缩放比例：" +
            Array.from(zooms.entries())
              .map(([zoom, names]) => zoom + "%（" + names.length + " 页）")
              .join("，"),
        },
      ];
    },
    async fix(doc) {
      const first = await doc.sheetXml(doc.sheets[0]);
      const target = sheetViewById(first)?.getAttribute("zoomScale") ?? "100";
      let changed = 0;
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const view = ensureSheetView(xml);
        if (view.getAttribute("zoomScale") !== target) {
          view.setAttribute("zoomScale", target);
          changed += 1;
        }
        doc.package.setXml(sheet.path, xml);
      }
      return changed ? [{ message: "统一 " + changed + " 个工作表的缩放比例为 " + target + "%" }] : [];
    },
  },
  {
    id: "xlsx-empty-sheet",
    label: "空白工作表",
    description: "删除没有任何数据、绘图或合并单元格的空工作表。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (await doc.sheetHasContent(sheet)) continue;
        if (await doc.hasDrawing(sheet)) continue;
        if ((await doc.mergedCellCount(sheet)) > 0) continue;
        findings.push({ severity: "warning", sheet: sheet.name, message: "工作表没有内容，属于空白页。" });
      }
      return findings;
    },
    async fix(doc) {
      const empty: XlsxSheet[] = [];
      for (const sheet of doc.sheets) {
        if (await doc.sheetHasContent(sheet)) continue;
        if (await doc.hasDrawing(sheet)) continue;
        if ((await doc.mergedCellCount(sheet)) > 0) continue;
        empty.push(sheet);
      }
      if (empty.length === 0) return [];
      const visible = doc.sheets.filter((sheet) => sheet.state === "visible");
      const deletable: XlsxSheet[] = [];
      for (const sheet of empty) {
        const visibleLeft = visible.length - deletable.filter((item) => item.state === "visible").length;
        if (sheet.state === "visible" && visibleLeft <= 1) continue;
        if (await sheetIsReferenced(doc, sheet)) continue;
        deletable.push(sheet);
      }
      const changes: FixAction[] = [];
      for (const sheet of deletable.sort((left, right) => right.index - left.index)) {
        await deleteSheet(doc, sheet);
        changes.push({ message: "删除空白工作表「" + sheet.name + "」" });
      }
      if (deletable.length > 0) {
        const removed = new Set(deletable.map((sheet) => sheet.index));
        doc.sheets = doc.sheets
          .filter((sheet) => !removed.has(sheet.index))
          .map((sheet, index) => ({ ...sheet, index }));
      }
      return changes;
    },
  },
  {
    id: "xlsx-default-sheet-name",
    label: "默认工作表命名",
    description: "工作表不能使用 Sheet2、Sheet3 这类默认名称。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (/^Sheet\d+$/i.test(sheet.name)) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: "工作表仍使用默认名称「" + sheet.name + "」。",
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-gridlines",
    label: "隐藏网格线",
    description: "关闭工作表的默认网格线显示。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const view = sheetViewById(xml);
        if (view?.getAttribute("showGridLines") !== "0") {
          findings.push({ severity: "info", sheet: sheet.name, message: "工作表仍显示默认网格线。" });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const view = ensureSheetView(xml);
        if (view.getAttribute("showGridLines") !== "0") {
          view.setAttribute("showGridLines", "0");
          changed += 1;
          doc.package.setXml(sheet.path, xml);
        }
      }
      return changed ? [{ message: changed + " 个工作表已关闭网格线" }] : [];
    },
  },
  {
    id: "xlsx-print-area",
    label: "打印范围",
    description: "每个有内容的工作表都设置打印范围，避免打印出空白区域。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (!(await doc.sheetHasContent(sheet))) continue;
        const area = await doc.printArea(sheet);
        if (!area) findings.push({ severity: "warning", sheet: sheet.name, message: "工作表未设置打印范围。" });
      }
      return findings;
    },
    async fix(doc) {
      let names = firstElement(doc.workbook, "definedNames");
      if (!names) {
        names = doc.workbook.createElementNS(NS.spreadsheet, "definedNames");
        insertChildOrdered(doc.workbook.documentElement, names, WORKBOOK_ORDER);
      }
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        if (!(await doc.sheetHasContent(sheet))) continue;
        if (await doc.printArea(sheet)) continue;
        const range = await doc.usedRange(sheet);
        if (!range) continue;
        const reference =
          "$" +
          columnLettersSafe(range.minColumn) +
          "$" +
          range.minRow +
          ":$" +
          columnLettersSafe(range.maxColumn) +
          "$" +
          range.maxRow;
        const defined = doc.workbook.createElementNS(NS.spreadsheet, "definedName");
        defined.setAttribute("name", "_xlnm.Print_Area");
        defined.setAttribute("localSheetId", String(sheet.index));
        defined.textContent = quoteSheetName(sheet.name) + "!" + reference;
        names.appendChild(defined);
        changes.push({ message: "为「" + sheet.name + "」设置打印范围为 " + range.reference });
      }
      if (changes.length > 0) doc.package.setXml("xl/workbook.xml", doc.workbook);
      return changes;
    },
  },
  {
    id: "xlsx-cell-errors",
    label: "公式错误值",
    description: "单元格不能出现 #DIV/0!、#N/A、#REF! 等公式错误。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const pattern = /^#(?:DIV\/0!|N\/A|REF!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!)/;
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const errors: string[] = [];
        for (const row of rows) {
          for (const cell of row.cells) {
            if (cell.type === "e" || pattern.test(cell.value.trim())) {
              errors.push(cell.address + " " + cell.value.trim());
            }
          }
        }
        if (errors.length > 0) {
          findings.push({
            severity: "error",
            sheet: sheet.name,
            message: "发现 " + errors.length + " 个公式错误单元格：" + compactList(errors, 5),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-merged-cells",
    label: "合并单元格",
    description: "数据明细表不建议使用合并单元格，会破坏排序、筛选与透视。",
    category: "suggestion",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const count = await doc.mergedCellCount(sheet);
        if (count > 0) {
          findings.push({ severity: "warning", sheet: sheet.name, message: "存在 " + count + " 处合并单元格。" });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-hidden-content",
    label: "隐藏内容",
    description: "检查隐藏的工作表、行和列，避免内部底稿随文件外发。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (sheet.state !== "visible") {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: "工作表处于隐藏状态（" + sheet.state + "）。",
          });
        }
        const rows = await doc.rows(sheet);
        const hiddenRows = rows.filter((row) => row.hidden).length;
        if (hiddenRows > 0) {
          findings.push({ severity: "warning", sheet: sheet.name, message: hiddenRows + " 行处于隐藏状态。" });
        }
        const hiddenColumns = await doc.hiddenColumns(sheet);
        if (hiddenColumns.length > 0) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message:
              "存在 " +
              hiddenColumns.length +
              " 段隐藏列：" +
              compactList(
                hiddenColumns.map((range) => columnLettersSafe(range.min) + ":" + columnLettersSafe(range.max)),
              ),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-external-links",
    label: "外部链接",
    description: "检查指向本地文件或内部服务器的外部引用，外发前应断开。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const parts = doc.package.parts("xl/externalLinks/").filter((part) => part.endsWith(".xml"));
      if (parts.length === 0) return [];
      return [
        {
          severity: "warning",
          message: "文档包含 " + parts.length + " 个外部链接部件，客户打开时可能提示更新链接。",
        },
      ];
    },
  },
  {
    id: "xlsx-metadata",
    label: "文档属性",
    description: "清除作者、最后修改者、公司与经理等可能泄露来源的属性。",
    category: "content",
    format: "xlsx",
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
    id: "xlsx-font-family",
    label: "字体规范",
    description: "中文材料使用阿里巴巴普惠体，日文材料使用 Meiryo 或 Meiryo UI。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const language = await detectDocumentLanguage(doc);
      const styles = await doc.styles();
      const bad = styles.fonts
        .map((font) => font.name)
        .filter((name) => name && !isSymbolFont(name) && !isCompliantFont(name, language));
      if (bad.length === 0) return [];
      return [
        {
          severity: "warning",
          message:
            "字体不符合" +
            (language === "ja" ? "日文" : "中文") +
            "材料规范：" +
            compactList(bad) +
            "（应为 " +
            expectedFont(language) +
            "）",
        },
      ];
    },
    async fix(doc) {
      const language = await detectDocumentLanguage(doc);
      const target = expectedFont(language);
      const stylesDoc = await doc.package.optionalXml("xl/styles.xml");
      if (!stylesDoc) return [];
      let changed = 0;
      for (const font of elements(stylesDoc, "font")) {
        const name = firstChild(font, "name");
        if (!name) continue;
        const current = name.getAttribute("val") ?? "";
        if (current && !isSymbolFont(current) && !isCompliantFont(current, language)) {
          name.setAttribute("val", target);
          changed += 1;
        }
      }
      if (changed === 0) return [];
      doc.package.setXml("xl/styles.xml", stylesDoc);
      doc.refreshStyles();
      return [{ message: "将 " + changed + " 个字体定义改为 " + target }];
    },
  },
  {
    id: "xlsx-font-size-count",
    label: "字号数量",
    description: "同一工作表的字号不超过三种，保持标题与正文层级稳定。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const styles = await doc.styles();
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const sizes = new Set<number>();
        for (const row of rows) {
          for (const cell of row.cells) {
            const format = styles.formats[cell.styleIndex];
            const font = format ? styles.fonts[format.fontId] : undefined;
            if (font?.size) sizes.add(font.size);
          }
        }
        if (sizes.size > 3) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message:
              "本页使用了 " +
              sizes.size +
              " 种字号：" +
              Array.from(sizes)
                .sort((left, right) => left - right)
                .map((size) => size + "pt")
                .join("、"),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-color-count",
    label: "颜色数量",
    description: "同一工作表以蓝色系为主，且不超过三种非中性色。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const styles = await doc.styles();
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const colors = new Map<string, string>();
        for (const row of rows) {
          for (const cell of row.cells) {
            const format = styles.formats[cell.styleIndex];
            if (!format) continue;
            const font = styles.fonts[format.fontId];
            if (font?.colorRgb && !isNeutralColor(font.colorRgb)) colors.set(toHex(font.colorRgb), "文字");
            const fill = styles.fills[format.fillId];
            if (
              fill?.colorRgb &&
              fill.pattern !== "none" &&
              fill.pattern !== "gray125" &&
              !isNeutralColor(fill.colorRgb)
            ) {
              colors.set(toHex(fill.colorRgb), "填充");
            }
          }
        }
        if (colors.size > 3) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: "本页使用了 " + colors.size + " 种非中性色：" + compactList(Array.from(colors.keys())),
          });
        }
        if (colors.size > 0 && !Array.from(colors.keys()).some((hex) => isBlueHue(hexToRgb(hex)))) {
          findings.push({
            severity: "info",
            sheet: sheet.name,
            message: "本页没有使用蓝色系主色，默认要求为蓝色系。",
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-alignment-number",
    label: "对齐与千分位",
    description: "文字左对齐、金额右对齐，四位数以上的数字使用千分位分隔符。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const styles = await doc.styles();
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const textRight: XlsxCell[] = [];
        const amountLeft: Array<{ cell: XlsxCell; code: string }> = [];
        const noSeparator: Array<{ cell: XlsxCell; code: string }> = [];
        for (const row of rows) {
          for (const cell of row.cells) {
            if (!cell.value.trim()) continue;
            const format = styles.formats[cell.styleIndex];
            if (!format) continue;
            const code =
              styles.numberFormats.get(format.numFmtId) ?? BUILTIN_NUMBER_FORMATS[format.numFmtId] ?? "General";
            const isText = cell.type === "s" || cell.type === "inlineStr" || cell.type === "str";
            if (isText && format.horizontal === "right") textRight.push(cell);
            const numeric = !isText && cell.type !== "e" && cell.type !== "b" && Number.isFinite(Number(cell.value));
            if (!numeric) continue;
            const value = Number(cell.value);
            const currency = /[$¥￥€£]|\[\$|currency/i.test(code);
            if (currency && format.horizontal === "left") amountLeft.push({ cell, code });
            const isYear = Number.isInteger(value) && value >= 1900 && value <= 2100;
            if (code === "General" && Math.abs(value) >= 1000 && !isYear) noSeparator.push({ cell, code });
          }
        }
        if (textRight.length) {
          findings.push({
            severity: "info",
            sheet: sheet.name,
            message: compactList(textRight.map((cell) => cell.address)) + " 的文字被设置为右对齐。",
            detail: detailOf(
              textRight.map((cell) => cell.address + "「" + safeText(cell.value, 40) + "」右对齐"),
              textRight.length,
            ),
          });
        }
        if (amountLeft.length) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: compactList(amountLeft.map((entry) => entry.cell.address)) + " 的金额未右对齐。",
            detail: detailOf(
              amountLeft.map(
                (entry) =>
                  entry.cell.address + "「" + safeText(entry.cell.value, 40) + "」金额格式 " + entry.code + "，左对齐",
              ),
              amountLeft.length,
            ),
          });
        }
        if (noSeparator.length) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: compactList(noSeparator.map((entry) => entry.cell.address)) + " 的数字未使用千分位分隔符。",
            detail: detailOf(
              noSeparator.map((entry) => entry.cell.address + " " + entry.cell.value + "（General 格式）"),
              noSeparator.length,
            ),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-fullwidth-alnum",
    label: "全角字母数字",
    description: "英文和数字使用半角字符，汉字和假名使用全角。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const cells = textCells(await doc.rows(sheet)).filter((cell) => hasFullwidthAlnum(cell.value));
        if (cells.length > 0) {
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message: compactList(
              cells.map((cell) => cell.address + "「" + cell.value + "」"),
              4,
            ),
            detail: detailOf(
              cells.map((cell) => cell.address + "「" + safeText(cell.value) + "」"),
              cells.length,
            ),
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      const shared = await doc.package.optionalXml("xl/sharedStrings.xml");
      if (shared) {
        const count = transformTextElements(shared, toHalfwidthAlnum);
        if (count > 0) {
          doc.package.setXml("xl/sharedStrings.xml", shared);
          changed += count;
        }
      }
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        for (const inline of elements(xml, "is")) {
          const count = transformTextElements(inline, toHalfwidthAlnum);
          if (count > 0) {
            changed += count;
            doc.package.setXml(sheet.path, xml);
          }
        }
      }
      if (changed === 0) return [];
      doc.invalidateSharedStrings();
      return [{ message: "转换 " + changed + " 处全角字母或数字" }];
    },
  },
  {
    id: "xlsx-cjk-latin-space",
    label: "中西文间距",
    description: "中日文与英文、数字之间补充半角空格，改善混排阅读。",
    category: "suggestion",
    format: "xlsx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const cells = textCells(await doc.rows(sheet)).filter((cell) => hasCjkLatinGap(cell.value));
        if (cells.length > 0) {
          findings.push({
            severity: "info",
            sheet: sheet.name,
            message: compactList(
              cells.map((cell) => cell.address),
              6,
            ),
            detail: detailOf(
              cells.map((cell) => cell.address + "「" + safeText(cell.value) + "」"),
              cells.length,
            ),
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      const shared = await doc.package.optionalXml("xl/sharedStrings.xml");
      if (shared) {
        const count = transformTextElements(shared, addCjkLatinSpacing);
        if (count > 0) {
          doc.package.setXml("xl/sharedStrings.xml", shared);
          changed += count;
        }
      }
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        for (const inline of elements(xml, "is")) {
          const count = transformTextElements(inline, addCjkLatinSpacing);
          if (count > 0) {
            changed += count;
            doc.package.setXml(sheet.path, xml);
          }
        }
      }
      if (changed === 0) return [];
      doc.invalidateSharedStrings();
      return [{ message: "为 " + changed + " 处中西文混排补充空格" }];
    },
  },
  {
    id: "xlsx-number-format-consistency",
    label: "金额与小数格式",
    description: "金额符号与小数位数保持一致，避免同一份材料出现多种写法。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const styles = await doc.styles();
      const currencies = new Set<string>();
      const decimalsByCurrency = new Map<string, Set<number>>();
      for (const sheet of doc.sheets) {
        for (const row of await doc.rows(sheet)) {
          for (const cell of row.cells) {
            if (!cell.value.trim()) continue;
            if (cell.type === "s" || cell.type === "inlineStr" || cell.type === "str" || cell.type === "e") continue;
            if (!Number.isFinite(Number(cell.value))) continue;
            const format = styles.formats[cell.styleIndex];
            if (!format) continue;
            const code =
              styles.numberFormats.get(format.numFmtId) ?? BUILTIN_NUMBER_FORMATS[format.numFmtId] ?? "General";
            if (code === "General") continue;
            const currency = /[¥￥$€£]/.exec(code)?.[0] ?? /\[\$([^\]]*)\]/.exec(code)?.[1] ?? null;
            if (!currency) continue;
            currencies.add(currency);
            const section = code.split(";")[0];
            const decimalsMatch = /\.([0#]+)/.exec(section);
            const places = decimalsMatch ? (decimalsMatch[1].match(/[0#]/g)?.length ?? 0) : 0;
            const placesSet = decimalsByCurrency.get(currency) ?? new Set<number>();
            placesSet.add(places);
            decimalsByCurrency.set(currency, placesSet);
          }
        }
      }
      const findings: RuleFinding[] = [];
      if (currencies.size > 1) {
        findings.push({
          severity: "warning",
          message: "文档同时使用 " + currencies.size + " 种货币符号：" + compactList(Array.from(currencies)),
        });
      }
      for (const [currency, places] of decimalsByCurrency) {
        if (places.size > 1) {
          findings.push({
            severity: "warning",
            message:
              "金额（" +
              currency +
              "）的小数位数不一致：" +
              Array.from(places)
                .sort((left, right) => left - right)
                .map((place) => place + " 位")
                .join("、"),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-date-consistency",
    label: "日期表达统一",
    description: "全文日期表示方式保持一致，避免多种格式并存。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const patterns: Array<{ name: string; pattern: RegExp }> = [
        { name: "YYYY-MM-DD", pattern: /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/ },
        { name: "YYYY年M月D日", pattern: /\d{4}年\d{1,2}月\d{1,2}日?/ },
        { name: "M/D/YYYY", pattern: /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/ },
        { name: "YYYY年M月", pattern: /\d{4}年\d{1,2}月(?!\d)/ },
      ];
      const found = new Map<string, string[]>();
      for (const sheet of doc.sheets) {
        for (const cell of textCells(await doc.rows(sheet))) {
          for (const { name, pattern } of patterns) {
            if (!pattern.test(cell.value)) continue;
            const samples = found.get(name) ?? [];
            if (samples.length < 4) {
              samples.push(sheet.name + "!" + cell.address + "「" + safeText(cell.value, 40) + "」");
            }
            found.set(name, samples);
          }
        }
      }
      if (found.size <= 1) return [];
      return [
        {
          severity: "warning",
          message: "文档中同时出现 " + found.size + " 种日期表示：" + compactList(Array.from(found.keys())),
          detail: detailOf(
            Array.from(found.entries()).map(([name, samples]) => name + "：" + samples.join("、")),
            found.size,
          ),
        },
      ];
    },
  },
  {
    id: "xlsx-confidential-mark",
    label: "机密性标识",
    description: "页眉或页脚应包含社外秘、内部资料、Confidential 等标识。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: false,
    async run(doc) {
      const parts = doc.sheets.map((sheet) => sheet.path);
      if (await hasConfidentialMark(doc.package, parts)) return [];
      for (const sheet of doc.sheets) {
        if (sheetText(await doc.sheetXml(sheet)).trim()) {
          return [{ severity: "info", sheet: sheet.name, message: "页眉页脚存在文本，但未包含机密性标识。" }];
        }
      }
      return [{ severity: "info", message: "页眉页脚未发现机密性标识。" }];
    },
  },
  {
    id: "xlsx-freeze-panes",
    label: "冻结窗格",
    description: "超过 30 行的数据表应冻结首行，滚动时保持标题可见。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 30) continue;
        if (sheetFrozenPane(await doc.sheetXml(sheet))) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message: "数据超过 30 行但未冻结窗格，向下滚动后标题行不可见。",
        });
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 30) continue;
        const xml = await doc.sheetXml(sheet);
        if (sheetFrozenPane(xml)) continue;
        const view = ensureSheetView(xml);
        let pane = children(view, "pane")[0];
        if (!pane) {
          pane = xml.createElementNS(NS.spreadsheet, "pane");
          insertChildOrdered(view, pane, VIEW_CHILD_ORDER);
        }
        pane.removeAttribute("xSplit");
        pane.setAttribute("ySplit", "1");
        pane.setAttribute("topLeftCell", "A2");
        pane.setAttribute("activePane", "bottomLeft");
        pane.setAttribute("state", "frozen");
        ensureSelection(xml, view).setAttribute("pane", "bottomLeft");
        doc.package.setXml(sheet.path, xml);
        changes.push({ message: "为「" + sheet.name + "」冻结首行" });
      }
      return changes;
    },
  },
  {
    id: "xlsx-print-titles",
    label: "打印标题行",
    description: "超过 30 行的数据表应设置打印标题，跨页打印时每页重复首行。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 30) continue;
        if (await hasPrintTitles(doc, sheet)) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message: "数据超过 30 行但未设置打印标题，跨页打印时后续页面缺少表头。",
        });
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 30) continue;
        if (await hasPrintTitles(doc, sheet)) continue;
        const defined = doc.workbook.createElementNS(NS.spreadsheet, "definedName");
        defined.setAttribute("name", "_xlnm.Print_Titles");
        defined.setAttribute("localSheetId", String(sheet.index));
        defined.textContent = quoteSheetName(sheet.name) + "!$1:$1";
        ensureDefinedNames(doc.workbook).appendChild(defined);
        changes.push({ message: "为「" + sheet.name + "」设置打印标题为第 1 行" });
      }
      if (changes.length > 0) doc.package.setXml("xl/workbook.xml", doc.workbook);
      return changes;
    },
  },
  {
    id: "xlsx-blank-rows",
    label: "整行空白断档",
    description: "数据区域内夹着整行为空的断档，会导致排序、汇总和筛选结果断开。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const range = await doc.usedRange(sheet);
        if (!range) continue;
        const rows = await doc.rows(sheet);
        const filled = [
          ...new Set(
            rows
              .filter(
                (row) =>
                  row.index >= range.minRow &&
                  row.index <= range.maxRow &&
                  row.cells.some((cell) => cell.value.trim() !== "" || cell.formula !== ""),
              )
              .map((row) => row.index),
          ),
        ].sort((left, right) => left - right);
        let reported = 0;
        for (let index = 1; index < filled.length && reported < 3; index += 1) {
          const previous = filled[index - 1];
          const next = filled[index];
          if (next - previous <= 1) continue;
          const first = previous + 1;
          const last = next - 1;
          findings.push({
            severity: "warning",
            sheet: sheet.name,
            message:
              (first === last ? "第 " + first + " 行" : "第 " + first + "-" + last + " 行") +
              "整行为空，前后均有数据。",
          });
          reported += 1;
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-number-as-text",
    label: "数字存为文本",
    description: "数字以文本格式保存，求和、排序和透视表无法正确统计。",
    category: "content",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const cells: XlsxCell[] = [];
        for (const row of rows) {
          for (const cell of row.cells) {
            if (cell.type !== "s" && cell.type !== "inlineStr") continue;
            if (cell.formula) continue;
            if (numericTextValue(cell.value) === null) continue;
            cells.push(cell);
          }
        }
        if (cells.length === 0) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message:
            "发现 " +
            cells.length +
            " 个以文本保存的数字：" +
            compactList(
              cells.map((cell) => cell.address + "「" + cell.value.trim() + "」"),
              6,
            ),
          detail: detailOf(
            cells.map((cell) => cell.address + "「" + safeText(cell.value) + "」"),
            cells.length,
          ),
        });
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        const rows = await doc.rows(sheet);
        const targets = rows
          .flatMap((row) => row.cells)
          .filter(
            (cell) =>
              (cell.type === "s" || cell.type === "inlineStr") &&
              !cell.formula &&
              numericTextValue(cell.value) !== null,
          );
        if (targets.length === 0) continue;
        const xml = await doc.sheetXml(sheet);
        const cellElements = sheetCellElements(xml);
        let converted = 0;
        for (const cell of targets) {
          const element = cellElements.get(cell.address);
          if (!element) continue;
          const numeric = numericTextValue(cell.value);
          if (numeric === null) continue;
          writeCellNumber(xml, element, numeric);
          converted += 1;
        }
        if (converted === 0) continue;
        doc.package.setXml(sheet.path, xml);
        changes.push({ message: "将「" + sheet.name + "」的 " + converted + " 个文本数字改为数值" });
      }
      if (changes.length > 0) doc.invalidateRows();
      return changes;
    },
  },
  {
    id: "xlsx-manual-calc",
    label: "手动计算模式",
    description: "工作簿处于手动计算模式，修改数据后公式结果可能不会刷新。",
    category: "content",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const calcPr = firstElement(doc.workbook, "calcPr");
      if (calcPr?.getAttribute("calcMode") !== "manual") return [];
      return [{ severity: "warning", message: "工作簿计算模式为手动，打开文件后公式结果可能不会自动更新。" }];
    },
    async fix(doc) {
      const calcPr = firstElement(doc.workbook, "calcPr");
      if (!calcPr || calcPr.getAttribute("calcMode") !== "manual") return [];
      calcPr.removeAttribute("calcMode");
      calcPr.setAttribute("fullCalcOnLoad", "1");
      doc.package.setXml("xl/workbook.xml", doc.workbook);
      return [{ message: "移除手动计算模式并设置打开时重新计算公式" }];
    },
  },
  {
    id: "xlsx-footer-page-number",
    label: "页码页脚",
    description: "预计打印多页时，页脚应包含页码，便于装订与核对。",
    category: "suggestion",
    format: "xlsx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 40) continue;
        if (/&[Pp]/.test(footerText(await doc.sheetXml(sheet)))) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message: "预计打印超过 40 行，但页脚未包含页码域（&P）。",
        });
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        if (usedRowCount(await doc.usedRange(sheet)) <= 40) continue;
        const xml = await doc.sheetXml(sheet);
        if (/&[Pp]/.test(footerText(xml))) continue;
        let headerFooter = firstElement(xml, "headerFooter");
        if (!headerFooter) {
          headerFooter = xml.createElementNS(NS.spreadsheet, "headerFooter");
          insertChildOrdered(xml.documentElement, headerFooter, SHEET_ORDER);
        }
        let footer = children(headerFooter, "oddFooter")[0];
        if (!footer) {
          footer = xml.createElementNS(NS.spreadsheet, "oddFooter");
          insertChildOrdered(headerFooter, footer, HEADER_FOOTER_CHILD_ORDER);
        }
        const current = footer.textContent ?? "";
        footer.textContent = current ? current + " " + FOOTER_PAGE_NUMBER_TEXT : FOOTER_PAGE_NUMBER_TEXT;
        doc.package.setXml(sheet.path, xml);
        changes.push({ message: "为「" + sheet.name + "」页脚添加页码" });
      }
      return changes;
    },
  },
  {
    id: "xlsx-sensitive-info",
    label: "客户信息",
    description: "启发式检查工作表中的邮箱、电话与公司名，可能误报；仅提示，不自动删除。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const matches: SensitiveMatch[] = [];
        for (const cell of textCells(await doc.rows(sheet))) {
          matches.push(...findSensitiveInfo(cell.value));
        }
        const summary = summarizeSensitiveMatches(matches);
        if (!summary) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message: "工作表「" + sheet.name + "」疑似包含 " + summary + "。启发式检查，可能误报；仅提示，不自动删除。",
        });
      }
      return findings;
    },
  },
  {
    id: "xlsx-print-area-coverage",
    label: "打印范围覆盖",
    description: "打印范围应覆盖工作表的全部已用区域，避免打印时遗漏右侧或下方的数据。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const area = await doc.printArea(sheet);
        if (!area) continue;
        const range = await doc.usedRange(sheet);
        if (!range) continue;
        const rectangles = parsePrintAreaRanges(area);
        const outside = await cellsOutsidePrintArea(doc, sheet, range, rectangles);
        if (outside.count === 0) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message:
            rectangles === null
              ? "打印范围「" +
                area.trim() +
                "」已失效（#REF!），正在使用的区域 " +
                range.reference +
                " 不在打印范围内。"
              : "打印范围「" +
                area.trim() +
                "」没有覆盖已用区域 " +
                range.reference +
                "，有 " +
                outside.count +
                " 个单元格在打印范围外：" +
                compactList(outside.samples, 5) +
                "。",
        });
      }
      return findings;
    },
    async fix(doc) {
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        const area = await doc.printArea(sheet);
        if (!area) continue;
        const range = await doc.usedRange(sheet);
        if (!range) continue;
        const rectangles = parsePrintAreaRanges(area);
        if ((await cellsOutsidePrintArea(doc, sheet, range, rectangles)).count === 0) continue;
        const container = firstElement(doc.workbook, "definedNames");
        if (!container) continue;
        const matches = children(container, "definedName").filter(
          (element) =>
            element.getAttribute("name") === PRINT_AREA_NAME &&
            element.getAttribute("localSheetId") !== null &&
            Number(element.getAttribute("localSheetId")) === sheet.index,
        );
        if (matches.length === 0) continue;
        const reference =
          "$" +
          columnLettersSafe(range.minColumn) +
          "$" +
          range.minRow +
          ":$" +
          columnLettersSafe(range.maxColumn) +
          "$" +
          range.maxRow;
        matches[0].textContent = quoteSheetName(sheet.name) + "!" + reference;
        for (const duplicate of matches.slice(1)) duplicate.parentNode?.removeChild(duplicate);
        changes.push({ message: "将「" + sheet.name + "」的打印范围重设为 " + range.reference });
      }
      if (changes.length > 0) doc.package.setXml("xl/workbook.xml", doc.workbook);
      return changes;
    },
  },
  {
    id: "xlsx-cell-comments",
    label: "单元格批注",
    description: "工作簿中存在旧式批注或线程批注，批注可能保留内部沟通信息，外发前应确认。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const parts: string[] = [];
      for (const part of doc.package.parts()) {
        if (isCommentXmlPart(part)) {
          parts.push(part);
          continue;
        }
        if (!isLegacyCommentDrawing(part)) continue;
        if (/objecttype\s*=\s*"note"/i.test(await doc.package.text(part))) parts.push(part);
      }
      if (parts.length === 0) return [];
      return [
        {
          severity: "warning",
          message:
            "文档包含 " +
            parts.length +
            " 个批注相关部件（" +
            compactList(parts) +
            "），批注可能保留内部沟通信息，外发前应删除或确认可公开。",
        },
      ];
    },
  },
  {
    id: "xlsx-external-hyperlinks",
    label: "本地文件超链接",
    description: "工作表中的超链接指向本地文件或文件服务器路径，客户打开时会失效或暴露内部目录。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const xml = await doc.sheetXml(sheet);
        const hyperlinks = firstElement(xml, "hyperlinks");
        if (!hyperlinks) continue;
        const rels = await doc.package.relationships(sheet.path);
        const targets = new Map<string, string>();
        if (rels) {
          for (const relationship of elements(rels, "Relationship")) {
            const id = relationship.getAttribute("Id");
            const target = relationship.getAttribute("Target");
            if (id && target) targets.set(id, target);
          }
        }
        const local: string[] = [];
        for (const hyperlink of children(hyperlinks, "hyperlink")) {
          const ref = hyperlink.getAttribute("ref") ?? "";
          const target = targets.get(hyperlink.getAttribute("r:id") ?? "");
          if (!target || !isLocalFileTarget(target)) continue;
          local.push(ref + " → " + target);
        }
        if (local.length === 0) continue;
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message:
            "工作表「" +
            sheet.name +
            "」有 " +
            local.length +
            " 个指向本地文件或文件服务器的超链接：" +
            compactList(local, 4) +
            "。外发前应改为网络地址或删除超链接。",
        });
      }
      return findings;
    },
  },
  {
    id: "xlsx-chart-title",
    label: "图表标题",
    description: "图表应包含非空标题，便于读者理解图表表达的内容。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const part of doc.package.parts("xl/charts/")) {
        if (!part.toLowerCase().endsWith(".xml")) continue;
        const chartDoc = await doc.package.xml(part);
        if (chartDoc.documentElement.namespaceURI !== CHART_NAMESPACE) continue;
        const chart = firstElement(chartDoc, "chart");
        if (!chart || chartHasVisibleTitle(chart)) continue;
        findings.push({ severity: "warning", part, message: "图表 " + part + " 没有标题或标题文本为空。" });
      }
      return findings;
    },
  },
  {
    id: "xlsx-broken-defined-name",
    label: "失效定义名称",
    description: "工作簿中的定义名称（含打印范围、打印标题）引用了已删除的区域（#REF!）。",
    category: "content",
    format: "xlsx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const broken = (await doc.definedNames()).filter((entry) => entry.value.includes("#REF!"));
      if (broken.length === 0) return [];
      return [
        {
          severity: "warning",
          part: "xl/workbook.xml",
          message:
            "有 " +
            broken.length +
            " 个定义名称引用了已不存在的区域（#REF!）：" +
            compactList(
              broken.map((entry) => entry.name),
              6,
            ) +
            "。",
        },
      ];
    },
    async fix(doc) {
      const container = firstElement(doc.workbook, "definedNames");
      if (!container) return [];
      const broken = children(container, "definedName").filter((element) =>
        (element.textContent ?? "").includes("#REF!"),
      );
      if (broken.length === 0) return [];
      const changes: FixAction[] = [];
      for (const element of broken) {
        const name = element.getAttribute("name") ?? "";
        element.parentNode?.removeChild(element);
        changes.push({ message: "删除失效的定义名称「" + name + "」" });
      }
      if (children(container, "definedName").length === 0) container.parentNode?.removeChild(container);
      doc.package.setXml("xl/workbook.xml", doc.workbook);
      return changes;
    },
  },
  {
    id: "xlsx-column-truncation",
    label: "数字与文字超出列宽",
    description: "按列宽与字号估算，数字可能显示为 ####，文字可能被截断；需要加宽列或调整数字格式。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const styles = await doc.styles();
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const sheetDoc = await doc.sheetXml(sheet);
        const rows = await doc.rows(sheet);
        const candidates = columnTruncationCandidates(sheetDoc, rows, styles);
        if (candidates.length === 0) continue;
        const truncated = candidates.map(
          (candidate) =>
            candidate.cell.address +
            "「" +
            (candidate.numericText ?? safeText(candidate.cell.value, 20)) +
            "」（列宽 " +
            Math.round(candidate.columnWidth * 10) / 10 +
            "）",
        );
        const allNumeric = candidates.every((candidate) => candidate.numericText !== null);
        findings.push({
          severity: "warning",
          sheet: sheet.name,
          message:
            "本页有 " +
            truncated.length +
            (allNumeric ? " 个数字超出列宽" : " 处内容超出列宽") +
            "，可能显示为 #### 或被截断：" +
            compactList(truncated, 5) +
            "。",
        });
      }
      return findings;
    },
    async fix(doc) {
      const styles = await doc.styles();
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        const sheetDoc = await doc.sheetXml(sheet);
        const rows = await doc.rows(sheet);
        const candidates = columnTruncationCandidates(sheetDoc, rows, styles);
        if (candidates.length === 0) continue;
        const merged = mergedCellRectangles(sheetDoc);
        const mergedColumns = new Set<number>();
        for (const rectangle of merged) {
          for (let column = rectangle.minColumn; column <= rectangle.maxColumn; column += 1) {
            mergedColumns.add(column);
          }
        }
        const targets = new Map<number, number>();
        for (const candidate of candidates) {
          if (mergedColumns.has(candidate.cell.column)) continue;
          const required =
            candidate.numericText === null
              ? candidate.displayWidth + COLUMN_WIDTH_PADDING
              : Math.ceil(((candidate.displayWidth + COLUMN_WIDTH_PADDING) * candidate.fontSize) / 11);
          const clamped = Math.min(MAX_FIX_COLUMN_WIDTH, Math.max(1, Math.round(required * 100) / 100));
          const current = targets.get(candidate.cell.column) ?? 0;
          if (clamped > current) targets.set(candidate.cell.column, clamped);
        }
        let changed = 0;
        for (const [column, requiredWidth] of Array.from(targets.entries()).sort((left, right) => left[0] - right[0])) {
          if (applyColumnWidth(sheetDoc, column, requiredWidth)) changed += 1;
        }
        if (changed === 0) continue;
        doc.package.setXml(sheet.path, sheetDoc);
        changes.push({ message: "工作表「" + sheet.name + "」加宽了 " + changed + " 列" });
      }
      return changes;
    },
  },
  {
    id: "xlsx-wrap-text",
    label: "自动换行",
    description: "单元格文本超出列宽且右侧相邻单元格非空时，应开启自动换行并让行高自动调整。",
    category: "format",
    format: "xlsx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const styles = await doc.styles();
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const sheetDoc = await doc.sheetXml(sheet);
        const rows = await doc.rows(sheet);
        for (const cell of wrapTextCandidates(sheetDoc, rows, styles)) {
          findings.push({
            severity: "info",
            sheet: sheet.name,
            cell: cell.address,
            message: "单元格 " + cell.address + " 的文本超出列宽且右侧相邻单元格非空，建议开启自动换行。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      const styles = await doc.styles();
      let stylesDoc = await doc.package.optionalXml(STYLES_PART);
      let cellXfs = stylesDoc ? firstElement(stylesDoc, "cellXfs") : null;
      const wrappedByStyle = new Map<number, number>();
      let stylesDirty = false;
      const ensureStyles = async (): Promise<void> => {
        if (!stylesDoc) {
          stylesDoc = createMinimalStylesDoc();
          await ensureStylesRelationship(doc);
          await ensureStylesContentType(doc);
          doc.package.setXml(STYLES_PART, stylesDoc);
          stylesDirty = true;
        }
        if (!cellXfs) {
          cellXfs = ensureStylesCellXfs(stylesDoc);
          stylesDirty = true;
        }
      };
      const wrappedStyleIndex = (styleIndex: number): number | null => {
        const cached = wrappedByStyle.get(styleIndex);
        if (cached !== undefined) return cached;
        if (!stylesDoc || !cellXfs) return null;
        const xfElements = children(cellXfs, "xf");
        const base = xfElements[styleIndex] ?? xfElements[xfElements.length - 1];
        if (!base) return null;
        const clone = base.cloneNode(true) as Element;
        let alignment = firstChild(clone, "alignment");
        if (!alignment) {
          alignment = stylesDoc.createElementNS(NS.spreadsheet, "alignment");
          insertChildOrdered(clone, alignment, XF_CHILD_ORDER);
        }
        alignment.setAttribute("wrapText", "1");
        clone.setAttribute("applyAlignment", "1");
        cellXfs.appendChild(clone);
        const newIndex = children(cellXfs, "xf").length - 1;
        wrappedByStyle.set(styleIndex, newIndex);
        stylesDirty = true;
        return newIndex;
      };
      const changes: FixAction[] = [];
      for (const sheet of doc.sheets) {
        const sheetDoc = await doc.sheetXml(sheet);
        const rows = await doc.rows(sheet);
        const candidates = wrapTextCandidates(sheetDoc, rows, styles);
        if (candidates.length === 0) continue;
        await ensureStyles();
        const cellElements = sheetCellElements(sheetDoc);
        const affectedRows = new Set<number>();
        let changedCells = 0;
        for (const candidate of candidates) {
          const styleIndex = wrappedStyleIndex(candidate.styleIndex);
          if (styleIndex === null) continue;
          const element = cellElements.get(candidate.address);
          if (!element) continue;
          element.setAttribute("s", String(styleIndex));
          affectedRows.add(candidate.row);
          changedCells += 1;
        }
        if (changedCells === 0) continue;
        const sheetData = firstElement(sheetDoc, "sheetData");
        if (sheetData) {
          let rowIndex = 0;
          for (const rowElement of children(sheetData, "row")) {
            const declared = Number(rowElement.getAttribute("r"));
            rowIndex = Number.isFinite(declared) && declared > 0 ? declared : rowIndex + 1;
            if (!affectedRows.has(rowIndex)) continue;
            rowElement.removeAttribute("ht");
            rowElement.removeAttribute("customHeight");
          }
        }
        doc.package.setXml(sheet.path, sheetDoc);
        changes.push({
          message: "工作表「" + sheet.name + "」为 " + changedCells + " 个单元格开启自动换行并恢复行高",
        });
      }
      if (stylesDirty && stylesDoc && cellXfs) {
        cellXfs.setAttribute("count", String(children(cellXfs, "xf").length));
        doc.package.setXml(STYLES_PART, stylesDoc);
        doc.refreshStyles();
      }
      if (changes.length > 0) doc.invalidateRows();
      return changes;
    },
  },
  {
    id: "xlsx-print-pagination",
    label: "打印分页",
    description: "按纸张、方向、边距、缩放与行高估算分页位置，跨越页高且没有手动分页符时提示插入。",
    category: "format",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const sheet of doc.sheets) {
        const sheetDoc = await doc.sheetXml(sheet);
        const sheetPr = firstElement(sheetDoc, "sheetPr");
        const pageSetupPr = sheetPr ? firstChild(sheetPr, "pageSetUpPr") : null;
        if (pageSetupPr?.getAttribute("fitToPage") === "1") continue;
        const rows = await doc.rows(sheet);
        const dataRows: number[] = [];
        for (const row of rows) {
          if (row.cells.some((cell) => cell.value.trim() !== "" || cell.formula !== "")) dataRows.push(row.index);
        }
        if (dataRows.length === 0) continue;
        const firstDataRow = Math.min(...dataRows);
        let lastRow = Math.max(...dataRows);
        const printArea = await doc.printArea(sheet);
        if (printArea) {
          const ranges = parsePrintAreaRanges(printArea);
          if (ranges && ranges.length > 0) {
            const areaLastRow = Math.max(...ranges.map((range) => range.maxRow));
            if (areaLastRow >= firstDataRow) lastRow = areaLastRow;
          }
        }
        const sheetData = firstElement(sheetDoc, "sheetData");
        const rowElements = new Map<number, Element>();
        if (sheetData) {
          let rowIndex = 0;
          for (const rowElement of children(sheetData, "row")) {
            const declared = Number(rowElement.getAttribute("r"));
            rowIndex = Number.isFinite(declared) && declared > 0 ? declared : rowIndex + 1;
            rowElements.set(rowIndex, rowElement);
          }
        }
        const setup = firstElement(sheetDoc, "pageSetup");
        const margins = firstElement(sheetDoc, "pageMargins");
        const paperNumber = parseAttributeNumber(setup, "paperSize") ?? DEFAULT_PAGE_PAPER_SIZE;
        const paper = PAPER_SIZE_POINTS[Math.trunc(paperNumber)] ?? PAPER_SIZE_POINTS[DEFAULT_PAGE_PAPER_SIZE];
        const landscape = (setup?.getAttribute("orientation") ?? "portrait") === "landscape";
        const pageHeight = landscape ? paper.width : paper.height;
        const top = parseAttributeNumber(margins, "top") ?? 0.75;
        const bottom = parseAttributeNumber(margins, "bottom") ?? 0.75;
        const header = parseAttributeNumber(margins, "header") ?? 0.3;
        const footer = parseAttributeNumber(margins, "footer") ?? 0.3;
        const available = pageHeight - (top + bottom + header + footer) * POINTS_PER_INCH;
        if (!(available > 0)) continue;
        const scale = parseAttributeNumber(setup, "scale");
        const scaleFactor = scale !== null && scale > 0 ? scale / 100 : 1;
        const defaultRowHeight = parseAttributeNumber(firstElement(sheetDoc, "sheetFormatPr"), "defaultRowHeight");
        const rowHeightDefault = defaultRowHeight !== null && defaultRowHeight > 0 ? defaultRowHeight : 15;
        const rowBreaks = firstElement(sheetDoc, "rowBreaks");
        const manualBreaks = new Set<number>();
        if (rowBreaks) {
          for (const brk of children(rowBreaks, "brk")) {
            const id = Number(brk.getAttribute("id"));
            if (Number.isFinite(id)) manualBreaks.add(id);
          }
        }
        let used = 0;
        for (let rowIndex = firstDataRow; rowIndex <= lastRow; rowIndex += 1) {
          const rowElement = rowElements.get(rowIndex) ?? null;
          if (rowElement?.getAttribute("hidden") === "1") continue;
          const ht = parseAttributeNumber(rowElement, "ht");
          const height = ht !== null && ht > 0 ? ht : rowHeightDefault;
          const effective = height * scaleFactor;
          if (used > 0 && used + effective > available + 1e-6) {
            if (!manualBreaks.has(rowIndex) && !manualBreaks.has(rowIndex - 1)) {
              findings.push({
                severity: "info",
                sheet: sheet.name,
                cell: "A" + rowIndex,
                message: "工作表「" + sheet.name + "」预计在第 " + rowIndex + " 行前跨页，该处建议手动插入分页符。",
              });
            }
            used = 0;
          }
          used += effective;
        }
      }
      return findings;
    },
  },
  {
    id: "xlsx-chart-readability",
    label: "图表可读性",
    description: "图表应提供坐标轴标题、多系列图例与数据系列名称，便于读者理解图表内容。",
    category: "content",
    format: "xlsx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const part of doc.package.parts("xl/charts/")) {
        if (!part.toLowerCase().endsWith(".xml")) continue;
        const chartDoc = await doc.package.xml(part);
        if (chartDoc.documentElement.namespaceURI !== CHART_NAMESPACE) continue;
        const chart = firstElement(chartDoc, "chart");
        const plotArea = firstElement(chartDoc, "plotArea");
        if (!chart || !plotArea) continue;
        for (const axis of elements(plotArea, "catAx")) {
          if (elementHasVisibleTitle(axis)) continue;
          findings.push({ severity: "info", part, message: "图表 " + part + " 的分类轴缺少标题。" });
        }
        for (const axis of elements(plotArea, "valAx")) {
          if (elementHasVisibleTitle(axis)) continue;
          findings.push({ severity: "info", part, message: "图表 " + part + " 的数值轴缺少标题。" });
        }
        const series = elements(plotArea, "ser");
        if (series.length >= 2 && !firstChild(chart, "legend")) {
          findings.push({ severity: "info", part, message: "图表 " + part + " 有多个数据系列但缺少图例。" });
        }
        series.forEach((entry, index) => {
          if (seriesHasName(entry)) return;
          findings.push({
            severity: "info",
            part,
            message: "图表 " + part + " 的第 " + (index + 1) + " 个数据系列缺少名称。",
          });
        });
      }
      return findings;
    },
  },
];

function columnLettersSafe(index: number): string {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}

const CHART_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const PRINT_AREA_NAME = "_xlnm.Print_Area";

interface CellRectangle {
  minRow: number;
  minColumn: number;
  maxRow: number;
  maxColumn: number;
}

function insideRectangle(row: number, column: number, rectangle: CellRectangle): boolean {
  return (
    row >= rectangle.minRow && row <= rectangle.maxRow && column >= rectangle.minColumn && column <= rectangle.maxColumn
  );
}

/** Split a comma separated list, ignoring commas inside a quoted sheet name. */
function splitPrintAreaSegments(value: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of value) {
    if (char === "'") quoted = !quoted;
    if (char === "," && !quoted) {
      segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter(Boolean);
}

function parseCellRange(reference: string): CellRectangle | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(reference.trim());
  if (!match) return null;
  const startRow = Number(match[2]);
  const endRow = match[4] ? Number(match[4]) : startRow;
  if (!Number.isFinite(startRow) || !Number.isFinite(endRow) || startRow <= 0 || endRow <= 0) return null;
  const startColumn = columnIndex(match[1]);
  const endColumn = match[3] ? columnIndex(match[3]) : startColumn;
  return {
    minRow: Math.min(startRow, endRow),
    maxRow: Math.max(startRow, endRow),
    minColumn: Math.min(startColumn, endColumn),
    maxColumn: Math.max(startColumn, endColumn),
  };
}

/** A Print_Area definition may reference several sheet-qualified ranges; null means it is unreadable. */
function parsePrintAreaRanges(value: string): CellRectangle[] | null {
  const segments = splitPrintAreaSegments(value);
  if (segments.length === 0) return null;
  const rectangles: CellRectangle[] = [];
  for (const segment of segments) {
    const separator = segment.lastIndexOf("!");
    const rectangle = parseCellRange(separator >= 0 ? segment.slice(separator + 1) : segment);
    if (!rectangle) return null;
    rectangles.push(rectangle);
  }
  return rectangles;
}

async function cellsOutsidePrintArea(
  doc: XlsxDocument,
  sheet: XlsxSheet,
  range: XlsxUsedRange,
  rectangles: CellRectangle[] | null,
): Promise<{ count: number; samples: string[] }> {
  let count = 0;
  const samples: string[] = [];
  for (const row of await doc.rows(sheet)) {
    if (row.index < range.minRow || row.index > range.maxRow) continue;
    for (const cell of row.cells) {
      if (cell.column < range.minColumn || cell.column > range.maxColumn) continue;
      if (rectangles?.some((rectangle) => insideRectangle(cell.row, cell.column, rectangle))) continue;
      count += 1;
      if (samples.length < 20) samples.push(cell.address);
    }
  }
  return { count, samples };
}

function isCommentXmlPart(part: string): boolean {
  const lower = part.toLowerCase();
  if (!lower.endsWith(".xml")) return false;
  if (/(?:^|\/)threadedcomments\//.test(lower)) return true;
  if (/(?:^|\/)comments\//.test(lower)) return true;
  return /(?:^|\/)comments?\d*\.xml$/.test(lower);
}

/** Legacy note shapes live in a VML drawing whose ClientData carries ObjectType="Note". */
function isLegacyCommentDrawing(part: string): boolean {
  return part.toLowerCase().endsWith(".vml");
}

/** file: URLs, drive letters, UNC shares and relative parent folders point outside the package. */
function isLocalFileTarget(target: string): boolean {
  const value = target.trim();
  if (!value || value.startsWith("#")) return false;
  if (/^(?:https?|mailto|tel|ftp|ftps|sftp):/i.test(value)) return false;
  if (/^file:/i.test(value)) return true;
  if (/^[a-z]:[\\/]/i.test(value)) return true;
  if (/^\\\\/.test(value)) return true;
  if (/^\/\//.test(value)) return true;
  return /^\.{1,2}[\\/]/.test(value);
}

function chartHasVisibleTitle(chart: Element): boolean {
  const title = firstChild(chart, "title");
  if (!title) return false;
  const text = elements(title, "t")
    .map((element) => element.textContent ?? "")
    .join("")
    .trim();
  if (text) return true;
  if (firstElement(title, "f")?.textContent?.trim()) return true;
  return Boolean(firstElement(title, "v")?.textContent?.trim());
}

function sheetColumnWidths(sheetDoc: Document): Map<number, number> {
  const widths = new Map<number, number>();
  const cols = firstElement(sheetDoc, "cols");
  if (!cols) return widths;
  for (const col of children(cols, "col")) {
    const width = Number(col.getAttribute("width"));
    if (!Number.isFinite(width) || width <= 0) continue;
    const min = Number(col.getAttribute("min"));
    const max = Number(col.getAttribute("max"));
    if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
    const last = Math.min(max, min + 255);
    for (let index = min; index <= last; index += 1) widths.set(index - 1, width);
  }
  return widths;
}

function mergedCellRectangles(sheetDoc: Document): CellRectangle[] {
  const merged = firstElement(sheetDoc, "mergeCells");
  if (!merged) return [];
  const rectangles: CellRectangle[] = [];
  for (const merge of children(merged, "mergeCell")) {
    const rectangle = parseCellRange(merge.getAttribute("ref") ?? "");
    if (rectangle) rectangles.push(rectangle);
  }
  return rectangles;
}

function generalDisplayText(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 1e11 || (absolute !== 0 && absolute < 1e-4)) return value.toExponential(5);
  return String(value);
}

/** Rough visible width of a number: integer digits, separators, decimals, currency and percent signs. */
function numberDisplayEstimate(value: string, code: string): { text: string; length: number } | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  const format = code.trim();
  if (!format || format === "General") {
    const text = generalDisplayText(numeric);
    return { text, length: text.length };
  }
  const section = format
    .split(";")[0]
    .replace(/\[[^\]]*\]/g, "")
    .replace(/"[^"]*"/g, "");
  if (/[ymdhs]/i.test(section) || /[Ee][+-]/.test(section) || section.includes("@")) return null;
  const percent = section.includes("%");
  const scaled = percent ? numeric * 100 : numeric;
  const decimalsMatch = /\.([0#]+)/.exec(section);
  const decimals = decimalsMatch ? (decimalsMatch[1].match(/[0#]/g)?.length ?? 0) : 0;
  const grouping = section.includes(",");
  const currency = (section.match(/[$¥￥€£]/g) ?? []).join("");
  const rounded = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: grouping,
  }).format(Math.abs(scaled));
  const text = (scaled < 0 ? "-" : "") + currency + rounded + (percent ? "%" : "");
  return { text, length: text.length };
}

const STYLES_PART = "xl/styles.xml";
const STYLES_RELATIONSHIP_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
const STYLES_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
const STYLESHEET_ORDER = [
  "numFmts",
  "fonts",
  "fills",
  "borders",
  "cellStyleXfs",
  "cellXfs",
  "cellStyles",
  "dxfs",
  "tableStyles",
  "colors",
  "extLst",
];

function createMinimalStylesDoc(): Document {
  return parseXml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="' +
      NS.spreadsheet +
      '">' +
      '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>",
  );
}

function ensureStylesCellXfs(stylesDoc: Document): Element {
  const existing = firstElement(stylesDoc, "cellXfs");
  if (existing) return existing;
  const cellXfs = stylesDoc.createElementNS(NS.spreadsheet, "cellXfs");
  cellXfs.setAttribute("count", "1");
  const xf = stylesDoc.createElementNS(NS.spreadsheet, "xf");
  xf.setAttribute("numFmtId", "0");
  xf.setAttribute("fontId", "0");
  xf.setAttribute("fillId", "0");
  xf.setAttribute("borderId", "0");
  xf.setAttribute("xfId", "0");
  cellXfs.appendChild(xf);
  insertChildOrdered(stylesDoc.documentElement, cellXfs, STYLESHEET_ORDER);
  return cellXfs;
}

async function ensureStylesRelationship(doc: XlsxDocument): Promise<void> {
  const relsPart = relationshipsPath("xl/workbook.xml");
  const rels = await doc.package.optionalXml(relsPart);
  if (!rels) {
    const created = parseXml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="' +
        NS.packageRelationships +
        '"></Relationships>',
    );
    await appendStylesRelationship(doc, created, relsPart);
    return;
  }
  if (
    elements(rels, "Relationship").some((relationship) => (relationship.getAttribute("Type") ?? "").endsWith("/styles"))
  ) {
    return;
  }
  await appendStylesRelationship(doc, rels, relsPart);
}

async function appendStylesRelationship(doc: XlsxDocument, rels: Document, relsPart: string): Promise<void> {
  const used = new Set(elements(rels, "Relationship").map((relationship) => relationship.getAttribute("Id") ?? ""));
  let index = 1;
  while (used.has("rId" + index)) index += 1;
  const relationship = rels.createElementNS(NS.packageRelationships, "Relationship");
  relationship.setAttribute("Id", "rId" + index);
  relationship.setAttribute("Type", STYLES_RELATIONSHIP_TYPE);
  relationship.setAttribute("Target", "styles.xml");
  rels.documentElement.appendChild(relationship);
  doc.package.setXml(relsPart, rels);
}

async function ensureStylesContentType(doc: XlsxDocument): Promise<void> {
  const contentTypes = await doc.package.optionalXml("[Content_Types].xml");
  if (!contentTypes) {
    throw new Error("无法补充 xl/styles.xml 的内容类型：[Content_Types].xml 缺失。");
  }
  const exists = elements(contentTypes, "Override").some(
    (element) => element.getAttribute("PartName") === "/xl/styles.xml",
  );
  if (exists) return;
  const override = contentTypes.createElementNS(NS.contentTypes, "Override");
  override.setAttribute("PartName", "/xl/styles.xml");
  override.setAttribute("ContentType", STYLES_CONTENT_TYPE);
  contentTypes.documentElement.appendChild(override);
  doc.package.setXml("[Content_Types].xml", contentTypes);
}

const DEFAULT_COLUMN_WIDTH = 8.43;
const MAX_FIX_COLUMN_WIDTH = 60;
const COLUMN_WIDTH_PADDING = 2;
const POINTS_PER_INCH = 72;
const POINTS_PER_MM = 72 / 25.4;
const DEFAULT_PAGE_PAPER_SIZE = 9; // A4
const PAPER_SIZE_POINTS: Record<number, { width: number; height: number }> = {
  1: { width: 8.5 * POINTS_PER_INCH, height: 11 * POINTS_PER_INCH },
  5: { width: 8.5 * POINTS_PER_INCH, height: 14 * POINTS_PER_INCH },
  8: { width: 297 * POINTS_PER_MM, height: 420 * POINTS_PER_MM },
  9: { width: 210 * POINTS_PER_MM, height: 297 * POINTS_PER_MM },
  11: { width: 148 * POINTS_PER_MM, height: 210 * POINTS_PER_MM },
};

function parseAttributeNumber(element: Element | null, name: string): number | null {
  if (!element) return null;
  const raw = element.getAttribute(name);
  if (raw === null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

/** Visible column width of a text value: CJK and full-width characters count as two units. */
function textDisplayWidth(text: string): number {
  let widest = 0;
  for (const line of text.split(/\r?\n/)) {
    let width = 0;
    for (const char of line) {
      const codePoint = char.codePointAt(0) ?? 0;
      width += isWideCodePoint(codePoint) ? 2 : 1;
    }
    if (width > widest) widest = width;
  }
  return widest;
}

function sheetDefaultColumnWidth(sheetDoc: Document): number {
  const format = firstElement(sheetDoc, "sheetFormatPr");
  if (format) {
    const defaultWidth = parseAttributeNumber(format, "defaultColWidth");
    if (defaultWidth !== null && defaultWidth > 0) return defaultWidth;
    const baseWidth = parseAttributeNumber(format, "baseColWidth");
    if (baseWidth !== null && baseWidth > 0) return baseWidth;
  }
  return DEFAULT_COLUMN_WIDTH;
}

function isTextLikeCell(cell: XlsxCell): boolean {
  return cell.type === "s" || cell.type === "inlineStr" || cell.type === "str";
}

function nonEmptyColumnsByRow(rows: XlsxRow[]): Map<number, Set<number>> {
  const result = new Map<number, Set<number>>();
  for (const row of rows) {
    for (const cell of row.cells) {
      if (!cell.value.trim() && !cell.formula) continue;
      let columns = result.get(row.index);
      if (!columns) {
        columns = new Set<number>();
        result.set(row.index, columns);
      }
      columns.add(cell.column);
    }
  }
  return result;
}

function hasNonEmptyRightNeighbour(nonEmpty: Map<number, Set<number>>, row: number, column: number): boolean {
  return nonEmpty.get(row)?.has(column + 1) ?? false;
}

function wrapTextCandidates(sheetDoc: Document, rows: XlsxRow[], styles: XlsxStyleSheet): XlsxCell[] {
  const widths = sheetColumnWidths(sheetDoc);
  const defaultWidth = sheetDefaultColumnWidth(sheetDoc);
  const merged = mergedCellRectangles(sheetDoc);
  const nonEmpty = nonEmptyColumnsByRow(rows);
  const candidates: XlsxCell[] = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      if (!isTextLikeCell(cell) || cell.formula || !cell.value.trim()) continue;
      if (merged.some((rectangle) => insideRectangle(cell.row, cell.column, rectangle))) continue;
      const format = styles.formats[cell.styleIndex];
      if (format?.wrapText) continue;
      const width = widths.get(cell.column) ?? defaultWidth;
      if (!width || width <= 0) continue;
      if (textDisplayWidth(cell.value) <= width) continue;
      if (!hasNonEmptyRightNeighbour(nonEmpty, cell.row, cell.column)) continue;
      candidates.push(cell);
    }
  }
  return candidates;
}

interface ColumnTruncationCandidate {
  cell: XlsxCell;
  columnWidth: number;
  displayWidth: number;
  numericText: string | null;
  fontSize: number;
}

function columnTruncationCandidates(
  sheetDoc: Document,
  rows: XlsxRow[],
  styles: XlsxStyleSheet,
): ColumnTruncationCandidate[] {
  const widths = sheetColumnWidths(sheetDoc);
  const defaultWidth = sheetDefaultColumnWidth(sheetDoc);
  const mergedColumns = new Set<number>();
  for (const rectangle of mergedCellRectangles(sheetDoc)) {
    for (let column = rectangle.minColumn; column <= rectangle.maxColumn; column += 1) mergedColumns.add(column);
  }
  const nonEmpty = nonEmptyColumnsByRow(rows);
  const candidates: ColumnTruncationCandidate[] = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      if (mergedColumns.has(cell.column)) continue;
      if (isTextLikeCell(cell)) {
        if (cell.formula || !cell.value.trim()) continue;
        const format = styles.formats[cell.styleIndex];
        if (format?.wrapText) continue;
        const width = widths.get(cell.column) ?? defaultWidth;
        if (!width || width <= 0) continue;
        const displayWidth = textDisplayWidth(cell.value);
        if (displayWidth <= width) continue;
        if (hasNonEmptyRightNeighbour(nonEmpty, cell.row, cell.column)) continue;
        candidates.push({ cell, columnWidth: width, displayWidth, numericText: null, fontSize: 0 });
        continue;
      }
      if (cell.type === "e" || cell.type === "b") continue;
      const width = widths.get(cell.column);
      if (!width) continue;
      const value = cell.value.trim();
      if (!value || !Number.isFinite(Number(value))) continue;
      const format = styles.formats[cell.styleIndex];
      if (!format || format.wrapText) continue;
      const code = styles.numberFormats.get(format.numFmtId) ?? BUILTIN_NUMBER_FORMATS[format.numFmtId] ?? "General";
      const estimate = numberDisplayEstimate(value, code);
      if (!estimate) continue;
      const font = styles.fonts[format.fontId];
      const fontSize = font?.size && font.size > 0 ? font.size : 11;
      const allowed = (width * 11) / fontSize;
      if (estimate.length <= allowed + 1.5) continue;
      candidates.push({
        cell,
        columnWidth: width,
        displayWidth: estimate.length,
        numericText: estimate.text,
        fontSize,
      });
    }
  }
  return candidates;
}

function formatColumnWidthValue(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function cloneColElement(source: Element, min: number, max: number): Element | null {
  if (min > max) return null;
  const clone = source.cloneNode(true) as Element;
  clone.setAttribute("min", String(min));
  clone.setAttribute("max", String(max));
  return clone;
}

/** Raise a column width (0-based column index) to the required value and keep other columns untouched. */
function applyColumnWidth(sheetDoc: Document, column: number, requiredWidth: number): boolean {
  const targetNumber = column + 1;
  let cols = firstElement(sheetDoc, "cols");
  if (!cols) {
    cols = sheetDoc.createElementNS(NS.spreadsheet, "cols");
    insertChildOrdered(sheetDoc.documentElement, cols, SHEET_ORDER);
  }
  for (const col of children(cols, "col")) {
    const min = Number(col.getAttribute("min"));
    const max = Number(col.getAttribute("max"));
    if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
    if (targetNumber < min || targetNumber > max) continue;
    const current = parseAttributeNumber(col, "width");
    const currentWidth = current !== null && current > 0 ? current : sheetDefaultColumnWidth(sheetDoc);
    if (requiredWidth <= currentWidth) return false;
    if (min === max) {
      col.setAttribute("width", formatColumnWidthValue(requiredWidth));
      col.setAttribute("customWidth", "1");
      return true;
    }
    const before = cloneColElement(col, min, targetNumber - 1);
    const target = cloneColElement(col, targetNumber, targetNumber);
    const after = cloneColElement(col, targetNumber + 1, max);
    if (before) cols.insertBefore(before, col);
    if (target) {
      target.setAttribute("width", formatColumnWidthValue(requiredWidth));
      target.setAttribute("customWidth", "1");
      cols.insertBefore(target, col);
    }
    if (after) cols.insertBefore(after, col);
    cols.removeChild(col);
    return true;
  }
  const created = sheetDoc.createElementNS(NS.spreadsheet, "col");
  created.setAttribute("min", String(targetNumber));
  created.setAttribute("max", String(targetNumber));
  created.setAttribute("width", formatColumnWidthValue(requiredWidth));
  created.setAttribute("customWidth", "1");
  for (const existing of children(cols, "col")) {
    const existingMin = Number(existing.getAttribute("min"));
    if (Number.isFinite(existingMin) && existingMin > targetNumber) {
      cols.insertBefore(created, existing);
      return true;
    }
  }
  cols.appendChild(created);
  return true;
}

function elementHasVisibleTitle(element: Element): boolean {
  const title = firstChild(element, "title");
  if (!title) return false;
  const text = elements(title, "t")
    .map((entry) => entry.textContent ?? "")
    .join("")
    .trim();
  if (text) return true;
  if (firstElement(title, "f")?.textContent?.trim()) return true;
  return Boolean(firstElement(title, "v")?.textContent?.trim());
}

function seriesHasName(series: Element): boolean {
  const tx = firstChild(series, "tx");
  if (!tx) return false;
  if (firstElement(tx, "f")?.textContent?.trim()) return true;
  return elements(tx, "v").some((value) => (value.textContent ?? "").trim().length > 0);
}

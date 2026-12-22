import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { children, firstElement } from "@/lib/office-lint/xml";
import {
  PROTECTED_STYLES,
  SIMPLE_STYLES,
  axisChartXml,
  buildChartWorkbook,
  buildWorkbook,
  inlineCell,
  numberCell,
  pieChartXml,
  scatterChartXml,
  worksheetXml,
} from "./xlsx-acceptance-fixtures";

type Report = Awaited<ReturnType<typeof lintOfficeFile>>;

function issuesOf(report: Report, ruleId: string) {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

function columnElement(sheetDoc: Document, columnNumber: number): Element | null {
  const cols = firstElement(sheetDoc, "cols");
  if (!cols) return null;
  for (const col of children(cols, "col")) {
    const min = Number(col.getAttribute("min"));
    const max = Number(col.getAttribute("max"));
    if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
    if (columnNumber < min || columnNumber > max) continue;
    return col;
  }
  return null;
}

function columnInfo(sheetDoc: Document, columnNumber: number): { width: number; customWidth: string | null } | null {
  const col = columnElement(sheetDoc, columnNumber);
  if (!col) return null;
  return { width: Number(col.getAttribute("width")), customWidth: col.getAttribute("customWidth") };
}

function columnAttributes(sheetDoc: Document, columnNumber: number): Record<string, string | null> | null {
  const col = columnElement(sheetDoc, columnNumber);
  if (!col) return null;
  return {
    width: col.getAttribute("width"),
    customWidth: col.getAttribute("customWidth"),
    hidden: col.getAttribute("hidden"),
    style: col.getAttribute("style"),
  };
}

function rowElement(sheetDoc: Document, rowNumber: number): Element | null {
  const sheetData = firstElement(sheetDoc, "sheetData");
  if (!sheetData) return null;
  return children(sheetData, "row").find((row) => row.getAttribute("r") === String(rowNumber)) ?? null;
}

function paginationSheetXml(options: {
  rowCount: number;
  rowHeight?: number;
  hiddenRows?: number[];
  /** Row number -> explicit ht for empty rows inserted between data rows. */
  emptyRows?: Record<number, number>;
  fitToPage?: boolean;
  rowBreaks?: number[];
  orientation?: "portrait" | "landscape";
  scale?: number;
}): string {
  const hidden = new Set(options.hiddenRows ?? []);
  const rows = Array.from({ length: options.rowCount }, (_, index) => {
    const r = index + 1;
    const emptyHeight = options.emptyRows?.[r];
    if (emptyHeight !== undefined) {
      return `<row r="${r}" ht="${emptyHeight}" customHeight="1"/>`;
    }
    const height = options.rowHeight !== undefined ? ` ht="${options.rowHeight}" customHeight="1"` : "";
    const hiddenAttr = hidden.has(r) ? ' hidden="1"' : "";
    return `<row r="${r}"${height}${hiddenAttr}><c r="A${r}"><v>${r}</v></c></row>`;
  }).join("");
  const sheetPr = options.fitToPage ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : "";
  const breaks = options.rowBreaks?.length
    ? `<rowBreaks count="${options.rowBreaks.length}" manualBreakCount="${options.rowBreaks.length}">${options.rowBreaks
        .map((id) => `<brk id="${id}" max="16383" man="1"/>`)
        .join("")}</rowBreaks>`
    : "";
  const setupAttrs = ['paperSize="9"', `orientation="${options.orientation ?? "portrait"}"`];
  if (options.scale !== undefined) setupAttrs.push(`scale="${options.scale}"`);
  if (options.fitToPage) setupAttrs.push('fitToWidth="1"', 'fitToHeight="0"');
  return worksheetXml(
    `${sheetPr}<sheetFormatPr defaultRowHeight="15"/><sheetData>${rows}</sheetData><pageMargins left="0.7" right="0.7" top="1" bottom="1" header="0.5" footer="0.5"/><pageSetup ${setupAttrs.join(" ")}/>${breaks}`,
  );
}

const LONG_TEXT = "中".repeat(20);

describe("office lint / xlsx acceptance (AC-09 column truncation)", () => {
  it("AC-09 xlsx-column-truncation is fixable and stays opt-in", () => {
    const rule = RULE_BY_ID.get("xlsx-column-truncation");
    expect(rule).toBeDefined();
    expect(rule?.format).toBe("xlsx");
    expect(rule?.category).toBe("format");
    expect(rule?.fixable).toBe(true);
    expect(rule?.defaultOn).toBe(false);
    expect(typeof rule?.fix).toBe("function");
    expect(defaultRuleIds("xlsx")).not.toContain("xlsx-column-truncation");
  });

  it("AC-09 detects numeric and text truncation, skipping wrapped, non-empty-neighbour, merged and formula cells", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="20" customWidth="1"/><col min="3" max="3" width="5" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1">${inlineCell("A1", "中".repeat(13))}${numberCell("C1", 123456789012)}</row>
        <row r="2">${inlineCell("A2", "中".repeat(13))}${inlineCell("B2", "邻格")}</row>
        <row r="3">${inlineCell("A3", "中".repeat(13), 1)}</row>
        <row r="4">${inlineCell("E4", "中".repeat(13))}</row>
        <row r="5"><c r="A5" t="str"><f>"很长的一段文本"</f><v>很长的一段文本</v></c></row>
        <row r="6">${inlineCell("A6", "短文本")}</row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="E4:F4"/></mergeCells>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "截断", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const report = await lintOfficeFile(source, "truncation.xlsx", ["xlsx-column-truncation"]);
    const issues = issuesOf(report, "xlsx-column-truncation");
    expect(issues.length).toBeGreaterThanOrEqual(1);
    expect(issues.every((issue) => issue.severity === "warning")).toBe(true);
    expect(issues.every((issue) => issue.location?.sheet === "截断")).toBe(true);
    const messages = issues.map((issue) => issue.message).join("\n");
    expect(messages).toContain("A1");
    expect(messages).toContain("C1");
    expect(messages).not.toContain("A2");
    expect(messages).not.toContain("A3");
    expect(messages).not.toContain("A5");
    expect(messages).not.toContain("A6");
    expect(messages).not.toContain("E4");
  });

  it("AC-09 skips a whole column for check and fix when any merged range intersects it", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1">${inlineCell("A1", "表头")}</row>
        <row r="5">${inlineCell("A5", "中".repeat(12))}</row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "合并列", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const report = await lintOfficeFile(source, "mergedcolumn.xlsx", ["xlsx-column-truncation"]);
    expect(issuesOf(report, "xlsx-column-truncation")).toHaveLength(0);

    const fixed = await fixOfficeFile(source, "mergedcolumn.xlsx", ["xlsx-column-truncation"]);
    expect(fixed.changes.filter((change) => change.ruleId === "xlsx-column-truncation")).toHaveLength(0);
    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    expect(columnInfo(sheetXml, 1)).toEqual({ width: 10, customWidth: "1" });
    expect(columnInfo(sheetXml, 2)).toEqual({ width: 10, customWidth: "1" });
  });

  it("AC-09 falls back to 8.43 for undefined columns and lets sheetFormatPr defaults override the fallback", async () => {
    const fallbackSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols><col min="3" max="3" width="9" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", "a".repeat(8))}</row>
        <row r="2">${inlineCell("B2", "a".repeat(9))}</row>
        <row r="3">${inlineCell("C3", "a".repeat(9))}</row>
      </sheetData>
    `);
    const fallbackSource = await buildWorkbook({
      sheets: [{ name: "回退", xml: fallbackSheet }],
      stylesXml: SIMPLE_STYLES,
    });
    const fallbackMessages = issuesOf(
      await lintOfficeFile(fallbackSource, "fallback.xlsx", ["xlsx-column-truncation"]),
      "xlsx-column-truncation",
    )
      .map((issue) => issue.message)
      .join("\n");
    expect(fallbackMessages).not.toContain("A1");
    expect(fallbackMessages).toContain("B2");
    expect(fallbackMessages).not.toContain("C3");

    const defaultSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15" defaultColWidth="6" baseColWidth="20"/>
      <cols><col min="2" max="2" width="20" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", "abcdefgh")}</row>
        <row r="2">${inlineCell("B2", "abcdefgh")}</row>
        <row r="3">${inlineCell("C3", "abcde")}</row>
      </sheetData>
    `);
    const defaultSource = await buildWorkbook({
      sheets: [{ name: "默认列宽", xml: defaultSheet }],
      stylesXml: SIMPLE_STYLES,
    });
    const defaultMessages = issuesOf(
      await lintOfficeFile(defaultSource, "default.xlsx", ["xlsx-column-truncation"]),
      "xlsx-column-truncation",
    )
      .map((issue) => issue.message)
      .join("\n");
    expect(defaultMessages).toContain("A1");
    expect(defaultMessages).not.toContain("B2");
    expect(defaultMessages).not.toContain("C3");

    const baseSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15" baseColWidth="20"/>
      <cols><col min="2" max="2" width="5" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", "abcdefgh")}</row>
        <row r="2">${inlineCell("B2", "abcdefgh")}</row>
        <row r="3">${inlineCell("C3", "a".repeat(21))}</row>
      </sheetData>
    `);
    const baseSource = await buildWorkbook({
      sheets: [{ name: "基础列宽", xml: baseSheet }],
      stylesXml: SIMPLE_STYLES,
    });
    const baseMessages = issuesOf(
      await lintOfficeFile(baseSource, "base.xlsx", ["xlsx-column-truncation"]),
      "xlsx-column-truncation",
    )
      .map((issue) => issue.message)
      .join("\n");
    expect(baseMessages).not.toContain("A1");
    expect(baseMessages).toContain("B2");
    expect(baseMessages).toContain("C3");
  });

  it("AC-09 splits a multi-column col definition and only widens the marked column", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols><col min="1" max="5" width="10" hidden="1" style="2" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", "短")}${inlineCell("C1", "中".repeat(12))}</row>
      </sheetData>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "拆分", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const fixed = await fixOfficeFile(source, "split.xlsx", ["xlsx-column-truncation"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-column-truncation")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    for (const columnNumber of [1, 2, 4, 5]) {
      const attributes = columnAttributes(sheetXml, columnNumber);
      expect(attributes).not.toBeNull();
      expect(Number(attributes!.width)).toBe(10);
      expect(attributes!.customWidth).toBe("1");
      expect(attributes!.hidden).toBe("1");
      expect(attributes!.style).toBe("2");
    }
    const target = columnAttributes(sheetXml, 3);
    expect(target).not.toBeNull();
    expect(Number(target!.width)).toBeGreaterThan(10);
    expect(Number(target!.width)).toBeLessThanOrEqual(60);
    expect(target!.customWidth).toBe("1");
    expect(target!.hidden).toBe("1");
    expect(target!.style).toBe("2");

    const relint = await lintOfficeFile(fixed.bytes, "split.xlsx", ["xlsx-column-truncation"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "split.xlsx", ["xlsx-column-truncation"]);
    expect(second.changes).toHaveLength(0);
  });

  it("AC-09 fix widens marked columns with customWidth, skips merged columns, clears the lint and is idempotent", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="20"/><col min="3" max="3" width="5" customWidth="1"/><col min="4" max="4" width="10" customWidth="1"/><col min="5" max="5" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1">${inlineCell("A1", "中".repeat(12))}${numberCell("C1", 123456789012)}${inlineCell("D1", "中".repeat(12))}</row>
        <row r="2">${inlineCell("B2", "保持不变")}</row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="D1:E1"/></mergeCells>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "修复", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const fixed = await fixOfficeFile(source, "truncation.xlsx", ["xlsx-column-truncation"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-column-truncation")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    const a = columnInfo(sheetXml, 1);
    expect(a).not.toBeNull();
    expect(a!.width).toBeGreaterThanOrEqual(24);
    expect(a!.width).toBeLessThanOrEqual(60);
    expect(a!.customWidth).toBe("1");

    const c = columnInfo(sheetXml, 3);
    expect(c).not.toBeNull();
    expect(c!.width).toBeGreaterThanOrEqual(11);
    expect(c!.width).toBeLessThanOrEqual(60);
    expect(c!.customWidth).toBe("1");

    const b = columnInfo(sheetXml, 2);
    expect(b).toEqual({ width: 20, customWidth: null });
    const d = columnInfo(sheetXml, 4);
    expect(d?.width).toBe(10);
    const e = columnInfo(sheetXml, 5);
    expect(e?.width).toBe(10);
    expect(firstElement(sheetXml, "mergeCells")).not.toBeNull();

    const relint = await lintOfficeFile(fixed.bytes, "truncation.xlsx", ["xlsx-column-truncation"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "truncation.xlsx", ["xlsx-column-truncation"]);
    expect(second.changes).toHaveLength(0);
  });

  it("AC-09 clamps very long text to a 60-character column width", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols><col min="1" max="1" width="10" customWidth="1"/></cols>
      <sheetData><row r="1">${inlineCell("A1", "中".repeat(40))}</row></sheetData>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "上限", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const fixed = await fixOfficeFile(source, "cap.xlsx", ["xlsx-column-truncation"]);
    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    const a = columnInfo(sheetXml, 1);
    expect(a?.width).toBe(60);
    expect(a?.customWidth).toBe("1");
  });

  it("AC-09 inserts a col definition in schema order when the column has no definition and re-lint clears", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData><row r="1">${inlineCell("A1", "中".repeat(12))}</row></sheetData>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "无列定义", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const report = await lintOfficeFile(source, "nocols.xlsx", ["xlsx-column-truncation"]);
    const issues = issuesOf(report, "xlsx-column-truncation");
    expect(issues.length).toBeGreaterThanOrEqual(1);
    expect(issues.map((issue) => issue.message).join("\n")).toContain("A1");

    const fixed = await fixOfficeFile(source, "nocols.xlsx", ["xlsx-column-truncation"]);
    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    const a = columnInfo(sheetXml, 1);
    expect(a).not.toBeNull();
    expect(a!.width).toBeGreaterThanOrEqual(24);
    expect(a!.width).toBeLessThanOrEqual(60);
    expect(a!.customWidth).toBe("1");
    const names = Array.from(sheetXml.documentElement.children).map((element) => element.localName);
    expect(names.indexOf("cols")).toBeGreaterThan(names.indexOf("sheetFormatPr"));
    expect(names.indexOf("cols")).toBeLessThan(names.indexOf("sheetData"));

    const relint = await lintOfficeFile(fixed.bytes, "nocols.xlsx", ["xlsx-column-truncation"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "nocols.xlsx", ["xlsx-column-truncation"]);
    expect(second.changes).toHaveLength(0);
  });
});

describe("office lint / xlsx acceptance (AC-10 wrap text)", () => {
  it("AC-10 xlsx-wrap-text metadata is opt-in and fixable", () => {
    const rule = RULE_BY_ID.get("xlsx-wrap-text");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("自动换行");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("xlsx");
    expect(rule?.defaultOn).toBe(false);
    expect(rule?.fixable).toBe(true);
    expect(typeof rule?.fix).toBe("function");
    expect(defaultRuleIds("xlsx")).not.toContain("xlsx-wrap-text");
  });

  it("AC-10 reports cells whose long text has a non-empty right neighbour and skips wrapped, empty-neighbour and merged cells", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1" ht="30" customHeight="1">${inlineCell("A1", LONG_TEXT, 2)}${inlineCell("B1", "邻格")}${inlineCell("D1", "短", 2)}</row>
        <row r="2" ht="25" customHeight="1">${inlineCell("A2", LONG_TEXT)}${inlineCell("B2", "邻格")}</row>
        <row r="3" ht="40" customHeight="1">${inlineCell("A3", LONG_TEXT)}</row>
        <row r="4">${inlineCell("A4", LONG_TEXT, 1)}${inlineCell("B4", "邻格")}</row>
        <row r="5">${inlineCell("A5", LONG_TEXT)}${inlineCell("B5", "邻格")}</row>
        <row r="6"/>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A5:A6"/></mergeCells>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "换行", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const report = await lintOfficeFile(source, "wrap.xlsx", ["xlsx-wrap-text"]);
    const issues = issuesOf(report, "xlsx-wrap-text");
    expect(issues.map((issue) => issue.location?.cell).sort()).toEqual(["A1", "A2"]);
    for (const issue of issues) {
      expect(issue.severity).toBe("info");
      expect(issue.location?.sheet).toBe("换行");
    }
  });

  it("AC-10 fix sets wrapText, preserves alignment, clears ht/customHeight of affected rows, clears the lint and is idempotent", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1" ht="30" customHeight="1">${inlineCell("A1", LONG_TEXT, 2)}${inlineCell("B1", "邻格")}${inlineCell("D1", "短", 2)}</row>
        <row r="2" ht="25" customHeight="1">${inlineCell("A2", LONG_TEXT)}${inlineCell("B2", "邻格")}</row>
        <row r="3" ht="40" customHeight="1">${inlineCell("A3", LONG_TEXT)}</row>
        <row r="4">${inlineCell("A4", LONG_TEXT, 1)}${inlineCell("B4", "邻格")}</row>
        <row r="5">${inlineCell("A5", LONG_TEXT)}${inlineCell("B5", "邻格")}</row>
        <row r="6"/>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A5:A6"/></mergeCells>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "换行", xml: sheet }], stylesXml: SIMPLE_STYLES });
    const fixed = await fixOfficeFile(source, "wrap.xlsx", ["xlsx-wrap-text"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-wrap-text")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetEntry = doc.sheets[0];
    const cells = new Map((await doc.rows(sheetEntry)).flatMap((row) => row.cells).map((cell) => [cell.address, cell]));
    const styles = await doc.styles();
    const formatOf = (address: string) => styles.formats[cells.get(address)!.styleIndex];

    expect(formatOf("A1")?.wrapText).toBe(true);
    expect(formatOf("A1")?.horizontal).toBe("center");
    expect(formatOf("A1")?.vertical).toBe("center");
    expect(formatOf("A2")?.wrapText).toBe(true);
    expect(formatOf("A3")?.wrapText).toBe(false);
    expect(formatOf("A4")?.wrapText).toBe(true);
    expect(formatOf("A5")?.wrapText).toBe(false);
    expect(formatOf("D1")?.wrapText).toBe(false);
    expect(formatOf("D1")?.horizontal).toBe("center");

    const sheetXml = await doc.sheetXml(sheetEntry);
    const row1 = rowElement(sheetXml, 1)!;
    const row2 = rowElement(sheetXml, 2)!;
    const row3 = rowElement(sheetXml, 3)!;
    expect(row1.getAttribute("ht")).toBeNull();
    expect(row1.getAttribute("customHeight")).toBeNull();
    expect(row2.getAttribute("ht")).toBeNull();
    expect(row2.getAttribute("customHeight")).toBeNull();
    expect(row3.getAttribute("ht")).toBe("40");
    expect(row3.getAttribute("customHeight")).toBe("1");
    expect(firstElement(sheetXml, "mergeCells")).not.toBeNull();

    const relint = await lintOfficeFile(fixed.bytes, "wrap.xlsx", ["xlsx-wrap-text"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "wrap.xlsx", ["xlsx-wrap-text"]);
    expect(second.changes).toHaveLength(0);
  });

  it("AC-10 places the new alignment before protection and extLst in CT_Xf order", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1">${inlineCell("A1", LONG_TEXT, 1)}${inlineCell("B1", "邻格")}</row>
      </sheetData>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "受保护", xml: sheet }], stylesXml: PROTECTED_STYLES });
    const report = await lintOfficeFile(source, "protected.xlsx", ["xlsx-wrap-text"]);
    expect(issuesOf(report, "xlsx-wrap-text").map((issue) => issue.location?.cell)).toEqual(["A1"]);

    const fixed = await fixOfficeFile(source, "protected.xlsx", ["xlsx-wrap-text"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-wrap-text")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const stylesDoc = await doc.package.optionalXml("xl/styles.xml");
    expect(stylesDoc).not.toBeNull();
    const cellXfs = firstElement(stylesDoc!, "cellXfs");
    expect(cellXfs).not.toBeNull();
    const xfs = children(cellXfs!, "xf");
    const wrappedXf = xfs.find((xf) =>
      children(xf, "alignment").some((alignment) => alignment.getAttribute("wrapText") === "1"),
    );
    expect(wrappedXf).toBeDefined();
    const childNames = Array.from(wrappedXf!.children).map((element) => element.localName);
    expect(childNames).toContain("alignment");
    expect(childNames).toContain("protection");
    expect(childNames).toContain("extLst");
    expect(childNames.indexOf("alignment")).toBeLessThan(childNames.indexOf("protection"));
    expect(childNames.indexOf("protection")).toBeLessThan(childNames.indexOf("extLst"));
    const protection = children(wrappedXf!, "protection")[0];
    expect(protection?.getAttribute("locked")).toBe("1");
    expect(protection?.getAttribute("hidden")).toBe("1");

    const cells = new Map(
      (await doc.rows(doc.sheets[0])).flatMap((row) => row.cells).map((cell) => [cell.address, cell]),
    );
    expect(cells.get("A1")?.styleIndex).toBe(xfs.indexOf(wrappedXf!));
    const styles = await doc.styles();
    expect(styles.formats[cells.get("A1")!.styleIndex]?.wrapText).toBe(true);
    const relint = await lintOfficeFile(fixed.bytes, "protected.xlsx", ["xlsx-wrap-text"]);
    expect(relint.issues).toHaveLength(0);
  });

  it("AC-10 creates the styles part when a minimal workbook has no styles.xml", async () => {
    const cols =
      '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>';
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      ${cols}
      <sheetData>
        <row r="1">${inlineCell("A1", LONG_TEXT)}${inlineCell("B1", "邻格")}</row>
      </sheetData>
    `);
    const source = await buildWorkbook({ sheets: [{ name: "无样式", xml: sheet }] });
    const report = await lintOfficeFile(source, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(issuesOf(report, "xlsx-wrap-text").map((issue) => issue.location?.cell)).toEqual(["A1"]);

    const fixed = await fixOfficeFile(source, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-wrap-text")).toBe(true);
    const doc = await XlsxDocument.open(fixed.bytes);
    expect(await doc.package.optionalXml("xl/styles.xml")).not.toBeNull();
    const cells = new Map(
      (await doc.rows(doc.sheets[0])).flatMap((row) => row.cells).map((cell) => [cell.address, cell]),
    );
    const styles = await doc.styles();
    expect(styles.formats[cells.get("A1")!.styleIndex]?.wrapText).toBe(true);

    const relint = await lintOfficeFile(fixed.bytes, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(second.changes).toHaveLength(0);
  });
});

describe("office lint / xlsx acceptance (AC-11 print pagination)", () => {
  it("AC-11 xlsx-print-pagination is default-on, informational and not fixable", () => {
    const rule = RULE_BY_ID.get("xlsx-print-pagination");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("打印分页");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("xlsx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(false);
    expect(defaultRuleIds("xlsx")).toContain("xlsx-print-pagination");
  });

  it("AC-11 reports the next-row A cell where a long sheet crosses the estimated page height", async () => {
    const sheet = paginationSheetXml({ rowCount: 40, rowHeight: 20 });
    const source = await buildWorkbook({ sheets: [{ name: "长表", xml: sheet }] });
    const report = await lintOfficeFile(source, "page.xlsx", ["xlsx-print-pagination"]);
    const issues = issuesOf(report, "xlsx-print-pagination");
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("info");
    expect(issues[0].location?.sheet).toBe("长表");
    expect(issues[0].location?.cell).toBe("A32");
    expect(issues[0].message).toContain("分页符");
  });

  it("AC-11 does not report short tables, fit-to-page sheets or pages covered by a manual row break", async () => {
    const shortBook = await buildWorkbook({
      sheets: [{ name: "短表", xml: paginationSheetXml({ rowCount: 10, rowHeight: 20 }) }],
    });
    expect(
      issuesOf(await lintOfficeFile(shortBook, "short.xlsx", ["xlsx-print-pagination"]), "xlsx-print-pagination"),
    ).toHaveLength(0);

    const fitBook = await buildWorkbook({
      sheets: [{ name: "适应页", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, fitToPage: true }) }],
    });
    expect(
      issuesOf(await lintOfficeFile(fitBook, "fit.xlsx", ["xlsx-print-pagination"]), "xlsx-print-pagination"),
    ).toHaveLength(0);

    // Include both 0-based and 1-based row-break id spellings for the break after row 31.
    const manualBook = await buildWorkbook({
      sheets: [{ name: "手动", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, rowBreaks: [31, 32] }) }],
    });
    expect(
      issuesOf(await lintOfficeFile(manualBook, "manual.xlsx", ["xlsx-print-pagination"]), "xlsx-print-pagination"),
    ).toHaveLength(0);

    const unrelatedBreakBook = await buildWorkbook({
      sheets: [{ name: "别处分页", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, rowBreaks: [10] }) }],
    });
    const unrelated = issuesOf(
      await lintOfficeFile(unrelatedBreakBook, "unrelated.xlsx", ["xlsx-print-pagination"]),
      "xlsx-print-pagination",
    );
    expect(unrelated).toHaveLength(1);
    expect(unrelated[0].location?.cell).toBe("A32");
  });

  it("AC-11 skips hidden rows and falls back to the 15pt default row height", async () => {
    const hiddenBook = await buildWorkbook({
      sheets: [{ name: "隐藏行", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, hiddenRows: [5] }) }],
    });
    const hiddenIssues = issuesOf(
      await lintOfficeFile(hiddenBook, "hidden.xlsx", ["xlsx-print-pagination"]),
      "xlsx-print-pagination",
    );
    expect(hiddenIssues).toHaveLength(1);
    expect(hiddenIssues[0].location?.cell).toBe("A33");

    const defaultHeightBook = await buildWorkbook({
      sheets: [{ name: "默认行高", xml: paginationSheetXml({ rowCount: 45 }) }],
    });
    const defaultIssues = issuesOf(
      await lintOfficeFile(defaultHeightBook, "default-height.xlsx", ["xlsx-print-pagination"]),
      "xlsx-print-pagination",
    );
    expect(defaultIssues).toHaveLength(1);
    expect(defaultIssues[0].location?.cell).toBe("A42");
  });

  it("AC-11 counts empty rows with an explicit ht toward the cumulative page height", async () => {
    // A4 portrait loses 216pt to margins: 625.89pt available. Rows 1-4 (80pt) + empty row 5 (40pt)
    // + rows 6-30 (500pt) = 620pt, so row 31 crosses the page height and starts the next page.
    const book = await buildWorkbook({
      sheets: [{ name: "空行", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, emptyRows: { 5: 40 } }) }],
    });
    const issues = issuesOf(
      await lintOfficeFile(book, "empty-rows.xlsx", ["xlsx-print-pagination"]),
      "xlsx-print-pagination",
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("info");
    expect(issues[0].location?.sheet).toBe("空行");
    expect(issues[0].location?.cell).toBe("A31");
    expect(issues[0].message).toContain("分页符");
  });

  it("AC-11 honours landscape orientation and print scale", async () => {
    const landscapeBook = await buildWorkbook({
      sheets: [
        {
          name: "横向",
          xml: paginationSheetXml({ rowCount: 25, rowHeight: 20, orientation: "landscape" }),
        },
      ],
    });
    const landscapeIssues = issuesOf(
      await lintOfficeFile(landscapeBook, "landscape.xlsx", ["xlsx-print-pagination"]),
      "xlsx-print-pagination",
    );
    expect(landscapeIssues).toHaveLength(1);
    expect(landscapeIssues[0].location?.cell).toBe("A19");

    const scaledBook = await buildWorkbook({
      sheets: [{ name: "缩放", xml: paginationSheetXml({ rowCount: 40, rowHeight: 20, scale: 50 }) }],
    });
    expect(
      issuesOf(await lintOfficeFile(scaledBook, "scaled.xlsx", ["xlsx-print-pagination"]), "xlsx-print-pagination"),
    ).toHaveLength(0);
  });
});

describe("office lint / xlsx acceptance (AC-12 chart readability)", () => {
  it("AC-12 xlsx-chart-readability metadata is default-on, informational and not fixable", () => {
    const rule = RULE_BY_ID.get("xlsx-chart-readability");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("图表可读性");
    expect(rule?.category).toBe("content");
    expect(rule?.format).toBe("xlsx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(false);
    expect(defaultRuleIds("xlsx")).toContain("xlsx-chart-readability");
  });

  it("AC-12 reports one finding per missing axis title with the chart part path", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "bar",
        title: "标题",
        categoryTitle: null,
        valueTitle: null,
        legend: true,
        series: [{ name: "系列A" }],
      }),
    ]);
    const report = await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-readability"]);
    const issues = issuesOf(report, "xlsx-chart-readability");
    expect(issues).toHaveLength(2);
    for (const issue of issues) {
      expect(issue.severity).toBe("info");
      expect(issue.message).toContain("xl/charts/chart1.xml");
    }
    const messages = issues.map((issue) => issue.message).join("\n");
    expect(messages).toMatch(/分类轴|类别轴|横轴|X 轴/i);
    expect(messages).toMatch(/数值轴|纵轴|Y 轴/i);
  });

  it("AC-12 reports a missing legend for multi-series charts", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "line",
        title: "标题",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: false,
        series: [{ name: "系列A" }, { name: "系列B" }],
      }),
    ]);
    const issues = issuesOf(
      await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-readability"]),
      "xlsx-chart-readability",
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("info");
    expect(issues[0].message).toContain("xl/charts/chart1.xml");
    expect(issues[0].message).toContain("图例");
  });

  it("AC-12 reports series with a missing or empty name", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "bar",
        title: "缺名称",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ name: null }],
      }),
      axisChartXml({
        kind: "bar",
        title: "空名称",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ name: "" }],
      }),
    ]);
    const issues = issuesOf(
      await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-readability"]),
      "xlsx-chart-readability",
    );
    expect(issues).toHaveLength(2);
    for (const issue of issues) {
      expect(issue.severity).toBe("info");
      expect(issue.message).toMatch(/系列/);
    }
    expect(issues.some((issue) => issue.message.includes("xl/charts/chart1.xml"))).toBe(true);
    expect(issues.some((issue) => issue.message.includes("xl/charts/chart2.xml"))).toBe(true);
  });

  it("AC-12 does not report complete axis charts or pie charts without axis titles", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "bar",
        title: "柱状图",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ name: "系列A" }, { name: "系列B" }],
      }),
      axisChartXml({
        kind: "area",
        title: "面积图",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ name: "系列A" }],
      }),
      pieChartXml({ title: "饼图", series: [{ name: "占比" }] }),
    ]);
    const report = await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-readability", "xlsx-chart-title"]);
    expect(issuesOf(report, "xlsx-chart-readability")).toHaveLength(0);
    expect(issuesOf(report, "xlsx-chart-title")).toHaveLength(0);
  });

  it("AC-12 leaves the existing xlsx-chart-title rule reporting untitled charts", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "bar",
        title: null,
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ name: "系列A" }],
      }),
    ]);
    const report = await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-title", "xlsx-chart-readability"]);
    const titles = issuesOf(report, "xlsx-chart-title");
    expect(titles).toHaveLength(1);
    expect(titles[0].location?.part).toBe("xl/charts/chart1.xml");
    expect(issuesOf(report, "xlsx-chart-readability")).toHaveLength(0);
  });

  it("AC-12 requires non-empty titles on both value axes of a scatter chart", async () => {
    const missingBook = await buildChartWorkbook([
      scatterChartXml({
        title: "散点",
        categoryTitle: "X 值",
        valueTitle: null,
        legend: true,
        series: [{ name: "系列A" }],
      }),
    ]);
    const missing = issuesOf(
      await lintOfficeFile(missingBook, "scatter.xlsx", ["xlsx-chart-readability"]),
      "xlsx-chart-readability",
    );
    expect(missing).toHaveLength(1);
    expect(missing[0].severity).toBe("info");
    expect(missing[0].message).toContain("xl/charts/chart1.xml");
    expect(missing[0].message).toMatch(/数值轴/);

    const missingXBook = await buildChartWorkbook([
      scatterChartXml({
        title: "散点",
        categoryTitle: null,
        valueTitle: "Y 值",
        legend: true,
        series: [{ name: "系列A" }],
      }),
    ]);
    const missingX = issuesOf(
      await lintOfficeFile(missingXBook, "scatter.xlsx", ["xlsx-chart-readability"]),
      "xlsx-chart-readability",
    );
    expect(missingX).toHaveLength(1);
    expect(missingX[0].message).toContain("xl/charts/chart1.xml");
    expect(missingX[0].message).toMatch(/数值轴/);

    const completeBook = await buildChartWorkbook([
      scatterChartXml({
        title: "散点",
        categoryTitle: "X 值",
        valueTitle: "Y 值",
        legend: true,
        series: [{ name: "系列A" }],
      }),
    ]);
    expect(
      issuesOf(
        await lintOfficeFile(completeBook, "scatter.xlsx", ["xlsx-chart-readability"]),
        "xlsx-chart-readability",
      ),
    ).toHaveLength(0);
  });

  it("AC-12 accepts a non-empty series name formula with an empty cache and reports a missing formula", async () => {
    const book = await buildChartWorkbook([
      axisChartXml({
        kind: "bar",
        title: "公式空缓存",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ nameRef: { formula: "Sheet1!$B$1", cache: [] } }],
      }),
      axisChartXml({
        kind: "bar",
        title: "无公式空缓存",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ nameRef: { formula: null, cache: [] } }],
      }),
      axisChartXml({
        kind: "bar",
        title: "公式缓存空值",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ nameRef: { formula: "Sheet1!$B$1", cache: [""] } }],
      }),
      axisChartXml({
        kind: "bar",
        title: "无公式缓存空值",
        categoryTitle: "分类",
        valueTitle: "数值",
        legend: true,
        series: [{ nameRef: { formula: null, cache: [""] } }],
      }),
    ]);
    const issues = issuesOf(
      await lintOfficeFile(book, "chart.xlsx", ["xlsx-chart-readability"]),
      "xlsx-chart-readability",
    );
    expect(issues).toHaveLength(2);
    const messages = issues.map((issue) => issue.message).join("\n");
    expect(messages).not.toContain("xl/charts/chart1.xml");
    expect(messages).toContain("xl/charts/chart2.xml");
    expect(messages).not.toContain("xl/charts/chart3.xml");
    expect(messages).toContain("xl/charts/chart4.xml");
    for (const issue of issues) {
      expect(issue.severity).toBe("info");
      expect(issue.message).toMatch(/系列/);
    }
  });
});

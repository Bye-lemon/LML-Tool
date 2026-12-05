import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { writeZip } from "@/lib/office-lint/zip";

// source-extra2.xlsx is a real openpyxl 3.1.5 workbook: 数据表 uses print area A1:B5 while cells reach F12,
// carries comments in xl/comments + VML, a file: hyperlink, an https link, a UNC link, an untitled chart
// (chart1) next to a titled one (chart2); the workbook also has a #REF! defined name and a narrow numeric column.
const FIXTURES = path.resolve("tests/fixtures/office-lint");
const FIXTURE_NAME = "source-extra2.xlsx";

const CHECK_RULE_IDS = [
  "xlsx-print-area-coverage",
  "xlsx-cell-comments",
  "xlsx-external-hyperlinks",
  "xlsx-chart-title",
  "xlsx-broken-defined-name",
];
const FIXABLE_RULE_IDS = ["xlsx-print-area-coverage", "xlsx-broken-defined-name"];

function readFixture(): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, FIXTURE_NAME)));
}

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

function issuesOf(report: Awaited<ReturnType<typeof lintOfficeFile>>, ruleId: string) {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

describe("office lint / excel advanced rules (second batch)", () => {
  it("detects uncovered print areas, comments, local hyperlinks, untitled charts and broken names", async () => {
    const report = await lintOfficeFile(readFixture(), FIXTURE_NAME, CHECK_RULE_IDS);
    const ids = new Set(report.issues.map((issue) => issue.ruleId));
    for (const id of CHECK_RULE_IDS) expect(ids.has(id)).toBe(true);

    const coverage = issuesOf(report, "xlsx-print-area-coverage");
    expect(coverage).toHaveLength(1);
    expect(coverage[0].severity).toBe("warning");
    expect(coverage[0].location?.sheet).toBe("数据表");
    expect(coverage[0].message).toContain("'数据表'!$A$1:$B$5");
    expect(coverage[0].message).toContain("A1:F12");
    expect(coverage[0].message).toContain("62 个单元格在打印范围外");

    const comments = issuesOf(report, "xlsx-cell-comments");
    expect(comments).toHaveLength(1);
    expect(comments[0].severity).toBe("warning");
    expect(comments[0].message).toContain("xl/comments/comment1.xml");
    expect(comments[0].message).toContain(".vml");

    const hyperlinks = issuesOf(report, "xlsx-external-hyperlinks");
    expect(hyperlinks).toHaveLength(1);
    expect(hyperlinks[0].location?.sheet).toBe("数据表");
    expect(hyperlinks[0].message).toContain("file:///C:/reports/Q1.pdf");
    expect(hyperlinks[0].message).toContain("\\\\fileserver\\share\\Q1.xlsx");
    expect(hyperlinks[0].message).not.toContain("https://example.com");
    expect(hyperlinks[0].message).not.toContain("mailto:");

    const titles = issuesOf(report, "xlsx-chart-title");
    expect(titles).toHaveLength(1);
    expect(titles[0].location?.part).toBe("xl/charts/chart1.xml");
    expect(titles[0].message).toContain("xl/charts/chart1.xml");

    const broken = issuesOf(report, "xlsx-broken-defined-name");
    expect(broken).toHaveLength(1);
    expect(broken[0].message).toContain("坏名称");
    expect(broken[0].message).not.toContain("有效名称");
  });

  it("resets the print area, removes broken names and stays idempotent", async () => {
    const source = readFixture();
    const beforeDoc = await XlsxDocument.open(source);
    const beforeSheet = beforeDoc.sheets.find((sheet) => sheet.name === "数据表");
    const beforeNarrow = beforeDoc.sheets.find((sheet) => sheet.name === "窄列");
    expect(beforeSheet).toBeDefined();
    expect(beforeNarrow).toBeDefined();
    expect(await beforeDoc.printArea(beforeSheet!)).toBe("'数据表'!$A$1:$B$5");
    expect(await beforeDoc.printArea(beforeNarrow!)).toBe("'窄列'!$A$1:$B$4");

    const fixed = await fixOfficeFile(source, FIXTURE_NAME, FIXABLE_RULE_IDS);
    const changedIds = new Set(fixed.changes.map((change) => change.ruleId));
    for (const id of FIXABLE_RULE_IDS) expect(changedIds.has(id)).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, FIXTURE_NAME, FIXABLE_RULE_IDS);
    expect(after.issues).toHaveLength(0);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheet = doc.sheets.find((entry) => entry.name === "数据表");
    const narrow = doc.sheets.find((entry) => entry.name === "窄列");
    expect(sheet).toBeDefined();
    expect(narrow).toBeDefined();
    expect(await doc.printArea(sheet!)).toBe("'数据表'!$A$1:$F$12");
    expect(await doc.printArea(narrow!)).toBe("'窄列'!$A$1:$B$4");

    const names = await doc.definedNames();
    expect(names.some((entry) => entry.value.includes("#REF!"))).toBe(false);
    expect(names.some((entry) => entry.name === "有效名称")).toBe(true);
    expect(
      names.filter((entry) => entry.name === "_xlnm.Print_Area" && entry.localSheetId === sheet!.index),
    ).toHaveLength(1);

    // Parts that the fix does not own must survive the repack.
    for (const part of [
      "xl/comments/comment1.xml",
      "xl/drawings/commentsDrawing1.vml",
      "xl/charts/chart1.xml",
      "xl/charts/chart2.xml",
      "xl/drawings/drawing1.xml",
      "xl/worksheets/sheet2.xml",
    ]) {
      expect(doc.package.has(part), part).toBe(true);
    }
    const sheetXml = await doc.sheetXml(sheet!);
    expect(sheetXml.getElementsByTagNameNS("*", "hyperlinks")).toHaveLength(1);
    const rows = await doc.rows(sheet!);
    const cells = new Map(rows.flatMap((row) => row.cells).map((cell) => [cell.address, cell]));
    expect(cells.get("D2")?.formula).toBe("B2*C2");
    expect(cells.get("A1")?.value).toBe("项目");

    const relint = await lintOfficeFile(fixed.bytes, FIXTURE_NAME, CHECK_RULE_IDS);
    const remaining = new Set(relint.issues.map((issue) => issue.ruleId));
    expect(remaining.has("xlsx-print-area-coverage")).toBe(false);
    expect(remaining.has("xlsx-broken-defined-name")).toBe(false);
    expect(remaining.has("xlsx-cell-comments")).toBe(true);
    expect(remaining.has("xlsx-external-hyperlinks")).toBe(true);
    expect(remaining.has("xlsx-chart-title")).toBe(true);

    const second = await fixOfficeFile(fixed.bytes, FIXTURE_NAME, FIXABLE_RULE_IDS);
    expect(second.changes).toHaveLength(0);
  });

  it("warns about numbers that are wider than their column", async () => {
    const report = await lintOfficeFile(readFixture(), FIXTURE_NAME, ["xlsx-column-truncation"]);
    expect(report.issues).toHaveLength(1);
    const issue = report.issues[0];
    expect(issue.severity).toBe("warning");
    expect(issue.location?.sheet).toBe("窄列");
    expect(issue.message).toContain("B2");
    expect(issue.message).toContain("1.23457e+11");
    // B3 is wrapped and B4 is short, so neither is reported.
    expect(issue.message).not.toContain("B3");
    expect(issue.message).not.toContain("B4");
  });

  it("registers the new rules with the expected metadata", () => {
    const defaults = defaultRuleIds("xlsx");
    for (const id of CHECK_RULE_IDS) expect(defaults).toContain(id);
    expect(defaults).not.toContain("xlsx-column-truncation");

    const fixableById: Record<string, boolean> = {
      "xlsx-print-area-coverage": true,
      "xlsx-cell-comments": false,
      "xlsx-external-hyperlinks": false,
      "xlsx-chart-title": false,
      "xlsx-broken-defined-name": true,
      "xlsx-column-truncation": false,
    };
    for (const [id, fixable] of Object.entries(fixableById)) {
      const rule = RULE_BY_ID.get(id);
      expect(rule, id).toBeDefined();
      expect(rule?.format).toBe("xlsx");
      expect(rule?.fixable).toBe(fixable);
      if (fixable) expect(typeof rule?.fix).toBe("function");
    }
  });
});

async function packBrokenPrintAreaBook(): Promise<Uint8Array> {
  return pack({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets>
  <definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">#REF!</definedName></definedNames>
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row>
    <row r="2"><c r="A2"><v>3</v></c><c r="B2"><v>4</v></c></row>
  </sheetData>
</worksheet>`,
  });
}

describe("office lint / excel print area recovery", () => {
  it("rebuilds a print area that points at a deleted range", async () => {
    const source = await packBrokenPrintAreaBook();
    const report = await lintOfficeFile(source, "broken-area.xlsx", ["xlsx-print-area-coverage"]);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0].message).toContain("#REF!");
    expect(report.issues[0].message).toContain("A1:B2");

    const fixed = await fixOfficeFile(source, "broken-area.xlsx", ["xlsx-print-area-coverage"]);
    expect(fixed.changes).toHaveLength(1);
    const doc = await XlsxDocument.open(fixed.bytes);
    expect(await doc.printArea(doc.sheets[0])).toBe("'数据'!$A$1:$B$2");

    const after = await lintOfficeFile(fixed.bytes, "broken-area.xlsx", ["xlsx-print-area-coverage"]);
    expect(after.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "broken-area.xlsx", ["xlsx-print-area-coverage"]);
    expect(second.changes).toHaveLength(0);
  });
});

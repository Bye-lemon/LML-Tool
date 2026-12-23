import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { writeZip } from "@/lib/office-lint/zip";
import { children, elements, firstElement } from "@/lib/office-lint/xml";

const FIXTURES = path.resolve("tests/data/office-lint");
const FIXTURE_NAME = "source-extra.xlsx";

const NEW_RULE_IDS = [
  "xlsx-freeze-panes",
  "xlsx-print-titles",
  "xlsx-blank-rows",
  "xlsx-number-as-text",
  "xlsx-manual-calc",
  "xlsx-footer-page-number",
];
const NEW_FIXABLE_IDS = [
  "xlsx-freeze-panes",
  "xlsx-print-titles",
  "xlsx-number-as-text",
  "xlsx-manual-calc",
  "xlsx-footer-page-number",
];

function readFixture(): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, FIXTURE_NAME)));
}

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

describe("office lint / excel advanced rules", () => {
  it("detects the six advanced issues in a real openpyxl workbook", async () => {
    const report = await lintOfficeFile(readFixture(), FIXTURE_NAME, NEW_RULE_IDS);
    const ids = new Set(report.issues.map((issue) => issue.ruleId));
    for (const id of NEW_RULE_IDS) expect(ids.has(id)).toBe(true);

    const freeze = report.issues.filter((issue) => issue.ruleId === "xlsx-freeze-panes");
    expect(freeze).toHaveLength(1);
    expect(freeze[0].location?.sheet).toBe("数据表");

    const titles = report.issues.filter((issue) => issue.ruleId === "xlsx-print-titles");
    expect(titles).toHaveLength(1);
    expect(titles[0].location?.sheet).toBe("数据表");

    const blanks = report.issues.filter((issue) => issue.ruleId === "xlsx-blank-rows");
    expect(blanks).toHaveLength(3);
    expect(blanks.map((issue) => issue.message)).toEqual([
      "第 10 行整行为空，前后均有数据。",
      "第 20-21 行整行为空，前后均有数据。",
      "第 35 行整行为空，前后均有数据。",
    ]);
    expect(blanks.every((issue) => issue.location?.sheet === "数据表")).toBe(true);

    const textNumbers = report.issues.filter((issue) => issue.ruleId === "xlsx-number-as-text");
    expect(textNumbers).toHaveLength(1);
    expect(textNumbers[0].message).toContain("45 个以文本保存的数字");

    const manual = report.issues.filter((issue) => issue.ruleId === "xlsx-manual-calc");
    expect(manual).toHaveLength(1);

    const footer = report.issues.filter((issue) => issue.ruleId === "xlsx-footer-page-number");
    expect(footer).toHaveLength(1);
    expect(footer[0].location?.sheet).toBe("数据表");
  });

  it("fixes the advanced issues, keeps cell styles and stays idempotent", async () => {
    const source = readFixture();
    const beforeDoc = await XlsxDocument.open(source);
    const beforeSheet = beforeDoc.sheets.find((sheet) => sheet.name === "数据表");
    expect(beforeSheet).toBeDefined();
    const beforeRows = await beforeDoc.rows(beforeSheet!);
    const beforeC2 = beforeRows.flatMap((row) => row.cells).find((cell) => cell.address === "C2");
    expect(beforeC2?.type).toBe("inlineStr");
    expect(beforeC2?.styleIndex).toBeGreaterThan(0);

    const fixed = await fixOfficeFile(source, FIXTURE_NAME, NEW_RULE_IDS);
    const changedIds = new Set(fixed.changes.map((change) => change.ruleId));
    for (const id of NEW_FIXABLE_IDS) expect(changedIds.has(id)).toBe(true);
    expect(changedIds.has("xlsx-blank-rows")).toBe(false);

    const afterLint = await lintOfficeFile(fixed.bytes, FIXTURE_NAME, NEW_RULE_IDS);
    const remaining = afterLint.issues.filter((issue) => issue.ruleId !== "xlsx-blank-rows");
    expect(remaining).toHaveLength(0);
    expect(afterLint.issues.filter((issue) => issue.ruleId === "xlsx-blank-rows")).toHaveLength(3);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheet = doc.sheets.find((entry) => entry.name === "数据表");
    const small = doc.sheets.find((entry) => entry.name === "小表");
    expect(sheet).toBeDefined();
    expect(small).toBeDefined();

    const calcPr = firstElement(doc.workbook, "calcPr");
    expect(calcPr).not.toBeNull();
    expect(calcPr!.getAttribute("calcMode")).toBeNull();
    expect(calcPr!.getAttribute("fullCalcOnLoad")).toBe("1");

    const names = await doc.definedNames();
    const titles = names.find((entry) => entry.name === "_xlnm.Print_Titles" && entry.localSheetId === sheet!.index);
    expect(titles?.value).toBe("'数据表'!$1:$1");
    expect(names.some((entry) => entry.name === "_xlnm.Print_Titles" && entry.localSheetId === small!.index)).toBe(
      false,
    );

    const sheetXml = await doc.sheetXml(sheet!);
    const sheetViews = firstElement(sheetXml, "sheetViews");
    expect(sheetViews).not.toBeNull();
    const view = children(sheetViews!, "sheetView")[0];
    const pane = children(view, "pane")[0];
    expect(pane).toBeDefined();
    expect(pane.getAttribute("state")).toBe("frozen");
    expect(pane.getAttribute("ySplit")).toBe("1");
    expect(pane.getAttribute("topLeftCell")).toBe("A2");
    expect(pane.getAttribute("activePane")).toBe("bottomLeft");
    const selection = children(view, "selection")[0];
    expect(selection.getAttribute("pane")).toBe("bottomLeft");
    const viewChildren = Array.from(view.children).map((element) => element.localName);
    expect(viewChildren.indexOf("pane")).toBeLessThan(viewChildren.indexOf("selection"));

    const headerFooter = firstElement(sheetXml, "headerFooter");
    expect(headerFooter).not.toBeNull();
    const oddFooter = children(headerFooter!, "oddFooter")[0];
    expect(oddFooter.textContent).toContain("&P");
    expect(oddFooter.textContent).toContain("&N");
    const sheetChildNames = Array.from(sheetXml.documentElement.children).map((element) => element.localName);
    expect(sheetChildNames.filter((name) => name === "headerFooter")).toHaveLength(1);
    expect(sheetChildNames.indexOf("headerFooter")).toBeGreaterThan(sheetChildNames.indexOf("sheetData"));
    if (sheetChildNames.includes("pageSetup")) {
      expect(sheetChildNames.indexOf("headerFooter")).toBeGreaterThan(sheetChildNames.indexOf("pageSetup"));
    }
    if (sheetChildNames.includes("drawing")) {
      expect(sheetChildNames.indexOf("headerFooter")).toBeLessThan(sheetChildNames.indexOf("drawing"));
    }

    const smallXml = await doc.sheetXml(small!);
    expect(firstElement(smallXml, "headerFooter")).toBeNull();
    const smallViews = firstElement(smallXml, "sheetViews");
    expect(children(children(smallViews!, "sheetView")[0], "pane")).toHaveLength(0);

    const rows = await doc.rows(sheet!);
    const cells = new Map(rows.flatMap((row) => row.cells).map((cell) => [cell.address, cell]));
    const afterC2 = cells.get("C2");
    expect(afterC2?.type).toBe("n");
    expect(afterC2?.value).toBe("101");
    expect(afterC2?.styleIndex).toBe(beforeC2!.styleIndex);
    for (const address of ["G2", "G3", "H7", "I2", "I3", "I4"]) {
      expect(cells.get(address)?.type).toBe("n");
    }
    expect(Number(cells.get("H7")?.value)).toBe(3.5);
    expect(Number(cells.get("I2")?.value)).toBe(0.5);
    expect(Number(cells.get("I3")?.value)).toBe(-12.5);
    expect(Number(cells.get("I4")?.value)).toBe(12.5);
    for (const address of ["H2", "H3", "H4", "H5", "H6", "H8", "H9"]) {
      expect(cells.get(address)?.type).toBe("inlineStr");
    }
    expect(cells.get("H2")?.value).toBe("0045");
    expect(cells.get("H9")?.value).toBe("00123");
    expect(cells.get("H5")?.value).toBe("abc");
    expect(cells.get("H6")?.value).toBe("1,234");
    expect(cells.get("H8")?.value).toBe("50%");
    expect(cells.get("B2")?.value).toBe("项目1");

    const second = await fixOfficeFile(fixed.bytes, FIXTURE_NAME, NEW_RULE_IDS);
    expect(second.changes).toHaveLength(0);
  });

  it("enables the five new rules by default and keeps the footer rule opt-in", () => {
    const defaults = defaultRuleIds("xlsx");
    for (const id of NEW_FIXABLE_IDS.filter((value) => value !== "xlsx-footer-page-number")) {
      expect(defaults).toContain(id);
    }
    expect(defaults).toContain("xlsx-blank-rows");
    expect(defaults).not.toContain("xlsx-footer-page-number");
  });
});

async function packSharedStringsBook(): Promise<Uint8Array> {
  return pack({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="共享" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`,
    "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="4">
  <si><t>编号</t></si>
  <si><t>1500</t></si>
  <si><t>0045</t></si>
  <si><t>其他文本</t></si>
</sst>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>3</v></c></row>
    <row r="2"><c r="A2" s="1" t="s"><v>1</v></c></row>
    <row r="3"><c r="A3" t="s"><v>1</v></c></row>
    <row r="4"><c r="A4" t="s"><v>2</v></c></row>
  </sheetData>
</worksheet>`,
  });
}

describe("office lint / excel number-as-text shared strings", () => {
  it("converts shared-string numbers without breaking other references", async () => {
    const source = await packSharedStringsBook();
    const report = await lintOfficeFile(source, "shared.xlsx", ["xlsx-number-as-text"]);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0].message).toContain("2 个以文本保存的数字");

    const fixed = await fixOfficeFile(source, "shared.xlsx", ["xlsx-number-as-text"]);
    expect(fixed.changes).toHaveLength(1);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheet = doc.sheets[0];
    const cells = new Map((await doc.rows(sheet)).flatMap((row) => row.cells).map((cell) => [cell.address, cell]));
    expect(cells.get("A2")?.type).toBe("n");
    expect(cells.get("A2")?.value).toBe("1500");
    expect(cells.get("A2")?.styleIndex).toBe(1);
    expect(cells.get("A3")?.type).toBe("n");
    expect(cells.get("A4")?.type).toBe("s");
    expect(cells.get("A4")?.value).toBe("0045");
    expect(cells.get("A1")?.type).toBe("s");
    expect(cells.get("A1")?.value).toBe("编号");
    expect(cells.get("B1")?.type).toBe("s");
    expect(cells.get("B1")?.value).toBe("其他文本");
    expect(doc.package.has("xl/sharedStrings.xml")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "shared.xlsx", ["xlsx-number-as-text"]);
    expect(after.issues).toHaveLength(0);
  });
});
function buildRows(count: number): string {
  return Array.from(
    { length: count },
    (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index + 1}</v></c></row>`,
  ).join("");
}

function packSchemaOrderBook(): Promise<Uint8Array> {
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
  <sheets><sheet name="多页" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dimension ref="A1:A45"/>
  <sheetFormatPr defaultRowHeight="15"/>
  <sheetData>${buildRows(45)}</sheetData>
  <pageSetup orientation="landscape" paperSize="9"/>
  <drawing r:id="rId99"/>
</worksheet>`,
  });
}

describe("office lint / excel schema order", () => {
  it("inserts sheetViews and headerFooter at schema-correct positions", async () => {
    const fixed = await fixOfficeFile(await packSchemaOrderBook(), "order.xlsx", [
      "xlsx-freeze-panes",
      "xlsx-footer-page-number",
    ]);
    expect(fixed.changes).toHaveLength(2);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetXml = await doc.sheetXml(doc.sheets[0]);
    const names = Array.from(sheetXml.documentElement.children).map((element) => element.localName);
    expect(names.indexOf("sheetViews")).toBeGreaterThan(names.indexOf("dimension"));
    expect(names.indexOf("sheetViews")).toBeLessThan(names.indexOf("sheetData"));
    expect(names.indexOf("headerFooter")).toBeGreaterThan(names.indexOf("pageSetup"));
    expect(names.indexOf("headerFooter")).toBeLessThan(names.indexOf("drawing"));

    const view = children(firstElement(sheetXml, "sheetViews")!, "sheetView")[0];
    const pane = children(view, "pane")[0];
    expect(pane.getAttribute("state")).toBe("frozen");
    expect(children(view, "selection")[0].getAttribute("pane")).toBe("bottomLeft");
    expect(children(firstElement(sheetXml, "headerFooter")!, "oddFooter")[0].textContent).toContain("&P");

    const after = await lintOfficeFile(fixed.bytes, "order.xlsx", ["xlsx-freeze-panes", "xlsx-footer-page-number"]);
    expect(after.issues).toHaveLength(0);
  });
});

describe("office lint / xlsx font range consistency", () => {
  it("checks and fixes font names in both fonts and dxfs fonts, skipping symbol and empty names", async () => {
    const source = await pack({
      "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
      "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="字体" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
      "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3"><font><sz val="11"/><name val="SimSun"/></font><font><name val="Wingdings"/></font><font><name val=""/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs>
  <dxfs count="1"><dxf><font><name val="Arial"/></font></dxf></dxfs>
</styleSheet>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>中文</t></is></c></row></sheetData>
</worksheet>`,
    });
    const before = await lintOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"]);
    expect(before.issues).toHaveLength(1);
    expect(before.issues[0].message).toContain("SimSun");
    expect(before.issues[0].message).toContain("Arial");
    expect(before.issues[0].message).toContain("阿里巴巴普惠体");

    const fixed = await fixOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"]);
    expect(fixed.changes).toHaveLength(1);
    const doc = await XlsxDocument.open(fixed.bytes);
    const stylesXml = await doc.package.xml("xl/styles.xml");
    expect(elements(stylesXml, "font").map((font) => firstElement(font, "name")?.getAttribute("val") ?? "")).toEqual([
      "阿里巴巴普惠体",
      "Wingdings",
      "",
      "阿里巴巴普惠体",
    ]);
    const after = await lintOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"]);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"]);
    expect(again.changes).toEqual([]);
  });
});

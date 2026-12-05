import { describe, expect, it } from "vitest";
import { lintOfficeFile, fixOfficeFile, defaultRuleIds } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { writeZip } from "@/lib/office-lint/zip";

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

const XLSX_PARTS: Record<string, string> = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`,
  "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`,
  "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView activeTab="1"/></bookViews>
  <sheets>
    <sheet name="Sheet1" sheetId="1" r:id="rId1"/>
    <sheet name="Sheet2" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`,
  "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" xfId="0"/></cellXfs>
</styleSheet>`,
  "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
  <si><t>ＡＢＣ１２３</t></si>
  <si><t>日本語の資料</t></si>
</sst>`,
  "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews><sheetView tabSelected="0" zoomScale="80"><selection activeCell="B2" sqref="B2"/></sheetView></sheetViews>
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2"><v>123456</v></c></row>
  </sheetData>
</worksheet>`,
  "xl/worksheets/sheet2.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews><sheetView zoomScale="100"/></sheetViews>
  <sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>
</worksheet>`,
  "docProps/core.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:creator>张三</dc:creator>
  <cp:lastModifiedBy>李四</cp:lastModifiedBy>
</cp:coreProperties>`,
  "docProps/app.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Company>内部咨询公司</Company>
</Properties>`,
};

describe("office lint / excel", () => {
  it("detects workbook format issues", async () => {
    const report = await lintOfficeFile(await pack(XLSX_PARTS), "sample.xlsx", defaultRuleIds("xlsx"));
    const ids = report.issues.map((issue) => issue.ruleId);
    expect(ids).toContain("xlsx-default-sheet-name");
    expect(ids).toContain("xlsx-active-sheet-a1");
    expect(ids).toContain("xlsx-uniform-zoom");
    expect(ids).toContain("xlsx-gridlines");
    expect(ids).toContain("xlsx-print-area");
    expect(ids).toContain("xlsx-metadata");
    expect(ids).toContain("xlsx-fullwidth-alnum");
    expect(report.counts.warning).toBeGreaterThan(0);
  });

  it("fixes the selected workbook rules and clears them on re-lint", async () => {
    const source = await pack(XLSX_PARTS);
    const fixed = await fixOfficeFile(source, "sample.xlsx", defaultRuleIds("xlsx"));
    expect(fixed.changes.length).toBeGreaterThan(0);
    const report = await lintOfficeFile(fixed.bytes, "sample.xlsx", defaultRuleIds("xlsx"));
    const ids = new Set(report.issues.map((issue) => issue.ruleId));
    expect(ids.has("xlsx-active-sheet-a1")).toBe(false);
    expect(ids.has("xlsx-uniform-zoom")).toBe(false);
    expect(ids.has("xlsx-gridlines")).toBe(false);
    expect(ids.has("xlsx-print-area")).toBe(false);
    expect(ids.has("xlsx-metadata")).toBe(false);
    expect(ids.has("xlsx-fullwidth-alnum")).toBe(false);
  });

  it("deletes a blank sheet and keeps the package readable", async () => {
    const parts = { ...XLSX_PARTS };
    parts["xl/workbook.xml"] = parts["xl/workbook.xml"].replace(
      "</sheets>",
      '<sheet name="Sheet3" sheetId="3" r:id="rId5"/></sheets>',
    );
    parts["xl/_rels/workbook.xml.rels"] = parts["xl/_rels/workbook.xml.rels"].replace(
      "</Relationships>",
      '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/></Relationships>',
    );
    parts["[Content_Types].xml"] = parts["[Content_Types].xml"].replace(
      "</Types>",
      '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    );
    parts["xl/worksheets/sheet3.xml"] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`;

    const report = await lintOfficeFile(await pack(parts), "empty.xlsx", ["xlsx-empty-sheet"]);
    expect(report.issues).toHaveLength(1);
    const fixed = await fixOfficeFile(await pack(parts), "empty.xlsx", ["xlsx-empty-sheet"]);
    const doc = await XlsxDocument.open(fixed.bytes);
    expect(doc.sheets.map((sheet) => sheet.name)).toEqual(["Sheet1", "Sheet2"]);
  });

  it("converts full-width letters and digits in shared strings", async () => {
    const source = await pack(XLSX_PARTS);
    const fixed = await fixOfficeFile(source, "sample.xlsx", ["xlsx-fullwidth-alnum"]);
    const report = await lintOfficeFile(fixed.bytes, "sample.xlsx", ["xlsx-fullwidth-alnum"]);
    expect(report.issues).toHaveLength(0);
  });
});

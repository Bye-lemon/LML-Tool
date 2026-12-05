import { describe, expect, it } from "vitest";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { defaultRuleIds, fixOfficeFile } from "@/lib/office-lint/engine";
import { ZipArchive, writeZip } from "@/lib/office-lint/zip";

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

const PARTS: Record<string, string> = {
  "[Content_Types].xml":
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  "_rels/.rels":
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml":
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x15" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"><fileVersion appName="xl"/><workbookPr/><mc:AlternateContent><mc:Choice Requires="x15"><x15ac:absPath xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac" url="C:\\tmp\\"/></mc:Choice></mc:AlternateContent><bookViews><workbookView/></bookViews><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029"/><extLst><ext xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main" uri="{x}"><x15:workbookPr/></ext></extLst></workbook>',
  "xl/_rels/workbook.xml.rels":
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml":
    '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B2"/><sheetViews><sheetView workbookViewId="0"><selection activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>',
  "docProps/app.xml":
    '<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">   <Application>Test</Application>\n</Properties>',
};

describe("xlsx export robustness", () => {
  it("keeps definedNames after sheets when mc:AlternateContent precedes bookViews", async () => {
    const fixed = await fixOfficeFile(await pack(PARTS), "sample.xlsx", ["xlsx-print-area"]);
    const doc = await XlsxDocument.open(fixed.bytes);
    const names = Array.from(doc.workbook.documentElement.children).map((child) => child.localName);
    expect(names.indexOf("sheets")).toBeLessThan(names.indexOf("definedNames"));
    expect(names.indexOf("definedNames")).toBeLessThan(names.indexOf("calcPr"));
    expect(names.filter((name) => name === "definedNames")).toHaveLength(1);
  });

  it("preserves untouched XML parts byte-for-byte", async () => {
    const source = await pack(PARTS);
    const fixed = await fixOfficeFile(source, "sample.xlsx", ["xlsx-active-sheet-a1"]);
    const before = await ZipArchive.read(source);
    const after = await ZipArchive.read(fixed.bytes);
    expect(Array.from(await after.read("docProps/app.xml"))).toEqual(Array.from(await before.read("docProps/app.xml")));
  });

  it("does not export a workbook with invalid child order", async () => {
    const broken = { ...PARTS };
    broken["xl/workbook.xml"] = broken["xl/workbook.xml"].replace(
      "<bookViews>",
      '<definedNames><definedName name="x">Sheet1!$A$1</definedName></definedNames><bookViews>',
    );
    await expect(fixOfficeFile(await pack(broken), "sample.xlsx", defaultRuleIds("xlsx"))).resolves.toBeTruthy();
    // The normalizer moves the pre-existing container instead of throwing.
    const fixed = await fixOfficeFile(await pack(broken), "sample.xlsx", ["xlsx-active-sheet-a1"]);
    const doc = await XlsxDocument.open(fixed.bytes);
    const names = Array.from(doc.workbook.documentElement.children).map((child) => child.localName);
    expect(names.indexOf("sheets")).toBeLessThan(names.indexOf("definedNames"));
  });
});

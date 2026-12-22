import { describe, expect, it } from "vitest";
import { RULE_BY_ID, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { children, elements, firstChild, firstElement } from "@/lib/office-lint/xml";
import { writeZip } from "@/lib/office-lint/zip";

const encoder = new TextEncoder();

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function worksheetXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${body}</worksheet>`;
}

function inlineCell(address: string, text: string, styleIndex = 0): string {
  const style = styleIndex > 0 ? ` s="${styleIndex}"` : "";
  return `<c r="${address}"${style} t="inlineStr"><is><t>${escapeXml(text)}</t></is></c>`;
}

interface BookOptions {
  sheetXml: string;
  sheetName?: string;
  stylesXml?: string;
  definedNamesXml?: string;
  extraParts?: Record<string, string>;
  extraOverrides?: string[];
}

async function buildBook(options: BookOptions): Promise<Uint8Array> {
  const sheetName = options.sheetName ?? "Sheet1";
  const overrides = [
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
  ];
  if (options.stylesXml) {
    overrides.push(
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    );
  }
  if (options.extraOverrides) overrides.push(...options.extraOverrides);

  const relationships = [
    '    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
  ];
  if (options.stylesXml) {
    relationships.push(
      '    <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    );
  }

  const parts: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${overrides.join("")}
</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>${options.definedNamesXml ?? ""}
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${relationships.join("\n")}
</Relationships>`,
    "xl/worksheets/sheet1.xml": options.sheetXml,
  };
  if (options.stylesXml) parts["xl/styles.xml"] = options.stylesXml;
  Object.assign(parts, options.extraParts ?? {});
  return pack(parts);
}

const SIMPLE_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  </cellXfs>
</styleSheet>`;

const LONG_TEXT = "中".repeat(12);

async function issuesOf(bytes: Uint8Array, fileName: string, ruleIds: string[], ruleId: string) {
  const report = await lintOfficeFile(bytes, fileName, ruleIds);
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

describe("office lint / xlsx extra fixes", () => {
  it("AC-09 skips every column that intersects a merged range in both lint and fix", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols>
        <col min="1" max="1" width="10" customWidth="1"/>
        <col min="2" max="2" width="10" customWidth="1"/>
      </cols>
      <sheetData>
        <row r="1">${inlineCell("A1", "短文本")}</row>
        <row r="5">${inlineCell("A5", LONG_TEXT)}</row>
        <row r="6">${inlineCell("C6", LONG_TEXT)}</row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>
    `);
    const source = await buildBook({ sheetXml: sheet, stylesXml: SIMPLE_STYLES });

    const issues = await issuesOf(source, "merged.xlsx", ["xlsx-column-truncation"], "xlsx-column-truncation");
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("C6");
    expect(issues[0].message).not.toContain("A5");

    const fixed = await fixOfficeFile(source, "merged.xlsx", ["xlsx-column-truncation"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-column-truncation")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const sheetDoc = await doc.sheetXml(doc.sheets[0]);
    const cols = firstElement(sheetDoc, "cols");
    const colOf = (columnNumber: number) => {
      if (!cols) return null;
      for (const col of children(cols, "col")) {
        const min = Number(col.getAttribute("min"));
        const max = Number(col.getAttribute("max"));
        if (columnNumber >= min && columnNumber <= max) {
          return { width: Number(col.getAttribute("width")), customWidth: col.getAttribute("customWidth") };
        }
      }
      return null;
    };
    expect(colOf(1)?.width).toBe(10);
    expect(colOf(2)?.width).toBe(10);
    expect(colOf(3)?.width).toBeGreaterThanOrEqual(24);
    expect(colOf(3)?.customWidth).toBe("1");

    const relint = await lintOfficeFile(fixed.bytes, "merged.xlsx", ["xlsx-column-truncation"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "merged.xlsx", ["xlsx-column-truncation"]);
    expect(second.changes).toHaveLength(0);
  });

  it("AC-09 metadata covers numeric and text truncation without changing flags", () => {
    const rule = RULE_BY_ID.get("xlsx-column-truncation");
    expect(rule).toBeDefined();
    expect(rule?.defaultOn).toBe(false);
    expect(rule?.fixable).toBe(true);
    const text = `${rule?.label} ${rule?.description}`;
    expect(text).toContain("数字");
    expect(text).toContain("文字");
  });

  it("AC-10 inserts alignment before protection and extLst when cloning an xf", async () => {
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0">
      <protection locked="0"/>
      <extLst><ext uri="{B58B0392-4F1F-4190-BB64-5DF3571DCE5F}"/></extLst>
    </xf>
  </cellXfs>
</styleSheet>`;
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", LONG_TEXT)}${inlineCell("B1", "邻格")}</row>
      </sheetData>
    `);
    const source = await buildBook({ sheetXml: sheet, stylesXml: styles });
    const fixed = await fixOfficeFile(source, "order.xlsx", ["xlsx-wrap-text"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-wrap-text")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    const stylesDoc = await doc.package.xml("xl/styles.xml");
    const xf = elements(stylesDoc, "xf").find((element) => firstChild(element, "alignment") !== null);
    expect(xf).toBeDefined();
    const names = Array.from(xf!.children).map((child) => child.localName);
    expect(names.indexOf("alignment")).toBe(0);
    expect(names.indexOf("alignment")).toBeLessThan(names.indexOf("protection"));
    expect(names.indexOf("protection")).toBeLessThan(names.indexOf("extLst"));
    expect(firstChild(xf!, "alignment")?.getAttribute("wrapText")).toBe("1");
  });

  it("AC-10 creates a minimal styles part, relationship and content type when styles.xml is missing", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>
      <sheetData>
        <row r="1">${inlineCell("A1", LONG_TEXT)}${inlineCell("B1", "邻格")}</row>
      </sheetData>
    `);
    const source = await buildBook({ sheetXml: sheet });
    const before = await issuesOf(source, "nostyles.xlsx", ["xlsx-wrap-text"], "xlsx-wrap-text");
    expect(before).toHaveLength(1);

    const fixed = await fixOfficeFile(source, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(fixed.changes.some((change) => change.ruleId === "xlsx-wrap-text")).toBe(true);

    const doc = await XlsxDocument.open(fixed.bytes);
    expect(doc.package.has("xl/styles.xml")).toBe(true);
    const styles = await doc.styles();
    expect(styles.formats.length).toBeGreaterThanOrEqual(2);
    expect(styles.formats[0]?.wrapText).toBe(false);
    expect(styles.formats.some((format) => format.wrapText)).toBe(true);

    const rels = await doc.package.relationships("xl/workbook.xml");
    const stylesRel = rels
      ? elements(rels, "Relationship").find((rel) => (rel.getAttribute("Type") ?? "").endsWith("/styles"))
      : undefined;
    expect(stylesRel?.getAttribute("Target")).toBe("styles.xml");

    const contentTypes = await doc.package.xml("[Content_Types].xml");
    const override = elements(contentTypes, "Override").find(
      (element) => element.getAttribute("PartName") === "/xl/styles.xml",
    );
    expect(override?.getAttribute("ContentType")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    );

    const rows = await doc.rows(doc.sheets[0]);
    const cell = rows.flatMap((row) => row.cells).find((entry) => entry.address === "A1");
    expect(cell).toBeDefined();
    expect(styles.formats[cell!.styleIndex]?.wrapText).toBe(true);

    const relint = await lintOfficeFile(fixed.bytes, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(relint.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "nostyles.xlsx", ["xlsx-wrap-text"]);
    expect(second.changes).toHaveLength(0);
  });

  it("AC-11 counts empty non-hidden rows, honours explicit ht and skips hidden rows", async () => {
    const spreadSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData>
        <row r="1"><c r="A1"><v>1</v></c></row>
        <row r="45"><c r="A45"><v>45</v></c></row>
      </sheetData>
      <pageMargins left="0.7" right="0.7" top="1" bottom="1" header="0.5" footer="0.5"/>
      <pageSetup paperSize="9" orientation="portrait"/>
    `);
    const spreadBook = await buildBook({ sheetXml: spreadSheet, sheetName: "空行" });
    const spreadIssues = await issuesOf(
      spreadBook,
      "empty-rows.xlsx",
      ["xlsx-print-pagination"],
      "xlsx-print-pagination",
    );
    expect(spreadIssues).toHaveLength(1);
    expect(spreadIssues[0].location?.cell).toBe("A42");

    const sizedSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData>
        <row r="1"><c r="A1"><v>1</v></c></row>
        <row r="2" ht="60" customHeight="1"/>
        <row r="3" ht="100" customHeight="1" hidden="1"/>
        <row r="45"><c r="A45"><v>45</v></c></row>
      </sheetData>
      <pageMargins left="0.7" right="0.7" top="1" bottom="1" header="0.5" footer="0.5"/>
      <pageSetup paperSize="9" orientation="portrait"/>
    `);
    const sizedBook = await buildBook({ sheetXml: sizedSheet, sheetName: "行高" });
    const sizedIssues = await issuesOf(sizedBook, "sized.xlsx", ["xlsx-print-pagination"], "xlsx-print-pagination");
    expect(sizedIssues).toHaveLength(1);
    expect(sizedIssues[0].location?.cell).toBe("A40");

    const lateStartSheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData>
        <row r="10"><c r="A10"><v>1</v></c></row>
        <row r="50"><c r="A50"><v>50</v></c></row>
      </sheetData>
      <pageMargins left="0.7" right="0.7" top="1" bottom="1" header="0.5" footer="0.5"/>
      <pageSetup paperSize="9" orientation="portrait"/>
    `);
    const lateBook = await buildBook({ sheetXml: lateStartSheet, sheetName: "起始" });
    expect(await issuesOf(lateBook, "late.xlsx", ["xlsx-print-pagination"], "xlsx-print-pagination")).toHaveLength(0);
  });

  it("AC-11 extends the printed range to the used print area", async () => {
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData>
        <row r="1"><c r="A1"><v>1</v></c></row>
      </sheetData>
      <pageMargins left="0.7" right="0.7" top="1" bottom="1" header="0.5" footer="0.5"/>
      <pageSetup paperSize="9" orientation="portrait"/>
    `);
    const book = await buildBook({
      sheetXml: sheet,
      sheetName: "打印",
      definedNamesXml:
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">\'打印\'!$A$1:$A$50</definedName></definedNames>',
    });
    const issues = await issuesOf(book, "print-area.xlsx", ["xlsx-print-pagination"], "xlsx-print-pagination");
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.cell).toBe("A42");
  });

  it("AC-12 treats non-empty formula references as present series names and axis titles", async () => {
    const formulaTitle =
      '<c:title><c:tx><c:strRef><c:f>Sheet1!$A$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v></c:v></c:pt></c:strCache></c:strRef></c:tx><c:overlay val="0"/></c:title>';
    const formulaSeries =
      '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v></c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>Sheet1!$A$2:$A$3</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>A</c:v></c:pt><c:pt idx="1"><c:v>B</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>';
    const richTitle = (text: string) =>
      `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
    const chart = (options: {
      categoryTitle: string;
      series: string;
      legend?: boolean;
    }) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:chart>
    ${richTitle("标题")}
    <c:plotArea>
      <c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${options.series}<c:axId val="100"/><c:axId val="200"/></c:barChart>
      <c:catAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/>${options.categoryTitle}<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="200"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
      <c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/>${richTitle("数值")}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
    </c:plotArea>
    <c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>
  </c:chart>
</c:chartSpace>`;
    const sheet = worksheetXml(`
      <sheetFormatPr defaultRowHeight="15"/>
      <sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>
    `);
    const complete = await buildBook({
      sheetXml: sheet,
      extraParts: {
        "xl/charts/chart1.xml": chart({ categoryTitle: formulaTitle, series: formulaSeries }),
        "xl/charts/chart2.xml": chart({
          categoryTitle:
            '<c:title><c:tx><c:strRef><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v></c:v></c:pt></c:strCache></c:strRef></c:tx></c:title>',
          series: formulaSeries.replace("<c:f>Sheet1!$B$1</c:f>", "<c:f></c:f>"),
        }),
      },
      extraOverrides: [
        '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>',
        '<Override PartName="/xl/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>',
      ],
    });
    const issues = await issuesOf(complete, "chart.xlsx", ["xlsx-chart-readability"], "xlsx-chart-readability");
    expect(issues.filter((issue) => issue.message.includes("chart1.xml"))).toHaveLength(0);
    const chart2 = issues.filter((issue) => issue.message.includes("chart2.xml"));
    expect(chart2).toHaveLength(2);
    expect(chart2.some((issue) => issue.message.includes("分类轴"))).toBe(true);
    expect(chart2.some((issue) => issue.message.includes("系列"))).toBe(true);
  });
});

import fs from "node:fs";
import path from "node:path";
import { PDFDocument, PDFHexString, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { lintOfficeFile } from "@/lib/office-lint/engine";
import { writeZip } from "@/lib/office-lint/zip";
import type { LintIssue, LintReport } from "@/lib/office-lint/types";

const FIXTURES = path.resolve("tests/fixtures/office-lint");

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

function issuesOf(report: LintReport, ruleId: string): LintIssue[] {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

/** detail is optional on the type but every rule under test must fill it with concrete values. */
function expectDetail(issue: LintIssue | undefined, ...needles: string[]): string {
  expect(issue, "缺少 finding").toBeDefined();
  const detail = issue?.detail;
  expect(detail, "finding 缺少 detail").toBeTruthy();
  const text = detail as string;
  expect(text.split("\n").length, "detail 超过 8 行").toBeLessThanOrEqual(8);
  expect(text.length, "detail 超过 600 字符").toBeLessThanOrEqual(600);
  for (const needle of needles) expect(text).toContain(needle);
  return text;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="¥#,##0.00"/></numFmts>
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
  </cellXfs>
</styleSheet>`;

const SHARED_STRINGS = [
  "ＡＢＣ１２３",
  "第1章 ABC",
  "2024-01-01",
  "2024年1月2日",
  "12345",
  "版本A",
  "联系a@example.com与第2章",
];

function xlsxParts(rowsXml: string): Record<string, string> {
  return {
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
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`,
    "xl/styles.xml": XLSX_STYLES,
    "xl/sharedStrings.xml":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="` +
      SHARED_STRINGS.length +
      `" uniqueCount="` +
      SHARED_STRINGS.length +
      `">` +
      SHARED_STRINGS.map((value) => "<si><t>" + escapeXml(value) + "</t></si>").join("") +
      "</sst>",
    "xl/worksheets/sheet1.xml":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>` +
      rowsXml +
      `</sheetData>
</worksheet>`,
  };
}

const DETAIL_XLSX_ROWS = `<row r="1">
    <c r="A1" t="s"><v>0</v></c>
    <c r="B1" t="s"><v>1</v></c>
    <c r="C1" t="s"><v>2</v></c>
    <c r="D1" t="s"><v>3</v></c>
    <c r="E1" t="s"><v>4</v></c>
    <c r="F1" t="s" s="1"><v>5</v></c>
    <c r="G1" s="2"><v>1200</v></c>
    <c r="H1"><v>12345</v></c>
    <c r="J1" t="s"><v>6</v></c>
  </row>`;

const XLSX_DETAIL_RULES = [
  "xlsx-cjk-latin-space",
  "xlsx-fullwidth-alnum",
  "xlsx-alignment-number",
  "xlsx-number-as-text",
  "xlsx-date-consistency",
];

describe("office lint / finding details", () => {
  it("shows the concrete Excel cell values behind text findings", async () => {
    const report = await lintOfficeFile(await pack(xlsxParts(DETAIL_XLSX_ROWS)), "details.xlsx", XLSX_DETAIL_RULES);

    const fullwidth = issuesOf(report, "xlsx-fullwidth-alnum");
    expect(fullwidth).toHaveLength(1);
    expectDetail(fullwidth[0], "A1「ＡＢＣ１２３」");

    const spacing = issuesOf(report, "xlsx-cjk-latin-space");
    expect(spacing).toHaveLength(1);
    const spacingDetail = expectDetail(spacing[0], "B1「第1章 ABC」");
    // Sensitive values are masked in details rather than copied verbatim.
    expect(spacingDetail).toContain("a***@example.com");
    expect(spacingDetail).not.toContain("a@example.com");

    const alignment = issuesOf(report, "xlsx-alignment-number");
    const rightAligned = alignment.find((issue) => issue.message.includes("文字被设置为右对齐"));
    expectDetail(rightAligned, "F1「版本A」右对齐");
    const amount = alignment.find((issue) => issue.message.includes("金额未右对齐"));
    expectDetail(amount, "G1「1200」金额格式 ¥#,##0.00，左对齐");
    const separator = alignment.find((issue) => issue.message.includes("未使用千分位分隔符"));
    expectDetail(separator, "H1 12345（General 格式）");

    const textNumbers = issuesOf(report, "xlsx-number-as-text");
    expect(expectDetail(textNumbers[0], "E1「12345」")).toContain("12345");

    const dates = issuesOf(report, "xlsx-date-consistency");
    const dateDetail = expectDetail(dates[0], "YYYY-MM-DD：Sheet1!C1「2024-01-01」", "2024年1月2日");
    expect(dateDetail).toContain("YYYY年M月D日");
  });

  it("keeps Excel details within 8 lines and marks truncated value lists", async () => {
    const cells = Array.from({ length: 10 }, (_, index) => `<c r="A${index + 1}" t="s"><v>1</v></c>`).join("");
    const report = await lintOfficeFile(await pack(xlsxParts(`<row r="1">${cells}</row>`)), "many.xlsx", [
      "xlsx-cjk-latin-space",
    ]);
    const detail = expectDetail(issuesOf(report, "xlsx-cjk-latin-space")[0], "等 3 项");
    const lines = detail.split("\n");
    expect(lines).toHaveLength(8);
    expect(lines.at(-1)).toBe("等 3 项");
  });

  it("shows the concrete Word fonts, margins, tables, sizes and images", async () => {
    const fontReport = await lintOfficeFile(readFixture("source.docx"), "source.docx", ["docx-font-family"]);
    expectDetail(issuesOf(fontReport, "docx-font-family")[0], "宋体「", "MS Gothic「");

    const extraReport = await lintOfficeFile(readFixture("source-extra.docx"), "source-extra.docx", [
      "docx-section-margins",
      "docx-table-width",
      "docx-font-size-count",
      "docx-inline-image-width",
    ]);

    const margins = issuesOf(extraReport, "docx-section-margins");
    expectDetail(margins[0], "第 2 节：上 1.3 cm", "第 1 节：上 2.5 cm");

    const tables = issuesOf(extraReport, "docx-table-width");
    expect(tables).toHaveLength(2);
    const tableDetails = tables.map((issue) => expectDetail(issue, "列宽"));
    expect(tableDetails.some((detail) => detail.includes("网格 30.5 cm"))).toBe(true);
    expect(tableDetails.some((detail) => detail.includes("21.2 cm（dxa）"))).toBe(true);

    const sizes = issuesOf(extraReport, "docx-font-size-count");
    expectDetail(sizes[0], "9pt（1 处）", "14pt（1 处）");

    const image = issuesOf(extraReport, "docx-inline-image-width");
    expectDetail(image[0], "第 1 张：8.00×4.00 英寸（正文宽 6.27 英寸）");
  });

  it("shows the concrete PowerPoint text excerpt, title sizes, DPI and aspect ratios", async () => {
    const longReport = await lintOfficeFile(readFixture("source-extra.pptx"), "source-extra.pptx", ["pptx-long-text"]);
    const longDetail = expectDetail(issuesOf(longReport, "pptx-long-text")[0], "共 262 字：");
    expect(longDetail).toContain("本季度项目整体进展符合预期");
    expect(longDetail.split("\n")).toHaveLength(1);

    const pictureReport = await lintOfficeFile(readFixture("source-extra2.pptx"), "source-extra2.pptx", [
      "pptx-picture-distortion",
      "pptx-image-dpi",
      "pptx-title-size",
    ]);

    const distortion = issuesOf(pictureReport, "pptx-picture-distortion");
    expectDetail(distortion[0], "原图 400×200px（宽高比 2.00）", "显示 15.24×5.08 cm（宽高比 3.00）");

    const dpi = issuesOf(pictureReport, "pptx-image-dpi");
    const dpiDetails = dpi.map((issue) => expectDetail(issue, "像素 ", "有效 "));
    expect(dpiDetails.some((detail) => detail.includes("有效 67 DPI"))).toBe(true);
    expect(dpiDetails.some((detail) => detail.includes("有效 2000 DPI"))).toBe(true);

    const titles = issuesOf(pictureReport, "pptx-title-size");
    expectDetail(titles[0], "标题「Title 1」24pt", "正文「Content Placeholder 2」32pt");
  });

  it("shows the concrete PDF metadata, font, page size and attachment values", async () => {
    const metadataPdf = await PDFDocument.create();
    metadataPdf.setTitle("季度总结");
    metadataPdf.setAuthor("张三");
    metadataPdf.setCreator("Word 2019");
    metadataPdf.addPage();
    const metadataReport = await lintOfficeFile(await metadataPdf.save(), "metadata.pdf", ["pdf-metadata"]);
    expectDetail(issuesOf(metadataReport, "pdf-metadata")[0], "Author：张三", "Creator：Word 2019");

    const fontPdf = await PDFDocument.create();
    const helvetica = await fontPdf.embedFont(StandardFonts.Helvetica);
    fontPdf.addPage().drawText("Hello PDF", { x: 40, y: 780, size: 12, font: helvetica });
    const fontReport = await lintOfficeFile(await fontPdf.save(), "fonts.pdf", ["pdf-embedded-fonts"]);
    expectDetail(issuesOf(fontReport, "pdf-embedded-fonts")[0], "第 1 页 标准 14 字体：Helvetica");

    const sizePdf = await PDFDocument.create();
    sizePdf.addPage([500, 700]);
    const sizeReport = await lintOfficeFile(await sizePdf.save(), "size.pdf", ["pdf-standard-page-size"]);
    expectDetail(issuesOf(sizeReport, "pdf-standard-page-size")[0], "第 1 页 500×700pt");

    const attachmentPdf = await PDFDocument.create();
    attachmentPdf.addPage();
    const context = attachmentPdf.context;
    const filespec = context.register(
      context.obj({
        Type: "Filespec",
        UF: PDFHexString.fromText("合同.docx"),
        F: PDFHexString.fromText("contract.docx"),
      }),
    );
    const tree = context.register(context.obj({ Names: [PDFHexString.fromText("合同.docx"), filespec] }));
    attachmentPdf.catalog.set(PDFName.of("Names"), context.obj({ EmbeddedFiles: tree }));
    attachmentPdf.catalog.set(PDFName.of("AF"), context.obj([filespec]));
    const attachmentReport = await lintOfficeFile(await attachmentPdf.save(), "attach.pdf", ["pdf-attachments"]);
    expectDetail(issuesOf(attachmentReport, "pdf-attachments")[0], "附件：合同.docx", "关联文件：合同.docx");
  });
});

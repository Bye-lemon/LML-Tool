import { describe, expect, it } from "vitest";
import { defaultRuleIds, lintOfficeFile, openOfficeDocument } from "@/lib/office-lint/engine";
import * as reportModule from "@/lib/office-lint/report";
import {
  STYLED_XLSX_SHEET,
  STYLED_XLSX_STYLES,
  docxBytes,
  manySizesDocxBody,
  pdfBytes,
  pptxBytes,
  styledDocxBody,
  styledPptxRuns,
  xlsxBytes,
} from "./ux-acceptance-helpers";

interface StyleCount {
  label: string;
  count: number;
}

interface StyleSummary {
  fontSize: StyleCount[];
  colors: StyleCount[];
}

type StyleApi = typeof reportModule & {
  summarizeDocumentStyles?: (doc: unknown) => Promise<StyleSummary> | StyleSummary;
  topStyleCounts?: (values: readonly string[], limit?: number) => StyleCount[];
};

const api = reportModule as StyleApi;

const DEFAULT_FONT_XLSX_SHEET =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<sheetData><row r="1">' +
  '<c r="A1" t="inlineStr"><is><t>无样式</t></is></c>' +
  '<c r="B1" t="inlineStr" s="0"><is><t>默认样式 0</t></is></c>' +
  '<c r="C1" t="inlineStr" s="1"><is><t>默认字体</t></is></c>' +
  '<c r="D1" t="inlineStr" s="2"><is><t>红色 12</t></is></c>' +
  '<c r="E1" t="inlineStr" s="3"><is><t>蓝色 12</t></is></c>' +
  "</row></sheetData>" +
  "</worksheet>";

const DEFAULT_FONT_XLSX_STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="3">' +
  '<font><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/></font>' +
  '<font><sz val="12"/><color rgb="FFFF0000"/><name val="Calibri"/></font>' +
  '<font><sz val="12"/><color rgb="FF0000FF"/><name val="Calibri"/></font>' +
  "</fonts>" +
  '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
  '<borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1"/>' +
  "</cellXfs>" +
  "</styleSheet>";

function required<T>(value: T | undefined, name: string): T {
  if (typeof value !== "function") throw new Error("report 模块缺少导出函数 " + name);
  return value;
}

describe("AC-20 可视化摘要统计", () => {
  it("AC-20 topStyleCounts 按出现次数降序取前 5 项，空数据返回空数组", () => {
    const topStyleCounts = required(api.topStyleCounts, "topStyleCounts");
    const values = [
      ...Array.from({ length: 6 }, () => "A"),
      ...Array.from({ length: 5 }, () => "B"),
      ...Array.from({ length: 4 }, () => "C"),
      ...Array.from({ length: 3 }, () => "D"),
      ...Array.from({ length: 2 }, () => "E"),
      "F",
    ];

    expect(topStyleCounts(values, 5)).toEqual([
      { label: "A", count: 6 },
      { label: "B", count: 5 },
      { label: "C", count: 4 },
      { label: "D", count: 3 },
      { label: "E", count: 2 },
    ]);
    expect(topStyleCounts(values)).toHaveLength(5);
    expect(topStyleCounts([])).toEqual([]);
  });

  it("AC-20 topStyleCounts 并列时保持首次出现顺序", () => {
    const topStyleCounts = required(api.topStyleCounts, "topStyleCounts");
    expect(topStyleCounts(["B", "A", "C", "A", "B"])).toEqual([
      { label: "B", count: 2 },
      { label: "A", count: 2 },
      { label: "C", count: 1 },
    ]);

    const tied = ["F", "E", "D", "C", "B", "A", "F", "E", "D", "C", "B", "A"];
    expect(topStyleCounts(tied, 5).map((entry) => entry.label)).toEqual(["F", "E", "D", "C", "B"]);
  });

  it("AC-20 汇总 Word 文本 run 的显式字号与颜色", async () => {
    const doc = await openOfficeDocument(await docxBytes(styledDocxBody()), "docx");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    const summary = await summarizeDocumentStyles(doc);

    expect(summary.fontSize).toEqual([
      { label: "12pt", count: 2 },
      { label: "16pt", count: 1 },
    ]);
    expect(summary.colors).toEqual([
      { label: "#FF0000", count: 2 },
      { label: "#0000FF", count: 1 },
    ]);
  });

  it("AC-20 汇总 Excel 单元格的显式字号与颜色", async () => {
    const bytes = await xlsxBytes({ sheetXml: STYLED_XLSX_SHEET, stylesXml: STYLED_XLSX_STYLES });
    const doc = await openOfficeDocument(bytes, "xlsx");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    const summary = await summarizeDocumentStyles(doc);

    expect(summary.fontSize).toEqual([
      { label: "12pt", count: 2 },
      { label: "16pt", count: 1 },
    ]);
    expect(summary.colors).toEqual([
      { label: "#FF0000", count: 2 },
      { label: "#0000FF", count: 1 },
    ]);
  });

  it("AC-20 Excel 默认 fontId 0 与 styleIndex 0 不计入统计", async () => {
    const bytes = await xlsxBytes({ sheetXml: DEFAULT_FONT_XLSX_SHEET, stylesXml: DEFAULT_FONT_XLSX_STYLES });
    const doc = await openOfficeDocument(bytes, "xlsx");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    const summary = await summarizeDocumentStyles(doc);

    expect(summary.fontSize).toEqual([{ label: "12pt", count: 2 }]);
    expect(summary.colors).toEqual([
      { label: "#FF0000", count: 1 },
      { label: "#0000FF", count: 1 },
    ]);
  });

  it("AC-20 汇总 PowerPoint 文本 run 的显式字号与颜色", async () => {
    const doc = await openOfficeDocument(await pptxBytes(styledPptxRuns()), "pptx");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    const summary = await summarizeDocumentStyles(doc);

    expect(summary.fontSize).toEqual([
      { label: "12pt", count: 2 },
      { label: "16pt", count: 1 },
    ]);
    expect(summary.colors).toEqual([
      { label: "#FF0000", count: 2 },
      { label: "#00FF00", count: 1 },
    ]);
  });

  it("AC-20 PDF 汇总返回空字号与颜色统计，报告不携带 styleSummary", async () => {
    const doc = await openOfficeDocument(await pdfBytes(), "pdf");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    expect(await summarizeDocumentStyles(doc)).toEqual({ fontSize: [], colors: [] });

    const report = (await lintOfficeFile(await pdfBytes(), "sample.pdf", defaultRuleIds("pdf"))) as {
      styleSummary?: StyleSummary;
    };
    expect(report.styleSummary).toBeUndefined();
  });

  it("AC-20 汇总最多保留前 5 项，未设置显式字号的文本不计入", async () => {
    const doc = await openOfficeDocument(await docxBytes(manySizesDocxBody()), "docx");
    const summarizeDocumentStyles = required(api.summarizeDocumentStyles, "summarizeDocumentStyles");
    const summary = await summarizeDocumentStyles(doc);
    expect(summary.fontSize).toHaveLength(5);
    expect(summary.colors).toHaveLength(5);
    for (const entry of [...summary.fontSize, ...summary.colors]) expect(entry.count).toBe(1);

    const plainDoc = await openOfficeDocument(
      await docxBytes("<w:p><w:r><w:t>Plain text 123</w:t></w:r></w:p>"),
      "docx",
    );
    const plainSummary = await summarizeDocumentStyles(plainDoc);
    expect(plainSummary).toEqual({ fontSize: [], colors: [] });
  });

  it("AC-20 引擎检查结果携带当前文档的字号与颜色摘要", async () => {
    const report = (await lintOfficeFile(await docxBytes(styledDocxBody()), "styled.docx", defaultRuleIds("docx"))) as {
      styleSummary?: StyleSummary;
    };

    expect(report.styleSummary, "LintReport.styleSummary 应由 lintOfficeFile 填充").toBeDefined();
    expect(report.styleSummary!.fontSize).toEqual([
      { label: "12pt", count: 2 },
      { label: "16pt", count: 1 },
    ]);
    expect(report.styleSummary!.colors).toEqual([
      { label: "#FF0000", count: 2 },
      { label: "#0000FF", count: 1 },
    ]);
  });
});

import { PDFDocument, StandardFonts } from "pdf-lib";
import { writeZip } from "@/lib/office-lint/zip";

const encoder = new TextEncoder();

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const PDF_MIME = "application/pdf";

const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PRESENTATION_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";

export async function zipBytes(parts: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const entries = Object.entries(parts).map(([name, value]) => ({
    name,
    data: typeof value === "string" ? encoder.encode(value) : value,
  }));
  return writeZip(entries);
}

export function fileFromBytes(name: string, bytes: Uint8Array, type: string): File {
  return new File([Uint8Array.from(bytes)], name, { type });
}

export const DEFAULT_XLSX_SHEET =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<worksheet xmlns="' +
  SPREADSHEET_NS +
  '">' +
  '<sheetViews><sheetView><selection activeCell="B2" sqref="B2"/></sheetView></sheetViews>' +
  '<sheetData><row r="1"><c r="A1"><v>1000</v></c></row></sheetData>' +
  "</worksheet>";

export interface XlsxPartsOptions {
  workbookView?: string;
  sheetXml?: string;
  sheetName?: string;
  stylesXml?: string;
}

export function xlsxParts(options: XlsxPartsOptions = {}): Record<string, string> {
  const sheetName = options.sheetName ?? "Sheet1";
  const sheetXml = options.sheetXml ?? DEFAULT_XLSX_SHEET;
  const views = options.workbookView ? "<bookViews><workbookView " + options.workbookView + "/></bookViews>" : "";
  const stylesOverride = options.stylesXml
    ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    : "";
  const parts: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="' +
      CONTENT_TYPES_NS +
      '">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      stylesOverride +
      "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="' +
      RELATIONSHIPS_NS +
      '">' +
      '<Relationship Id="rId1" Type="' +
      OFFICE_REL_NS +
      '/officeDocument" Target="xl/workbook.xml"/>' +
      "</Relationships>",
    "xl/workbook.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="' +
      SPREADSHEET_NS +
      '" xmlns:r="' +
      OFFICE_REL_NS +
      '">' +
      views +
      '<sheets><sheet name="' +
      sheetName +
      '" sheetId="1" r:id="rId1"/></sheets>' +
      "</workbook>",
    "xl/_rels/workbook.xml.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="' +
      RELATIONSHIPS_NS +
      '">' +
      '<Relationship Id="rId1" Type="' +
      OFFICE_REL_NS +
      '/worksheet" Target="worksheets/sheet1.xml"/>' +
      "</Relationships>",
    "xl/worksheets/sheet1.xml": sheetXml,
  };
  if (options.stylesXml) parts["xl/styles.xml"] = options.stylesXml;
  return parts;
}

export async function xlsxBytes(options: XlsxPartsOptions = {}): Promise<Uint8Array> {
  return zipBytes(xlsxParts(options));
}

export async function xlsxFile(options: XlsxPartsOptions = {}): Promise<File> {
  return fileFromBytes("sample.xlsx", await xlsxBytes(options), XLSX_MIME);
}

export const STYLED_XLSX_SHEET =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<worksheet xmlns="' +
  SPREADSHEET_NS +
  '">' +
  '<sheetViews><sheetView tabSelected="1" showGridLines="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>' +
  '<sheetData><row r="1">' +
  '<c r="A1" t="inlineStr" s="1"><is><t>红色 12</t></is></c>' +
  '<c r="B1" t="inlineStr" s="2"><is><t>蓝色 12</t></is></c>' +
  '<c r="C1" t="inlineStr" s="3"><is><t>红色 16</t></is></c>' +
  "</row></sheetData>" +
  "</worksheet>";

export const STYLED_XLSX_STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="' +
  SPREADSHEET_NS +
  '">' +
  '<fonts count="4">' +
  '<font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><sz val="12"/><color rgb="FFFF0000"/><name val="Calibri"/></font>' +
  '<font><sz val="12"/><color rgb="FF0000FF"/><name val="Calibri"/></font>' +
  '<font><sz val="16"/><color rgb="FFFF0000"/><name val="Calibri"/></font>' +
  "</fonts>" +
  '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
  '<borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1"/>' +
  "</cellXfs>" +
  "</styleSheet>";

export async function styledXlsxFile(): Promise<File> {
  return xlsxFile({
    sheetXml: STYLED_XLSX_SHEET,
    stylesXml: STYLED_XLSX_STYLES,
  });
}

export interface DocxRunStyle {
  sizePt?: number;
  color?: string;
  eastAsia?: string;
}

export function docxRunXml(text: string, style: DocxRunStyle = {}): string {
  const properties: string[] = [];
  if (style.eastAsia) properties.push('<w:rFonts w:eastAsia="' + style.eastAsia + '"/>');
  if (style.color) properties.push('<w:color w:val="' + style.color + '"/>');
  if (style.sizePt !== undefined) properties.push('<w:sz w:val="' + Math.round(style.sizePt * 2) + '"/>');
  return (
    "<w:r>" + (properties.length ? "<w:rPr>" + properties.join("") + "</w:rPr>" : "") + "<w:t>" + text + "</w:t></w:r>"
  );
}

export function docxParagraphXml(...runs: string[]): string {
  return "<w:p>" + runs.join("") + "</w:p>";
}

export interface DocxPartsOptions {
  coreXml?: string;
}

export function docxParts(bodyXml: string, options: DocxPartsOptions = {}): Record<string, string> {
  const coreOverride = options.coreXml
    ? '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    : "";
  const parts: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="' +
      CONTENT_TYPES_NS +
      '">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      coreOverride +
      "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="' +
      RELATIONSHIPS_NS +
      '">' +
      '<Relationship Id="rId1" Type="' +
      OFFICE_REL_NS +
      '/officeDocument" Target="word/document.xml"/>' +
      "</Relationships>",
    "word/document.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="' +
      WORD_NS +
      '"><w:body>' +
      bodyXml +
      "<w:sectPr/></w:body></w:document>",
  };
  if (options.coreXml) parts["docProps/core.xml"] = options.coreXml;
  return parts;
}

export async function docxBytes(bodyXml: string, options: DocxPartsOptions = {}): Promise<Uint8Array> {
  return zipBytes(docxParts(bodyXml, options));
}

export async function docxFile(
  bodyXml: string,
  fileName = "sample.docx",
  options: DocxPartsOptions = {},
): Promise<File> {
  return fileFromBytes(fileName, await docxBytes(bodyXml, options), DOCX_MIME);
}

export function styledDocxBody(): string {
  return docxParagraphXml(
    docxRunXml("红色小字", { sizePt: 12, color: "FF0000" }),
    docxRunXml("蓝色小字", { sizePt: 12, color: "0000FF" }),
    docxRunXml("红色大字", { sizePt: 16, color: "FF0000" }),
    docxRunXml("默认样式"),
  );
}

export function manySizesDocxBody(): string {
  return docxParagraphXml(
    docxRunXml("一", { sizePt: 10, color: "111111" }),
    docxRunXml("二", { sizePt: 11, color: "222222" }),
    docxRunXml("三", { sizePt: 12, color: "333333" }),
    docxRunXml("四", { sizePt: 13, color: "444444" }),
    docxRunXml("五", { sizePt: 14, color: "555555" }),
    docxRunXml("六", { sizePt: 15, color: "666666" }),
  );
}

export function fontFamilyDocxBody(): string {
  return docxParagraphXml(docxRunXml("中文测试", { eastAsia: "SimSun" }));
}

export function pptxRunXml(text: string, style: { sizePt?: number; color?: string } = {}): string {
  const properties: string[] = [];
  if (style.sizePt !== undefined) properties.push('sz="' + Math.round(style.sizePt * 100) + '"');
  const fill = style.color ? '<a:solidFill><a:srgbClr val="' + style.color + '"/></a:solidFill>' : "";
  return (
    "<a:r>" +
    "<a:rPr" +
    (properties.length ? " " + properties.join(" ") : "") +
    ">" +
    fill +
    "</a:rPr>" +
    "<a:t>" +
    text +
    "</a:t></a:r>"
  );
}

export function pptxSlideXml(paragraphRuns: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:p="' +
    PRESENTATION_NS +
    '" xmlns:a="' +
    DRAWING_NS +
    '">' +
    "<p:cSld><p:spTree>" +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="TextBox"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
    "<p:spPr/><p:txBody><a:bodyPr/><a:p>" +
    paragraphRuns +
    "</a:p></p:txBody></p:sp>" +
    "</p:spTree></p:cSld></p:sld>"
  );
}

export function styledPptxRuns(): string {
  return [
    pptxRunXml("红色小字", { sizePt: 12, color: "FF0000" }),
    pptxRunXml("绿色小字", { sizePt: 12, color: "00FF00" }),
    pptxRunXml("红色大字", { sizePt: 16, color: "FF0000" }),
    "<a:r><a:rPr/><a:t>默认样式</a:t></a:r>",
  ].join("");
}

export function pptxParts(paragraphRuns: string): Record<string, string> {
  return {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="' +
      CONTENT_TYPES_NS +
      '">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
      "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="' +
      RELATIONSHIPS_NS +
      '">' +
      '<Relationship Id="rId1" Type="' +
      OFFICE_REL_NS +
      '/officeDocument" Target="ppt/presentation.xml"/>' +
      "</Relationships>",
    "ppt/presentation.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:presentation xmlns:p="' +
      PRESENTATION_NS +
      '" xmlns:a="' +
      DRAWING_NS +
      '" xmlns:r="' +
      OFFICE_REL_NS +
      '">' +
      '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>' +
      '<p:sldSz cx="12192000" cy="6858000"/>' +
      "</p:presentation>",
    "ppt/_rels/presentation.xml.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="' +
      RELATIONSHIPS_NS +
      '">' +
      '<Relationship Id="rId1" Type="' +
      OFFICE_REL_NS +
      '/slide" Target="slides/slide1.xml"/>' +
      "</Relationships>",
    "ppt/slides/slide1.xml": pptxSlideXml(paragraphRuns),
  };
}

export async function pptxBytes(paragraphRuns: string): Promise<Uint8Array> {
  return zipBytes(pptxParts(paragraphRuns));
}

export async function pdfBytes(pageCount = 1): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < pageCount; index += 1) {
    const page = pdf.addPage([595, 842]);
    page.drawText("Page " + (index + 1), { x: 50, y: 780, size: 12, font });
  }
  return pdf.save();
}

export async function pdfFile(fileName = "sample.pdf", pageCount = 1): Promise<File> {
  return fileFromBytes(fileName, await pdfBytes(pageCount), PDF_MIME);
}

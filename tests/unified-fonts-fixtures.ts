import { elements } from "@/lib/office-lint/xml";
import {
  W_NS,
  escapeXml as escapeDocxXml,
  footerXml,
  headerXml,
  packDocx,
  sectPrXml,
} from "./docx-acceptance-fixtures";
import { buildDeck, themeXml } from "./pptx-acceptance-fixtures";
import { buildWorkbook, inlineCell, worksheetXml } from "./xlsx-acceptance-fixtures";

/** 本片专用测试夹具：统一字体契约 AC-01～AC-06 的最小 docx/xlsx/pptx 包。 */

export const LATIN_CUSTOM_FONT = "Calibri";
export const CJK_CUSTOM_FONT = "思源黑体";
export const CUSTOM_FONTS = { latin: LATIN_CUSTOM_FONT, cjk: CJK_CUSTOM_FONT };

export const CHINESE_SAMPLE_TEXT = "中文测试";
export const JAPANESE_SAMPLE_TEXT = "日本語テスト";
export const ENGLISH_SAMPLE_TEXT = "English text";

export interface RunFontAttributes {
  ascii?: string;
  hAnsi?: string;
  eastAsia?: string;
  cs?: string;
}

/** Word run with explicit rFonts attributes; omitted attributes stay absent. */
export function fontRun(text: string, fonts: RunFontAttributes = {}): string {
  const attributes: string[] = [];
  if (fonts.ascii !== undefined) attributes.push(`w:ascii="${escapeDocxXml(fonts.ascii)}"`);
  if (fonts.hAnsi !== undefined) attributes.push(`w:hAnsi="${escapeDocxXml(fonts.hAnsi)}"`);
  if (fonts.eastAsia !== undefined) attributes.push(`w:eastAsia="${escapeDocxXml(fonts.eastAsia)}"`);
  if (fonts.cs !== undefined) attributes.push(`w:cs="${escapeDocxXml(fonts.cs)}"`);
  const properties = attributes.length > 0 ? `<w:rPr><w:rFonts ${attributes.join(" ")}/></w:rPr>` : "";
  return `<w:r>${properties}<w:t xml:space="preserve">${escapeDocxXml(text)}</w:t></w:r>`;
}

export function runsParagraph(...runs: string[]): string {
  return `<w:p>${runs.join("")}</w:p>`;
}

export function styledParagraph(styleId: string, ...runs: string[]): string {
  return `<w:p><w:pPr><w:pStyle w:val="${escapeDocxXml(styleId)}"/></w:pPr>${runs.join("")}</w:p>`;
}

export async function packedFontDocx(...paragraphs: string[]): Promise<Uint8Array> {
  return packDocx({ bodyXml: paragraphs.join("") + "<w:sectPr/>" });
}

export interface FontDocxOptions {
  paragraphs: string[];
  headerParagraphs?: string[];
  footerParagraphs?: string[];
  stylesXml?: string;
}

/** Word package with optional header/footer/style parts so inheritance and out-of-scope fonts can be checked. */
export async function packedFontDocxWith(options: FontDocxOptions): Promise<Uint8Array> {
  const headerFooters = [];
  const refs: { headerId?: string; footerId?: string } = {};
  if (options.headerParagraphs) {
    refs.headerId = "rIdHeaderFonts";
    headerFooters.push({
      kind: "header" as const,
      id: "rIdHeaderFonts",
      part: "word/header1.xml",
      xml: headerXml(options.headerParagraphs.join("")),
    });
  }
  if (options.footerParagraphs) {
    refs.footerId = "rIdFooterFonts";
    headerFooters.push({
      kind: "footer" as const,
      id: "rIdFooterFonts",
      part: "word/footer1.xml",
      xml: footerXml(options.footerParagraphs.join("")),
    });
  }
  const stylesXml = options.stylesXml;
  return packDocx({
    bodyXml: options.paragraphs.join("") + sectPrXml(refs),
    headerFooters,
    ...(stylesXml
      ? {
          extraParts: { "word/styles.xml": stylesXml },
          extraRelationships: [
            {
              id: "rIdFontStyles",
              type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
              target: "styles.xml",
            },
          ],
          extraOverrides: [
            {
              part: "word/styles.xml",
              type: "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
            },
          ],
        }
      : {}),
  });
}

export interface StyleFontSpec {
  ascii?: string;
  hAnsi?: string;
  eastAsia?: string;
}

/** Minimal styles part whose paragraph style carries explicit rFonts to prove inherited fonts are out of scope. */
export function stylesDocument(styleId: string, fonts: StyleFontSpec): string {
  const attributes: string[] = [];
  if (fonts.ascii !== undefined) attributes.push(`w:ascii="${escapeDocxXml(fonts.ascii)}"`);
  if (fonts.hAnsi !== undefined) attributes.push(`w:hAnsi="${escapeDocxXml(fonts.hAnsi)}"`);
  if (fonts.eastAsia !== undefined) attributes.push(`w:eastAsia="${escapeDocxXml(fonts.eastAsia)}"`);
  const rFonts = attributes.length > 0 ? `<w:rFonts ${attributes.join(" ")}/>` : "";
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:styles xmlns:w="${W_NS}">` +
    `<w:style w:type="paragraph" w:styleId="${escapeDocxXml(styleId)}">` +
    `<w:name w:val="${escapeDocxXml(styleId)}"/>` +
    `<w:rPr>${rFonts}</w:rPr>` +
    "</w:style></w:styles>"
  );
}

const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

export function stylesWithFonts(fontNames: string[]): string {
  const fonts = fontNames.map((name) => `<font><sz val="11"/><name val="${escapeDocxXml(name)}"/></font>`).join("");
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<styleSheet xmlns="${SPREADSHEET_NS}">` +
    `<fonts count="${fontNames.length}">${fonts}</fonts>` +
    '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs>' +
    "</styleSheet>"
  );
}

/** Style sheet whose main <fonts> and <dxfs><dxf><font> carry independent font names. */
export function stylesWithFontsAndDxfs(fontNames: string[], dxfFontNames: string[]): string {
  const dxfs = dxfFontNames
    .map((name) => `<dxf><font><sz val="11"/><name val="${escapeDocxXml(name)}"/></font></dxf>`)
    .join("");
  return stylesWithFonts(fontNames).replace(
    /<\/styleSheet>$/,
    `<dxfs count="${dxfFontNames.length}">${dxfs}</dxfs></styleSheet>`,
  );
}

export async function xlsxWithFonts(text: string, fontNames: string[]): Promise<Uint8Array> {
  const sheet = worksheetXml(`<sheetData><row r="1">${inlineCell("A1", text)}</row></sheetData>`);
  return buildWorkbook({ sheets: [{ name: "Sheet1", xml: sheet }], stylesXml: stylesWithFonts(fontNames) });
}

export async function xlsxWithFontsAndDxfs(
  text: string,
  fontNames: string[],
  dxfFontNames: string[],
): Promise<Uint8Array> {
  const sheet = worksheetXml(`<sheetData><row r="1">${inlineCell("A1", text)}</row></sheetData>`);
  return buildWorkbook({
    sheets: [{ name: "Sheet1", xml: sheet }],
    stylesXml: stylesWithFontsAndDxfs(fontNames, dxfFontNames),
  });
}

/** Workbook with extra package parts (for example a theme part whose fonts must not be checked). */
export async function xlsxWithFontsAndParts(
  text: string,
  fontNames: string[],
  extraParts: Record<string, string>,
): Promise<Uint8Array> {
  const sheet = worksheetXml(`<sheetData><row r="1">${inlineCell("A1", text)}</row></sheetData>`);
  return buildWorkbook({
    sheets: [{ name: "Sheet1", xml: sheet }],
    stylesXml: stylesWithFonts(fontNames),
    extraParts,
  });
}

/** Excel theme part naming unrelated fonts; xlsx-font-family must only read xl/styles.xml. */
export function excelThemeWithFonts(majorLatin: string, majorEa: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">' +
    "<a:themeElements>" +
    `<a:fontScheme name="Office">` +
    `<a:majorFont><a:latin typeface="${escapeDocxXml(majorLatin)}"/><a:ea typeface="${escapeDocxXml(majorEa)}"/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeDocxXml(majorLatin)}"/><a:ea typeface="${escapeDocxXml(majorEa)}"/><a:cs typeface=""/></a:minorFont>` +
    "</a:fontScheme>" +
    "</a:themeElements></a:theme>"
  );
}

export interface TypefaceSet {
  latin?: string;
  ea?: string;
}

/** PowerPoint text shape with optional a:latin / a:ea typefaces inside a:rPr. */
export function styledSlideShape(id: number, text: string, typefaces: TypefaceSet = {}): string {
  const fonts = [
    typefaces.latin !== undefined ? `<a:latin typeface="${escapeDocxXml(typefaces.latin)}"/>` : "",
    typefaces.ea !== undefined ? `<a:ea typeface="${escapeDocxXml(typefaces.ea)}"/>` : "",
  ].join("");
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN">${fonts}</a:rPr>` +
    `<a:t>${escapeDocxXml(text)}</a:t></a:r></a:p></p:txBody></p:sp>`
  );
}

export interface ThemeScriptFont {
  script: string;
  typeface: string;
}

export interface ThemeFontSpec {
  majorLatin: string;
  majorEa: string;
  minorLatin: string;
  minorEa: string;
  majorCs?: string;
  minorCs?: string;
  majorScripts?: ThemeScriptFont[];
  minorScripts?: ThemeScriptFont[];
}

function themeScripts(entries: ThemeScriptFont[] | undefined): string {
  return (entries ?? [])
    .map((entry) => `<a:font script="${escapeDocxXml(entry.script)}" typeface="${escapeDocxXml(entry.typeface)}"/>`)
    .join("");
}

export function themeFontScheme(spec: ThemeFontSpec): string {
  return (
    '<a:fontScheme name="Office">' +
    `<a:majorFont><a:latin typeface="${escapeDocxXml(spec.majorLatin)}"/><a:ea typeface="${escapeDocxXml(spec.majorEa)}"/><a:cs typeface="${escapeDocxXml(spec.majorCs ?? "")}"/>${themeScripts(spec.majorScripts)}</a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeDocxXml(spec.minorLatin)}"/><a:ea typeface="${escapeDocxXml(spec.minorEa)}"/><a:cs typeface="${escapeDocxXml(spec.minorCs ?? "")}"/>${themeScripts(spec.minorScripts)}</a:minorFont>` +
    "</a:fontScheme>"
  );
}

export async function pptxDeck(shapes: string[], themeFonts?: ThemeFontSpec): Promise<Uint8Array> {
  if (!themeFonts) return buildDeck({ slides: [{ shapes: shapes.join("") }] });
  const theme = themeXml().replace(/<a:fontScheme[\s\S]*?<\/a:fontScheme>/, () => themeFontScheme(themeFonts));
  return buildDeck({
    slides: [{ shapes: shapes.join("") }],
    extraParts: { "ppt/theme/theme1.xml": theme },
  });
}

/** Typeface attributes of a slide or theme document, grouped by element name. */
export function typefacesOf(xmlDocument: Document): {
  latin: string[];
  ea: string[];
  cs: string[];
  scripts: string[];
} {
  return {
    latin: elements(xmlDocument, "latin").map((element) => element.getAttribute("typeface") ?? ""),
    ea: elements(xmlDocument, "ea").map((element) => element.getAttribute("typeface") ?? ""),
    cs: elements(xmlDocument, "cs").map((element) => element.getAttribute("typeface") ?? ""),
    scripts: elements(xmlDocument, "font")
      .filter((element) => element.hasAttribute("script"))
      .map((element) => element.getAttribute("typeface") ?? ""),
  };
}

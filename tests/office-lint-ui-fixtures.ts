import { packDocx, type HeaderFooterPart } from "./docx-acceptance-fixtures";

export interface ColorRunStyle {
  /** Explicit w:color @w:val. */
  color?: string;
  /** Theme reference on w:color (with or without w:val). */
  themeColor?: string;
  highlight?: string;
  /** Run shading fill (w:shd @w:fill). */
  shd?: string;
  rStyle?: string;
}

/** Build a Word run with optional color, highlight, shading or character style. */
export function colorRun(text: string, style: ColorRunStyle = {}): string {
  const properties: string[] = [];
  if (style.rStyle) properties.push(`<w:rStyle w:val="${style.rStyle}"/>`);
  if (style.color !== undefined || style.themeColor) {
    const attributes: string[] = [];
    if (style.color !== undefined) attributes.push(`w:val="${style.color}"`);
    if (style.themeColor) attributes.push(`w:themeColor="${style.themeColor}"`);
    properties.push(`<w:color ${attributes.join(" ")}/>`);
  }
  if (style.highlight) properties.push(`<w:highlight w:val="${style.highlight}"/>`);
  if (style.shd) properties.push(`<w:shd w:val="clear" w:fill="${style.shd}"/>`);
  const rPr = properties.length > 0 ? `<w:rPr>${properties.join("")}</w:rPr>` : "";
  const textXml = text.length > 0 ? `<w:t>${text}</w:t>` : "";
  return `<w:r>${rPr}${textXml}</w:r>`;
}

export function colorPara(...runs: string[]): string {
  return `<w:p>${runs.join("")}</w:p>`;
}

/** One paragraph per explicit color, each with visible text. */
export function colorParagraphs(colors: string[]): string {
  return colors.map((color) => colorPara(colorRun("示例文字", { color }))).join("");
}

/** Minimal styles part with docDefaults and paragraph/character style colors (all inherited, never explicit on a run). */
export const STYLES_WITH_INHERITED_COLOR =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  "<w:docDefaults><w:rPrDefault><w:rPr>" +
  '<w:color w:val="FF0000"/>' +
  "</w:rPr></w:rPrDefault></w:docDefaults>" +
  '<w:style w:type="paragraph" w:styleId="RedPara">' +
  '<w:name w:val="Red Para"/>' +
  '<w:rPr><w:color w:val="00FF00"/></w:rPr>' +
  "</w:style>" +
  '<w:style w:type="character" w:styleId="RedChar">' +
  '<w:name w:val="Red Char"/>' +
  '<w:rPr><w:color w:val="0000FF"/></w:rPr>' +
  "</w:style>" +
  "</w:styles>";

export interface ColorDocxOptions {
  bodyXml: string;
  headerFooters?: HeaderFooterPart[];
  stylesXml?: string;
}

/** Pack a minimal docx with optional header/footer parts and a styles part. */
export async function packColorDocx(options: ColorDocxOptions): Promise<Uint8Array> {
  return packDocx({
    bodyXml: options.bodyXml,
    headerFooters: options.headerFooters,
    extraParts: options.stylesXml ? { "word/styles.xml": options.stylesXml } : undefined,
    extraOverrides: options.stylesXml
      ? [
          {
            part: "word/styles.xml",
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
          },
        ]
      : undefined,
    extraRelationships: options.stylesXml
      ? [
          {
            id: "rIdStyles",
            type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            target: "styles.xml",
          },
        ]
      : undefined,
  });
}

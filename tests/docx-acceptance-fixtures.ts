import type { OfficePackage } from "@/lib/office-lint/package";
import { writeZip } from "@/lib/office-lint/zip";

/** WordprocessingML main namespace (same value as src/lib/office-lint/docx.ts). */
export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const REL_HEADER = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header";
const REL_FOOTER = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer";
const CT_HEADER = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
const CT_FOOTER = "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";

export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function textRun(text: string): string {
  return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

export function para(text: string): string {
  return `<w:p>${textRun(text)}</w:p>`;
}

export const EMPTY_PARA = "<w:p/>";

/** Paragraph whose first child run starts with a page break, followed by text. */
export function pageBreakStartPara(text: string): string {
  return `<w:p><w:r><w:br w:type="page"/></w:r>${textRun(text)}</w:p>`;
}

export function pageBreakBeforePara(text: string): string {
  return `<w:p><w:pPr><w:pageBreakBefore/></w:pPr>${textRun(text)}</w:p>`;
}

export function headerXml(innerXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${innerXml}</w:hdr>`;
}

export function footerXml(innerXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${innerXml}</w:ftr>`;
}

export interface HeaderFooterPart {
  kind: "header" | "footer";
  /** Relationship Id used by the header/footer reference. */
  id: string;
  /** Part name such as "word/header1.xml". */
  part: string;
  xml: string;
}

export interface ExtraRelationship {
  id: string;
  type: string;
  target: string;
}

export interface ContentTypeOverride {
  /** Part name without the leading slash, for example "word/styles.xml". */
  part: string;
  type: string;
}

export interface PackDocxOptions {
  /** Inner XML of <w:body>, including the final <w:sectPr>. */
  bodyXml: string;
  headerFooters?: HeaderFooterPart[];
  /** Non header/footer relationships of word/_rels/document.xml.rels (styles, theme, ...). */
  extraRelationships?: ExtraRelationship[];
  /** Additional parts, keyed by part name such as "word/styles.xml". */
  extraParts?: Record<string, string>;
  /** Additional [Content_Types].xml Override entries. */
  extraOverrides?: ContentTypeOverride[];
  /** Leave out word/_rels/document.xml.rels entirely. */
  omitDocumentRelationships?: boolean;
}

/** Builds a minimal but valid OOXML word package with the given body and header/footer parts. */
export async function packDocx(options: PackDocxOptions): Promise<Uint8Array> {
  const headerFooters = options.headerFooters ?? [];
  const extraOverrides = options.extraOverrides ?? [];
  const overrides = [
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    ...headerFooters.map(
      (entry) =>
        `<Override PartName="/${entry.part}" ContentType="${entry.kind === "header" ? CT_HEADER : CT_FOOTER}"/>`,
    ),
    ...extraOverrides.map((entry) => `<Override PartName="/${entry.part}" ContentType="${entry.type}"/>`),
  ];
  const relationships = [
    ...(options.extraRelationships ?? []).map(
      (entry) => `<Relationship Id="${entry.id}" Type="${entry.type}" Target="${entry.target}"/>`,
    ),
    ...headerFooters.map((entry) => {
      const target = entry.part.replace(/^word\//, "");
      return `<Relationship Id="${entry.id}" Type="${entry.kind === "header" ? REL_HEADER : REL_FOOTER}" Target="${target}"/>`;
    }),
  ];
  const bodyXml = options.bodyXml;
  const parts: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      overrides.join("") +
      "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      "</Relationships>",
    "word/document.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${bodyXml}</w:body></w:document>`,
  };
  if (!options.omitDocumentRelationships) {
    parts["word/_rels/document.xml.rels"] =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      relationships.join("") +
      "</Relationships>";
  }
  for (const entry of headerFooters) parts[entry.part] = entry.xml;
  for (const [name, value] of Object.entries(options.extraParts ?? {})) parts[name] = value;

  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

/** Body paragraphs with visible text; count is chosen above the 40-paragraph page-number threshold. */
export function longBodyXml(count: number, prefixXml = ""): string {
  return prefixXml + Array.from({ length: count }, (_, index) => para(`第 ${index + 1} 段正文`)).join("");
}

export interface SectionHeaderFooterRef {
  /** "default", "first" or "even". */
  type: "default" | "first" | "even";
  id: string;
}

export interface SectionRefs {
  /** Shorthand for a single default header reference. */
  headerId?: string;
  /** Shorthand for a single default footer reference. */
  footerId?: string;
  /** Additional header references, emitted after headerId in the given order. */
  headerRefs?: SectionHeaderFooterRef[];
  /** Additional footer references, emitted after footerId in the given order. */
  footerRefs?: SectionHeaderFooterRef[];
  /** Additional <w:sectPr> children inserted after pgMar (for example pgNumType). */
  extra?: string;
}

export function sectPrXml(refs: SectionRefs = {}): string {
  const headers: SectionHeaderFooterRef[] = [
    ...(refs.headerId ? [{ type: "default", id: refs.headerId } as const] : []),
    ...(refs.headerRefs ?? []),
  ];
  const footers: SectionHeaderFooterRef[] = [
    ...(refs.footerId ? [{ type: "default", id: refs.footerId } as const] : []),
    ...(refs.footerRefs ?? []),
  ];
  const header = headers.map((entry) => `<w:headerReference w:type="${entry.type}" r:id="${entry.id}"/>`).join("");
  const footer = footers.map((entry) => `<w:footerReference w:type="${entry.type}" r:id="${entry.id}"/>`).join("");
  return (
    "<w:sectPr>" +
    header +
    footer +
    '<w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
    (refs.extra ?? "") +
    "</w:sectPr>"
  );
}

/** A paragraph carrying a PAGE field, as used inside headers and footers. */
export function pageFieldPara(): string {
  return '<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>';
}

/** Revision-history wrapper that keeps a previous <w:sectPr> inside a current section. */
export function sectPrChangeXml(previousSectPrXml: string): string {
  return (
    '<w:sectPrChange w:id="1" w:author="旧作者" w:date="2020-01-01T00:00:00Z">' +
    previousSectPrXml +
    "</w:sectPrChange>"
  );
}

/** Paragraph-level section break carrying its own <w:sectPr>. */
export function sectionBreakPara(refs: SectionRefs = {}): string {
  return `<w:p><w:pPr>${sectPrXml(refs)}</w:pPr></w:p>`;
}

/** Simple table with fixed column widths and text cells. */
export function tableXml(rows: string[][]): string {
  const columns = Math.max(...rows.map((row) => row.length));
  const width = Math.floor(9000 / columns);
  const grid = Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join("");
  const body = rows
    .map(
      (row) =>
        "<w:tr>" +
        row.map((cell) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/></w:tcPr>${para(cell)}</w:tc>`).join("") +
        "</w:tr>",
    )
    .join("");
  return `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="9000"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`;
}

export function footerPartsOf(pkg: OfficePackage): string[] {
  return pkg
    .parts("word/")
    .filter((name) => /^word\/footer\d*\.xml$/.test(name))
    .sort();
}

export function headerPartsOf(pkg: OfficePackage): string[] {
  return pkg
    .parts("word/")
    .filter((name) => /^word\/header\d*\.xml$/.test(name))
    .sort();
}

/** r:id of a header/footer reference element, independent of the serialized prefix. */
export function relationshipId(element: Element | null): string | null {
  if (!element) return null;
  const namespaced = element.getAttributeNS(R_NS, "id");
  if (namespaced !== null) return namespaced;
  return element.hasAttribute("r:id") ? element.getAttribute("r:id") : null;
}

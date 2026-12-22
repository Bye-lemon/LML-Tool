import { elements, firstChild, firstElement, parseXml } from "@/lib/office-lint/xml";
import { writeZip } from "@/lib/office-lint/zip";

export const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
export const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
export const NS_ATTRS = `xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"`;
export const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
export const EMU_PER_INCH = 914400;

const REL_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

export const REL_TYPE = {
  officeDocument: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  slide: REL_BASE + "slide",
  slideLayout: REL_BASE + "slideLayout",
  slideMaster: REL_BASE + "slideMaster",
  theme: REL_BASE + "theme",
  notesSlide: REL_BASE + "notesSlide",
  comments: REL_BASE + "comments",
  commentAuthors: REL_BASE + "commentAuthors",
  image: REL_BASE + "image",
} as const;

export const CONTENT_TYPE = {
  presentation: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  slide: "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
  slideLayout: "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
  slideMaster: "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  notesSlide: "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
  comments: "application/vnd.openxmlformats-officedocument.presentationml.comments+xml",
  commentAuthors: "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml",
} as const;

export async function packPptx(parts: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(
    Object.entries(parts).map(([name, value]) => ({
      name,
      data: typeof value === "string" ? encoder.encode(value) : value,
    })),
  );
}

export interface RelationshipSpec {
  id: string;
  type: string;
  target: string;
}

export function relationshipsXml(entries: RelationshipSpec[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${RELS_NS}">` +
    entries.map((entry) => `<Relationship Id="${entry.id}" Type="${entry.type}" Target="${entry.target}"/>`).join("") +
    "</Relationships>"
  );
}

export function srgbClr(hex: string, transforms = ""): string {
  return `<a:srgbClr val="${hex}">${transforms}</a:srgbClr>`;
}

export function schemeClr(name: string, transforms = ""): string {
  return `<a:schemeClr val="${name}">${transforms}</a:schemeClr>`;
}

export function solidFill(colorElement: string): string {
  return `<a:solidFill>${colorElement}</a:solidFill>`;
}

export function solidBackground(colorElement: string): string {
  return `<p:bgPr>${solidFill(colorElement)}<a:effectLst/></p:bgPr>`;
}

export function imageBackground(embed: string): string {
  return "<p:bgPr>" + imageFill(embed) + "<a:effectLst/></p:bgPr>";
}

export function gradientFill(): string {
  return (
    "<a:gradFill><a:gsLst>" +
    '<a:gs pos="0"><a:srgbClr val="000000"/></a:gs>' +
    '<a:gs pos="100000"><a:srgbClr val="FFFFFF"/></a:gs>' +
    '</a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>'
  );
}

export function gradientBackground(): string {
  return "<p:bgPr>" + gradientFill() + "<a:effectLst/></p:bgPr>";
}

export function imageFill(embed: string): string {
  return `<a:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`;
}

export function noFillBackground(): string {
  return "<p:bgPr><a:noFill/><a:effectLst/></p:bgPr>";
}

export interface ThemePalette {
  dk1?: string;
  lt1?: string;
  dk2?: string;
  lt2?: string;
  accent1?: string;
  accent2?: string;
  accent3?: string;
  accent4?: string;
  accent5?: string;
  accent6?: string;
  hlink?: string;
  folHlink?: string;
}

const DEFAULT_PALETTE: Required<ThemePalette> = {
  dk1: "000000",
  lt1: "FFFFFF",
  dk2: "1F4E79",
  lt2: "EEECE1",
  accent1: "4472C4",
  accent2: "ED7D31",
  accent3: "A5A5A5",
  accent4: "FFC000",
  accent5: "5B9BD5",
  accent6: "70AD47",
  hlink: "0563C1",
  folHlink: "954F72",
};

export function themeXml(palette: ThemePalette = {}): string {
  const p = { ...DEFAULT_PALETTE, ...palette };
  const srgbEntry = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="${A_NS}" name="Office Theme">` +
    '<a:themeElements><a:clrScheme name="Office">' +
    `<a:dk1><a:sysClr val="windowText" lastClr="${p.dk1}"/></a:dk1>` +
    `<a:lt1><a:sysClr val="windowBrightText" lastClr="${p.lt1}"/></a:lt1>` +
    srgbEntry("dk2", p.dk2) +
    srgbEntry("lt2", p.lt2) +
    srgbEntry("accent1", p.accent1) +
    srgbEntry("accent2", p.accent2) +
    srgbEntry("accent3", p.accent3) +
    srgbEntry("accent4", p.accent4) +
    srgbEntry("accent5", p.accent5) +
    srgbEntry("accent6", p.accent6) +
    srgbEntry("hlink", p.hlink) +
    srgbEntry("folHlink", p.folHlink) +
    "</a:clrScheme>" +
    '<a:fontScheme name="Office">' +
    '<a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>' +
    "</a:fontScheme>" +
    '<a:fmtScheme name="Office">' +
    '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
    '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
    '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
    '<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
    '<a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
    "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle>" +
    "<a:effectStyle><a:effectLst/></a:effectStyle>" +
    "<a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
    '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
    '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
    "</a:fmtScheme></a:themeElements></a:theme>"
  );
}

export interface ShapeTransform {
  x: number;
  y: number;
  cx: number;
  cy: number;
}

export function transformXml(transform: ShapeTransform): string {
  return `<a:xfrm><a:off x="${transform.x}" y="${transform.y}"/><a:ext cx="${transform.cx}" cy="${transform.cy}"/></a:xfrm>`;
}

export interface TextShapeOptions {
  id: number;
  name: string;
  text?: string;
  placeholder?: string;
  fill?: string;
  transform?: ShapeTransform;
  textFill?: string;
  fontSize?: number;
  /** Raw `p:style` XML placed between spPr and txBody. */
  style?: string;
}

export function fillReferenceStyle(colorElement: string, index = 1): string {
  return `<p:style><a:fillRef idx="${index}">${colorElement}</a:fillRef></p:style>`;
}

export function textShape(options: TextShapeOptions): string {
  const { id, name, text = "", placeholder = "", fill = "", transform, textFill, fontSize, style = "" } = options;
  const transformPart = transform ? transformXml(transform) : "";
  const runProperties = `<a:rPr lang="zh-CN"${fontSize ? ` sz="${fontSize}"` : ""}>${textFill ?? ""}</a:rPr>`;
  const paragraph = text ? `<a:p><a:r>${runProperties}<a:t>${text}</a:t></a:r></a:p>` : "<a:p/>";
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${transformPart}${fill}</p:spPr>` +
    style +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</p:txBody></p:sp>`
  );
}

export function slideNumberShape(options: { id: number; transform?: ShapeTransform; name?: string }): string {
  return textShape({
    id: options.id,
    name: options.name ?? "Slide Number Placeholder",
    placeholder: '<p:ph type="sldNum" idx="12"/>',
    transform: options.transform,
  });
}

export interface DeckSlideSpec {
  shapes: string;
  background?: string;
  layout?: number;
  /** Extra slide relationships; builder uses rId1 (layout) and rId2 (notes), so start at rId10. */
  rels?: RelationshipSpec[];
  notes?: string;
}

export interface DeckLayoutSpec {
  name?: string;
  background?: string;
}

export interface DeckSpec {
  slides: DeckSlideSpec[];
  layouts?: DeckLayoutSpec[];
  master?: { background?: string };
  theme?: ThemePalette;
  extraParts?: Record<string, string | Uint8Array>;
  contentTypes?: Array<{ part: string; contentType: string }>;
  /** Extra presentation relationships; builder uses rId1..N+2, so start at rId50. */
  presentationRels?: RelationshipSpec[];
}

function slideXml(slide: DeckSlideSpec): string {
  const background = slide.background ? `<p:bg>${slide.background}</p:bg>` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS_ATTRS}><p:cSld>${background}<p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    slide.shapes +
    "</p:spTree></p:cSld></p:sld>"
  );
}

function layoutXml(index: number, layout: DeckLayoutSpec): string {
  const background = layout.background ? `<p:bg>${layout.background}</p:bg>` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldLayout ${NS_ATTRS} type="blank" preserve="1">` +
    `<p:cSld name="${layout.name ?? "Layout " + index}">${background}<p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
  );
}

function masterXml(background: string | undefined, layoutCount: number): string {
  const bg = background ? `<p:bg>${background}</p:bg>` : "";
  const layoutIds = Array.from(
    { length: layoutCount },
    (_, index) => `<p:sldLayoutId id="${2147483649 + index}" r:id="rId${index + 1}"/>`,
  ).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldMaster ${NS_ATTRS}><p:cSld>${bg}<p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    `</p:spTree></p:cSld><p:sldLayoutIdLst>${layoutIds}</p:sldLayoutIdLst>` +
    "<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"
  );
}

function notesSlideXml(text: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:notes ${NS_ATTRS}><p:cSld><p:spTree>` +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    textShape({ id: 2, name: "Notes", placeholder: '<p:ph type="body" idx="1"/>', text }) +
    "</p:spTree></p:cSld></p:notes>"
  );
}

export async function buildDeck(spec: DeckSpec): Promise<Uint8Array> {
  const layouts = spec.layouts ?? [{ name: "Blank" }];
  const parts: Record<string, string | Uint8Array> = {};
  const overrides: Array<{ part: string; contentType: string }> = [
    { part: "/ppt/presentation.xml", contentType: CONTENT_TYPE.presentation },
  ];
  const slideCount = spec.slides.length;

  spec.slides.forEach((slide, index) => {
    const slidePath = `ppt/slides/slide${index + 1}.xml`;
    parts[slidePath] = slideXml(slide);
    overrides.push({ part: "/" + slidePath, contentType: CONTENT_TYPE.slide });
    const rels: RelationshipSpec[] = [
      {
        id: "rId1",
        type: REL_TYPE.slideLayout,
        target: `../slideLayouts/slideLayout${slide.layout ?? 1}.xml`,
      },
    ];
    if (slide.notes) {
      const notesPath = `ppt/notesSlides/notesSlide${index + 1}.xml`;
      parts[notesPath] = notesSlideXml(slide.notes);
      parts[`ppt/notesSlides/_rels/notesSlide${index + 1}.xml.rels`] = relationshipsXml([
        { id: "rId1", type: REL_TYPE.slide, target: `../slides/slide${index + 1}.xml` },
      ]);
      overrides.push({ part: "/" + notesPath, contentType: CONTENT_TYPE.notesSlide });
      rels.push({
        id: "rId2",
        type: REL_TYPE.notesSlide,
        target: `../notesSlides/notesSlide${index + 1}.xml`,
      });
    }
    rels.push(...(slide.rels ?? []));
    parts[`ppt/slides/_rels/slide${index + 1}.xml.rels`] = relationshipsXml(rels);
  });

  layouts.forEach((layout, index) => {
    const layoutPath = `ppt/slideLayouts/slideLayout${index + 1}.xml`;
    parts[layoutPath] = layoutXml(index + 1, layout);
    overrides.push({ part: "/" + layoutPath, contentType: CONTENT_TYPE.slideLayout });
    parts[`ppt/slideLayouts/_rels/slideLayout${index + 1}.xml.rels`] = relationshipsXml([
      { id: "rId1", type: REL_TYPE.slideMaster, target: "../slideMasters/slideMaster1.xml" },
    ]);
  });

  parts["ppt/slideMasters/slideMaster1.xml"] = masterXml(spec.master?.background, layouts.length);
  overrides.push({ part: "/ppt/slideMasters/slideMaster1.xml", contentType: CONTENT_TYPE.slideMaster });
  parts["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = relationshipsXml(
    layouts.map((_, index) => ({
      id: `rId${index + 1}`,
      type: REL_TYPE.slideLayout,
      target: `../slideLayouts/slideLayout${index + 1}.xml`,
    })),
  );

  parts["ppt/theme/theme1.xml"] = themeXml(spec.theme);
  overrides.push({ part: "/ppt/theme/theme1.xml", contentType: CONTENT_TYPE.theme });

  const masterRid = `rId${slideCount + 1}`;
  const themeRid = `rId${slideCount + 2}`;
  parts["ppt/presentation.xml"] =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation ${NS_ATTRS}>` +
    `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${masterRid}"/></p:sldMasterIdLst>` +
    `<p:sldIdLst>${spec.slides
      .map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`)
      .join("")}</p:sldIdLst>` +
    '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
  parts["ppt/_rels/presentation.xml.rels"] = relationshipsXml([
    ...spec.slides.map((_, index) => ({
      id: `rId${index + 1}`,
      type: REL_TYPE.slide,
      target: `slides/slide${index + 1}.xml`,
    })),
    { id: masterRid, type: REL_TYPE.slideMaster, target: "slideMasters/slideMaster1.xml" },
    { id: themeRid, type: REL_TYPE.theme, target: "theme/theme1.xml" },
    ...(spec.presentationRels ?? []),
  ]);

  parts["_rels/.rels"] = relationshipsXml([
    { id: "rId1", type: REL_TYPE.officeDocument, target: "ppt/presentation.xml" },
  ]);

  const allOverrides = [...overrides, ...(spec.contentTypes ?? [])];
  parts["[Content_Types].xml"] =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    allOverrides.map((entry) => `<Override PartName="${entry.part}" ContentType="${entry.contentType}"/>`).join("") +
    "</Types>";

  Object.assign(parts, spec.extraParts ?? {});
  return packPptx(parts);
}

export interface SlideNumberPlaceholderState {
  name: string;
  hasTransform: boolean;
  transform: ShapeTransform | null;
}

/** sldNum placeholders on one slide with their explicit xfrm (null when absent). */
export function slideNumberPlaceholders(xmlText: string): SlideNumberPlaceholderState[] {
  const doc = parseXml(xmlText);
  const result: SlideNumberPlaceholderState[] = [];
  for (const shape of elements(doc, "sp")) {
    const placeholder = firstElement(shape, "ph");
    if (placeholder?.getAttribute("type") !== "sldNum") continue;
    const name = firstElement(shape, "cNvPr")?.getAttribute("name") ?? "";
    const properties = firstChild(shape, "spPr");
    const transform = properties ? firstChild(properties, "xfrm") : null;
    if (!transform) {
      result.push({ name, hasTransform: false, transform: null });
      continue;
    }
    const offset = firstChild(transform, "off");
    const extent = firstChild(transform, "ext");
    result.push({
      name,
      hasTransform: true,
      transform: {
        x: Number(offset?.getAttribute("x") ?? Number.NaN),
        y: Number(offset?.getAttribute("y") ?? Number.NaN),
        cx: Number(extent?.getAttribute("cx") ?? Number.NaN),
        cy: Number(extent?.getAttribute("cy") ?? Number.NaN),
      },
    });
  }
  return result;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function toHex(rgb: [number, number, number]): string {
  return rgb
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** WCAG 2.x relative luminance of a 6-digit sRGB hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** DrawingML tint 50%: mix the sRGB color halfway toward white. */
export function mixWithWhite(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex([r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount]);
}

/** Contrast ratios written in a finding message, either as "1.85:1" or after "对比度". */
export function extractContrastRatios(message: string): number[] {
  const values: number[] = [];
  for (const match of message.matchAll(/(\d+(?:\.\d+)?)\s*[:：]\s*1\b/g)) values.push(Number(match[1]));
  for (const match of message.matchAll(/对比度[^0-9]{0,8}(\d+(?:\.\d+)?)/g)) values.push(Number(match[1]));
  return values;
}

import type { OfficeDocument } from "./types";
import { OfficePackage } from "./package";
import { NS, children, elements, firstChild, firstElement, resolvePartPath, textOf } from "./xml";
import { parseThemeColors, type Rgb } from "./color";

export interface PptxSlide {
  index: number;
  path: string;
  layoutPath: string | null;
  notesPath: string | null;
}

export interface PptxLayout {
  path: string;
  name: string;
  masterPath: string | null;
  usedBySlides: number;
}

export interface PptxTextRun {
  slideIndex: number;
  shapeName: string;
  text: string;
  textElement: Element;
  runProperties: Element | null;
}

/** A picture on a slide together with its media part and intrinsic pixel size. */
export interface PptxPicture {
  slideIndex: number;
  shapeName: string;
  /** Media part path inside the package, for example ppt/media/image1.png. */
  part: string;
  element: Element;
  offset: Element | null;
  extent: Element;
  /** Displayed size in EMU. */
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

export class PptxDocument implements OfficeDocument {
  readonly kind = "pptx" as const;
  readonly package: OfficePackage;
  presentation!: Document;
  slides: PptxSlide[] = [];
  layouts: PptxLayout[] = [];
  slideWidth = 12192000;
  slideHeight = 6858000;

  private readonly slideDocs = new Map<string, Document>();
  private readonly relationshipCache = new Map<string, Map<string, string>>();
  private readonly imageSizeCache = new Map<string, ImageSize | null>();
  private themeCache: Rgb[] | null = null;

  constructor(officePackage: OfficePackage) {
    this.package = officePackage;
  }

  static async open(bytes: Uint8Array): Promise<PptxDocument> {
    const doc = new PptxDocument(await OfficePackage.open(bytes));
    await doc.load();
    return doc;
  }

  private async load(): Promise<void> {
    this.presentation = await this.package.xml("ppt/presentation.xml");
    const size = firstElement(this.presentation, "sldSz");
    if (size) {
      this.slideWidth = Number(size.getAttribute("cx") ?? this.slideWidth);
      this.slideHeight = Number(size.getAttribute("cy") ?? this.slideHeight);
    }
    const relationships = await this.package.relationships("ppt/presentation.xml");
    const targets = new Map<string, string>();
    if (relationships) {
      for (const relationship of elements(relationships, "Relationship")) {
        const id = relationship.getAttribute("Id");
        const target = relationship.getAttribute("Target");
        if (id && target) targets.set(id, resolvePartPath("ppt/presentation.xml", target));
      }
    }
    const idList = firstElement(this.presentation, "sldIdLst");
    const slideIds = idList ? children(idList, "sldId") : [];
    this.slides = slideIds.map((element, index) => {
      const relationshipId = element.getAttribute("r:id") ?? "";
      return {
        index,
        path: targets.get(relationshipId) ?? "ppt/slides/slide" + (index + 1) + ".xml",
        layoutPath: null,
        notesPath: null,
      };
    });
    for (const slide of this.slides) {
      const rels = await this.package.relationships(slide.path);
      if (!rels) continue;
      for (const relationship of elements(rels, "Relationship")) {
        const type = relationship.getAttribute("Type") ?? "";
        const target = relationship.getAttribute("Target");
        if (!target) continue;
        const part = resolvePartPath(slide.path, target);
        if (type.endsWith("/slideLayout")) slide.layoutPath = part;
        if (type.endsWith("/notesSlide")) slide.notesPath = part;
      }
    }

    const usedLayouts = new Map<string, number>();
    for (const slide of this.slides) {
      if (slide.layoutPath) usedLayouts.set(slide.layoutPath, (usedLayouts.get(slide.layoutPath) ?? 0) + 1);
    }
    const layoutParts = this.package.parts("ppt/slideLayouts/").filter((part) => part.endsWith(".xml"));
    this.layouts = [];
    for (const part of layoutParts) {
      const xml = await this.package.optionalXml(part);
      if (!xml) continue;
      const rels = await this.package.relationships(part);
      let masterPath: string | null = null;
      if (rels) {
        for (const relationship of elements(rels, "Relationship")) {
          const type = relationship.getAttribute("Type") ?? "";
          const target = relationship.getAttribute("Target");
          if (target && type.endsWith("/slideMaster")) masterPath = resolvePartPath(part, target);
        }
      }
      this.layouts.push({
        path: part,
        name: firstElement(xml, "cSld")?.getAttribute("name") ?? part.split("/").pop() ?? part,
        masterPath,
        usedBySlides: usedLayouts.get(part) ?? 0,
      });
    }
  }

  async slideXml(slide: PptxSlide): Promise<Document> {
    const cached = this.slideDocs.get(slide.path);
    if (cached) return cached;
    const doc = await this.package.xml(slide.path);
    this.slideDocs.set(slide.path, doc);
    return doc;
  }

  /** Relationship id to resolved part path for one package part. */
  async relationshipTargets(part: string): Promise<Map<string, string>> {
    const cached = this.relationshipCache.get(part);
    if (cached) return cached;
    const targets = new Map<string, string>();
    const relationships = await this.package.relationships(part);
    if (relationships) {
      for (const relationship of elements(relationships, "Relationship")) {
        const id = relationship.getAttribute("Id");
        const target = relationship.getAttribute("Target");
        if (id && target) targets.set(id, resolvePartPath(part, target));
      }
    }
    this.relationshipCache.set(part, targets);
    return targets;
  }

  /** Pictures on a slide whose media part has a readable PNG, JPEG or GIF header. */
  async pictures(slide: PptxSlide): Promise<PptxPicture[]> {
    const xml = await this.slideXml(slide);
    const targets = await this.relationshipTargets(slide.path);
    const pictures: PptxPicture[] = [];
    for (const element of elements(xml, "pic")) {
      const blip = firstElement(element, "blip");
      const embed = blip?.getAttributeNS(NS.relationships, "embed") ?? blip?.getAttribute("r:embed");
      if (!embed) continue;
      const part = targets.get(embed);
      if (!part) continue;
      const size = await this.imageSize(part);
      if (!size) continue;
      const transform = firstElement(element, "xfrm");
      const extent = transform ? firstChild(transform, "ext") : null;
      const offset = transform ? firstChild(transform, "off") : null;
      if (!extent) continue;
      const width = Number(extent.getAttribute("cx") ?? 0);
      const height = Number(extent.getAttribute("cy") ?? 0);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
      pictures.push({
        slideIndex: slide.index,
        shapeName: firstElement(element, "cNvPr")?.getAttribute("name") ?? "图片",
        part,
        element,
        offset,
        extent,
        width,
        height,
        pixelWidth: size.width,
        pixelHeight: size.height,
      });
    }
    return pictures;
  }

  private async imageSize(part: string): Promise<ImageSize | null> {
    if (this.imageSizeCache.has(part)) return this.imageSizeCache.get(part) ?? null;
    let size: ImageSize | null = null;
    if (this.package.has(part)) {
      try {
        size = imageSizeFromHeader(await this.package.zip.read(part));
      } catch {
        size = null;
      }
    }
    this.imageSizeCache.set(part, size);
    return size;
  }

  async notesXml(slide: PptxSlide): Promise<Document | null> {
    return slide.notesPath ? this.package.optionalXml(slide.notesPath) : null;
  }

  async themeColors(): Promise<Rgb[]> {
    if (this.themeCache) return this.themeCache;
    const themePart = this.package.parts("ppt/theme/").find((part) => part.endsWith(".xml"));
    this.themeCache = themePart ? parseThemeColors(await this.package.xml(themePart)) : [];
    return this.themeCache;
  }

  async textRuns(slide: PptxSlide): Promise<PptxTextRun[]> {
    const doc = await this.slideXml(slide);
    const runs: PptxTextRun[] = [];
    for (const run of [...elements(doc, "r"), ...elements(doc, "fld")]) {
      const textElement = firstChild(run, "t");
      if (!textElement) continue;
      runs.push({
        slideIndex: slide.index,
        shapeName: shapeNameFor(run),
        text: textElement.textContent ?? "",
        textElement,
        runProperties: firstChild(run, "rPr"),
      });
    }
    return runs;
  }

  /** Notes body text, ignoring slide-number, date, footer and header placeholders. */
  async notesText(slide: PptxSlide): Promise<string> {
    const doc = await this.notesXml(slide);
    if (!doc) return "";
    const parts: string[] = [];
    for (const shape of elements(doc, "sp")) {
      if (isNonBodyNotesPlaceholder(shape)) continue;
      for (const paragraph of elements(shape, "p")) parts.push(textOf(paragraph));
    }
    return parts.join("\n").trim();
  }

  async hasNotesText(slide: PptxSlide): Promise<boolean> {
    return (await this.notesText(slide)).length > 0;
  }

  async save(): Promise<Uint8Array> {
    return this.package.save();
  }
}

function shapeNameFor(node: Node): string {
  let current: Node | null = node;
  while (current && current.nodeType === 1) {
    const element = current as Element;
    if (["sp", "pic", "graphicFrame", "grpSp", "cxnSp"].includes(element.localName)) {
      const properties =
        firstChild(element, "nvSpPr") ??
        firstChild(element, "nvPicPr") ??
        firstChild(element, "nvGraphicFramePr") ??
        firstChild(element, "nvGrpSpPr");
      const id = properties ? firstChild(properties, "cNvPr") : null;
      return id?.getAttribute("name") ?? element.localName;
    }
    current = current.parentNode;
  }
  return "shape";
}

function isNonBodyNotesPlaceholder(shape: Element): boolean {
  const placeholder = firstElement(shape, "ph");
  const type = placeholder?.getAttribute("type");
  return type === "sldNum" || type === "dt" || type === "ftr" || type === "hdr";
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

/** Intrinsic pixel size from a PNG, JPEG or GIF header; vector media and unknown formats return null. */
export function imageSizeFromHeader(bytes: Uint8Array): ImageSize | null {
  const isPng =
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  if (isPng) {
    const hasIhdr = bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
    if (!hasIhdr) return null;
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (bytes.length >= 10) {
    const signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (signature === "GIF87a" || signature === "GIF89a") {
      const width = bytes[6] | (bytes[7] << 8);
      const height = bytes[8] | (bytes[9] << 8);
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSizeFromHeader(bytes);
  return null;
}

function jpegSizeFromHeader(bytes: Uint8Array): ImageSize | null {
  let offset = 2;
  while (offset + 9 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (marker === 0xda) return null;
    const length = readUint16BE(bytes, offset + 2);
    if (length < 2) return null;
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      const height = readUint16BE(bytes, offset + 5);
      const width = readUint16BE(bytes, offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + length;
  }
  return null;
}

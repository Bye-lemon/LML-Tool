import { PptxDocument, type PptxLayout, type PptxPicture, type PptxSlide } from "../pptx";
import { children, elements, firstChild, firstElement, relationshipsPath, resolvePartPath, textOf } from "../xml";
import {
  contrastRatio,
  isBlueHue,
  isNeutralColor,
  resolveColorNode,
  resolveDrawingColorAlpha,
  toHex,
  type DrawingColor,
  type Rgb,
} from "../color";
import {
  addCjkLatinSpacing,
  hasCjkLatinGap,
  hasFullwidthAlnum,
  isCompliantFont,
  isSymbolFont,
  toHalfwidthAlnum,
} from "../text";
import { normalizeUnifiedFonts, type UnifiedFonts } from "../unified-fonts";
import type { RuleDefinition, RuleFinding } from "../types";
import { clearMetadata, compactList, hasConfidentialMark, metadataFindings, transformTextElements } from "./common";
import { findSensitiveInfo, maskSensitiveValue, summarizeSensitiveMatches, type SensitiveMatch } from "../sensitive";

const EMU_PER_PIXEL = 9525;
const NEAR_ALIGNMENT_LIMIT = EMU_PER_PIXEL * 5;
const ANIMATION_NODES = [
  "anim",
  "animEffect",
  "animMotion",
  "animRot",
  "animScale",
  "animBg",
  "set",
  "cmd",
  "audio",
  "video",
];

interface ShapeBox {
  kind: string;
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

function shapeBoxes(slideDoc: Document): ShapeBox[] {
  const tree = firstElement(slideDoc, "spTree");
  if (!tree) return [];
  const boxes: ShapeBox[] = [];
  for (const element of Array.from(tree.children)) {
    if (!["sp", "pic", "graphicFrame", "cxnSp", "grpSp"].includes(element.localName)) continue;
    const transform = firstElement(element, "xfrm");
    const offset = transform ? firstChild(transform, "off") : null;
    const extent = transform ? firstChild(transform, "ext") : null;
    if (!offset || !extent) continue;
    const left = Number(offset.getAttribute("x") ?? 0);
    const top = Number(offset.getAttribute("y") ?? 0);
    const width = Number(extent.getAttribute("cx") ?? 0);
    const height = Number(extent.getAttribute("cy") ?? 0);
    if (![left, top, width, height].every(Number.isFinite)) continue;
    const name = firstElement(element, "cNvPr")?.getAttribute("name") ?? element.localName;
    boxes.push({ kind: element.localName, name, left, top, width, height });
  }
  return boxes;
}

async function removeNotes(doc: PptxDocument, slide: PptxSlide): Promise<boolean> {
  if (!slide.notesPath) return false;
  const rels = await doc.package.relationships(slide.path);
  if (rels) {
    for (const relationship of elements(rels, "Relationship")) {
      const type = relationship.getAttribute("Type") ?? "";
      if (type.endsWith("/notesSlide")) {
        relationship.parentNode?.removeChild(relationship);
        break;
      }
    }
    doc.package.setXml(relationshipsPath(slide.path), rels);
  }
  doc.package.remove(slide.notesPath);
  doc.package.remove(relationshipsPath(slide.notesPath));
  await doc.package.removeContentTypeOverride(slide.notesPath);
  slide.notesPath = null;
  return true;
}

async function removeLayout(doc: PptxDocument, layout: PptxLayout): Promise<void> {
  if (layout.masterPath) {
    const master = await doc.package.optionalXml(layout.masterPath);
    const masterRels = await doc.package.relationships(layout.masterPath);
    if (master && masterRels) {
      let relationshipId: string | null = null;
      for (const relationship of elements(masterRels, "Relationship")) {
        const target = relationship.getAttribute("Target");
        if (!target) continue;
        const resolved = resolvePartPath(layout.masterPath, target);
        if (resolved === layout.path) {
          relationshipId = relationship.getAttribute("Id");
          relationship.parentNode?.removeChild(relationship);
        }
      }
      if (relationshipId) {
        const idList = firstElement(master, "sldLayoutIdLst");
        if (idList) {
          for (const entry of children(idList, "sldLayoutId")) {
            if (entry.getAttribute("r:id") === relationshipId) entry.parentNode?.removeChild(entry);
          }
        }
        doc.package.setXml(layout.masterPath, master);
        doc.package.setXml(relationshipsPath(layout.masterPath), masterRels);
      }
    }
  }
  doc.package.remove(layout.path);
  doc.package.remove(relationshipsPath(layout.path));
  await doc.package.removeContentTypeOverride(layout.path);
}

const TITLE_PLACEHOLDER_TYPES = new Set(["title", "ctrTitle"]);
const NON_BODY_PLACEHOLDER_TYPES = new Set(["sldNum", "dt", "ftr", "hdr"]);
const PICTURE_TOTAL_LIMIT = 8 * 1024 * 1024;
const PICTURE_SINGLE_LIMIT = 2 * 1024 * 1024;
const LONG_TEXT_LIMIT = 200;
const BYTES_PER_MEGABYTE = 1024 * 1024;
const EMU_PER_INCH = 914400;
const PICTURE_RATIO_TOLERANCE = 0.03;
const MIN_PICTURE_DPI = 96;
const MAX_PICTURE_DPI = 600;
const OVERLAP_RATIO_LIMIT = 0.25;
const BACKGROUND_SHAPE_RATIO = 0.85;
const OVERLAP_LIMIT_PER_SLIDE = 3;
const MIN_TEXT_CONTRAST = 3;
const SLIDE_NUMBER_POSITION_TOLERANCE = Math.round(0.05 * EMU_PER_INCH);

interface SlidePlaceholder {
  shape: Element;
  name: string;
  type: string;
  text: string;
}

function slidePlaceholders(slideDoc: Document): SlidePlaceholder[] {
  const placeholders: SlidePlaceholder[] = [];
  for (const shape of elements(slideDoc, "sp")) {
    const placeholder = firstElement(shape, "ph");
    if (!placeholder) continue;
    const textBody = firstChild(shape, "txBody");
    placeholders.push({
      shape,
      name: firstElement(shape, "cNvPr")?.getAttribute("name") ?? "占位符",
      type: placeholder.getAttribute("type") ?? "",
      text: textBody ? textOf(textBody).trim() : "",
    });
  }
  return placeholders;
}

interface ThemeFontNode {
  variant: string;
  kind: string;
  element: Element;
  typeface: string;
}

/** Latin/ea font declarations of a theme's majorFont and minorFont. */
function themeFontNodes(themeXml: Document): ThemeFontNode[] {
  const scheme = firstElement(themeXml, "fontScheme");
  if (!scheme) return [];
  const nodes: ThemeFontNode[] = [];
  for (const variant of ["majorFont", "minorFont"]) {
    for (const font of children(scheme, variant)) {
      for (const kind of ["latin", "ea"]) {
        for (const element of children(font, kind)) {
          nodes.push({ variant, kind, element, typeface: element.getAttribute("typeface") ?? "" });
        }
      }
    }
  }
  return nodes;
}

function themeParts(doc: PptxDocument): string[] {
  return doc.package.parts("ppt/theme/").filter((part) => part.endsWith(".xml"));
}

function themeFontTarget(node: ThemeFontNode, fonts: UnifiedFonts): string {
  return node.kind === "ea" ? fonts.cjk : fonts.latin;
}

function needsThemeFontFix(node: ThemeFontNode, fonts: UnifiedFonts): boolean {
  const typeface = node.typeface.trim();
  if (typeface.startsWith("+") || isSymbolFont(typeface)) return false;
  return !isCompliantFont(typeface, themeFontTarget(node, fonts));
}

function formatMegabytes(bytes: number): string {
  return (bytes / BYTES_PER_MEGABYTE).toFixed(1) + " MB";
}

function formatPoints(value: number): string {
  return (Number.isInteger(value) ? String(value) : value.toFixed(1)) + "pt";
}

function formatCentimeters(emu: number): string {
  return ((emu / EMU_PER_INCH) * 2.54).toFixed(2);
}

const DETAIL_MAX_LINES = 8;
const DETAIL_MAX_CHARS = 600;
const DETAIL_SNIPPET_LIMIT = 80;

/**
 * Multiline finding detail with concrete values: at most 8 lines / 600 characters.
 * Rows beyond either limit collapse into a final "等 N 项" line.
 */
function detailOf(rows: string[], total = rows.length): string | undefined {
  if (rows.length === 0 || total <= 0) return undefined;
  const shown: string[] = [];
  let used = 0;
  for (const row of rows) {
    if (shown.length >= DETAIL_MAX_LINES) break;
    const next = used + (shown.length > 0 ? 1 : 0) + row.length;
    if (next > DETAIL_MAX_CHARS) break;
    shown.push(row);
    used = next;
  }
  if (total > shown.length) {
    // Reserve the last line for the truncation marker so detail never exceeds 8 lines.
    const reserve = ("等 " + total + " 项").length + 1;
    while (shown.length >= DETAIL_MAX_LINES) {
      used -= (shown.pop() as string).length + (shown.length > 0 ? 1 : 0);
    }
    while (shown.length > 0 && used + reserve > DETAIL_MAX_CHARS) {
      used -= (shown.pop() as string).length + (shown.length > 0 ? 1 : 0);
    }
    shown.push("等 " + (total - shown.length) + " 项");
  }
  return shown.length === 0 ? undefined : shown.join("\n");
}

/** One-line snippet of slide text; sensitive candidates are masked before display. */
function safeText(value: string, limit = DETAIL_SNIPPET_LIMIT): string {
  let text = value.replace(/\s+/g, " ").trim();
  if (text.length > limit) text = text.slice(0, limit) + "…";
  for (const match of findSensitiveInfo(text)) {
    text = text.split(match.value).join(maskSensitiveValue(match.kind, match.value));
  }
  return text;
}

/** Explicit rPr / defRPr / endParaRPr font sizes of one text body, in points. */
function explicitFontSizes(root: Element): number[] {
  const sizes: number[] = [];
  for (const element of [...elements(root, "rPr"), ...elements(root, "defRPr"), ...elements(root, "endParaRPr")]) {
    const value = Number(element.getAttribute("sz"));
    if (Number.isFinite(value) && value > 0) sizes.push(value / 100);
  }
  return sizes;
}

interface SlideFontSizes {
  title: number;
  body: number;
}

/** Largest explicit title and body font sizes on one slide; 0 means the size is inherited. */
function slideFontSizes(slideDoc: Document): SlideFontSizes {
  let title = 0;
  let body = 0;
  for (const shape of elements(slideDoc, "sp")) {
    const textBody = firstChild(shape, "txBody");
    if (!textBody || textOf(textBody).trim().length === 0) continue;
    const placeholderType = firstElement(shape, "ph")?.getAttribute("type") ?? "";
    if (NON_BODY_PLACEHOLDER_TYPES.has(placeholderType)) continue;
    const sizes = explicitFontSizes(textBody);
    if (sizes.length === 0) continue;
    const largest = Math.max(...sizes);
    if (TITLE_PLACEHOLDER_TYPES.has(placeholderType)) title = Math.max(title, largest);
    else body = Math.max(body, largest);
  }
  for (const table of elements(slideDoc, "tbl")) {
    if (textOf(table).trim().length === 0) continue;
    const sizes = explicitFontSizes(table);
    if (sizes.length === 0) continue;
    body = Math.max(body, Math.max(...sizes));
  }
  return { title, body };
}

/** Explicit title/body font sizes per shape, for the finding detail. */
function slideFontDetails(slideDoc: Document): string[] {
  const rows: string[] = [];
  for (const shape of elements(slideDoc, "sp")) {
    const textBody = firstChild(shape, "txBody");
    if (!textBody || textOf(textBody).trim().length === 0) continue;
    const placeholderType = firstElement(shape, "ph")?.getAttribute("type") ?? "";
    if (NON_BODY_PLACEHOLDER_TYPES.has(placeholderType)) continue;
    const sizes = explicitFontSizes(textBody);
    if (sizes.length === 0) continue;
    const name = firstElement(shape, "cNvPr")?.getAttribute("name") ?? "文本框";
    const role = TITLE_PLACEHOLDER_TYPES.has(placeholderType) ? "标题" : "正文";
    rows.push(role + "「" + name + "」" + formatPoints(Math.max(...sizes)));
  }
  for (const table of elements(slideDoc, "tbl")) {
    if (textOf(table).trim().length === 0) continue;
    const sizes = explicitFontSizes(table);
    if (sizes.length === 0) continue;
    rows.push("表格正文 " + formatPoints(Math.max(...sizes)));
  }
  return rows;
}

function pictureAspectDeviation(picture: PptxPicture): number {
  const intrinsic = picture.pixelWidth / picture.pixelHeight;
  const displayed = picture.width / picture.height;
  return Math.abs(displayed - intrinsic) / intrinsic;
}

/** Effective resolution: the lower of the horizontal and vertical pixel density. */
function pictureDpi(picture: PptxPicture): number {
  const horizontal = picture.pixelWidth / (picture.width / EMU_PER_INCH);
  const vertical = picture.pixelHeight / (picture.height / EMU_PER_INCH);
  return Math.min(horizontal, vertical);
}

/** One-line photo facts behind an image DPI finding. */
function pictureDpiDetail(picture: PptxPicture, dpi: number): string {
  return (
    "像素 " +
    picture.pixelWidth +
    "×" +
    picture.pixelHeight +
    "px，显示 " +
    formatCentimeters(picture.width) +
    "×" +
    formatCentimeters(picture.height) +
    " cm，有效 " +
    dpi +
    " DPI"
  );
}

/** Stretch a picture back to its intrinsic ratio, keeping the shape centered. */
function alignPictureAspect(picture: PptxPicture): boolean {
  if (pictureAspectDeviation(picture) <= PICTURE_RATIO_TOLERANCE) return false;
  const intrinsic = picture.pixelWidth / picture.pixelHeight;
  const displayed = picture.width / picture.height;
  if (displayed > intrinsic) {
    const width = Math.round(picture.height * intrinsic);
    picture.extent.setAttribute("cx", String(width));
    if (picture.offset) {
      const left = Number(picture.offset.getAttribute("x") ?? 0);
      if (Number.isFinite(left)) {
        picture.offset.setAttribute("x", String(Math.round(left + (picture.width - width) / 2)));
      }
    }
  } else {
    const height = Math.round(picture.width / intrinsic);
    picture.extent.setAttribute("cy", String(height));
    if (picture.offset) {
      const top = Number(picture.offset.getAttribute("y") ?? 0);
      if (Number.isFinite(top)) {
        picture.offset.setAttribute("y", String(Math.round(top + (picture.height - height) / 2)));
      }
    }
  }
  return true;
}

export const PPTX_RULES: RuleDefinition<PptxDocument>[] = [
  {
    id: "pptx-transitions",
    label: "切换效果",
    description: "幻灯片不能设置任何切换效果。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const transition = firstElement(xml, "transition");
        if (transition) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页设置了切换效果。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const transition = firstElement(xml, "transition");
        if (!transition) continue;
        transition.parentNode?.removeChild(transition);
        doc.package.setXml(slide.path, xml);
        changed += 1;
      }
      return changed ? [{ message: "移除 " + changed + " 页的切换效果" }] : [];
    },
  },
  {
    id: "pptx-animations",
    label: "动画效果",
    description: "幻灯片不能使用元素动画。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const timing = firstElement(xml, "timing");
        if (!timing) continue;
        const animated = ANIMATION_NODES.some((name) => elements(timing, name).length > 0);
        if (animated) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页存在动画效果。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const timing = firstElement(xml, "timing");
        if (!timing) continue;
        const animated = ANIMATION_NODES.some((name) => elements(timing, name).length > 0);
        if (!animated) continue;
        timing.parentNode?.removeChild(timing);
        doc.package.setXml(slide.path, xml);
        changed += 1;
      }
      return changed ? [{ message: "移除 " + changed + " 页的动画效果" }] : [];
    },
  },
  {
    id: "pptx-notes",
    label: "备注内容",
    description: "幻灯片备注栏不能留有内容。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        if (!(await doc.hasNotesText(slide))) continue;
        findings.push({
          severity: "warning",
          slide: slide.index + 1,
          message: "第 " + (slide.index + 1) + " 页备注栏有内容。",
        });
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        if (await removeNotes(doc, slide)) changed += 1;
      }
      return changed ? [{ message: "清空 " + changed + " 页的备注内容" }] : [];
    },
  },
  {
    id: "pptx-unused-layout",
    label: "未使用版式",
    description: "删除母版中没有被任何幻灯片引用的版式。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const unused = doc.layouts.filter((layout) => layout.usedBySlides === 0);
      if (unused.length === 0) return [];
      return [
        {
          severity: "warning",
          message: "母版中有 " + unused.length + " 个版式未被使用：" + compactList(unused.map((layout) => layout.name)),
        },
      ];
    },
    async fix(doc) {
      const unused = doc.layouts.filter((layout) => layout.usedBySlides === 0);
      for (const layout of unused) await removeLayout(doc, layout);
      doc.layouts = doc.layouts.filter((layout) => layout.usedBySlides > 0);
      return unused.length ? [{ message: "删除 " + unused.length + " 个未使用版式" }] : [];
    },
  },
  {
    id: "pptx-alignment",
    label: "元素对齐与越界",
    description: "检查形状边缘相差 1 至 5 像素的近似对齐，以及超出页面范围的元素。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const boxes = shapeBoxes(xml);
        const outside = boxes.filter(
          (box) =>
            box.left < 0 ||
            box.top < 0 ||
            box.left + box.width > doc.slideWidth ||
            box.top + box.height > doc.slideHeight,
        );
        if (outside.length > 0) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " +
              (slide.index + 1) +
              " 页有 " +
              outside.length +
              " 个元素超出页面范围：" +
              compactList(
                outside.map((box) => box.name),
                4,
              ),
          });
        }
        const near: string[] = [];
        for (let left = 0; left < boxes.length; left++) {
          for (let right = left + 1; right < boxes.length; right++) {
            const first = boxes[left];
            const second = boxes[right];
            const edges: Array<[number, number, string]> = [
              [first.left, second.left, "左边缘"],
              [first.left + first.width, second.left + second.width, "右边缘"],
              [first.top, second.top, "上边缘"],
              [first.top + first.height, second.top + second.height, "下边缘"],
              [first.left + first.width / 2, second.left + second.width / 2, "水平中心"],
              [first.top + first.height / 2, second.top + second.height / 2, "垂直中心"],
            ];
            for (const [one, two, label] of edges) {
              const delta = Math.abs(one - two);
              if (delta > 0 && delta <= NEAR_ALIGNMENT_LIMIT) {
                near.push(
                  first.name +
                    " 与 " +
                    second.name +
                    " 的" +
                    label +
                    "相差 " +
                    (delta / EMU_PER_PIXEL).toFixed(1) +
                    "px",
                );
                break;
              }
            }
            if (near.length >= 4) break;
          }
          if (near.length >= 4) break;
        }
        if (near.length > 0) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页存在近似对齐：" + compactList(near, 3),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-font-family",
    label: "字体规范",
    description: "按统一字体设置检查幻灯片中的西文字体与 CJK 字体槽位。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      const latinBad = new Set<string>();
      const cjkBad = new Set<string>();
      const collect = (xml: Document, kind: "latin" | "ea", bucket: Set<string>, target: string) => {
        for (const element of elements(xml, kind)) {
          const typeface = (element.getAttribute("typeface") ?? "").trim();
          if (!typeface || typeface.startsWith("+") || isSymbolFont(typeface)) continue;
          if (!isCompliantFont(typeface, target)) bucket.add(typeface);
        }
      };
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        collect(xml, "latin", latinBad, fonts.latin);
        collect(xml, "ea", cjkBad, fonts.cjk);
      }
      if (latinBad.size === 0 && cjkBad.size === 0) return [];
      const details: string[] = [];
      if (latinBad.size > 0) {
        details.push("西文字体 " + compactList(Array.from(latinBad)) + "（应为 " + fonts.latin + "）");
      }
      if (cjkBad.size > 0) {
        details.push("CJK 字体 " + compactList(Array.from(cjkBad)) + "（应为 " + fonts.cjk + "）");
      }
      return [
        {
          severity: "warning",
          message: "字体不符合材料规范：" + details.join("；"),
        },
      ];
    },
    async fix(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        let touched = false;
        for (const kind of ["latin", "ea"] as const) {
          const target = kind === "latin" ? fonts.latin : fonts.cjk;
          for (const element of elements(xml, kind)) {
            const typeface = (element.getAttribute("typeface") ?? "").trim();
            if (!typeface || typeface.startsWith("+") || isSymbolFont(typeface)) continue;
            if (isCompliantFont(typeface, target)) continue;
            element.setAttribute("typeface", target);
            changed += 1;
            touched = true;
          }
        }
        if (touched) doc.package.setXml(slide.path, xml);
      }
      return changed
        ? [
            {
              message: "将 " + changed + " 处字体改为 西文字体 " + fonts.latin + "、CJK 字体 " + fonts.cjk,
            },
          ]
        : [];
    },
  },
  {
    id: "pptx-font-size-count",
    label: "字号数量",
    description: "同一页的字号不超过三种，保持标题与正文层级稳定。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const sizes = new Set<number>();
        for (const element of [...elements(xml, "rPr"), ...elements(xml, "defRPr"), ...elements(xml, "endParaRPr")]) {
          const size = Number(element.getAttribute("sz"));
          if (Number.isFinite(size) && size > 0) sizes.add(size / 100);
        }
        if (sizes.size > 3) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " +
              (slide.index + 1) +
              " 页使用了 " +
              sizes.size +
              " 种字号：" +
              Array.from(sizes)
                .sort((left, right) => left - right)
                .map((size) => size + "pt")
                .join("、"),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-color-count",
    label: "颜色数量",
    description: "同一页以蓝色系为主，且不超过三种非中性色。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const theme = await doc.themeColors();
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const colors = new Map<string, string>();
        for (const element of [
          ...elements(xml, "srgbClr"),
          ...elements(xml, "schemeClr"),
          ...elements(xml, "sysClr"),
        ]) {
          const rgb = resolveColorNode(element, theme);
          if (!rgb || isNeutralColor(rgb)) continue;
          colors.set(toHex(rgb), element.localName);
        }
        if (colors.size > 3) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " +
              (slide.index + 1) +
              " 页使用了 " +
              colors.size +
              " 种非中性色：" +
              compactList(Array.from(colors.keys())),
          });
        }
        if (colors.size > 0 && !Array.from(colors.keys()).some((hex) => isBlueHue(hexToRgb(hex)))) {
          findings.push({
            severity: "info",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页没有使用蓝色系主色。",
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-fullwidth-alnum",
    label: "全角字母数字",
    description: "英文和数字使用半角字符，汉字和假名使用全角。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const runs = await doc.textRuns(slide);
        const bad = runs.filter((run) => hasFullwidthAlnum(run.text));
        if (bad.length > 0) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " +
              (slide.index + 1) +
              " 页有 " +
              bad.length +
              " 处全角字母或数字：" +
              compactList(
                bad.map((run) => run.text),
                3,
              ),
            detail: detailOf(
              bad.map((run) => safeText(run.text)),
              bad.length,
            ),
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const count = transformTextElements(xml, toHalfwidthAlnum);
        if (count > 0) {
          doc.package.setXml(slide.path, xml);
          changed += count;
        }
      }
      return changed ? [{ message: "转换 " + changed + " 处全角字母或数字" }] : [];
    },
  },
  {
    id: "pptx-cjk-latin-space",
    label: "中西文间距",
    description: "中日文与英文、数字之间补充半角空格，改善混排阅读。",
    category: "suggestion",
    format: "pptx",
    fixable: true,
    defaultOn: false,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const runs = await doc.textRuns(slide);
        const bad = runs.filter((run) => hasCjkLatinGap(run.text));
        if (bad.length > 0) {
          findings.push({
            severity: "info",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页有 " + bad.length + " 处中西文缺少空格。",
            detail: detailOf(
              bad.map((run) => safeText(run.text)),
              bad.length,
            ),
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const count = transformTextElements(xml, addCjkLatinSpacing);
        if (count > 0) {
          doc.package.setXml(slide.path, xml);
          changed += count;
        }
      }
      return changed ? [{ message: "为 " + changed + " 处中西文混排补充空格" }] : [];
    },
  },
  {
    id: "pptx-line-break",
    label: "避头尾与断行",
    description: "开启东亚换行控制，避免生硬切断词语或标点出现在行首。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const disabled = elements(xml, "pPr").filter(
          (element) => element.getAttribute("eaLnBrk") === "0" || element.getAttribute("hangingPunct") === "0",
        );
        if (disabled.length > 0) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页有 " + disabled.length + " 个段落关闭了东亚换行控制。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        let touched = false;
        for (const element of elements(xml, "pPr")) {
          if (element.getAttribute("eaLnBrk") === "0") {
            element.removeAttribute("eaLnBrk");
            touched = true;
          }
          if (element.getAttribute("hangingPunct") === "0") {
            element.removeAttribute("hangingPunct");
            touched = true;
          }
        }
        if (touched) {
          doc.package.setXml(slide.path, xml);
          changed += 1;
        }
      }
      return changed ? [{ message: "恢复 " + changed + " 页的东亚换行控制" }] : [];
    },
  },
  {
    id: "pptx-text-shrink",
    label: "自动缩小文字",
    description: "文本被自动缩小说明内容超出文本框，应调整版式或精简文字。",
    category: "suggestion",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        for (const element of elements(xml, "normAutofit")) {
          const scale = Number(element.getAttribute("fontScale"));
          if (Number.isFinite(scale) && scale > 0 && scale < 100000) {
            findings.push({
              severity: "info",
              slide: slide.index + 1,
              message: "第 " + (slide.index + 1) + " 页文字被自动缩小到 " + (scale / 1000).toFixed(1) + "%。",
            });
            break;
          }
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-metadata",
    label: "文档属性",
    description: "清除作者、最后修改者、公司与经理等可能泄露来源的属性。",
    category: "content",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      return metadataFindings(doc.package);
    },
    async fix(doc) {
      return clearMetadata(doc.package);
    },
  },
  {
    id: "pptx-confidential-mark",
    label: "机密性标识",
    description: "页面或母版应包含社外秘、内部资料、Confidential 等标识。",
    category: "content",
    format: "pptx",
    fixable: false,
    defaultOn: false,
    async run(doc) {
      const parts = [...doc.slides.map((slide) => slide.path), ...doc.layouts.map((layout) => layout.path)];
      if (await hasConfidentialMark(doc.package, parts)) return [];
      return [{ severity: "info", message: "未在页面或母版中发现机密性标识。" }];
    },
  },
  {
    id: "pptx-empty-placeholder",
    label: "空占位符",
    description: "删除幻灯片上没有内容的占位符，保持版面整洁。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const placeholders = slidePlaceholders(await doc.slideXml(slide)).filter(
          (placeholder) => !NON_BODY_PLACEHOLDER_TYPES.has(placeholder.type) && placeholder.text.length === 0,
        );
        for (const placeholder of placeholders) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            shape: placeholder.name,
            message: "第 " + (slide.index + 1) + " 页的占位符「" + placeholder.name + "」没有内容。",
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let removed = 0;
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        let touched = false;
        for (const placeholder of slidePlaceholders(xml)) {
          if (NON_BODY_PLACEHOLDER_TYPES.has(placeholder.type) || placeholder.text.length > 0) continue;
          placeholder.shape.parentNode?.removeChild(placeholder.shape);
          removed += 1;
          touched = true;
        }
        if (touched) doc.package.setXml(slide.path, xml);
      }
      return removed ? [{ message: "删除 " + removed + " 个空占位符" }] : [];
    },
  },
  {
    id: "pptx-title-missing",
    label: "标题缺失",
    description: "每页幻灯片应有非空的标题占位符，便于阅读与导航。",
    category: "content",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const hasTitle = slidePlaceholders(await doc.slideXml(slide)).some(
          (placeholder) => TITLE_PLACEHOLDER_TYPES.has(placeholder.type) && placeholder.text.length > 0,
        );
        if (!hasTitle) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message: "第 " + (slide.index + 1) + " 页没有非空标题占位符。",
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-slide-number",
    label: "页码",
    description: "三页及以上的材料应通过 slidenum 字段或页码占位符显示页码。",
    category: "content",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      if (doc.slides.length < 3) return [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const hasField = elements(xml, "fld").some((element) => element.getAttribute("type") === "slidenum");
        const hasPlaceholder = elements(xml, "ph").some((element) => element.getAttribute("type") === "sldNum");
        if (hasField || hasPlaceholder) return [];
      }
      return [
        {
          severity: "warning",
          message: "全篇 " + doc.slides.length + " 页均未设置页码（slidenum 字段或 sldNum 占位符）。",
        },
      ];
    },
  },
  {
    id: "pptx-picture-weight",
    label: "图片体积",
    description: "单张图片不超过 2 MB、图片总量不超过 8 MB，避免文件过大。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const oversized: Array<{ part: string; size: number }> = [];
      let total = 0;
      for (const part of doc.package.parts("ppt/media/")) {
        const size = doc.package.zip.metadata(part)?.uncompressedSize ?? 0;
        total += size;
        if (size > PICTURE_SINGLE_LIMIT) oversized.push({ part, size });
      }
      for (const picture of oversized) {
        findings.push({
          severity: "warning",
          part: picture.part,
          message: "图片「" + picture.part + "」体积 " + formatMegabytes(picture.size) + "，超过单张 2 MB 建议。",
        });
      }
      if (total > PICTURE_TOTAL_LIMIT) {
        findings.push({
          severity: "warning",
          message: "图片总体积 " + formatMegabytes(total) + "，超过 8 MB 建议。",
        });
      }
      return findings;
    },
  },
  {
    id: "pptx-theme-font",
    label: "主题字体",
    description: "按统一字体设置检查主题字体方案中的西文字体与 CJK 字体槽位。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      const bad: string[] = [];
      for (const part of themeParts(doc)) {
        for (const node of themeFontNodes(await doc.package.xml(part))) {
          if (!needsThemeFontFix(node, fonts)) continue;
          bad.push(node.variant + " " + node.kind + " " + (node.typeface.trim() || "未设置"));
        }
      }
      if (bad.length === 0) return [];
      return [
        {
          severity: "warning",
          message:
            "主题字体方案中的字体不符合规范：" +
            compactList(bad) +
            "（西文字体应为 " +
            fonts.latin +
            "，CJK 字体应为 " +
            fonts.cjk +
            "）",
        },
      ];
    },
    async fix(doc, context) {
      const fonts = normalizeUnifiedFonts(context?.fonts);
      let changed = 0;
      for (const part of themeParts(doc)) {
        const xml = await doc.package.xml(part);
        let touched = false;
        for (const node of themeFontNodes(xml)) {
          if (!needsThemeFontFix(node, fonts)) continue;
          node.element.setAttribute("typeface", themeFontTarget(node, fonts));
          changed += 1;
          touched = true;
        }
        if (touched) doc.package.setXml(part, xml);
      }
      return changed
        ? [
            {
              message: "将 " + changed + " 处主题字体改为 西文字体 " + fonts.latin + "、CJK 字体 " + fonts.cjk,
            },
          ]
        : [];
    },
  },
  {
    id: "pptx-alt-text",
    label: "图片替代文字",
    description: "图片应填写替代文字（descr），便于无障碍阅读与检索。",
    category: "suggestion",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const missing: string[] = [];
        for (const picture of elements(xml, "pic")) {
          const properties = firstElement(picture, "cNvPr");
          const description = properties?.getAttribute("descr")?.trim() ?? "";
          if (description.length === 0) missing.push(properties?.getAttribute("name") ?? "图片");
        }
        if (missing.length > 0) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " + (slide.index + 1) + " 页有 " + missing.length + " 张图片缺少替代文字：" + compactList(missing, 4),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-long-text",
    label: "长文本",
    description: "单页单个文本框不超过 200 字，建议改为要点或图示。",
    category: "suggestion",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        for (const shape of elements(xml, "sp")) {
          const textBody = firstChild(shape, "txBody");
          if (!textBody) continue;
          const text = textOf(textBody).trim();
          const length = Array.from(text).length;
          if (length <= LONG_TEXT_LIMIT) continue;
          const name = firstElement(shape, "cNvPr")?.getAttribute("name") ?? "文本框";
          findings.push({
            severity: "info",
            slide: slide.index + 1,
            shape: name,
            message:
              "第 " + (slide.index + 1) + " 页文本框「" + name + "」有 " + length + " 字，建议精简为要点或图示。",
            detail: "共 " + length + " 字：" + safeText(text, 80),
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-sensitive-info",
    label: "客户信息",
    description: "启发式检查幻灯片正文中的邮箱、电话与公司名，可能误报；仅提示，不自动删除。",
    category: "content",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const matches: SensitiveMatch[] = [];
        for (const run of await doc.textRuns(slide)) {
          matches.push(...findSensitiveInfo(run.text));
        }
        const summary = summarizeSensitiveMatches(matches);
        if (!summary) continue;
        findings.push({
          severity: "warning",
          slide: slide.index + 1,
          message:
            "第 " + (slide.index + 1) + " 页疑似包含 " + summary + "。启发式检查，可能误报；仅提示，不自动删除。",
        });
      }
      return findings;
    },
  },
  {
    id: "pptx-shape-overlap",
    label: "形状重叠",
    description: "同一页顶层形状的重叠面积不应超过较小形状的 25%，避免内容互相遮挡。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      const pageArea = doc.slideWidth * doc.slideHeight;
      if (!(pageArea > 0)) return findings;
      for (const slide of doc.slides) {
        const boxes = shapeBoxes(await doc.slideXml(slide)).filter(
          (box) =>
            box.kind !== "cxnSp" &&
            box.width > 0 &&
            box.height > 0 &&
            box.width * box.height <= pageArea * BACKGROUND_SHAPE_RATIO,
        );
        const overlaps: Array<{ first: string; second: string; ratio: number }> = [];
        for (let left = 0; left < boxes.length; left++) {
          for (let right = left + 1; right < boxes.length; right++) {
            const first = boxes[left];
            const second = boxes[right];
            const width =
              Math.min(first.left + first.width, second.left + second.width) - Math.max(first.left, second.left);
            if (width <= 0) continue;
            const height =
              Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top);
            if (height <= 0) continue;
            const smaller = Math.min(first.width * first.height, second.width * second.height);
            if (smaller <= 0) continue;
            const ratio = (width * height) / smaller;
            if (ratio <= OVERLAP_RATIO_LIMIT) continue;
            overlaps.push({ first: first.name, second: second.name, ratio });
          }
        }
        overlaps.sort((left, right) => right.ratio - left.ratio);
        for (const overlap of overlaps.slice(0, OVERLAP_LIMIT_PER_SLIDE)) {
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            message:
              "第 " +
              (slide.index + 1) +
              " 页形状「" +
              overlap.first +
              "」与「" +
              overlap.second +
              "」重叠面积占较小形状的 " +
              Math.round(overlap.ratio * 100) +
              "%，建议错开位置或调整层级。",
          });
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-picture-distortion",
    label: "图片拉伸变形",
    description: "图片显示宽高比与原图偏差超过 3% 时按原图比例恢复，避免拉伸变形。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        for (const picture of await doc.pictures(slide)) {
          const deviation = pictureAspectDeviation(picture);
          if (deviation <= PICTURE_RATIO_TOLERANCE) continue;
          findings.push({
            severity: "warning",
            slide: slide.index + 1,
            shape: picture.shapeName,
            message:
              "第 " +
              (slide.index + 1) +
              " 页图片「" +
              picture.shapeName +
              "」显示宽高比与原图偏差 " +
              Math.round(deviation * 100) +
              "%，可能被拉伸变形。",
            detail: detailOf(
              [
                "原图 " +
                  picture.pixelWidth +
                  "×" +
                  picture.pixelHeight +
                  "px（宽高比 " +
                  (picture.pixelWidth / picture.pixelHeight).toFixed(2) +
                  "）",
                "显示 " +
                  formatCentimeters(picture.width) +
                  "×" +
                  formatCentimeters(picture.height) +
                  " cm（宽高比 " +
                  (picture.width / picture.height).toFixed(2) +
                  "）",
              ],
              2,
            ),
          });
        }
      }
      return findings;
    },
    async fix(doc) {
      let changed = 0;
      for (const slide of doc.slides) {
        let touched = false;
        for (const picture of await doc.pictures(slide)) {
          if (!alignPictureAspect(picture)) continue;
          changed += 1;
          touched = true;
        }
        if (touched) doc.package.setXml(slide.path, await doc.slideXml(slide));
      }
      return changed ? [{ message: "按原图比例调整 " + changed + " 张图片的显示尺寸" }] : [];
    },
  },
  {
    id: "pptx-image-dpi",
    label: "图片分辨率",
    description: "图片有效分辨率应不低于 96 DPI，高于 600 DPI 时提示压缩，兼顾清晰度与体积。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        for (const picture of await doc.pictures(slide)) {
          const dpi = Math.round(pictureDpi(picture));
          if (dpi < MIN_PICTURE_DPI) {
            findings.push({
              severity: "warning",
              slide: slide.index + 1,
              shape: picture.shapeName,
              message:
                "第 " +
                (slide.index + 1) +
                " 页图片「" +
                picture.shapeName +
                "」有效分辨率约 " +
                dpi +
                " DPI，低于 " +
                MIN_PICTURE_DPI +
                " DPI，打印或投影可能模糊。",
              detail: detailOf([pictureDpiDetail(picture, dpi)], 1),
            });
          } else if (dpi > MAX_PICTURE_DPI) {
            findings.push({
              severity: "info",
              slide: slide.index + 1,
              shape: picture.shapeName,
              message:
                "第 " +
                (slide.index + 1) +
                " 页图片「" +
                picture.shapeName +
                "」有效分辨率约 " +
                dpi +
                " DPI，高于 " +
                MAX_PICTURE_DPI +
                " DPI，可以压缩以减小文件体积。",
              detail: detailOf([pictureDpiDetail(picture, dpi)], 1),
            });
          }
        }
      }
      return findings;
    },
  },
  {
    id: "pptx-title-size",
    label: "标题字号层级",
    description: "标题字号应大于同页正文最大字号，标题与正文都要有显式字号时才检查。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const xml = await doc.slideXml(slide);
        const sizes = slideFontSizes(xml);
        if (sizes.title <= 0 || sizes.body <= 0 || sizes.title > sizes.body) continue;
        const detailRows = slideFontDetails(xml);
        findings.push({
          severity: "warning",
          slide: slide.index + 1,
          message:
            "第 " +
            (slide.index + 1) +
            " 页标题字号 " +
            formatPoints(sizes.title) +
            " 不大于正文最大字号 " +
            formatPoints(sizes.body) +
            "，标题层级不突出。",
          detail: detailOf(detailRows, detailRows.length),
        });
      }
      return findings;
    },
  },
  {
    id: "pptx-text-contrast",
    label: "文本对比度",
    description:
      "文字颜色与所在背景的对比度应不低于 3:1，保证投影与打印时可读。仅检查带显式文字颜色的文本框（不推断占位符或母版继承色，不含表格单元格）；图片、渐变、透明或无法解析的背景（含 bgRef）跳过。",
    category: "format",
    format: "pptx",
    fixable: false,
    defaultOn: true,
    async run(doc) {
      return textContrastFindings(doc);
    },
  },
  {
    id: "pptx-slide-number-position",
    label: "页码位置",
    description: "各页页码占位符的位置与尺寸应一致，发现偏移时统一到多数页面的位置。",
    category: "format",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const placements = await collectSlideNumberPlacements(doc);
      if (!hasComparablePlacements(placements)) return [];
      const target = majorityPlacement(placements);
      const inconsistent = placements.filter(
        (placement) => !samePlacement(placement, target, SLIDE_NUMBER_POSITION_TOLERANCE),
      );
      if (inconsistent.length === 0) return [];
      const pages = Array.from(new Set(inconsistent.map((placement) => placement.slideIndex + 1)));
      return [
        {
          severity: "info",
          message:
            "第 " + pages.join("、") + " 页的页码占位符位置或尺寸与多数页面不一致，建议统一为多数页面的位置与尺寸。",
        },
      ];
    },
    async fix(doc) {
      const placements = await collectSlideNumberPlacements(doc);
      if (!hasComparablePlacements(placements)) return [];
      const target = majorityPlacement(placements);
      const touched = new Set<string>();
      let changed = 0;
      for (const placement of placements) {
        if (
          placement.x === target.x &&
          placement.y === target.y &&
          placement.cx === target.cx &&
          placement.cy === target.cy
        ) {
          continue;
        }
        placement.offset.setAttribute("x", String(target.x));
        placement.offset.setAttribute("y", String(target.y));
        placement.extent.setAttribute("cx", String(target.cx));
        placement.extent.setAttribute("cy", String(target.cy));
        placement.x = target.x;
        placement.y = target.y;
        placement.cx = target.cx;
        placement.cy = target.cy;
        changed += 1;
        touched.add(placement.slidePath);
      }
      if (changed === 0) return [];
      for (const slide of doc.slides) {
        if (touched.has(slide.path)) doc.package.setXml(slide.path, await doc.slideXml(slide));
      }
      return [{ message: "统一 " + changed + " 页页码占位符的位置与尺寸" }];
    },
  },
  {
    id: "pptx-comments",
    label: "批注",
    description: "幻灯片中残留的批注会在外发时暴露评审内容，建议外发前确认并清理。",
    category: "content",
    format: "pptx",
    fixable: true,
    defaultOn: true,
    async run(doc) {
      const findings: RuleFinding[] = [];
      for (const slide of doc.slides) {
        const count = await slideCommentCount(doc, slide);
        if (count <= 0) continue;
        findings.push({
          severity: "warning",
          slide: slide.index + 1,
          message: "第 " + (slide.index + 1) + " 页有 " + count + " 条批注，外发前请确认是否需要保留。",
        });
      }
      return findings;
    },
    async fix(doc) {
      let removedSlides = 0;
      let removedParts = 0;
      for (const slide of doc.slides) {
        const rels = await doc.package.relationships(slide.path);
        if (!rels) continue;
        let touched = false;
        for (const relationship of Array.from(elements(rels, "Relationship"))) {
          const type = relationship.getAttribute("Type") ?? "";
          if (!type.endsWith("/comments")) continue;
          const target = relationship.getAttribute("Target");
          relationship.parentNode?.removeChild(relationship);
          touched = true;
          if (!target) continue;
          const part = resolvePartPath(slide.path, target);
          if (doc.package.has(part)) {
            doc.package.remove(part);
            removedParts += 1;
          }
          const relsPart = relationshipsPath(part);
          if (doc.package.has(relsPart)) doc.package.remove(relsPart);
          await doc.package.removeContentTypeOverride(part);
        }
        if (touched) {
          doc.package.setXml(relationshipsPath(slide.path), rels);
          removedSlides += 1;
        }
      }
      if (removedSlides === 0 && removedParts === 0) return [];
      let authorsRemoved = false;
      const remainingComments = commentParts(doc).length > 0;
      if (!remainingComments) {
        const authorsPart = "ppt/commentAuthors.xml";
        if (doc.package.has(authorsPart)) {
          doc.package.remove(authorsPart);
          const authorsRels = relationshipsPath(authorsPart);
          if (doc.package.has(authorsRels)) doc.package.remove(authorsRels);
          await doc.package.removeContentTypeOverride(authorsPart);
          authorsRemoved = true;
        }
        const presentationPart = "ppt/presentation.xml";
        const presentationRels = await doc.package.relationships(presentationPart);
        if (presentationRels) {
          let touched = false;
          for (const relationship of Array.from(elements(presentationRels, "Relationship"))) {
            const type = relationship.getAttribute("Type") ?? "";
            if (!type.endsWith("/commentAuthors")) continue;
            relationship.parentNode?.removeChild(relationship);
            touched = true;
          }
          if (touched) doc.package.setXml(relationshipsPath(presentationPart), presentationRels);
        }
      }
      return [
        {
          message:
            "删除 " +
            removedSlides +
            " 页的 " +
            removedParts +
            " 个批注部件" +
            (authorsRemoved ? "及批注作者信息" : ""),
        },
      ];
    },
  },
];

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}

export function slideText(slideDoc: Document): string {
  return textOf(slideDoc.documentElement);
}

type ShapeBackground = { kind: "color"; rgb: Rgb } | { kind: "skip" };

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const COLOR_CHILD_NAMES = ["srgbClr", "schemeClr", "sysClr", "prstClr"];

function colorChild(element: Element): Element | null {
  return Array.from(element.children).find((child) => COLOR_CHILD_NAMES.includes(child.localName)) ?? null;
}

/** Resolve the color of a solidFill element, including its alpha transforms. */
function solidColorOf(fill: Element, theme: Rgb[], placeholder: DrawingColor | null = null): DrawingColor | null {
  const colorElement = colorChild(fill);
  return colorElement ? resolveDrawingColorAlpha(colorElement, theme, placeholder) : null;
}

/** A solid fill counts as a background only when its color resolves and is fully opaque. */
function solidBackgroundColor(fill: Element, theme: Rgb[], placeholder: DrawingColor | null = null): ShapeBackground {
  const color = solidColorOf(fill, theme, placeholder);
  if (!color || color.alpha < 1) return { kind: "skip" };
  return { kind: "color", rgb: color.rgb };
}

/** Resolve a p:bg element; images, gradients, transparent fills, bgRef and unknown references skip. */
function backgroundFromElement(background: Element, theme: Rgb[]): ShapeBackground {
  const properties = firstChild(background, "bgPr");
  if (!properties) return { kind: "skip" };
  const solid = firstChild(properties, "solidFill");
  if (!solid) return { kind: "skip" };
  return solidBackgroundColor(solid, theme);
}

/** Theme fmtScheme fillStyleLst entries in fillRef idx order (idx starts at 1). */
async function themeFillStyles(doc: PptxDocument): Promise<Element[]> {
  const themePart = doc.package.parts("ppt/theme/").find((part) => part.endsWith(".xml"));
  if (!themePart) return [];
  const xml = await doc.package.optionalXml(themePart);
  if (!xml) return [];
  const scheme = firstElement(xml, "fmtScheme");
  const list = scheme ? firstChild(scheme, "fillStyleLst") : null;
  return list ? Array.from(list.children) : [];
}

/**
 * Resolve p:style/a:fillRef through the theme fillStyleLst.
 * idx 0 and a noFill style mean no fill (inherit the slide); non-solid styles
 * and references that cannot be resolved skip the shape instead.
 */
function styleBackground(shape: Element, theme: Rgb[], fillStyles: Element[]): ShapeBackground | null {
  const style = firstChild(shape, "style");
  const fillRef = style ? firstChild(style, "fillRef") : null;
  if (!fillRef) return null;
  const rawIndex = fillRef.getAttribute("idx");
  if (rawIndex === null || rawIndex.trim().length === 0) return { kind: "skip" };
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) return { kind: "skip" };
  if (index === 0) return null;
  const styleFill = fillStyles[index - 1];
  if (!styleFill) return { kind: "skip" };
  if (styleFill.localName === "noFill") return null;
  if (styleFill.localName !== "solidFill") return { kind: "skip" };
  const referenceElement = colorChild(fillRef);
  const referenceColor = referenceElement ? resolveDrawingColorAlpha(referenceElement, theme) : null;
  return solidBackgroundColor(styleFill, theme, referenceColor);
}

/**
 * Shape fill: explicit spPr fill wins, then p:style fillRef; noFill or no
 * fill reference inherits the slide, remaining fills skip.
 */
function shapeBackground(shape: Element, theme: Rgb[], fillStyles: Element[]): ShapeBackground | null {
  const properties = firstChild(shape, "spPr");
  if (properties) {
    const solid = firstChild(properties, "solidFill");
    if (solid) return solidBackgroundColor(solid, theme);
    if (firstChild(properties, "noFill")) return null;
    if (["gradFill", "blipFill", "pattFill", "grpFill"].some((name) => firstChild(properties, name))) {
      return { kind: "skip" };
    }
  }
  return styleBackground(shape, theme, fillStyles);
}

async function partBackground(
  doc: PptxDocument,
  part: string,
  theme: Rgb[],
  cache: Map<string, ShapeBackground | null>,
): Promise<ShapeBackground | null> {
  if (cache.has(part)) return cache.get(part) ?? null;
  const xml = await doc.package.optionalXml(part);
  let result: ShapeBackground | null = null;
  if (xml) {
    const container = firstElement(xml, "cSld");
    const background = container ? firstChild(container, "bg") : null;
    if (background) result = backgroundFromElement(background, theme);
  }
  cache.set(part, result);
  return result;
}

async function slideBackground(
  doc: PptxDocument,
  slide: PptxSlide,
  theme: Rgb[],
  cache: Map<string, ShapeBackground | null>,
): Promise<ShapeBackground> {
  const direct = await partBackground(doc, slide.path, theme, cache);
  if (direct) return direct;
  if (slide.layoutPath) {
    const layout = await partBackground(doc, slide.layoutPath, theme, cache);
    if (layout) return layout;
    const layoutInfo = doc.layouts.find((entry) => entry.path === slide.layoutPath);
    if (layoutInfo?.masterPath) {
      const master = await partBackground(doc, layoutInfo.masterPath, theme, cache);
      if (master) return master;
    }
  }
  return { kind: "color", rgb: WHITE };
}

async function textContrastFindings(doc: PptxDocument): Promise<RuleFinding[]> {
  const findings: RuleFinding[] = [];
  const theme = await doc.themeColors();
  const fillStyles = await themeFillStyles(doc);
  const cache = new Map<string, ShapeBackground | null>();
  for (const slide of doc.slides) {
    const xml = await doc.slideXml(slide);
    const inherited = await slideBackground(doc, slide, theme, cache);
    for (const shape of elements(xml, "sp")) {
      const textBody = firstChild(shape, "txBody");
      if (!textBody || textOf(textBody).trim().length === 0) continue;
      const own = shapeBackground(shape, theme, fillStyles);
      const background = own ?? inherited;
      if (background.kind === "skip") continue;
      let worst: number | null = null;
      for (const run of [...elements(textBody, "r"), ...elements(textBody, "fld")]) {
        const textElement = firstChild(run, "t");
        if (!textElement || (textElement.textContent ?? "").trim().length === 0) continue;
        const runProperties = firstChild(run, "rPr");
        const solid = runProperties ? firstChild(runProperties, "solidFill") : null;
        if (!solid) continue;
        const foreground = solidColorOf(solid, theme);
        if (!foreground || foreground.alpha < 1) continue;
        const ratio = contrastRatio(foreground.rgb, background.rgb);
        if (ratio >= MIN_TEXT_CONTRAST) continue;
        if (worst === null || ratio < worst) worst = ratio;
      }
      if (worst === null) continue;
      const name = firstElement(shape, "cNvPr")?.getAttribute("name") ?? "文本框";
      findings.push({
        severity: "warning",
        slide: slide.index + 1,
        shape: name,
        message:
          "第 " +
          (slide.index + 1) +
          " 页形状「" +
          name +
          "」文字对比度 " +
          worst.toFixed(2) +
          ":1，低于 " +
          MIN_TEXT_CONTRAST +
          " 的最低要求，建议加深文字或调整背景。",
      });
    }
  }
  return findings;
}

interface SlideNumberPlacement {
  slideIndex: number;
  slidePath: string;
  offset: Element;
  extent: Element;
  x: number;
  y: number;
  cx: number;
  cy: number;
}

function numericAttribute(element: Element, name: string): number {
  const value = element.getAttribute(name);
  if (value === null || value.trim().length === 0) return Number.NaN;
  return Number(value);
}

function hasComparablePlacements(placements: SlideNumberPlacement[]): boolean {
  if (placements.length < 2) return false;
  return new Set(placements.map((placement) => placement.slideIndex)).size >= 2;
}

async function collectSlideNumberPlacements(doc: PptxDocument): Promise<SlideNumberPlacement[]> {
  const placements: SlideNumberPlacement[] = [];
  for (const slide of doc.slides) {
    const xml = await doc.slideXml(slide);
    for (const shape of elements(xml, "sp")) {
      const placeholder = firstElement(shape, "ph");
      if (placeholder?.getAttribute("type") !== "sldNum") continue;
      const properties = firstChild(shape, "spPr");
      const transform = properties ? firstChild(properties, "xfrm") : null;
      if (!transform) continue;
      const offset = firstChild(transform, "off");
      const extent = firstChild(transform, "ext");
      if (!offset || !extent) continue;
      const x = numericAttribute(offset, "x");
      const y = numericAttribute(offset, "y");
      const cx = numericAttribute(extent, "cx");
      const cy = numericAttribute(extent, "cy");
      if (![x, y, cx, cy].every(Number.isFinite)) continue;
      placements.push({ slideIndex: slide.index, slidePath: slide.path, offset, extent, x, y, cx, cy });
    }
  }
  return placements;
}

function samePlacement(
  first: Pick<SlideNumberPlacement, "x" | "y" | "cx" | "cy">,
  second: Pick<SlideNumberPlacement, "x" | "y" | "cx" | "cy">,
  tolerance: number,
): boolean {
  return (
    Math.abs(first.x - second.x) <= tolerance &&
    Math.abs(first.y - second.y) <= tolerance &&
    Math.abs(first.cx - second.cx) <= tolerance &&
    Math.abs(first.cy - second.cy) <= tolerance
  );
}

/** The placement shared by the most slides; ties keep the earliest placement. */
function majorityPlacement(placements: SlideNumberPlacement[]): SlideNumberPlacement {
  const groups: Array<{ representative: SlideNumberPlacement; count: number }> = [];
  for (const placement of placements) {
    const group = groups.find((entry) =>
      samePlacement(placement, entry.representative, SLIDE_NUMBER_POSITION_TOLERANCE),
    );
    if (group) group.count += 1;
    else groups.push({ representative: placement, count: 1 });
  }
  let best = groups[0];
  for (const group of groups) {
    if (group.count > best.count) best = group;
  }
  return best.representative;
}

function commentParts(doc: PptxDocument): string[] {
  return doc.package.parts("ppt/comments/").filter((part) => {
    const name = part.split("/").pop() ?? "";
    return name.startsWith("comment") && name.toLowerCase().endsWith(".xml");
  });
}

async function slideCommentCount(doc: PptxDocument, slide: PptxSlide): Promise<number> {
  const rels = await doc.package.relationships(slide.path);
  if (!rels) return 0;
  let count = 0;
  for (const relationship of elements(rels, "Relationship")) {
    const type = relationship.getAttribute("Type") ?? "";
    if (!type.endsWith("/comments")) continue;
    const target = relationship.getAttribute("Target");
    if (!target) continue;
    const part = resolvePartPath(slide.path, target);
    if (!doc.package.has(part)) continue;
    const xml = await doc.package.optionalXml(part);
    if (!xml) continue;
    count += elements(xml, "cm").length;
  }
  return count;
}

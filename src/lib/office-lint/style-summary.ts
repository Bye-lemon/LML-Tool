import type { OfficeDocument, StyleCount, StyleSummary } from "./types";
import type { DocxDocument } from "./docx";
import type { XlsxDocument } from "./excel";
import type { PptxDocument } from "./pptx";
import { firstChild } from "./xml";
import { wordAttribute } from "./docx";
import { parseRgb, resolveDrawingColor, toHex, type Rgb } from "./color";

const DEFAULT_LIMIT = 5;

/** Counts repeated labels and returns the most frequent ones, preserving first-seen order on ties. */
export function topStyleCounts(values: readonly string[], limit: number = DEFAULT_LIMIT): StyleCount[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Array.from(counts, ([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, Math.max(0, limit));
}

function formatPoints(value: number): string {
  const rounded = Number(value.toFixed(2));
  return rounded + "pt";
}

function formatColor(rgb: Rgb): string {
  return "#" + toHex(rgb);
}

async function docxStyleSummary(doc: DocxDocument): Promise<StyleSummary> {
  const sizes: string[] = [];
  const colors: string[] = [];
  for (const run of await doc.runs()) {
    if (run.sizePt !== null && run.sizePt > 0) sizes.push(formatPoints(run.sizePt));
    const properties = firstChild(run.element, "rPr");
    const colorElement = properties ? firstChild(properties, "color") : null;
    const value = wordAttribute(colorElement, "val");
    const rgb = parseRgb(value);
    if (rgb) colors.push(formatColor(rgb));
  }
  return { fontSize: topStyleCounts(sizes), colors: topStyleCounts(colors) };
}

async function xlsxStyleSummary(doc: XlsxDocument): Promise<StyleSummary> {
  const sizes: string[] = [];
  const colors: string[] = [];
  const styles = await doc.styles();
  for (const sheet of doc.sheets) {
    for (const row of await doc.rows(sheet)) {
      for (const cell of row.cells) {
        if (cell.styleIndex <= 0) continue;
        const format = styles.formats[cell.styleIndex];
        if (!format || format.fontId <= 0) continue;
        const font = styles.fonts[format.fontId];
        if (!font) continue;
        if (font.size > 0) sizes.push(formatPoints(font.size));
        if (font.colorRgb) colors.push(formatColor(font.colorRgb));
      }
    }
  }
  return { fontSize: topStyleCounts(sizes), colors: topStyleCounts(colors) };
}

async function pptxStyleSummary(doc: PptxDocument): Promise<StyleSummary> {
  const sizes: string[] = [];
  const colors: string[] = [];
  const theme = await doc.themeColors();
  for (const slide of doc.slides) {
    for (const run of await doc.textRuns(slide)) {
      const properties = run.runProperties;
      if (!properties) continue;
      const sizeValue = properties.getAttribute("sz");
      if (sizeValue !== null) {
        const value = Number(sizeValue);
        if (Number.isFinite(value) && value > 0) sizes.push(formatPoints(value / 100));
      }
      const fill = firstChild(properties, "solidFill");
      const colorElement = fill ? fill.children[0] : undefined;
      if (colorElement) {
        const rgb = resolveDrawingColor(colorElement, theme);
        if (rgb) colors.push(formatColor(rgb));
      }
    }
  }
  return { fontSize: topStyleCounts(sizes), colors: topStyleCounts(colors) };
}

/** Summarizes explicit font sizes and colors from the current parsed document. */
export async function summarizeDocumentStyles(doc: OfficeDocument): Promise<StyleSummary> {
  if (doc.kind === "docx") return docxStyleSummary(doc as DocxDocument);
  if (doc.kind === "xlsx") return xlsxStyleSummary(doc as XlsxDocument);
  if (doc.kind === "pptx") return pptxStyleSummary(doc as PptxDocument);
  return { fontSize: [], colors: [] };
}

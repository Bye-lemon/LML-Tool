import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { lintOfficeFile } from "@/lib/office-lint/engine";
import { extractPdfText, rectUnionArea } from "@/lib/office-lint/pdf-text";

const A4_PAGE: [number, number] = [595, 842];
const FAKE_REDACTION_RULE = ["pdf-fake-redaction"];

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);
}

function appendPageContent(pdf: PDFDocument, pageIndex: number, content: string): void {
  const context = pdf.context;
  const bytes = asciiBytes(content);
  const ref = context.register(context.stream(bytes, { Length: bytes.length }));
  const page = pdf.getPage(pageIndex);
  const key = PDFName.of("Contents");
  const existing = page.node.get(key);
  if (!existing) {
    page.node.set(key, ref);
    return;
  }
  const resolved = context.lookup(existing);
  if (resolved instanceof PDFArray) {
    resolved.push(ref);
    return;
  }
  page.node.set(key, context.obj([existing, ref]));
}

function resourceDict(pdf: PDFDocument, pageIndex: number, category: string): PDFDict {
  const context = pdf.context;
  const page = pdf.getPage(pageIndex);
  let resources = page.node.Resources();
  if (!resources) {
    resources = context.obj({});
    page.node.set(PDFName.of("Resources"), resources);
  }
  let entries = context.lookupMaybe(resources.get(PDFName.of(category)), PDFDict);
  if (!entries) {
    entries = context.obj({});
    resources.set(PDFName.of(category), entries);
  }
  return entries;
}

function addSimpleFont(pdf: PDFDocument, pageIndex: number): void {
  const font = pdf.context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "Helvetica",
    Encoding: "WinAnsiEncoding",
  });
  resourceDict(pdf, pageIndex, "Font").set(PDFName.of("F1"), pdf.context.register(font));
}

function fillRect(box: { x: number; y: number; width: number; height: number }): string {
  return `0 0 0 rg ${box.x} ${box.y} ${box.width} ${box.height} re f`;
}

function toUserBox(visual: { x: number; y: number; width: number; height: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return { x: visual.x, y: A4_PAGE[1] - (visual.y + visual.height), width: visual.width, height: visual.height };
}

async function makePdf(content: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage(A4_PAGE);
  addSimpleFont(pdf, 0);
  appendPageContent(pdf, 0, content);
  return pdf.save();
}

async function textBBox(text: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const bytes = await makePdf(`BT /F1 12 Tf 100 700 Td (${text}) Tj ET`);
  const pages = await extractPdfText(bytes);
  return pages[0].runs[0].bbox;
}

async function lint(content: string) {
  return (await lintOfficeFile(await makePdf(content), "sample.pdf", FAKE_REDACTION_RULE)).issues;
}

describe("AC-02 并集覆盖：矩形并集算法", () => {
  it("重叠矩形只计一次，相邻、分离与包含均正确", () => {
    expect(
      rectUnionArea([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 5, y: 0, width: 10, height: 10 },
      ]),
    ).toBeCloseTo(150, 6);
    expect(
      rectUnionArea([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 10, y: 0, width: 10, height: 10 },
      ]),
    ).toBeCloseTo(200, 6);
    expect(
      rectUnionArea([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 5, y: 5, width: 10, height: 10 },
      ]),
    ).toBeCloseTo(175, 6);
    expect(
      rectUnionArea([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 2, y: 2, width: 3, height: 3 },
      ]),
    ).toBeCloseTo(100, 6);
    expect(
      rectUnionArea([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 0, y: 0, width: 0, height: 10 },
      ]),
    ).toBeCloseTo(100, 6);
  });
});

describe("AC-02 并集覆盖：文本被遮挡比例", () => {
  it("同一区域重复绘制两次、单次只覆盖一半时，并集不足 60% 不报告", async () => {
    const box = await textBBox("Secret");
    const half = toUserBox({ x: box.x, y: box.y, width: box.width / 2, height: box.height });
    const content = ["BT /F1 12 Tf 100 700 Td (Secret) Tj ET", fillRect(half), fillRect(half)].join("\n");
    expect(await lint(content)).toHaveLength(0);
  });

  it("互相重叠的两块合并后并集达到 60% 才命中", async () => {
    const box = await textBBox("Secret");
    const left = toUserBox({ x: box.x, y: box.y, width: box.width * 0.4, height: box.height });
    const right = toUserBox({
      x: box.x + box.width * 0.2,
      y: box.y,
      width: box.width * 0.4,
      height: box.height,
    });
    const content = ["BT /F1 12 Tf 100 700 Td (Secret) Tj ET", fillRect(left), fillRect(right)].join("\n");
    expect(await lint(content)).toHaveLength(1);
  });

  it("覆盖 40% + 40% 且互不重叠时并集 80% 命中", async () => {
    const box = await textBBox("Secret");
    const left = toUserBox({ x: box.x, y: box.y, width: box.width * 0.4, height: box.height });
    const right = toUserBox({
      x: box.x + box.width * 0.6,
      y: box.y,
      width: box.width * 0.4,
      height: box.height,
    });
    const content = ["BT /F1 12 Tf 100 700 Td (Secret) Tj ET", fillRect(left), fillRect(right)].join("\n");
    expect(await lint(content)).toHaveLength(1);
  });
});

describe("AC-02 并集覆盖：整页背景豁免", () => {
  it("两块各占半页的绘制并集覆盖整页时豁免，优先于命中判断", async () => {
    const content = [
      "BT /F1 12 Tf 100 700 Td (BackgroundUnion) Tj ET",
      fillRect({ x: 0, y: 0, width: 297.5, height: 842 }),
      fillRect({ x: 297.5, y: 0, width: 297.5, height: 842 }),
    ].join("\n");
    expect(await lint(content)).toHaveLength(0);
  });

  it("多块并集不足整页 90% 时不豁免，文本被完全覆盖仍报告", async () => {
    const content = [
      "BT /F1 12 Tf 100 700 Td (CoveredByPartial) Tj ET",
      fillRect({ x: 0, y: 0, width: 297.5, height: 842 }),
      fillRect({ x: 297.5, y: 0, width: 178.5, height: 842 }),
    ].join("\n");
    expect(await lint(content)).toHaveLength(1);
  });
});

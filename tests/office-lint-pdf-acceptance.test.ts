import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import type { LintIssue } from "@/lib/office-lint/types";
import { PdfDocument } from "@/lib/office-lint/pdf";
import {
  A4_PAGE,
  addAnnotation,
  addBlackImage,
  addCidFont,
  addDifferencesFont,
  addExtGStateResource,
  addSimpleFont,
  addSimpleFontWithEncoding,
  addTextLines,
  addXObjectResource,
  appendPageContent,
  asciiBytes,
  documentContainsDecodedStreamText,
  findAsciiSequence,
  makeToUnicodeCmap,
  markEncrypted,
  pageContentPaints,
  pageContentText,
  pageContentXObjectPlacements,
  registerCidFont,
} from "./pdf-acceptance-fixtures";

/**
 * Acceptance tests for contract rev 3, PDF clauses AC-01 .. AC-06.
 * Every test title starts with its clause id so the traceability is mechanical.
 */

interface PdfTextRun {
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
}

interface PdfTextPage {
  page: number;
  runs: PdfTextRun[];
}

interface PdfTextModule {
  extractPdfText(bytes: Uint8Array): Promise<PdfTextPage[]>;
}

/**
 * The extractor lives in src/lib/office-lint/pdf-text.ts (file does not exist yet at
 * authoring time). A variable specifier keeps this file loadable so AC-02 .. AC-06 still
 * report their own failures instead of one module-resolution suite error.
 */
async function loadPdfText(): Promise<PdfTextModule> {
  const modulePath = "../src/lib/office-lint/pdf-text";
  const loaded = (await import(/* @vite-ignore */ modulePath)) as Partial<PdfTextModule>;
  if (typeof loaded.extractPdfText !== "function") {
    throw new Error("src/lib/office-lint/pdf-text.ts 未导出 extractPdfText");
  }
  return { extractPdfText: loaded.extractPdfText };
}

async function makePdf(build: (pdf: PDFDocument) => void | Promise<void>): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  await build(pdf);
  return pdf.save();
}

async function lintIssues(bytes: Uint8Array, ruleIds: string[]): Promise<LintIssue[]> {
  const report = await lintOfficeFile(bytes, "sample.pdf", ruleIds);
  return report.issues;
}

function pageText(page: PdfTextPage): string {
  return page.runs.map((run) => run.text).join("");
}

function numericTokenCount(text: string): number {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).length;
}

function colorsMatch(actual: number[], expected: number[]): boolean {
  return actual.length === expected.length && expected.every((value, index) => Math.abs(actual[index] - value) < 0.01);
}

function annotationSubtypes(pdf: PDFDocument, pageIndex: number): string[] {
  const annots = pdf.getPage(pageIndex).node.Annots();
  if (!annots) return [];
  const subtypes: string[] = [];
  for (let index = 0; index < annots.size(); index += 1) {
    const dict = pdf.context.lookupMaybe(annots.get(index), PDFDict);
    if (!dict) continue;
    const name = pdf.context.lookupMaybe(dict.get(PDFName.of("Subtype")), PDFName);
    if (name) subtypes.push(name.decodeText());
  }
  return subtypes;
}

function ruleOf(id: string) {
  const rule = RULE_BY_ID.get(id);
  expect(rule, "规则缺失：" + id).toBeDefined();
  return rule!;
}

// ---------------------------------------------------------------------------
// AC-01 正文文本提取
// ---------------------------------------------------------------------------

describe("PDF AC-01 正文文本提取", () => {
  it("AC-01 提取英文文本，按可视方向返回 pt 坐标 bbox，无文本页为空", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const first = pdf.addPage(A4_PAGE);
    first.drawText("Hello PDF", { x: 40, y: 780, size: 12, font });
    pdf.addPage(A4_PAGE);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());

    expect(pages).toHaveLength(2);
    expect(pages.map((page) => page.page)).toEqual([1, 2]);
    expect(pageText(pages[0])).toContain("Hello PDF");
    expect(pages[1].runs).toEqual([]);

    const run = pages[0].runs[0];
    expect(run).toBeDefined();
    // Visual direction: origin top-left, y grows downward. Baseline 780pt on an 842pt page -> y about 50-65.
    expect(run.bbox.x).toBeGreaterThan(35);
    expect(run.bbox.x).toBeLessThan(45);
    expect(run.bbox.y).toBeGreaterThan(45);
    expect(run.bbox.y).toBeLessThan(75);
    expect(run.bbox.width).toBeGreaterThan(20);
    expect(run.bbox.height).toBeGreaterThan(4);
    expect(run.bbox.height).toBeLessThan(20);
  });

  it("AC-01 解码中文 ToUnicode bfchar 文本", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    const text = "客户资料机密文件";
    const font = addCidFont(pdf, 0, "F1", text);
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td <" + font.encode(text) + "> Tj ET");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain(text);
  });

  it("AC-01 解码日文 ToUnicode bfrange 文本", async () => {
    const cmap = [
      "/CIDInit /ProcSet findresource begin",
      "12 dict begin",
      "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Adobe-Identity-UCS def",
      "/CMapType 2 def",
      "1 begincodespacerange",
      "<0000> <FFFF>",
      "endcodespacerange",
      "2 beginbfrange",
      // 单目标串：按 PDF 1.7 ToUnicode CMap 规则，只递增目标串的最后一个 UTF-16 码元。
      // 0001..0004 -> あ(U+3042) ぃ(U+3043) い(U+3044) ぅ(U+3045)，不是 あいうえ。
      "<0001> <0004> <3042>",
      // 目标数组：源码按位置一一取数组中的目标串。
      "<0005> <0008> [<3042> <3044> <3046> <3048>]",
      "endbfrange",
      "endcmap",
      "CMapName currentdict /CMap defineresource pop",
      "end",
      "end",
    ].join("\n");

    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    registerCidFont(pdf, 0, "F1", cmap);
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td <00010002000300040005000600070008> Tj ET");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    const text = pageText(pages[0]);
    expect(text).toContain("あぃいぅ");
    expect(text).toContain("あいうえ");
  });

  it("AC-01 两栏样例按先左栏后右栏输出", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    // Content-stream order interleaves columns; a column-aware extractor must reorder them.
    addTextLines(pdf, 0, [
      { text: "LeftTop", x: 50, y: 700 },
      { text: "RightTop", x: 320, y: 700 },
      { text: "LeftBottom", x: 50, y: 680 },
      { text: "RightBottom", x: 320, y: 680 },
    ]);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    const text = pageText(pages[0]);
    const positions = ["LeftTop", "LeftBottom", "RightTop", "RightBottom"].map((piece) => text.indexOf(piece));
    for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[1]).toBeLessThan(positions[2]);
    expect(positions[2]).toBeLessThan(positions[3]);
  });

  it("AC-01 旋转 90 度页按旋转后的可视方向归一 bbox", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage(A4_PAGE);
    page.setRotation(degrees(90));
    addTextLines(pdf, 0, [{ text: "Rotated", x: 60, y: 700, size: 12 }]);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain("Rotated");

    const run = pages[0].runs[0];
    expect(run).toBeDefined();
    // Rotated 90 deg clockwise: visual page is 842 x 595; PDF (x=60, y=700) maps to visual (x~700, y~60).
    expect(run.bbox.x).toBeGreaterThan(680);
    expect(run.bbox.x).toBeLessThan(730);
    expect(run.bbox.y).toBeGreaterThan(45);
    expect(run.bbox.y).toBeLessThan(75);
    expect(run.bbox.x + run.bbox.width).toBeLessThanOrEqual(842);
    expect(run.bbox.y + run.bbox.height).toBeLessThanOrEqual(595);
    expect(run.bbox.height).toBeGreaterThan(run.bbox.width);
  });

  it("AC-01 扫描件与无可提取文本的页返回空 runs 且不抛错", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    appendPageContent(pdf, 0, "0 0 100 100 re f");
    pdf.addPage(A4_PAGE);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pages.map((page) => page.page)).toEqual([1, 2]);
    expect(pages[0].runs).toEqual([]);
    expect(pages[1].runs).toEqual([]);
  });

  it("AC-01 解码 Flate 压缩内容流中的文本", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    addTextLines(pdf, 0, [{ text: "Compressed" }], { compress: true });

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain("Compressed");
  });

  it("AC-01 解码 Form XObject 内的文本", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    const fontRef = addSimpleFont(pdf, 0, "F1");
    const fonts = pdf.context.obj({});
    fonts.set(PDFName.of("F1"), fontRef);
    const resources = pdf.context.obj({});
    resources.set(PDFName.of("Font"), fonts);
    const formBytes = asciiBytes("BT /F1 12 Tf 0 0 Td (InsideForm) Tj ET");
    const formRef = pdf.context.register(
      pdf.context.stream(formBytes, {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 200, 50],
        Resources: resources,
      }),
    );
    addXObjectResource(pdf, 0, "Fm1", formRef);
    appendPageContent(pdf, 0, "q 1 0 0 1 72 600 cm /Fm1 Do Q");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain("InsideForm");
  });

  it("AC-01 解码 Tj、TJ、单引号与双引号操作符及文本定位", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    addSimpleFont(pdf, 0, "F1");
    appendPageContent(
      pdf,
      0,
      [
        "BT",
        "/F1 12 Tf",
        "14 TL",
        "72 700 Td",
        "(Alpha) Tj",
        "(Beta) '",
        '2 2 (Gamma) "',
        "1 0 0 1 72 640 Tm",
        "[(Kern) -120 (ed)] TJ",
        "ET",
      ].join("\n"),
    );

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    const text = pageText(pages[0]);
    for (const piece of ["Alpha", "Beta", "Gamma", "Kerned"]) expect(text).toContain(piece);
  });

  it("AC-01 无法映射的字符被忽略，不编造文本", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    registerCidFont(
      pdf,
      0,
      "F1",
      makeToUnicodeCmap([
        { code: 1, unicode: "A" },
        { code: 2, unicode: "B" },
      ]),
    );
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td <000100020003> Tj ET");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    const text = pageText(pages[0]);
    expect(text).toBe("AB");
    expect(text).not.toContain("\uFFFD");
  });

  it("AC-01 加密 PDF 跳过提取且不抛错", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    addTextLines(pdf, 0, [{ text: "EncryptedText" }]);
    const encrypted = markEncrypted(await pdf.save({ useObjectStreams: false }));

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(encrypted);
    expect(Array.isArray(pages)).toBe(true);
    expect(pages.flatMap((page) => page.runs)).toEqual([]);
  });

  it("AC-01 单页或单字体提取失败不阻断其他页文本提取", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    appendPageContent(pdf, 0, "BT /FMissing 12 Tf 72 700 Td (Broken) Tj ET");
    pdf.addPage(A4_PAGE);
    addTextLines(pdf, 1, [{ text: "GoodPage" }]);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).not.toContain("Broken");
    expect(pageText(pages[1])).toContain("GoodPage");
  });

  it("AC-01 解码 /Encoding /Differences 自定义简单字体的字形", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    addDifferencesFont(pdf, 0, "F1", [
      { code: 1, glyph: "A" },
      { code: 2, glyph: "B" },
      { code: 3, glyph: "C" },
    ]);
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td <010203> Tj ET");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain("ABC");
  });

  it("AC-01 带 CropBox 的页面按可视区域归一坐标", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage(A4_PAGE);
    page.setCropBox(50, 50, 495, 742);
    addTextLines(pdf, 0, [{ text: "Cropped", x: 100, y: 700, size: 12 }]);

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toContain("Cropped");
    const run = pages[0].runs[0];
    expect(run).toBeDefined();
    // CropBox left = 50, top = 50 + 742 = 792. Text origin (100, 700) -> visual (50, 92 - ascent).
    expect(run.bbox.x).toBeGreaterThan(45);
    expect(run.bbox.x).toBeLessThan(55);
    expect(run.bbox.y).toBeGreaterThan(75);
    expect(run.bbox.y).toBeLessThan(95);
    expect(run.bbox.x + run.bbox.width).toBeLessThanOrEqual(495);
    expect(run.bbox.y + run.bbox.height).toBeLessThanOrEqual(742);
  });

  it("AC-01 无法识别编码的字节不被猜成 ASCII", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    addSimpleFontWithEncoding(pdf, 0, "F1", "CustomUnknownEncoding");
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td (GuessMe) Tj ET");

    const { extractPdfText } = await loadPdfText();
    const pages = await extractPdfText(await pdf.save());
    expect(pageText(pages[0])).toBe("");
  });
});

// ---------------------------------------------------------------------------
// AC-02 PDF 假脱敏检测
// ---------------------------------------------------------------------------

describe("PDF AC-02 假脱敏检测", () => {
  it("AC-02 注册规则元数据：疑似假脱敏、content、warning 级、默认开启、不可修复", () => {
    const rule = ruleOf("pdf-fake-redaction");
    expect(rule).toMatchObject({
      id: "pdf-fake-redaction",
      label: "疑似假脱敏",
      category: "content",
      format: "pdf",
      defaultOn: true,
      fixable: false,
    });
    expect(rule.description.length).toBeGreaterThan(0);
    expect(defaultRuleIds("pdf")).toContain("pdf-fake-redaction");
  });

  it("AC-02 文字上覆盖不透明黑色矩形触发，固定提示且不泄露被遮挡文本", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (SecretBalance123) Tj ET", "0 0 0 rg 100 697 90 18 re f"].join("\n"),
      );
    });

    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    const issue = issues[0];
    expect(issue.ruleId).toBe("pdf-fake-redaction");
    expect(issue.severity).toBe("warning");
    expect(issue.location?.part).toBe("page:1");
    expect(issue.message).toContain("疑似假脱敏，请人工确认");
    const combined = issue.message + "\n" + (issue.detail ?? "");
    expect(combined).not.toContain("SecretBalance");
    expect(numericTokenCount(combined)).toBeGreaterThanOrEqual(2);

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-fake-redaction"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-fake-redaction")).toHaveLength(0);
    expect(await lintIssues(fixed.bytes, ["pdf-fake-redaction"])).toHaveLength(1);
  });

  it("AC-02 不透明图片黑块覆盖文字触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      const image = pdf.context.stream(new Uint8Array([0, 0, 0, 0]), {
        Type: "XObject",
        Subtype: "Image",
        Width: 2,
        Height: 2,
        ColorSpace: "DeviceGray",
        BitsPerComponent: 8,
      });
      const imageRef = pdf.context.register(image);
      addXObjectResource(pdf, 0, "Im1", imageRef);
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (HiddenByImage) Tj ET", "q 80 0 0 18 100 697 cm /Im1 Do Q"].join("\n"),
      );
    });

    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].location?.part).toBe("page:1");
    expect(issues[0].message).toContain("疑似假脱敏，请人工确认");
    expect(issues[0].message + "\n" + (issues[0].detail ?? "")).not.toContain("HiddenByImage");
  });

  it("AC-02 先绘制背景色块再写文字不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["0.9 g 90 690 100 30 re f", "BT /F1 12 Tf 100 700 Td (BackgroundFirst) Tj ET"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 覆盖整页 90% 以上的背景色块不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (FullPageBackground) Tj ET", "0.9 g 0 0 595 842 re f"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 覆盖面积不足 60% 的小色块不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (TopSecret) Tj ET", "0 0 0 rg 100 697 12 18 re f"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  // 负责人裁决：覆盖面积按多个后绘制不透明绘制区域的并集计算，不得把重叠部分重复累加。
  // 文本 RedactText 共 10 个字符，简单字体默认宽 0.5em，12pt 下 bbox 宽 60pt、高 9.6pt，
  // 面积 576pt²；两个色块各覆盖 26pt 宽（43.3%），重叠 20pt，并集 32pt 宽（53.3% < 60%）。
  it("AC-02 两个重叠色块各自不足 60%、面积之和超过 60%、并集不足 60% 时不误报", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        [
          "BT /F1 12 Tf 100 700 Td (RedactText) Tj ET",
          "0 0 0 rg 100 697 26 18 re f",
          "0 0 0 rg 106 697 26 18 re f",
        ].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  // 两块有效覆盖各为 36.7%（22pt 宽），重叠 2pt，并集 42pt 宽（70% >= 60%），修复后仍须命中。
  it("AC-02 两个色块单独不足 60% 但并集超过 60% 时触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        [
          "BT /F1 12 Tf 100 700 Td (RedactText) Tj ET",
          "0 0 0 rg 100 697 22 18 re f",
          "0 0 0 rg 120 697 22 18 re f",
        ].join("\n"),
      );
    });
    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].ruleId).toBe("pdf-fake-redaction");
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].location?.part).toBe("page:1");
    expect(issues[0].message).toContain("疑似假脱敏，请人工确认");
    expect(issues[0].message + "\n" + (issues[0].detail ?? "")).not.toContain("RedactText");
  });

  // 背景豁免同样按不透明绘制并集判定：两块各覆盖约一半页面（50.4% / 49.6%，均低于 90%），
  // 相邻拼接后并集覆盖整页（100% >= 90%），不触发假脱敏。
  it("AC-02 两块各覆盖约半页且并集覆盖整页的背景色块不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (RedactText) Tj ET", "0.9 g 0 0 300 842 re f", "0.9 g 300 0 295 842 re f"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 无文本扫描件不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 0, "0 0 0 rg 100 100 200 200 re f");
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 多页分别报告页面位置", async () => {
    const bytes = await makePdf((pdf) => {
      for (let index = 0; index < 2; index += 1) {
        pdf.addPage(A4_PAGE);
        addSimpleFont(pdf, index, "F1");
        appendPageContent(
          pdf,
          index,
          ["BT /F1 12 Tf 100 700 Td (Hidden" + index + ") Tj ET", "0 0 0 rg 100 697 90 18 re f"].join("\n"),
        );
      }
    });
    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(2);
    expect(issues.map((issue) => issue.location?.part).sort()).toEqual(["page:1", "page:2"]);
  });

  it("AC-02 半透明填充与带 /SMask 的半透明图片不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      addExtGStateResource(pdf, 0, "GS1", { ca: 0.5, CA: 0.5 });
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (TranslucentFill) Tj ET", "q /GS1 gs 0 0 0 rg 100 697 90 18 re f Q"].join("\n"),
      );

      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 1, "F1");
      addBlackImage(pdf, 1, "Im1", { withSMask: true });
      appendPageContent(
        pdf,
        1,
        ["BT /F1 12 Tf 100 700 Td (TranslucentImage) Tj ET", "q 80 0 0 18 100 697 cm /Im1 Do Q"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 由 m/l/h/f 路径构造的黑色遮盖矩形触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (CoveredByPath) Tj ET", "0 0 0 rg 100 697 m 190 697 l 190 715 l 100 715 l h f"].join(
          "\n",
        ),
      );
    });
    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].location?.part).toBe("page:1");
    expect(issues[0].message).toContain("疑似假脱敏，请人工确认");
    expect(issues[0].message + "\n" + (issues[0].detail ?? "")).not.toContain("CoveredByPath");
  });

  it("AC-02 inline image 黑块覆盖文字触发", async () => {
    const blackData = String.fromCharCode(0, 0, 0, 0);
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        [
          "BT /F1 12 Tf 100 700 Td (InlineHidden) Tj ET",
          "q 90 0 0 18 100 697 cm",
          "BI /W 2 /H 2 /CS /G /BPC 8 ID " + blackData + " EI",
          "Q",
        ].join("\n"),
      );
    });
    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.part).toBe("page:1");
    expect(issues[0].message).toContain("疑似假脱敏，请人工确认");
    expect(issues[0].message + "\n" + (issues[0].detail ?? "")).not.toContain("InlineHidden");
  });

  it("AC-02 CropBox 页面上覆盖整个可视区域的背景不误报", async () => {
    const bytes = await makePdf((pdf) => {
      const page = pdf.addPage(A4_PAGE);
      page.setCropBox(50, 50, 495, 742);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 150 400 Td (VisibleBackground) Tj ET", "0.9 g 50 50 495 742 re f"].join("\n"),
      );
    });
    expect(await lintIssues(bytes, ["pdf-fake-redaction"])).toHaveLength(0);
  });

  it("AC-02 CropBox 页面命中时覆盖区域坐标按可视区域归一", async () => {
    const bytes = await makePdf((pdf) => {
      const page = pdf.addPage(A4_PAGE);
      page.setCropBox(50, 50, 495, 742);
      addSimpleFont(pdf, 0, "F1");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (HiddenInCrop) Tj ET", "0 0 0 rg 100 697 90 18 re f"].join("\n"),
      );
    });
    const issues = await lintIssues(bytes, ["pdf-fake-redaction"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.part).toBe("page:1");
    const detail = issues[0].message + "\n" + (issues[0].detail ?? "");
    const numbers = (detail.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    // User-space rect [100,697,190,715] inside CropBox [50,50,545,792]:
    // visual x = 50, visual y = 792 - 715 = 77, width = 90, height = 18.
    expect(numbers.some((value) => Math.abs(value - 50) <= 1)).toBe(true);
    expect(numbers.some((value) => Math.abs(value - 77) <= 1)).toBe(true);
    expect(numbers.some((value) => Math.abs(value - 90) <= 1)).toBe(true);
    expect(numbers.some((value) => Math.abs(value - 18) <= 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// AC-03 PDF 敏感信息
// ---------------------------------------------------------------------------

describe("PDF AC-03 敏感信息", () => {
  it("AC-03 注册规则元数据：客户信息、content、默认开启、不可修复", () => {
    const rule = ruleOf("pdf-sensitive-info");
    expect(rule).toMatchObject({
      id: "pdf-sensitive-info",
      label: "客户信息",
      category: "content",
      format: "pdf",
      defaultOn: true,
      fixable: false,
    });
    expect(rule.description.length).toBeGreaterThan(0);
    expect(defaultRuleIds("pdf")).toContain("pdf-sensitive-info");
  });

  it("AC-03 按页报告打码后的客户信息，原始值不出现在任何 finding 字段", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "Contact tanaka@example.com phone 13812345678 Acme Inc." }]);
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 1, [{ text: "客户：北京某某有限公司" }]);
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 2, "0.2 g 0 0 100 100 re f");
    });

    const issues = await lintIssues(bytes, ["pdf-sensitive-info"]);
    expect(issues).toHaveLength(2);
    const first = issues.find((issue) => issue.location?.part === "page:1");
    const second = issues.find((issue) => issue.location?.part === "page:2");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    for (const issue of [first!, second!]) expect(issue.severity).toBe("warning");

    const firstMessage = first!.message + "\n" + (first!.detail ?? "");
    expect(firstMessage).toContain("t***@example.com");
    expect(firstMessage).toContain("138****5678");
    const secondMessage = second!.message + "\n" + (second!.detail ?? "");
    expect(secondMessage).toContain("北京…公司");

    const serialized = JSON.stringify(issues);
    for (const raw of ["tanaka@example.com", "13812345678", "北京某某有限公司", "Acme Inc."]) {
      expect(serialized, raw).not.toContain(raw);
    }

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-sensitive-info"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-sensitive-info")).toHaveLength(0);
    expect(await lintIssues(fixed.bytes, ["pdf-sensitive-info"])).toHaveLength(2);
  });

  it("AC-03 扫描件与无文本页不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 0, "0.5 g 10 10 200 200 re f");
      pdf.addPage(A4_PAGE);
    });
    expect(await lintIssues(bytes, ["pdf-sensitive-info"])).toHaveLength(0);
  });

  it("AC-03 无客户信息的普通文本不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "2024 年度总结，无客户信息。" }]);
    });
    expect(await lintIssues(bytes, ["pdf-sensitive-info"])).toHaveLength(0);
  });

  it("AC-03 单页提取失败不阻断其他页的敏感信息命中", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 0, "BT /FMissing 12 Tf 72 700 Td (Broken) Tj ET");
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 1, [{ text: "Mail: hanako@example.jp" }]);
    });
    const issues = await lintIssues(bytes, ["pdf-sensitive-info"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.part).toBe("page:2");
    expect(issues[0].message).toContain("h***@example.jp");
  });

  it("AC-03 不同行与不同栏的相邻 run 不拼接成不存在的客户信息", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [
        { text: "联系 1381234", x: 72, y: 700 },
        { text: "5678 结束", x: 72, y: 680 },
      ]);
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 1, [
        { text: "tanaka@example", x: 50, y: 700 },
        { text: ".com", x: 320, y: 700 },
      ]);
    });
    expect(await lintIssues(bytes, ["pdf-sensitive-info"])).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// AC-04 PDF 机密标识
// ---------------------------------------------------------------------------

describe("PDF AC-04 机密标识", () => {
  it("AC-04 注册规则元数据：机密性标识、content、默认关闭、不可修复", () => {
    const rule = ruleOf("pdf-confidential-mark");
    expect(rule).toMatchObject({
      id: "pdf-confidential-mark",
      label: "机密性标识",
      category: "content",
      format: "pdf",
      defaultOn: false,
      fixable: false,
    });
    expect(rule.description.length).toBeGreaterThan(0);
    expect(defaultRuleIds("pdf")).not.toContain("pdf-confidential-mark");
  });

  it("AC-04 复用同一组关键词：含任一标识时不触发", async () => {
    const marks = ["社外秘", "社内秘", "機密", "机密", "内部资料", "内部資料", "Confidential", "CONFIDENTIAL"];
    for (const mark of marks) {
      const bytes = await makePdf((pdf) => {
        pdf.addPage(A4_PAGE);
        addTextLines(pdf, 0, [{ text: mark }]);
      });
      const issues = await lintIssues(bytes, ["pdf-confidential-mark"]);
      expect(issues, mark).toHaveLength(0);
    }
  });

  it("AC-04 有可提取文本且无标识时输出 info，仅检查不修复", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "Quarterly report 2024" }]);
    });
    const issues = await lintIssues(bytes, ["pdf-confidential-mark"]);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("info");
    expect(issues[0].message).toContain("未发现机密性标识");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-confidential-mark"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-confidential-mark")).toHaveLength(0);
    expect(await lintIssues(fixed.bytes, ["pdf-confidential-mark"])).toHaveLength(1);
  });

  it("AC-04 任一页含标识即不触发", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "Quarterly report 2024" }]);
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 1, [{ text: "CONFIDENTIAL" }]);
    });
    expect(await lintIssues(bytes, ["pdf-confidential-mark"])).toHaveLength(0);
  });

  it("AC-04 整个 PDF 无可提取文本时不出 finding", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 0, "0.5 g 10 10 200 200 re f");
      pdf.addPage(A4_PAGE);
    });
    expect(await lintIssues(bytes, ["pdf-confidential-mark"])).toHaveLength(0);
  });

  it("AC-04 跨 Tj 拆分的机密标识仍能命中", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    const font = addCidFont(pdf, 0, "F1", "社外秘");
    appendPageContent(pdf, 0, `BT /F1 12 Tf 72 700 Td <${font.encode("社外")}> Tj <${font.encode("秘")}> Tj ET`);
    expect(await lintIssues(await pdf.save(), ["pdf-confidential-mark"])).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// AC-05 PDF XMP 完整清理
// ---------------------------------------------------------------------------

describe("PDF AC-05 XMP 完整清理", () => {
  const XMP =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"/>' +
    '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

  async function buildXmpPdf(): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    pdf.setTitle("季度总结");
    pdf.setAuthor("张三");
    pdf.addPage(A4_PAGE);
    const bytes = asciiBytes(XMP);
    const stream = pdf.context.stream(bytes, { Type: "Metadata", Subtype: "XML", Length: bytes.length });
    pdf.catalog.set(PDFName.of("Metadata"), pdf.context.register(stream));
    return pdf.save();
  }

  it("AC-05 修复后 XMP 包内容消失、Info 保留、重检无 finding，二次修复无变化且原字节不变", async () => {
    const bytes = await buildXmpPdf();
    const snapshot = Uint8Array.from(bytes);
    expect(findAsciiSequence(bytes, "x:xmpmeta")).toBeGreaterThan(-1);
    expect(findAsciiSequence(bytes, "rdf:RDF")).toBeGreaterThan(-1);

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-xmp-metadata"]);
    expect(Array.from(bytes)).toEqual(Array.from(snapshot));
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-xmp-metadata")).toHaveLength(1);
    expect(String.fromCharCode(...fixed.bytes.subarray(0, 5))).toBe("%PDF-");

    // No raw or decoded XMP package content may survive anywhere in the saved file.
    expect(findAsciiSequence(fixed.bytes, "x:xmpmeta")).toBe(-1);
    expect(findAsciiSequence(fixed.bytes, "rdf:RDF")).toBe(-1);
    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.xmpMetadata()).toBeUndefined();
    expect(documentContainsDecodedStreamText(reopened.document, "x:xmpmeta")).toBe(false);
    expect(documentContainsDecodedStreamText(reopened.document, "rdf:RDF")).toBe(false);

    // Info dictionary stays untouched.
    expect(reopened.metadataEntries().map((entry) => entry.field)).toContain("Author");
    expect(reopened.metadataEntries().find((entry) => entry.field === "Author")?.value).toBe("张三");
    expect(reopened.document.getTitle()).toBe("季度总结");

    expect(await lintIssues(fixed.bytes, ["pdf-xmp-metadata"])).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "sample.pdf", ["pdf-xmp-metadata"]);
    expect(second.changes.filter((change) => change.ruleId === "pdf-xmp-metadata")).toHaveLength(0);
  });

  it("AC-05 无 XMP 的文档不报告且修复无变化", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
    });
    expect(await lintIssues(bytes, ["pdf-xmp-metadata"])).toHaveLength(0);
    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-xmp-metadata"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-xmp-metadata")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// AC-06 PDF 批注展平
// ---------------------------------------------------------------------------

async function buildFlattenFixture(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage(A4_PAGE);
  pdf.addPage(A4_PAGE);
  pdf.addPage(A4_PAGE);
  addTextLines(pdf, 0, [{ text: "KeepMe" }]);
  addTextLines(pdf, 1, [{ text: "PageTwoKeep" }]);
  addTextLines(pdf, 2, [{ text: "ThirdPage" }]);

  const quads = [
    { subtype: "Highlight", y: 700, color: [1, 1, 0] },
    { subtype: "Underline", y: 680, color: [0, 0, 1] },
    { subtype: "StrikeOut", y: 660, color: [1, 0, 0] },
    { subtype: "Squiggly", y: 640, color: [0, 0.8, 0] },
  ];
  for (const quad of quads) {
    addAnnotation(pdf, 0, {
      Type: "Annot",
      Subtype: quad.subtype,
      Rect: [100, quad.y, 160, quad.y + 12],
      QuadPoints: [100, quad.y + 12, 160, quad.y + 12, 100, quad.y, 160, quad.y],
      C: quad.color,
      CA: 0.5,
    });
  }
  // Non-renderable / non-flattenable annotations must be ignored and preserved.
  addAnnotation(pdf, 0, {
    Type: "Annot",
    Subtype: "Widget",
    Rect: [10, 10, 30, 30],
    FT: "Btn",
    T: PDFString.of("Check1"),
  });
  addAnnotation(pdf, 0, {
    Type: "Annot",
    Subtype: "Link",
    Rect: [10, 50, 60, 70],
    A: { S: "URI", URI: PDFString.of("https://example.com") },
  });

  const appearanceBytes = asciiBytes("0 g 0 0 20 20 re f");
  const appearanceRef = pdf.context.register(
    pdf.context.stream(appearanceBytes, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 20, 20],
      Resources: pdf.context.obj({}),
    }),
  );
  addAnnotation(pdf, 1, {
    Type: "Annot",
    Subtype: "Stamp",
    Rect: [100, 100, 120, 120],
    AP: pdf.context.obj({ N: appearanceRef }),
  });
  addAnnotation(pdf, 1, { Type: "Annot", Subtype: "Widget", Rect: [10, 10, 30, 30] });

  addAnnotation(pdf, 2, { Type: "Annot", Subtype: "Widget", Rect: [10, 10, 30, 30] });
  addAnnotation(pdf, 2, { Type: "Annot", Subtype: "Link", Rect: [10, 50, 60, 70] });

  return pdf.save();
}

describe("PDF AC-06 批注展平", () => {
  it("AC-06 注册规则元数据：批注展平、format、默认关闭、可修复", () => {
    const rule = ruleOf("pdf-flatten-annotations");
    expect(rule).toMatchObject({
      id: "pdf-flatten-annotations",
      label: "批注展平",
      category: "format",
      format: "pdf",
      defaultOn: false,
      fixable: true,
    });
    expect(rule.description.length).toBeGreaterThan(0);
    expect(defaultRuleIds("pdf")).not.toContain("pdf-flatten-annotations");
    expect(typeof rule.fix).toBe("function");
  });

  it("AC-06 报告存在可展平批注的页面与数量，忽略 Widget、链接与无可展平批注页", async () => {
    const issues = await lintIssues(await buildFlattenFixture(), ["pdf-flatten-annotations"]);
    expect(issues).toHaveLength(2);
    const first = issues.find((issue) => issue.location?.part === "page:1");
    const second = issues.find((issue) => issue.location?.part === "page:2");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first!.severity).toBe("info");
    expect(second!.severity).toBe("info");
    expect(first!.message + "\n" + (first!.detail ?? "")).toContain("4");
    expect(second!.message + "\n" + (second!.detail ?? "")).toContain("1");
    expect(issues.some((issue) => issue.location?.part === "page:3")).toBe(false);
  });

  it("AC-06 修复后批注图形进入内容流、对应批注移除、不可展平批注保留、重检无 finding、二次修复幂等", async () => {
    const original = await buildFlattenFixture();
    const snapshot = Uint8Array.from(original);

    const fixed = await fixOfficeFile(original, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations").length).toBeGreaterThan(0);
    // The original file must stay byte-for-byte unchanged.
    expect(Array.from(original)).toEqual(Array.from(snapshot));

    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0).sort()).toEqual(["Link", "Widget"]);
    expect(annotationSubtypes(fixedDoc, 1).sort()).toEqual(["Widget"]);
    expect(annotationSubtypes(fixedDoc, 2).sort()).toEqual(["Link", "Widget"]);

    // Assert directly on the page's own /Contents streams (not on merged Form XObject resources).
    const page1Content = pageContentText(fixedDoc, 0);
    expect(page1Content).toContain("KeepMe");
    const page1Paints = pageContentPaints(fixedDoc, 0);
    expect(page1Paints.length).toBeGreaterThanOrEqual(4);

    const highlight = page1Paints.find((paint) => paint.kind === "fill" && colorsMatch(paint.color, [1, 1, 0]));
    expect(highlight, "Highlight 应以填充矩形绘制").toBeDefined();
    expect(highlight!.minX).toBeCloseTo(100, 1);
    expect(highlight!.minY).toBeCloseTo(700, 1);
    expect(highlight!.maxX).toBeCloseTo(160, 1);
    expect(highlight!.maxY).toBeCloseTo(712, 1);
    expect(highlight!.alpha).toBeCloseTo(0.5, 2);

    const underline = page1Paints.find((paint) => paint.kind === "stroke" && colorsMatch(paint.color, [0, 0, 1]));
    expect(underline, "Underline 应以描边绘制").toBeDefined();
    expect(underline!.minX).toBeCloseTo(100, 1);
    expect(underline!.maxX).toBeCloseTo(160, 1);
    expect(underline!.minY).toBeGreaterThanOrEqual(680);
    expect(underline!.maxY).toBeLessThanOrEqual(692);

    const strikeOut = page1Paints.find((paint) => paint.kind === "stroke" && colorsMatch(paint.color, [1, 0, 0]));
    expect(strikeOut, "StrikeOut 应以描边绘制").toBeDefined();
    expect(strikeOut!.minX).toBeCloseTo(100, 1);
    expect(strikeOut!.maxX).toBeCloseTo(160, 1);
    expect(strikeOut!.minY).toBeGreaterThanOrEqual(660);
    expect(strikeOut!.maxY).toBeLessThanOrEqual(672);

    const squiggly = page1Paints.find((paint) => paint.kind === "stroke" && colorsMatch(paint.color, [0, 0.8, 0]));
    expect(squiggly, "Squiggly 应以描边绘制").toBeDefined();
    expect(squiggly!.minX).toBeCloseTo(100, 1);
    expect(squiggly!.maxX).toBeCloseTo(160, 1);
    expect(squiggly!.minY).toBeGreaterThanOrEqual(640);
    expect(squiggly!.maxY).toBeLessThanOrEqual(652);

    const page2Content = pageContentText(fixedDoc, 1);
    expect(page2Content).toContain("PageTwoKeep");
    expect(page2Content).toMatch(/\/\S+\s+Do\b/);
    // The Stamp appearance stream itself contains "re f"; parsing only /Contents keeps that
    // appearance content from being mistaken for a flattened drawing instruction.
    expect(pageContentPaints(fixedDoc, 1)).toHaveLength(0);
    const page2Placements = pageContentXObjectPlacements(fixedDoc, 1);
    expect(page2Placements).toHaveLength(1);
    expect(page2Placements[0].minX).toBeCloseTo(100, 1);
    expect(page2Placements[0].minY).toBeCloseTo(100, 1);
    expect(page2Placements[0].maxX).toBeCloseTo(120, 1);
    expect(page2Placements[0].maxY).toBeCloseTo(120, 1);
    expect(page2Placements[0].streamText).toContain("0 0 20 20 re f");

    expect(await lintIssues(fixed.bytes, ["pdf-flatten-annotations"])).toHaveLength(0);

    const second = await fixOfficeFile(fixed.bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(second.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);

    // Original annotations remain intact in the untouched original bytes.
    const originalDoc = await PDFDocument.load(snapshot);
    expect(annotationSubtypes(originalDoc, 0)).toHaveLength(6);
    expect(annotationSubtypes(originalDoc, 1)).toHaveLength(2);
    expect(annotationSubtypes(originalDoc, 2)).toHaveLength(2);
  });

  it("AC-06 只有 Widget、链接或没有批注的文档不报告且修复不改动", async () => {
    const onlyNonRenderable = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "OnlyForms" }]);
      addAnnotation(pdf, 0, { Type: "Annot", Subtype: "Widget", Rect: [10, 10, 30, 30] });
      addAnnotation(pdf, 0, { Type: "Annot", Subtype: "Link", Rect: [10, 50, 60, 70] });
    });
    expect(await lintIssues(onlyNonRenderable, ["pdf-flatten-annotations"])).toHaveLength(0);
    const fixed = await fixOfficeFile(onlyNonRenderable, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0).sort()).toEqual(["Link", "Widget"]);

    const plain = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "NoAnnots" }]);
    });
    expect(await lintIssues(plain, ["pdf-flatten-annotations"])).toHaveLength(0);
  });

  it("AC-06 零面积 Rect 与 QuadPoints 的批注不报告、不删除", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "ZeroArea" }]);
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 160, 712],
        QuadPoints: [120, 706, 120, 706, 120, 706, 120, 706],
        C: [1, 1, 0],
        CA: 0.5,
      });
      const appearance = pdf.context.register(
        pdf.context.stream(asciiBytes("0 g 0 0 10 10 re f"), {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 10, 10],
          Resources: pdf.context.obj({}),
        }),
      );
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [200, 200, 200, 200],
        AP: pdf.context.obj({ N: appearance }),
      });
    });

    expect(await lintIssues(bytes, ["pdf-flatten-annotations"])).toHaveLength(0);
    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0).sort()).toEqual(["Highlight", "Stamp"]);
    expect(pageContentPaints(fixedDoc, 0)).toHaveLength(0);
  });

  it("AC-06 带 /Matrix 的外观流按 Matrix 绘制", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "MatrixPage" }]);
      const appearance = pdf.context.register(
        pdf.context.stream(asciiBytes("0 g 0 0 2 2 re f"), {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 10, 10],
          Matrix: [1, 0, 0, 1, 5, 5],
          Resources: pdf.context.obj({}),
        }),
      );
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 140, 140],
        AP: pdf.context.obj({ N: appearance }),
      });
    });

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations").length).toBeGreaterThan(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0)).toEqual([]);
    const placements = pageContentXObjectPlacements(fixedDoc, 0);
    expect(placements).toHaveLength(1);
    // BBox [0,0,10,10] through Matrix [1,0,0,1,5,5] is [5,5,15,15] and must map onto Rect [100,100,140,140].
    expect(placements[0].minX).toBeCloseTo(100, 1);
    expect(placements[0].minY).toBeCloseTo(100, 1);
    expect(placements[0].maxX).toBeCloseTo(140, 1);
    expect(placements[0].maxY).toBeCloseTo(140, 1);
    expect(placements[0].streamText).toContain("re");
    expect(placements[0].streamText).toContain("f");
  });

  it("AC-06 批注 /CA 透明度作用于外观流", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "AlphaPage" }]);
      const appearance = pdf.context.register(
        pdf.context.stream(asciiBytes("0 g 0 0 20 20 re f"), {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 20, 20],
          Resources: pdf.context.obj({}),
        }),
      );
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 120, 120],
        CA: 0.5,
        AP: pdf.context.obj({ N: appearance }),
      });
    });

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations").length).toBeGreaterThan(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    const placements = pageContentXObjectPlacements(fixedDoc, 0);
    expect(placements).toHaveLength(1);
    expect(placements[0].minX).toBeCloseTo(100, 1);
    expect(placements[0].minY).toBeCloseTo(100, 1);
    expect(placements[0].maxX).toBeCloseTo(120, 1);
    expect(placements[0].maxY).toBeCloseTo(120, 1);
    expect(Math.min(placements[0].fillAlpha, placements[0].strokeAlpha)).toBeCloseTo(0.5, 2);
  });

  it("AC-06 /AP /N 为状态字典时按 /AS 选择对应状态流", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "StatePage" }]);
      const createState = (content: string) =>
        pdf.context.register(
          pdf.context.stream(asciiBytes(content), {
            Type: "XObject",
            Subtype: "Form",
            BBox: [0, 0, 10, 10],
            Resources: pdf.context.obj({}),
          }),
        );
      const off = createState("1 0 0 rg 0 0 10 10 re f");
      const on = createState("0 0 1 rg 0 0 10 10 re f");
      // Insert /Off first so a naive "first state" picker chooses the wrong stream.
      const states = pdf.context.obj({ Off: off, On: on });
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 140, 140],
        AS: "On",
        AP: pdf.context.obj({ N: states }),
      });
    });

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations").length).toBeGreaterThan(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0)).toEqual([]);
    const placements = pageContentXObjectPlacements(fixedDoc, 0);
    expect(placements).toHaveLength(1);
    expect(placements[0].minX).toBeCloseTo(100, 1);
    expect(placements[0].minY).toBeCloseTo(100, 1);
    expect(placements[0].maxX).toBeCloseTo(140, 1);
    expect(placements[0].maxY).toBeCloseTo(140, 1);
    expect(placements[0].streamText).toContain("0 0 1 rg");
    expect(placements[0].streamText).not.toContain("1 0 0 rg");
  });

  it("AC-06 Hidden 与 NoView 标志的批注保留不报告", async () => {
    // PDF 32000-1 Table 165: annotation flags use the standard /F key
    // (integer bit flags): Invisible=1, Hidden=2, NoView=32.
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "Flagged" }]);
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 160, 712],
        QuadPoints: [100, 712, 160, 712, 100, 700, 160, 700],
        C: [1, 1, 0],
        F: 2,
      });
      const appearance = pdf.context.register(
        pdf.context.stream(asciiBytes("0 g 0 0 10 10 re f"), {
          Type: "XObject",
          Subtype: "Form",
          BBox: [0, 0, 10, 10],
          Resources: pdf.context.obj({}),
        }),
      );
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 120, 120],
        F: 32,
        AP: pdf.context.obj({ N: appearance }),
      });
    });

    expect(await lintIssues(bytes, ["pdf-flatten-annotations"])).toHaveLength(0);
    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0).sort()).toEqual(["Highlight", "Stamp"]);
    expect(pageContentPaints(fixedDoc, 0)).toHaveLength(0);
  });

  it("AC-06 超过 12 页有可展平批注时报告与修复覆盖所有页", async () => {
    const pageCount = 15;
    const bytes = await makePdf((pdf) => {
      for (let index = 0; index < pageCount; index += 1) {
        pdf.addPage(A4_PAGE);
        addTextLines(pdf, index, [{ text: "Page" + (index + 1) }]);
        addAnnotation(pdf, index, {
          Type: "Annot",
          Subtype: "Highlight",
          Rect: [100, 700, 160, 712],
          QuadPoints: [100, 712, 160, 712, 100, 700, 160, 700],
          C: [1, 1, 0],
          CA: 0.5,
        });
      }
    });

    const issues = await lintIssues(bytes, ["pdf-flatten-annotations"]);
    expect(issues).toHaveLength(pageCount);
    const parts = issues
      .map((issue) => issue.location?.part ?? "")
      .sort((left, right) => Number(left.split(":")[1]) - Number(right.split(":")[1]));
    expect(parts).toEqual(Array.from({ length: pageCount }, (_, index) => "page:" + (index + 1)));

    const fixed = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations").length).toBeGreaterThanOrEqual(
      pageCount,
    );
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    for (let index = 0; index < pageCount; index += 1) {
      expect(annotationSubtypes(fixedDoc, index), "page " + (index + 1)).toEqual([]);
      expect(
        pageContentPaints(fixedDoc, index).some((paint) => paint.kind === "fill"),
        "page " + (index + 1),
      ).toBe(true);
    }
    expect(await lintIssues(fixed.bytes, ["pdf-flatten-annotations"])).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    expect(second.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
  });

  it("AC-06 默认规则 ID 修复时不修改批注，仅显式启用才处理", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addTextLines(pdf, 0, [{ text: "DefaultRules" }]);
      addAnnotation(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 160, 712],
        QuadPoints: [100, 712, 160, 712, 100, 700, 160, 700],
        C: [1, 1, 0],
        CA: 0.5,
      });
    });

    const defaultIds = defaultRuleIds("pdf");
    expect(defaultIds).not.toContain("pdf-flatten-annotations");
    const fixed = await fixOfficeFile(bytes, "sample.pdf", defaultIds);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0)).toEqual(["Highlight"]);
    expect(pageContentPaints(fixedDoc, 0)).toHaveLength(0);

    const flattened = await fixOfficeFile(bytes, "sample.pdf", ["pdf-flatten-annotations"]);
    const flattenedDoc = await PDFDocument.load(flattened.bytes);
    expect(annotationSubtypes(flattenedDoc, 0)).toEqual([]);
  });
});

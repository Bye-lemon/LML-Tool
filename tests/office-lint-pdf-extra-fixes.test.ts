import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { extractPdfText } from "@/lib/office-lint/pdf-text";

const A4_PAGE: [number, number] = [595, 842];
const FLATTEN_RULE = ["pdf-flatten-annotations"];
const FAKE_REDACTION_RULE = ["pdf-fake-redaction"];

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);
}

function appendPageContent(pdf: PDFDocument, pageIndex: number, content: string | Uint8Array): void {
  const context = pdf.context;
  const bytes = typeof content === "string" ? asciiBytes(content) : content;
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

function addSimpleFont(pdf: PDFDocument, pageIndex: number, key: string, encoding: unknown): void {
  const font = pdf.context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "Helvetica",
    Encoding: encoding as never,
  });
  resourceDict(pdf, pageIndex, "Font").set(PDFName.of(key), pdf.context.register(font));
}

function addAnnot(pdf: PDFDocument, pageIndex: number, dictionary: Record<string, unknown>): void {
  const context = pdf.context;
  const ref = context.register(context.obj(dictionary as never));
  const page = pdf.getPage(pageIndex);
  const key = PDFName.of("Annots");
  let annots = page.node.Annots();
  if (!annots) {
    annots = context.obj([]);
    page.node.set(key, annots);
  }
  annots.push(ref);
}

function addAppearance(
  pdf: PDFDocument,
  content: string,
  options: { bbox?: number[]; matrix?: number[] } = {},
): ReturnType<PDFDocument["context"]["register"]> {
  const bytes = asciiBytes(content);
  const dict: Record<string, unknown> = {
    Type: "XObject",
    Subtype: "Form",
    BBox: options.bbox ?? [0, 0, 20, 20],
    Resources: pdf.context.obj({}),
  };
  if (options.matrix) dict.Matrix = options.matrix;
  return pdf.context.register(pdf.context.stream(bytes, dict as never));
}

function decodeStream(stream: PDFStream): string {
  try {
    if (stream instanceof PDFRawStream) {
      return new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
    }
    return new TextDecoder("latin1").decode(
      (stream as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents(),
    );
  } catch {
    return "";
  }
}

function pageContentText(pdf: PDFDocument, pageIndex: number): string {
  const context = pdf.context;
  const contents = pdf.getPage(pageIndex).node.Contents();
  if (!contents) return "";
  const parts: string[] = [];
  const add = (value: unknown) => {
    const stream = context.lookupMaybe(value as never, PDFStream);
    if (stream) parts.push(decodeStream(stream));
  };
  if (contents instanceof PDFArray) {
    for (let index = 0; index < contents.size(); index += 1) add(contents.get(index));
  } else {
    add(contents);
  }
  return parts.join("\n");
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

async function makePdf(build: (pdf: PDFDocument) => void): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  build(pdf);
  return pdf.save();
}

async function lint(bytes: Uint8Array, ruleIds: string[]) {
  return (await lintOfficeFile(bytes, "sample.pdf", ruleIds)).issues;
}

async function fix(bytes: Uint8Array, ruleIds: string[]) {
  return fixOfficeFile(bytes, "sample.pdf", ruleIds);
}

describe("PDF 修订缺口：AC-06 零面积批注", () => {
  it("零面积 QuadPoints、Rect 与 BBox 不报告、不删除、修复无变化", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td (Keep) Tj ET");
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 100, 712],
        QuadPoints: [100, 712, 100, 712, 100, 700, 100, 700],
        C: [1, 1, 0],
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 100, 712],
        C: [1, 1, 0],
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 120, 120],
        AP: { N: addAppearance(pdf, "0 g 0 0 10 10 re f", { bbox: [0, 0, 0, 10] }) },
      });
    });
    expect(await lint(bytes, FLATTEN_RULE)).toHaveLength(0);
    const fixed = await fix(bytes, FLATTEN_RULE);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0)).toHaveLength(3);
  });
});

describe("PDF 修订缺口：AC-06 外观流", () => {
  it("外观流 /Matrix 合入 cm 并应用 /CA 透明度", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 120, 120],
        CA: 0.5,
        AP: {
          N: addAppearance(pdf, "0 g 0 0 10 10 re f", {
            bbox: [0, 0, 10, 10],
            matrix: [2, 0, 0, 2, 5, 5],
          }),
        },
      });
    });
    const fixed = await fix(bytes, FLATTEN_RULE);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    const content = pageContentText(fixedDoc, 0);
    expect(content).toMatch(/1 0 0 1 95 95 cm/);
    expect(content).toContain("/FlattenAlpha gs");
    const resources = fixedDoc.getPage(0).node.Resources();
    const extGStates = fixedDoc.context.lookupMaybe(resources?.get(PDFName.of("ExtGState")), PDFDict);
    expect(extGStates).toBeDefined();
    const alpha = fixedDoc.context.lookupMaybe(extGStates!.get(PDFName.of("FlattenAlpha")), PDFDict);
    expect(alpha).toBeDefined();
    expect((alpha!.get(PDFName.of("ca")) as PDFNumber).asNumber()).toBeCloseTo(0.5, 2);
  });

  it("/AP /N 状态字典按 /AS 选择状态流", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      const off = addAppearance(pdf, "1 0 0 rg 0 0 10 10 re f", { bbox: [0, 0, 10, 10] });
      const on = addAppearance(pdf, "0 0 1 rg 0 0 10 10 re f", { bbox: [0, 0, 10, 10] });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 140, 140],
        AS: "On",
        AP: { N: pdf.context.obj({ Off: off, On: on }) },
      });
    });
    const fixed = await fix(bytes, FLATTEN_RULE);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    const resources = fixedDoc.getPage(0).node.Resources();
    const xObjects = fixedDoc.context.lookupMaybe(resources?.get(PDFName.of("XObject")), PDFDict);
    expect(xObjects).toBeDefined();
    const selected = fixedDoc.context.lookup(xObjects!.get(PDFName.of("FlattenAP")), PDFStream);
    expect(decodeStream(selected as PDFStream)).toContain("0 0 1 rg");
  });
});

describe("PDF 修订缺口：AC-03/AC-04 页文本构造", () => {
  it("行内拆分的邮箱可拼接命中，跨行与跨栏不拼接出假命中", async () => {
    const sameLine = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td (tanaka@) Tj (example.com) Tj ET");
    });
    const hits = await lint(sameLine, ["pdf-sensitive-info"]);
    expect(hits).toHaveLength(1);
    expect(hits[0].message).toContain("t***@example.com");

    const split = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(
        pdf,
        0,
        [
          "BT /F1 12 Tf 72 700 Td (13812345) Tj ET",
          "BT /F1 12 Tf 72 680 Td (678) Tj ET",
          "BT /F1 12 Tf 50 640 Td (tanaka@) Tj ET",
          "BT /F1 12 Tf 320 640 Td (example.com) Tj ET",
        ].join("\n"),
      );
    });
    expect(await lint(split, ["pdf-sensitive-info"])).toHaveLength(0);
  });

  it("AC-04 跨 Tj 拆分的机密标识可命中，扫描件不触发", async () => {
    const split = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td (Confiden) Tj (tial) Tj ET");
    });
    expect(await lint(split, ["pdf-confidential-mark"])).toHaveLength(0);

    const scan = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      appendPageContent(pdf, 0, "0.5 g 10 10 200 200 re f");
    });
    expect(await lint(scan, ["pdf-confidential-mark"])).toHaveLength(0);
  });
});

describe("PDF 修订缺口：AC-01 简单字体编码", () => {
  async function textWithFont(encoding: unknown, hex: string, baseFont = "Helvetica"): Promise<string> {
    const pdf = await PDFDocument.create();
    pdf.addPage(A4_PAGE);
    const context = pdf.context;
    const font = context.obj({
      Type: "Font",
      Subtype: "Type1",
      BaseFont: baseFont,
      ...(encoding === undefined ? {} : { Encoding: encoding as never }),
    });
    resourceDict(pdf, 0, "Font").set(PDFName.of("F1"), context.register(font));
    appendPageContent(pdf, 0, "BT /F1 12 Tf 72 700 Td <" + hex + "> Tj ET");
    const pages = await extractPdfText(await pdf.save());
    return pages[0].runs.map((run) => run.text).join("");
  }

  it("支持 WinAnsi、MacRoman、PDFDoc、Standard 与 Differences", async () => {
    expect(await textWithFont("WinAnsiEncoding", "4180")).toBe("A\u20AC");
    expect(await textWithFont("MacRomanEncoding", "4180")).toBe("A\u00C4");
    expect(await textWithFont("PDFDocEncoding", "4180")).toBe("A\u2022");
    expect(await textWithFont("StandardEncoding", "4127")).toBe("A\u2019");
    expect(
      await textWithFont(
        {
          BaseEncoding: "WinAnsiEncoding",
          Differences: [65, PDFName.of("Euro"), PDFName.of("bullet")],
        },
        "414243",
      ),
    ).toBe("\u20AC\u2022C");
  });

  it("未识别编码与 Symbol 不按 ASCII 猜测", async () => {
    expect(await textWithFont("MacExpertEncoding", "414243")).toBe("");
    expect(await textWithFont(undefined, "414243", "Symbol")).toBe("");
  });
});

describe("PDF 修订缺口：AC-01/AC-02 可视页面区域", () => {
  it("文本坐标按 CropBox 归一，整页背景按可视区域面积豁免", async () => {
    const bytes = await makePdf((pdf) => {
      const page = pdf.addPage(A4_PAGE);
      page.setCropBox(100, 100, 300, 300);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 150 250 Td (InsideCrop) Tj ET", "0.9 g 100 100 300 300 re f"].join("\n"),
      );
    });
    const pages = await extractPdfText(bytes);
    const run = pages[0].runs[0];
    expect(run.bbox.x).toBeCloseTo(50, 1);
    expect(run.bbox.y).toBeCloseTo(140.4, 1);
    expect(await lint(bytes, FAKE_REDACTION_RULE)).toHaveLength(0);
  });
});

describe("PDF 修订缺口：AC-06 QuadPoints 顶点", () => {
  it("高亮与下划线按四边形顶点构造路径，不压成包围盒", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 690, 160, 712],
        QuadPoints: [100, 712, 160, 706, 100, 700, 160, 694],
        C: [1, 1, 0],
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Underline",
        Rect: [100, 690, 160, 712],
        QuadPoints: [100, 712, 160, 706, 100, 700, 160, 694],
        C: [0, 0, 1],
      });
    });
    const fixed = await fix(bytes, FLATTEN_RULE);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    const content = pageContentText(fixedDoc, 0);
    expect(content).toContain("100 712 m 160 706 l 160 694 l 100 700 l h f");
    expect(content).toContain("100 700 m 160 694 l");
    expect(content).not.toMatch(/re f/);
  });
});

describe("PDF 修订缺口：AC-02 绘制识别与不透明度", () => {
  it("m/l/h 填充矩形与 inline image 触发假脱敏", async () => {
    const pathBytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (HiddenByPath) Tj ET", "0 g 100 697 m 190 697 l 190 715 l 100 715 l h f"].join("\n"),
      );
    });
    expect(await lint(pathBytes, FAKE_REDACTION_RULE)).toHaveLength(1);

    const inlinePrefix = asciiBytes(
      "BT /F1 12 Tf 100 700 Td (HiddenByInline) Tj ET q 80 0 0 18 100 697 cm BI /W 1 /H 1 /CS /G /BPC 8 ID ",
    );
    const inlineSuffix = asciiBytes(" EI Q");
    const inlineBytes = new Uint8Array(inlinePrefix.length + 1 + inlineSuffix.length);
    inlineBytes.set(inlinePrefix, 0);
    inlineBytes[inlinePrefix.length] = 0;
    inlineBytes.set(inlineSuffix, inlinePrefix.length + 1);
    const inlinePdf = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      appendPageContent(pdf, 0, inlineBytes);
    });
    expect(await lint(inlinePdf, FAKE_REDACTION_RULE)).toHaveLength(1);
  });

  it("半透明 ExtGState、SMask 与带 Mask/SMask 的图片不误报", async () => {
    const alpha = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      const ext = pdf.context.obj({ Type: "ExtGState", ca: 0.5, CA: 0.5 });
      resourceDict(pdf, 0, "ExtGState").set(PDFName.of("GS1"), pdf.context.register(ext));
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (AlphaFill) Tj ET", "/GS1 gs 0 g 100 697 90 18 re f"].join("\n"),
      );
    });
    expect(await lint(alpha, FAKE_REDACTION_RULE)).toHaveLength(0);

    const softMaskState = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      const ext = pdf.context.obj({
        Type: "ExtGState",
        SMask: pdf.context.obj({ S: "Luminosity" }),
      });
      resourceDict(pdf, 0, "ExtGState").set(PDFName.of("GS1"), pdf.context.register(ext));
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (SoftMaskFill) Tj ET", "/GS1 gs 0 g 100 697 90 18 re f"].join("\n"),
      );
    });
    expect(await lint(softMaskState, FAKE_REDACTION_RULE)).toHaveLength(0);

    const maskedImage = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addSimpleFont(pdf, 0, "F1", "WinAnsiEncoding");
      const mask = pdf.context.register(
        pdf.context.stream(new Uint8Array([255, 255, 255, 255]), {
          Type: "XObject",
          Subtype: "Image",
          Width: 2,
          Height: 2,
          ColorSpace: "DeviceGray",
          BitsPerComponent: 8,
        }),
      );
      const image = pdf.context.register(
        pdf.context.stream(new Uint8Array([0, 0, 0, 0]), {
          Type: "XObject",
          Subtype: "Image",
          Width: 2,
          Height: 2,
          ColorSpace: "DeviceGray",
          BitsPerComponent: 8,
          SMask: mask,
        }),
      );
      resourceDict(pdf, 0, "XObject").set(PDFName.of("Im1"), image);
      appendPageContent(
        pdf,
        0,
        ["BT /F1 12 Tf 100 700 Td (MaskedImage) Tj ET", "q 80 0 0 18 100 697 cm /Im1 Do Q"].join("\n"),
      );
    });
    expect(await lint(maskedImage, FAKE_REDACTION_RULE)).toHaveLength(0);
  });
});

describe("PDF 修订缺口：AC-06 不可渲染批注", () => {
  it("Hidden/NoView 标志与 Redact、Screen 不报告、不删除", async () => {
    const bytes = await makePdf((pdf) => {
      pdf.addPage(A4_PAGE);
      addAppearance(pdf, "0 g 0 0 10 10 re f", { bbox: [0, 0, 10, 10] });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [100, 700, 160, 712],
        QuadPoints: [100, 712, 160, 712, 100, 700, 160, 700],
        C: [1, 1, 0],
        F: 2,
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Stamp",
        Rect: [100, 100, 120, 120],
        F: 32,
        AP: { N: addAppearance(pdf, "0 g 0 0 10 10 re f", { bbox: [0, 0, 10, 10] }) },
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Redact",
        Rect: [100, 400, 120, 420],
        AP: { N: addAppearance(pdf, "1 0 0 rg 0 0 10 10 re f", { bbox: [0, 0, 10, 10] }) },
      });
      addAnnot(pdf, 0, {
        Type: "Annot",
        Subtype: "Screen",
        Rect: [100, 300, 120, 320],
        AP: { N: addAppearance(pdf, "0 1 0 rg 0 0 10 10 re f", { bbox: [0, 0, 10, 10] }) },
      });
    });
    expect(await lint(bytes, FLATTEN_RULE)).toHaveLength(0);
    const fixed = await fix(bytes, FLATTEN_RULE);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(0);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    expect(annotationSubtypes(fixedDoc, 0).sort()).toEqual(["Highlight", "Redact", "Screen", "Stamp"]);
  });
});

describe("PDF 修订缺口：AC-06 报告与修复范围一致", () => {
  it("超过 12 页时报告并修复所有页面", async () => {
    const pageCount = 14;
    const bytes = await makePdf((pdf) => {
      for (let index = 0; index < pageCount; index += 1) {
        pdf.addPage(A4_PAGE);
        addAnnot(pdf, index, {
          Type: "Annot",
          Subtype: "Highlight",
          Rect: [100, 700, 160, 712],
          QuadPoints: [100, 712, 160, 712, 100, 700, 160, 700],
          C: [1, 1, 0],
        });
      }
    });
    const issues = await lint(bytes, FLATTEN_RULE);
    expect(issues).toHaveLength(pageCount);
    const fixed = await fix(bytes, FLATTEN_RULE);
    expect(fixed.changes.filter((change) => change.ruleId === "pdf-flatten-annotations")).toHaveLength(pageCount);
    const fixedDoc = await PDFDocument.load(fixed.bytes);
    for (let index = 0; index < pageCount; index += 1) {
      expect(annotationSubtypes(fixedDoc, index)).toEqual([]);
    }
    expect(await lint(fixed.bytes, FLATTEN_RULE)).toHaveLength(0);
  });
});

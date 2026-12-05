import { PDFDocument, PDFHexString, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { RULE_BY_ID, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { PdfDocument, hasEncryptMarker } from "@/lib/office-lint/pdf";
import { PDF_RULES } from "@/lib/office-lint/rules/pdf";
import type { LintIssue, RuleDefinition } from "@/lib/office-lint/types";

const PDF_RULE_IDS = [
  "pdf-metadata",
  "pdf-embedded-fonts",
  "pdf-bookmarks",
  "pdf-initial-view",
  "pdf-annotations",
  "pdf-mixed-page-size",
  "pdf-image-weight",
  "pdf-encrypted",
] as const;

const DEFAULT_PAGE_SIZE: [number, number] = [595, 842];

interface PdfFixtureOptions {
  pages?: number;
  pageSize?: (index: number) => [number, number];
  metadata?: boolean;
  outlines?: boolean;
}

function pdfRule(id: string): RuleDefinition<PdfDocument> {
  const rule = PDF_RULES.find((candidate) => candidate.id === id);
  if (!rule) throw new Error(`PDF 规则缺失：${id}`);
  return rule;
}

function addOutlines(pdf: PDFDocument): void {
  const context = pdf.context;
  const outlines = context.obj({ Type: "Outlines", Count: 1 });
  const outlinesRef = context.register(outlines);
  const item = context.obj({ Title: PDFHexString.fromText("第一章"), Parent: outlinesRef });
  outlines.set(PDFName.of("First"), context.register(item));
  pdf.catalog.set(PDFName.of("Outlines"), outlinesRef);
}

function addEmptyOutlines(pdf: PDFDocument): void {
  pdf.catalog.set(PDFName.of("Outlines"), pdf.context.register(pdf.context.obj({ Type: "Outlines" })));
}

async function buildDocument(options: PdfFixtureOptions = {}): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  if (options.metadata) {
    pdf.setTitle("季度总结");
    pdf.setAuthor("张三");
    pdf.setSubject("客户内部资料");
    pdf.setCreator("Word 2019");
    pdf.setKeywords(["机密", "客户"]);
  }
  const pageCount = options.pages ?? 2;
  for (let index = 0; index < pageCount; index += 1) {
    const size = options.pageSize ? options.pageSize(index) : DEFAULT_PAGE_SIZE;
    pdf.addPage(size);
  }
  if (options.outlines) addOutlines(pdf);
  return pdf;
}

async function buildBytes(options: PdfFixtureOptions = {}): Promise<Uint8Array> {
  const pdf = await buildDocument(options);
  return pdf.save();
}

async function lintIssues(bytes: Uint8Array): Promise<LintIssue[]> {
  const report = await lintOfficeFile(bytes, "sample.pdf", PDF_RULE_IDS);
  return report.issues;
}

function issuesFor(issues: LintIssue[], ruleId: string): LintIssue[] {
  return issues.filter((issue) => issue.ruleId === ruleId);
}

function findSequence(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  for (let index = from; index + needle.length <= haystack.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
  }
  return -1;
}

function findLastSequence(haystack: Uint8Array, needle: Uint8Array): number {
  let found = -1;
  let from = 0;
  for (;;) {
    const index = findSequence(haystack, needle, from);
    if (index < 0) return found;
    found = index;
    from = index + 1;
  }
}

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** Injects `/Encrypt` into the classic trailer, producing a minimal encrypted-looking sample. */
function markEncrypted(bytes: Uint8Array): Uint8Array {
  const trailerIndex = findLastSequence(bytes, asciiBytes("trailer"));
  if (trailerIndex < 0) throw new Error("未找到经典 trailer，无法构造加密样例");
  const dictionaryIndex = findSequence(bytes, asciiBytes("<<"), trailerIndex);
  if (dictionaryIndex < 0) throw new Error("未找到 trailer 字典");
  const insertion = asciiBytes("/Encrypt << /Filter /Standard /V 1 /R 2 >> ");
  const insertAt = dictionaryIndex + 2;
  const patched = new Uint8Array(bytes.length + insertion.length);
  patched.set(bytes.subarray(0, insertAt), 0);
  patched.set(insertion, insertAt);
  patched.set(bytes.subarray(insertAt), insertAt + insertion.length);
  return patched;
}

describe("PDF rules", () => {
  it("registers the base rules with unique ids and pinned fixable flags", () => {
    expect(PDF_RULES.length).toBeGreaterThanOrEqual(PDF_RULE_IDS.length);
    const ids = PDF_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of PDF_RULE_IDS) expect(ids).toContain(id);
    for (const rule of PDF_RULES) {
      expect(rule.format).toBe("pdf");
    }
    expect(RULE_BY_ID.get("pdf-metadata")?.fixable).toBe(true);
    expect(RULE_BY_ID.get("pdf-initial-view")?.fixable).toBe(true);
    expect(RULE_BY_ID.get("pdf-encrypted")?.fixable).toBe(false);
  });
});

describe("pdf-metadata", () => {
  it("reports identifying Info entries, clears them on fix and keeps the title", async () => {
    const bytes = await buildBytes({ pages: 2, metadata: true });
    const issues = await lintIssues(bytes);
    const metadataIssues = issuesFor(issues, "pdf-metadata");
    expect(metadataIssues).toHaveLength(1);
    expect(metadataIssues[0].severity).toBe("warning");
    expect(metadataIssues[0].message).toContain("张三");
    expect(metadataIssues[0].location?.part).toBe("info");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", PDF_RULE_IDS);
    expect(fixed.changes.some((change) => change.ruleId === "pdf-metadata")).toBe(true);
    expect(String.fromCharCode(...fixed.bytes.subarray(0, 5))).toBe("%PDF-");

    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.metadataEntries()).toEqual([]);
    expect(reopened.document.getTitle()).toBe("季度总结");
    expect(issuesFor(await lintIssues(fixed.bytes), "pdf-metadata")).toHaveLength(0);

    const reloaded = await PDFDocument.load(fixed.bytes);
    expect(reloaded.getPageCount()).toBe(2);

    const secondFix = await fixOfficeFile(fixed.bytes, "sample.pdf", PDF_RULE_IDS);
    expect(secondFix.changes).toHaveLength(0);
  });
});

describe("pdf-embedded-fonts", () => {
  it("reports unembedded standard-14 fonts on pages that use them", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const firstPage = pdf.addPage();
    firstPage.drawText("Hello PDF", { x: 40, y: 780, size: 12, font });
    pdf.addPage();
    const bytes = await pdf.save();

    const fontIssues = issuesFor(await lintIssues(bytes), "pdf-embedded-fonts");
    expect(fontIssues).toHaveLength(1);
    expect(fontIssues[0].severity).toBe("warning");
    expect(fontIssues[0].location?.part).toBe("page:1");
    expect(fontIssues[0].message).toContain("Helvetica");
    expect(fontIssues[0].message).toContain("标准 14 字体");
  });

  it("walks Type0 DescendantFonts and accepts fonts carrying a FontFile program", async () => {
    const pdf = await PDFDocument.create();
    const context = pdf.context;

    const missingPage = pdf.addPage();
    const missingResources = context.obj({});
    const missingFonts = context.obj({});
    const missingDescriptor = context.obj({ Type: "FontDescriptor", FontName: "NotoSansCJK" });
    const cidFont = context.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: "NotoSansCJK",
      FontDescriptor: missingDescriptor,
    });
    const type0Font = context.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "NotoSansCJK",
      Encoding: "Identity-H",
      DescendantFonts: [cidFont],
    });
    missingFonts.set(PDFName.of("F1"), context.register(type0Font));
    missingResources.set(PDFName.of("Font"), missingFonts);
    missingPage.node.set(PDFName.of("Resources"), missingResources);

    const embeddedPage = pdf.addPage();
    const embeddedResources = context.obj({});
    const embeddedFonts = context.obj({});
    const fontFileRef = context.register(context.stream(new Uint8Array([0, 1, 2, 3]), { Length: 4 }));
    const embeddedDescriptor = context.obj({
      Type: "FontDescriptor",
      FontName: "CustomSans",
      FontFile2: fontFileRef,
    });
    const embeddedFont = context.obj({
      Type: "Font",
      Subtype: "TrueType",
      BaseFont: "CustomSans",
      FontDescriptor: embeddedDescriptor,
    });
    embeddedFonts.set(PDFName.of("F1"), context.register(embeddedFont));
    embeddedResources.set(PDFName.of("Font"), embeddedFonts);
    embeddedPage.node.set(PDFName.of("Resources"), embeddedResources);

    const findings = await pdfRule("pdf-embedded-fonts").run(new PdfDocument(pdf));
    expect(findings).toHaveLength(1);
    expect(findings[0].part).toBe("page:1");
    expect(findings[0].message).toContain("NotoSansCJK");
    expect(findings[0].message).not.toContain("CustomSans");
  });

  it("follows page-tree resource inheritance when a page has no Resources entry", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("Inherited resources", { x: 40, y: 780, size: 12, font });

    const resources = page.node.Resources();
    if (!resources) throw new Error("页面缺少 Resources");
    page.node.delete(PDFName.of("Resources"));
    pdf.catalog.Pages().set(PDFName.of("Resources"), resources);

    // Saving and reopening proves the inherited Resources survive a real parse/write cycle.
    const doc = await PdfDocument.open(await pdf.save());
    expect(doc.pageCount).toBe(1);
    expect(doc.pageResources(0)).toBeDefined();
    const findings = await pdfRule("pdf-embedded-fonts").run(doc);
    expect(findings).toHaveLength(1);
    expect(findings[0].part).toBe("page:1");
    expect(findings[0].message).toContain("Helvetica");
  });
});

describe("pdf-bookmarks", () => {
  it("warns only for long documents without a valid outline tree", async () => {
    const longWithout = await buildBytes({ pages: 12 });
    expect(issuesFor(await lintIssues(longWithout), "pdf-bookmarks")).toHaveLength(1);

    const longWith = await buildBytes({ pages: 12, outlines: true });
    expect(issuesFor(await lintIssues(longWith), "pdf-bookmarks")).toHaveLength(0);

    const emptyOutline = await buildDocument({ pages: 12 });
    addEmptyOutlines(emptyOutline);
    expect(issuesFor(await lintIssues(await emptyOutline.save()), "pdf-bookmarks")).toHaveLength(1);

    const short = await buildBytes({ pages: 8 });
    expect(issuesFor(await lintIssues(short), "pdf-bookmarks")).toHaveLength(0);
  });
});

describe("pdf-initial-view", () => {
  it("sets PageMode=/UseOutlines when bookmarks exist, and is idempotent", async () => {
    const bytes = await buildBytes({ pages: 12, outlines: true });
    const issue = issuesFor(await lintIssues(bytes), "pdf-initial-view")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.location?.part).toBe("catalog");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", PDF_RULE_IDS);
    expect(fixed.changes.some((change) => change.ruleId === "pdf-initial-view")).toBe(true);
    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.pageMode()).toBe("UseOutlines");
    expect(issuesFor(await lintIssues(fixed.bytes), "pdf-initial-view")).toHaveLength(0);

    const secondFix = await fixOfficeFile(fixed.bytes, "sample.pdf", PDF_RULE_IDS);
    expect(secondFix.changes).toHaveLength(0);
  });

  it("does not write PageMode when the document has no bookmarks", async () => {
    const bytes = await buildBytes({ pages: 12 });
    const fixed = await fixOfficeFile(bytes, "sample.pdf", PDF_RULE_IDS);
    expect(fixed.changes.some((change) => change.ruleId === "pdf-initial-view")).toBe(false);
    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.pageMode()).toBeUndefined();
    expect(issuesFor(await lintIssues(fixed.bytes), "pdf-initial-view")).toHaveLength(1);
  });
});

describe("pdf-annotations", () => {
  it("reports review annotations without deleting them", async () => {
    const pdf = await buildDocument({ pages: 2 });
    const context = pdf.context;
    const annotation = context.register(context.obj({ Type: "Annot", Subtype: "Highlight", Rect: [10, 10, 120, 30] }));
    pdf.getPage(1).node.set(PDFName.of("Annots"), context.obj([annotation]));
    const bytes = await pdf.save();

    const annotationIssue = issuesFor(await lintIssues(bytes), "pdf-annotations")[0];
    expect(annotationIssue?.severity).toBe("warning");
    expect(annotationIssue?.location?.part).toBe("page:2");
    expect(annotationIssue?.message).toContain("批注");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", PDF_RULE_IDS);
    const reloaded = await PdfDocument.open(fixed.bytes);
    expect(reloaded.pages[1].node.Annots()?.size()).toBe(1);
    expect(issuesFor(await lintIssues(fixed.bytes), "pdf-annotations")).toHaveLength(1);
  });
});

describe("pdf-mixed-page-size", () => {
  it("reports pages whose dimensions differ from the first page", async () => {
    const bytes = await buildBytes({
      pages: 3,
      pageSize: (index) => (index === 1 ? [500, 700] : DEFAULT_PAGE_SIZE),
    });
    const issue = issuesFor(await lintIssues(bytes), "pdf-mixed-page-size")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("第 2 页");

    const uniform = await buildBytes({ pages: 3 });
    expect(issuesFor(await lintIssues(uniform), "pdf-mixed-page-size")).toHaveLength(0);

    const withinTolerance = await buildBytes({
      pages: 3,
      pageSize: (index) => (index === 1 ? [595.5, 842.4] : DEFAULT_PAGE_SIZE),
    });
    expect(issuesFor(await lintIssues(withinTolerance), "pdf-mixed-page-size")).toHaveLength(0);
  });
});

describe("pdf-image-weight", () => {
  it("reports oversized image streams and survives circular Form XObjects", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    const context = pdf.context;
    const imageBytes = new Uint8Array(6 * 1024 * 1024);
    const image = context.stream(imageBytes, {
      Type: "XObject",
      Subtype: "Image",
      Width: 1,
      Height: 1,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      Length: imageBytes.length,
    });
    const imageRef = context.register(image);
    const xobjects = page.node.normalizedEntries().XObject;
    // Two keys for the same stream must only be counted once.
    xobjects.set(PDFName.of("Im1"), imageRef);
    xobjects.set(PDFName.of("Im1Copy"), imageRef);

    const nestedImageBytes = new Uint8Array(6 * 1024 * 1024);
    const nestedImage = context.stream(nestedImageBytes, {
      Type: "XObject",
      Subtype: "Image",
      Width: 1,
      Height: 1,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      Length: nestedImageBytes.length,
    });
    const form = context.formXObject([], { BBox: context.obj([0, 0, 10, 10]) });
    const formRef = context.register(form);
    const formResources = context.obj({});
    const formXObjects = context.obj({});
    formResources.set(PDFName.of("XObject"), formXObjects);
    formXObjects.set(PDFName.of("Self"), formRef);
    formXObjects.set(PDFName.of("Inner"), context.register(nestedImage));
    form.dict.set(PDFName.of("Resources"), formResources);
    xobjects.set(PDFName.of("Fm1"), formRef);

    const findings = await pdfRule("pdf-image-weight").run(new PdfDocument(pdf));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("warning");
    expect(findings[0].part).toBe("resources");
    expect(findings[0].message).toContain("共 2 张");
    expect(findings[0].message).toContain("最大单张");
  });

  it("ignores images below the limits", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    const context = pdf.context;
    const imageBytes = new Uint8Array(64 * 1024);
    const image = context.stream(imageBytes, { Type: "XObject", Subtype: "Image", Width: 1, Height: 1 });
    page.node.normalizedEntries().XObject.set(PDFName.of("Small"), context.register(image));
    expect(await pdfRule("pdf-image-weight").run(new PdfDocument(pdf))).toHaveLength(0);
  });
});

describe("pdf-encrypted", () => {
  it("detects the trailer encryption marker and reports an error without fixing", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const plain = await pdf.save({ useObjectStreams: false });
    expect(hasEncryptMarker(plain)).toBe(false);

    const encrypted = markEncrypted(plain);
    expect(hasEncryptMarker(encrypted)).toBe(true);

    const opened = await PdfDocument.open(encrypted);
    expect(opened.document.isEncrypted).toBe(true);
    expect(opened.encrypted).toBe(true);
    const findings = await pdfRule("pdf-encrypted").run(opened);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("error");
    expect(findings[0].part).toBe("trailer");
    // Re-serializing without decryption would corrupt the file, so save() keeps the original bytes.
    expect(Array.from(await opened.save())).toEqual(Array.from(encrypted));

    const issues = await lintIssues(encrypted);
    const encryptedIssues = issuesFor(issues, "pdf-encrypted");
    expect(encryptedIssues).toHaveLength(1);
    expect(encryptedIssues[0].severity).toBe("error");
    expect(issuesFor(await lintIssues(plain), "pdf-encrypted")).toHaveLength(0);

    const fixed = await fixOfficeFile(encrypted, "encrypted.pdf", PDF_RULE_IDS);
    expect(fixed.changes).toHaveLength(0);
    expect(Array.from(fixed.bytes)).toEqual(Array.from(encrypted));
  });
});

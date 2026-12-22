import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { PdfDocument } from "@/lib/office-lint/pdf";
import { PDF_RULES } from "@/lib/office-lint/rules/pdf";
import type { LintIssue, RuleDefinition } from "@/lib/office-lint/types";

const EXTRA_RULE_IDS = [
  "pdf-xmp-metadata",
  "pdf-attachments",
  "pdf-javascript",
  "pdf-standard-page-size",
  "pdf-signature",
  "pdf-blank-page",
  "pdf-page-rotation",
] as const;

const A4_PAGE: [number, number] = [595, 842];
const LETTER_PAGE: [number, number] = [612, 792];

function pdfRule(id: string): RuleDefinition<PdfDocument> {
  const rule = PDF_RULES.find((candidate) => candidate.id === id);
  if (!rule) throw new Error(`PDF 规则缺失：${id}`);
  return rule;
}

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

async function lintIssues(bytes: Uint8Array): Promise<LintIssue[]> {
  const report = await lintOfficeFile(bytes, "sample.pdf", EXTRA_RULE_IDS);
  return report.issues;
}

function issuesFor(issues: LintIssue[], ruleId: string): LintIssue[] {
  return issues.filter((issue) => issue.ruleId === ruleId);
}

function fixChanges(changes: { ruleId: string; message: string }[], ruleId: string) {
  return changes.filter((change) => change.ruleId === ruleId);
}

/** Adds an XMP metadata stream to the catalog, the way Office / Acrobat exporters do. */
function addXmpMetadata(pdf: PDFDocument, xmp: string): void {
  const bytes = asciiBytes(xmp);
  const stream = pdf.context.stream(bytes, { Type: "Metadata", Subtype: "XML", Length: bytes.length });
  pdf.catalog.set(PDFName.of("Metadata"), pdf.context.register(stream));
}

/** Sets a page content stream with raw (uncompressed) operators. */
function setPageContent(pdf: PDFDocument, pageIndex: number, content: string): void {
  const bytes = asciiBytes(content);
  const stream = pdf.context.register(pdf.context.stream(bytes, { Length: bytes.length }));
  pdf.getPage(pageIndex).node.set(PDFName.of("Contents"), stream);
}

describe("PDF 进阶规则注册", () => {
  it("registers the seven extra ids with pinned format and fixable flags", () => {
    const ids = PDF_RULES.map((rule) => rule.id);
    for (const id of EXTRA_RULE_IDS) expect(ids).toContain(id);
    for (const rule of PDF_RULES) {
      if (!(EXTRA_RULE_IDS as readonly string[]).includes(rule.id)) continue;
      expect(rule.format).toBe("pdf");
      expect(rule.defaultOn).toBe(true);
    }
    expect(pdfRule("pdf-xmp-metadata").fixable).toBe(true);
    for (const id of EXTRA_RULE_IDS) {
      if (id === "pdf-xmp-metadata") continue;
      expect(pdfRule(id).fixable).toBe(false);
    }
  });
});

describe("pdf-xmp-metadata", () => {
  it("reports XMP, removes the catalog reference and XMP stream while keeping Info, and is idempotent", async () => {
    const pdf = await PDFDocument.create();
    pdf.setTitle("季度总结");
    pdf.setAuthor("张三");
    pdf.addPage();
    addXmpMetadata(
      pdf,
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
        '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"/>' +
        '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
    );
    const bytes = await pdf.save();

    const issue = issuesFor(await lintIssues(bytes), "pdf-xmp-metadata")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.location?.part).toBe("catalog");
    expect(issue?.message).toContain("XMP");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", EXTRA_RULE_IDS);
    expect(fixChanges(fixed.changes, "pdf-xmp-metadata")).toHaveLength(1);
    expect(String.fromCharCode(...fixed.bytes.subarray(0, 5))).toBe("%PDF-");
    // Removing only the catalog entry would leave the serialized XMP stream behind.
    const rawText = new TextDecoder("latin1").decode(fixed.bytes);
    expect(rawText).not.toContain("x:xmpmeta");
    expect(rawText).not.toContain("rdf:RDF");

    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.xmpMetadata()).toBeUndefined();
    // Info metadata is a separate channel and must survive an XMP-only fix.
    expect(reopened.metadataEntries().map((entry) => entry.field)).toContain("Author");
    expect(reopened.document.getTitle()).toBe("季度总结");
    expect(issuesFor(await lintIssues(fixed.bytes), "pdf-xmp-metadata")).toHaveLength(0);

    const secondFix = await fixOfficeFile(fixed.bytes, "sample.pdf", EXTRA_RULE_IDS);
    expect(fixChanges(secondFix.changes, "pdf-xmp-metadata")).toHaveLength(0);
  });

  it("does not report documents without an XMP stream", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(issuesFor(await lintIssues(await pdf.save()), "pdf-xmp-metadata")).toHaveLength(0);
  });
});

describe("pdf-attachments", () => {
  it("reports an EmbeddedFiles name tree and /AF entries without fixing", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const context = pdf.context;
    const filespec = context.register(context.obj({ Type: "Filespec", F: PDFString.of("contract.txt") }));
    const embeddedFiles = context.register(context.obj({ Names: [PDFString.of("contract.txt"), filespec] }));
    pdf.catalog.set(PDFName.of("Names"), context.obj({ EmbeddedFiles: embeddedFiles }));
    pdf.catalog.set(PDFName.of("AF"), context.obj([filespec]));

    const bytes = await pdf.save();
    const issue = issuesFor(await lintIssues(bytes), "pdf-attachments")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.location?.part).toBe("catalog");
    expect(issue?.message).toContain("文件附件 1 个");
    expect(issue?.message).toContain("/AF");

    // Not fixable: a fix pass must leave the attachment structures untouched.
    const fixed = await fixOfficeFile(bytes, "sample.pdf", EXTRA_RULE_IDS);
    expect(fixChanges(fixed.changes, "pdf-attachments")).toHaveLength(0);
    const reopened = await PdfDocument.open(fixed.bytes);
    expect(reopened.catalog.get(PDFName.of("Names"))).toBeDefined();
  });

  it("ignores documents without attachments", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(issuesFor(await lintIssues(await pdf.save()), "pdf-attachments")).toHaveLength(0);
  });
});

describe("pdf-javascript", () => {
  it("reports an /OpenAction JavaScript action", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const context = pdf.context;
    pdf.catalog.set(
      PDFName.of("OpenAction"),
      context.obj({ Type: "Action", S: "JavaScript", JS: PDFString.of("app.alert('hi')") }),
    );
    const issue = issuesFor(await lintIssues(await pdf.save()), "pdf-javascript")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("/OpenAction");
    expect(issue?.message).toContain("JavaScript");
  });

  it("reports page additional actions and the document JavaScript name tree", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const context = pdf.context;
    pdf
      .getPage(0)
      .node.set(
        PDFName.of("AA"),
        context.obj({ O: context.obj({ S: "JavaScript", JS: PDFString.of("this.print()") }) }),
      );
    const actionPage = issuesFor(await lintIssues(await pdf.save()), "pdf-javascript")[0];
    expect(actionPage?.message).toContain("/AA");
    expect(actionPage?.message).toContain("第 1 页");

    const withNameTree = await PDFDocument.create();
    withNameTree.addPage();
    const nameTreeContext = withNameTree.context;
    const javascriptTree = nameTreeContext.register(
      nameTreeContext.obj({
        Names: [PDFString.of("init"), nameTreeContext.register(nameTreeContext.obj({ S: "JavaScript" }))],
      }),
    );
    withNameTree.catalog.set(PDFName.of("Names"), nameTreeContext.obj({ JavaScript: javascriptTree }));
    const nameTreeIssue = issuesFor(await lintIssues(await withNameTree.save()), "pdf-javascript")[0];
    expect(nameTreeIssue?.message).toContain("名称树");
  });

  it("ignores documents without JavaScript", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(issuesFor(await lintIssues(await pdf.save()), "pdf-javascript")).toHaveLength(0);
  });
});

describe("pdf-standard-page-size", () => {
  it("accepts A4 and Letter in both orientations", async () => {
    const standard = await PDFDocument.create();
    standard.addPage(A4_PAGE);
    standard.addPage([A4_PAGE[1], A4_PAGE[0]]);
    standard.addPage(LETTER_PAGE);
    standard.addPage([LETTER_PAGE[1], LETTER_PAGE[0]]);
    standard.addPage([595.5, 842.4]);
    expect(issuesFor(await lintIssues(await standard.save()), "pdf-standard-page-size")).toHaveLength(0);
  });

  it("reports non-standard page sizes as info", async () => {
    const custom = await PDFDocument.create();
    custom.addPage([500, 700]);
    custom.addPage(A4_PAGE);
    custom.addPage([1000, 600]);
    const issue = issuesFor(await lintIssues(await custom.save()), "pdf-standard-page-size")[0];
    expect(issue?.severity).toBe("info");
    expect(issue?.message).toContain("第 1 页");
    expect(issue?.message).toContain("第 3 页");
    expect(issue?.message).not.toContain("第 2 页");
    expect(issue?.location?.part).toBe("pages");
  });
});

describe("pdf-signature", () => {
  it("reports SigFlags, signature fields and DocMDP without fixing", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const context = pdf.context;
    const field = context.register(
      context.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", T: PDFString.of("Signature1") }),
    );
    pdf.catalog.set(PDFName.of("AcroForm"), context.obj({ SigFlags: 3, Fields: [field] }));
    pdf.catalog.set(PDFName.of("Perms"), context.obj({ DocMDP: context.register(context.obj({ Type: "SigRef" })) }));
    const bytes = await pdf.save();

    const issue = issuesFor(await lintIssues(bytes), "pdf-signature")[0];
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("SigFlags");
    expect(issue?.message).toContain("签名字段");
    expect(issue?.message).toContain("DocMDP");

    const fixed = await fixOfficeFile(bytes, "sample.pdf", EXTRA_RULE_IDS);
    expect(fixChanges(fixed.changes, "pdf-signature")).toHaveLength(0);
    const reopened = await PdfDocument.open(fixed.bytes);
    const acroForm = reopened.catalog.get(PDFName.of("AcroForm"));
    expect(acroForm).toBeDefined();
  });

  it("ignores unsigned documents", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(issuesFor(await lintIssues(await pdf.save()), "pdf-signature")).toHaveLength(0);
  });
});

describe("pdf-blank-page", () => {
  it("reports pages whose content stream is empty, comment-only or has no display operator", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const textPage = pdf.addPage();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    textPage.drawText("Hello", { x: 20, y: 780, size: 12, font });
    pdf.addPage();
    setPageContent(pdf, 2, "% only a comment\nq Q\n");
    pdf.addPage();
    setPageContent(pdf, 3, "0 0 100 100 re f\n");

    const issue = issuesFor(await lintIssues(await pdf.save()), "pdf-blank-page")[0];
    expect(issue?.severity).toBe("info");
    expect(issue?.message).toContain("第 1 页");
    expect(issue?.message).toContain("第 3 页");
    expect(issue?.message).not.toContain("第 2 页");
    expect(issue?.message).not.toContain("第 4 页");
    expect(issue?.location?.part).toBe("pages");
  });

  it("does not report documents where every page draws something", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let index = 0; index < 2; index += 1) {
      pdf.addPage(A4_PAGE).drawText("content", { x: 20, y: 780, size: 12, font });
    }
    expect(issuesFor(await lintIssues(await pdf.save()), "pdf-blank-page")).toHaveLength(0);
  });
});

describe("pdf-page-rotation", () => {
  it("reports inconsistent page rotations as info", async () => {
    const mixed = await PDFDocument.create();
    mixed.addPage();
    mixed.addPage().setRotation(degrees(90));
    const issue = issuesFor(await lintIssues(await mixed.save()), "pdf-page-rotation")[0];
    expect(issue?.severity).toBe("info");
    expect(issue?.message).toContain("90°");
    expect(issue?.location?.part).toBe("pages");
  });

  it("ignores documents with a uniform rotation", async () => {
    const uniform = await PDFDocument.create();
    uniform.addPage();
    uniform.addPage();
    expect(issuesFor(await lintIssues(await uniform.save()), "pdf-page-rotation")).toHaveLength(0);

    const rotated = await PDFDocument.create();
    rotated.addPage().setRotation(degrees(180));
    rotated.addPage().setRotation(degrees(180));
    expect(issuesFor(await lintIssues(await rotated.save()), "pdf-page-rotation")).toHaveLength(0);
  });
});

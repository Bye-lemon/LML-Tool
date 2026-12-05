import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DocxDocument, paragraphText, wordAttribute } from "@/lib/office-lint/docx";
import { defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { OfficePackage } from "@/lib/office-lint/package";

const FIXTURES = path.resolve("tests/fixtures/office-lint");
const EVIDENCE = path.resolve("target/doc-lint-test");

const DEFAULT_IDS = defaultRuleIds("docx");

const DEFAULT_ISSUES = [
  "docx-metadata",
  "docx-font-family",
  "docx-fullwidth-alnum",
  "docx-trailing-blank-page",
  "docx-space-indent",
  "docx-toc-update",
  "docx-table-header",
  "docx-comments-revisions",
  "docx-broken-reference",
  "docx-heading-style",
  "docx-caption",
];

const FIXABLE_ISSUES = [
  "docx-metadata",
  "docx-font-family",
  "docx-fullwidth-alnum",
  "docx-trailing-blank-page",
  "docx-space-indent",
  "docx-toc-update",
  "docx-table-header",
];

const CHECK_ONLY_ISSUES = ["docx-comments-revisions", "docx-broken-reference", "docx-heading-style", "docx-caption"];

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

function issueIds(issues: Array<{ ruleId: string }>): Set<string> {
  return new Set(issues.map((issue) => issue.ruleId));
}

function bodyParagraph(blocks: Element[], needle: string): Element | undefined {
  return blocks.find((block) => block.localName === "p" && paragraphText(block).includes(needle));
}

describe("office lint / docx", () => {
  it("registers the Word rules, with the opt-in rules off by default", () => {
    expect(DEFAULT_IDS).toEqual(expect.arrayContaining(DEFAULT_ISSUES));
    expect(DEFAULT_IDS).not.toContain("docx-cjk-latin-space");
    expect(DEFAULT_IDS).not.toContain("docx-confidential-mark");
    expect(new Set(DEFAULT_IDS).size).toBe(DEFAULT_IDS.length);
  });

  it("detects every default Word issue in a real docx", async () => {
    const report = await lintOfficeFile(readFixture("source.docx"), "source.docx", DEFAULT_IDS);
    expect(report.format).toBe("docx");
    expect(report.ruleCount).toBe(DEFAULT_IDS.length);
    const ids = issueIds(report.issues);
    for (const id of DEFAULT_ISSUES) expect(ids.has(id), id).toBe(true);
    expect(ids.has("docx-cjk-latin-space")).toBe(false);
    expect(ids.has("docx-confidential-mark")).toBe(false);
  });

  it("fixes the fixable Word rules, keeps check-only findings and is idempotent", async () => {
    const fixed = await fixOfficeFile(readFixture("source.docx"), "source.docx", DEFAULT_IDS);
    expect(fixed.changes.length).toBeGreaterThanOrEqual(FIXABLE_ISSUES.length);

    const afterFix = await lintOfficeFile(fixed.bytes, "source.docx", DEFAULT_IDS);
    const ids = issueIds(afterFix.issues);
    for (const id of FIXABLE_ISSUES) expect(ids.has(id), id).toBe(false);
    for (const id of CHECK_ONLY_ISSUES) expect(ids.has(id), id).toBe(true);

    const secondFix = await fixOfficeFile(fixed.bytes, "source.docx", DEFAULT_IDS);
    expect(secondFix.changes).toEqual([]);
  });

  it("reopens the fixed package and keeps its Word structure", async () => {
    const fixed = await fixOfficeFile(readFixture("source.docx"), "source.docx", DEFAULT_IDS);
    const reopened = await DocxDocument.open(fixed.bytes);
    const blocks = reopened.bodyBlocks();
    expect(blocks.some((block) => block.localName === "sectPr")).toBe(true);

    // Tables are kept and now repeat their header row without splitting rows.
    const tables = await reopened.tables();
    expect(tables.length).toBe(1);
    expect(tables[0].rows.length).toBe(4);
    expect(tables[0].rows[0].header).toBe(true);
    expect(tables[0].rows.every((row) => row.cantSplit)).toBe(true);

    // The picture survives the trailing-blank-page fix.
    expect(
      blocks.some(
        (block) =>
          block.localName === "p" &&
          paragraphText(block) === "" &&
          block.getElementsByTagNameNS("*", "drawing").length > 0,
      ),
    ).toBe(true);

    // Trailing blanks are gone; the last body block before sectPr is real content.
    const lastContent = blocks.filter((block) => block.localName !== "sectPr").at(-1);
    expect(lastContent && paragraphText(lastContent)).toContain("此段包含批注");

    // Comments are check-only and preserved.
    expect(await reopened.hasComments()).toBe(true);
    const settings = await reopened.settings();
    expect(settings).not.toBeNull();
    expect(wordAttribute(settings?.documentElement.getElementsByTagNameNS("*", "updateFields")[0] ?? null, "val")).toBe(
      "true",
    );
    expect(reopened.document.getElementsByTagNameNS("*", "instrText").length).toBe(1);

    // Header and fonts/indent produced by the fixes.
    const headerText = (await reopened.headerFooterTexts()).map((entry) => entry.text).join(" ");
    expect(headerText).toContain("社外秘");
    const paragraphs = await reopened.paragraphs();
    const bodyParagraphs = paragraphs.filter((paragraph) => paragraph.runs.length > 0);
    const chineseRun = bodyParagraphs.find((paragraph) => paragraph.text.includes("这是正文内容"))?.runs[0];
    expect(chineseRun?.fonts.eastAsia).toBe("阿里巴巴普惠体");
    const japaneseRun = bodyParagraphs.find((paragraph) => paragraph.text.includes("これはテスト資料"))?.runs[0];
    expect(japaneseRun?.fonts.eastAsia).toBe("Meiryo");
    const latinRun = bodyParagraphs.find((paragraph) => paragraph.text.includes("This paragraph uses Arial only"))
      ?.runs[0];
    expect(latinRun?.fonts.ascii).toBe("Arial");

    const fullwidthParagraph = bodyParagraphs.find((paragraph) => paragraph.text.includes("已发布"));
    expect(fullwidthParagraph?.text).toBe("版本 ABC123 已发布。");

    const indented = bodyParagraph(blocks, "这是使用全角空格缩进的段落");
    expect(indented && paragraphText(indented).startsWith("\u3000")).toBe(false);
    const indentation = indented?.getElementsByTagNameNS("*", "ind")[0];
    expect(wordAttribute(indentation ?? null, "firstLineChars")).toBe("200");

    // Evidence for the optional python-docx reopen check outside the sandboxed test runner.
    fs.mkdirSync(EVIDENCE, { recursive: true });
    const evidencePath = path.join(EVIDENCE, "docx-fixed.docx");
    fs.writeFileSync(evidencePath, fixed.bytes);
    expect(fs.statSync(evidencePath).size).toBeGreaterThan(0);
  });

  it("supports the opt-in spacing and confidentiality rules", async () => {
    const optional = [...DEFAULT_IDS, "docx-cjk-latin-space", "docx-confidential-mark"];
    const source = readFixture("source.docx");
    const before = await lintOfficeFile(source, "source.docx", optional);
    const beforeIds = issueIds(before.issues);
    expect(beforeIds.has("docx-cjk-latin-space")).toBe(true);
    // The fixture header literally contains 社外秘, so the mark is present.
    expect(beforeIds.has("docx-confidential-mark")).toBe(false);

    const pkg = await OfficePackage.open(source);
    for (const part of pkg.parts("word/header")) pkg.remove(part);
    const withoutHeader = await pkg.save();
    const missingMark = await lintOfficeFile(withoutHeader, "source.docx", ["docx-confidential-mark"]);
    expect(issueIds(missingMark.issues).has("docx-confidential-mark")).toBe(true);

    const fixed = await fixOfficeFile(source, "source.docx", optional);
    const afterIds = issueIds((await lintOfficeFile(fixed.bytes, "source.docx", optional)).issues);
    expect(afterIds.has("docx-cjk-latin-space")).toBe(false);
    expect(afterIds.has("docx-confidential-mark")).toBe(false);
  });
});

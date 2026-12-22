import { describe, expect, it } from "vitest";
import { DocxDocument, paragraphText } from "@/lib/office-lint/docx";
import { fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { elements } from "@/lib/office-lint/xml";
import { parseXmlText } from "@/lib/office-lint/xml-dom";
import { packDocx, para, sectPrXml } from "./docx-acceptance-fixtures";

const PRECEDING = 2;
const FOLLOWING = 4;
const CONTAINED_BY = 8;
const CONTAINS = 16;

describe("office-lint xml dom / compareDocumentPosition", () => {
  it("orders nodes attached to an XmlDocument by document order", () => {
    const doc = parseXmlText("<root><a><b/><c/></a><d/></root>");
    const root = doc.documentElement!;
    const a = root.children[0]!;
    const [b, c] = a.children;
    const d = root.children[1]!;

    expect(b.compareDocumentPosition(c) & FOLLOWING).toBe(FOLLOWING);
    expect(c.compareDocumentPosition(b) & PRECEDING).toBe(PRECEDING);
    expect(a.compareDocumentPosition(b) & FOLLOWING).toBe(FOLLOWING);
    expect(a.compareDocumentPosition(b) & CONTAINS).toBe(CONTAINS);
    expect(b.compareDocumentPosition(a) & PRECEDING).toBe(PRECEDING);
    expect(b.compareDocumentPosition(a) & CONTAINED_BY).toBe(CONTAINED_BY);
    expect(c.compareDocumentPosition(d) & FOLLOWING).toBe(FOLLOWING);
    expect(d.compareDocumentPosition(b) & PRECEDING).toBe(PRECEDING);
    expect(a.compareDocumentPosition(a)).toBe(0);
  });

  it("reports nodes from different documents as disconnected", () => {
    const first = parseXmlText("<root><a/></root>").documentElement!;
    const second = parseXmlText("<root><b/></root>").documentElement!;
    expect(first.compareDocumentPosition(second)).toBe(1);
  });
});

describe("office-lint docx / trailing page break in the last paragraph", () => {
  const TRAILING_RULE = "docx-trailing-blank-page";
  const bodyXml = para("首段") + '<w:p><w:r><w:t>末段文本</w:t><w:br w:type="page"/></w:r></w:p>' + sectPrXml();

  it("detects a trailing page break at the end of the last body paragraph", async () => {
    const source = await packDocx({ bodyXml });
    const report = await lintOfficeFile(source, "trailing-break.docx", [TRAILING_RULE]);
    expect(report.issues.map((issue) => issue.message)).toEqual(["正文最后一段末尾有 1 个分页符，会多出空白页。"]);
  });

  it("removes the trailing page break, keeps the text, and is idempotent", async () => {
    const source = await packDocx({ bodyXml });
    const fixed = await fixOfficeFile(source, "trailing-break.docx", [TRAILING_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(TRAILING_RULE);
    expect(fixed.changes[0]?.message).toContain("删除文末 1 处");

    const doc = await DocxDocument.open(fixed.bytes);
    const lastParagraph = doc
      .bodyBlocks()
      .filter((block) => block.localName === "p")
      .at(-1) as Element;
    expect(paragraphText(lastParagraph)).toBe("末段文本");
    expect(elements(lastParagraph, "br")).toHaveLength(0);

    expect((await lintOfficeFile(fixed.bytes, "trailing-break.docx", [TRAILING_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "trailing-break.docx", [TRAILING_RULE])).changes).toEqual([]);
  });
});

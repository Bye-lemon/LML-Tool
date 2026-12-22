import { describe, expect, it } from "vitest";
import { DocxDocument, paragraphText, wordOn } from "@/lib/office-lint/docx";
import { fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { OfficePackage } from "@/lib/office-lint/package";
import { elements, firstChild, parseXml } from "@/lib/office-lint/xml";
import {
  EMPTY_PARA,
  footerPartsOf,
  footerXml,
  headerXml,
  longBodyXml,
  packDocx,
  pageBreakBeforePara,
  pageBreakStartPara,
  para,
  relationshipId,
  sectionBreakPara,
  sectPrXml,
} from "./docx-acceptance-fixtures";

const MANUAL_RULE = "docx-manual-page-break";
const PAGE_NUMBER_RULE = "docx-page-number";

describe("office lint / docx manual page break and page number edge cases", () => {
  it("OfficePackage registers, serializes, reopens and removes parts created by setXml", async () => {
    const source = await packDocx({ bodyXml: para("正文") + sectPrXml() });
    const pkg = await OfficePackage.open(source);
    expect(pkg.has("word/footer9.xml")).toBe(false);

    const footer = parseXml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        "<w:p><w:r><w:t>added footer</w:t></w:r></w:p></w:ftr>",
    );
    pkg.setXml("word/footer9.xml", footer);
    expect(pkg.has("word/footer9.xml")).toBe(true);
    expect(pkg.parts("word/")).toContain("word/footer9.xml");
    expect(await pkg.xml("word/footer9.xml")).toBe(footer);
    expect(await pkg.text("word/footer9.xml")).toContain("added footer");

    const reopened = await OfficePackage.open(await pkg.save());
    expect(reopened.parts("word/")).toContain("word/footer9.xml");
    expect(await reopened.text("word/footer9.xml")).toContain("added footer");

    pkg.remove("word/footer9.xml");
    expect(pkg.has("word/footer9.xml")).toBe(false);
    expect(pkg.parts("word/")).not.toContain("word/footer9.xml");
    const afterRemove = await OfficePackage.open(await pkg.save());
    expect(afterRemove.has("word/footer9.xml")).toBe(false);
  });

  it("AC-07 fix only removes blank paragraphs adjacent to a page break, leaving isolated blanks and header untouched", async () => {
    const headerInner = EMPTY_PARA + pageBreakStartPara("页眉分页");
    const bodyXml = [
      para("A 段落"),
      EMPTY_PARA,
      EMPTY_PARA,
      pageBreakBeforePara("B 段落"),
      para("C 段落"),
      EMPTY_PARA,
      EMPTY_PARA,
      para("D 段落"),
      pageBreakStartPara("E 段落"),
      sectPrXml({ headerId: "rIdH" }),
    ].join("");
    const source = await packDocx({
      bodyXml,
      headerFooters: [
        {
          kind: "header",
          id: "rIdH",
          part: "word/header1.xml",
          xml: headerXml(headerInner),
        },
      ],
    });

    const report = await lintOfficeFile(source, "edge.docx", [MANUAL_RULE]);
    expect(report.issues).toHaveLength(1);

    const fixed = await fixOfficeFile(source, "edge.docx", [MANUAL_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(MANUAL_RULE);

    const doc = await DocxDocument.open(fixed.bytes);
    const blocks = doc.bodyBlocks();
    const aIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("A 段落"));
    const b = blocks[aIndex + 1] as Element;
    expect(paragraphText(b)).toBe("B 段落");
    expect(wordOn(firstChild(firstChild(b, "pPr") as Element, "pageBreakBefore"))).toBe(true);

    // The two blanks between C and D are not adjacent to a page break and stay.
    const cIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("C 段落"));
    expect(paragraphText(blocks[cIndex + 1] as Element)).toBe("");
    expect(paragraphText(blocks[cIndex + 2] as Element)).toBe("");
    expect(paragraphText(blocks[cIndex + 3] as Element)).toBe("D 段落");

    // The page break at the start of E stays because no blank paragraph precedes it.
    const e = blocks.find((block) => block.localName === "p" && paragraphText(block).includes("E 段落")) as Element;
    expect(elements(e, "br").map((br) => br.getAttribute("w:type"))).toEqual(["page"]);

    // Header content is preserved untouched.
    const header = await (await OfficePackage.open(fixed.bytes)).text("word/header1.xml");
    expect(header).toContain("页眉分页");

    expect((await lintOfficeFile(fixed.bytes, "edge.docx", [MANUAL_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "edge.docx", [MANUAL_RULE])).changes).toEqual([]);
  });

  it("AC-08 fix keeps existing non-text footer fields and adds exactly one PAGE field", async () => {
    const footerId = "rIdF";
    const source = await packDocx({
      bodyXml:
        Array.from({ length: 45 }, (_, index) => para("第 " + (index + 1) + " 段")).join("") + sectPrXml({ footerId }),
      headerFooters: [
        {
          kind: "footer",
          id: footerId,
          part: "word/footer1.xml",
          xml: footerXml(
            para("既存页脚") + '<w:p><w:fldSimple w:instr=" DATE "><w:r><w:t>2026</w:t></w:r></w:fldSimple></w:p>',
          ),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "footer-fields.docx", [PAGE_NUMBER_RULE]);
    const doc = await DocxDocument.open(fixed.bytes);
    const fields = (await doc.headerFooterFields()).find((entry) => entry.part === "word/footer1.xml");
    expect(fields?.instructions.some((instruction) => /\bDATE\b/i.test(instruction))).toBe(true);
    expect(fields?.instructions.filter((instruction) => /\bPAGE\b/i.test(instruction))).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toContain("既存页脚");

    expect((await lintOfficeFile(fixed.bytes, "footer-fields.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "footer-fields.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    const reopened = await DocxDocument.open(second.bytes);
    const again = (await reopened.headerFooterFields()).find((entry) => entry.part === "word/footer1.xml");
    expect(again?.instructions.filter((instruction) => /\bPAGE\b/i.test(instruction))).toHaveLength(1);
  });

  it("AC-08 short document fix produces no changes and creates no footer", async () => {
    const source = await packDocx({ bodyXml: para("短文档") + sectPrXml() });
    const fixed = await fixOfficeFile(source, "short.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes).toEqual([]);
    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual([]);
    const doc = await DocxDocument.open(fixed.bytes);
    const section = doc.sections()[0];
    expect(section && elements(section.element, "footerReference")).toHaveLength(0);
    expect(section && firstChild(section.element, "pgNumType")).toBeNull();
  });

  it("AC-08 section inheriting a default footer with PAGE is skipped", async () => {
    const footerId = "rIdFooterInherited";
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectionBreakPara({ footerId }) + para("第 2 节正文") + sectPrXml(),
      headerFooters: [
        {
          kind: "footer",
          id: footerId,
          part: "word/footer1.xml",
          xml: footerXml('<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "inherited-page.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes).toEqual([]);
    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual(["word/footer1.xml"]);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    const second = sections[1]!.element;
    expect(elements(second, "footerReference")).toHaveLength(0);
    expect(firstChild(second, "pgNumType")).toBeNull();
  });

  it("AC-08 inheriting a default footer without PAGE creates a section copy without touching the previous footer", async () => {
    const headerPageId = "rIdHeaderPage";
    const headerPlainId = "rIdHeaderPlain";
    const footerId = "rIdFooterPlain";
    const source = await packDocx({
      bodyXml:
        longBodyXml(45) +
        sectionBreakPara({ headerId: headerPageId, footerId }) +
        para("第 2 节正文") +
        sectPrXml({ headerId: headerPlainId }),
      headerFooters: [
        {
          kind: "header",
          id: headerPageId,
          part: "word/header1.xml",
          xml: headerXml('<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'),
        },
        { kind: "header", id: headerPlainId, part: "word/header2.xml", xml: headerXml(para("第 2 节页眉")) },
        { kind: "footer", id: footerId, part: "word/footer1.xml", xml: footerXml(para("继承页脚文本")) },
      ],
    });

    const fixed = await fixOfficeFile(source, "inherit-copy.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    const footers = footerPartsOf(pkg);
    expect(footers).toHaveLength(2);
    expect(footers).toContain("word/footer1.xml");
    const newFooter = footers.find((part) => part !== "word/footer1.xml") as string;
    expect(newFooter).toMatch(/^word\/footer\d+\.xml$/);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    const firstRefs = elements(sections[0]!.element, "footerReference");
    expect(firstRefs.map((reference) => relationshipId(reference))).toEqual([footerId]);
    const secondRefs = elements(sections[1]!.element, "footerReference");
    expect(secondRefs).toHaveLength(1);
    expect(relationshipId(secondRefs[0] ?? null)).not.toBe(footerId);

    const fields = await doc.headerFooterFields();
    const previous = fields.find((entry) => entry.part === "word/footer1.xml");
    expect(previous?.instructions.filter((instruction) => /\bPAGE\b/i.test(instruction))).toHaveLength(0);
    const copied = fields.find((entry) => entry.part === newFooter);
    expect(copied?.instructions.filter((instruction) => /\bPAGE\b/i.test(instruction))).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toContain("继承页脚文本");
    expect(texts.find((entry) => entry.part === newFooter)?.text ?? "").toContain("继承页脚文本");

    expect((await lintOfficeFile(fixed.bytes, "inherit-copy.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "inherit-copy.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    expect(footerPartsOf(await OfficePackage.open(second.bytes))).toEqual(footers);
  });

  it("AC-08 revision-history sectPr is left untouched", async () => {
    const oldSection = '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>';
    const source = await packDocx({
      bodyXml:
        longBodyXml(45) +
        sectPrXml({
          extra:
            '<w:sectPrChange w:id="1" w:author="审阅" w:date="2026-01-01T00:00:00Z">' +
            oldSection +
            "</w:sectPrChange>",
        }),
    });

    const fixed = await fixOfficeFile(source, "revision.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);
    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toHaveLength(1);

    const doc = await DocxDocument.open(fixed.bytes);
    expect(elements(doc.document, "footerReference")).toHaveLength(1);
    const body = doc.body() as Element;
    const current = firstChild(body, "sectPr") as Element;
    expect(elements(current, "footerReference")).toHaveLength(1);
    expect(firstChild(current, "pgNumType")).not.toBeNull();
    const change = firstChild(current, "sectPrChange") as Element;
    const revised = firstChild(change, "sectPr") as Element;
    expect(elements(revised, "footerReference")).toHaveLength(0);
    expect(firstChild(revised, "pgNumType")).toBeNull();

    expect((await lintOfficeFile(fixed.bytes, "revision.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "revision.docx", [PAGE_NUMBER_RULE])).changes).toEqual([]);
  });

  it("AC-07 leading page-break scan stops at w:fldSimple", async () => {
    const source = await packDocx({
      bodyXml:
        para("前") +
        EMPTY_PARA +
        '<w:p><w:fldSimple w:instr=" DATE "/><w:r><w:br w:type="page"/></w:r><w:r><w:t>后</w:t></w:r></w:p>' +
        sectPrXml(),
    });
    expect((await lintOfficeFile(source, "fld-simple.docx", [MANUAL_RULE])).issues).toHaveLength(0);
  });
});

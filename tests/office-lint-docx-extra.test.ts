import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocxDocument,
  MAIN_DOCUMENT_PART,
  createWordElement,
  paragraphHasDrawing,
  paragraphHasPageBreak,
  paragraphText,
  setWordAttribute,
  wordAttribute,
} from "@/lib/office-lint/docx";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { elements, firstChild, firstElement } from "@/lib/office-lint/xml";

const FIXTURES = path.resolve("tests/fixtures/office-lint");
const SOURCE = "source-extra.docx";
const EMU_PER_TWIP = 635;

const NEW_IDS = [
  "docx-empty-paragraph-runs",
  "docx-section-margins",
  "docx-table-width",
  "docx-font-size-count",
  "docx-page-number",
  "docx-inline-image-width",
];

const FIXABLE_IDS = [
  "docx-empty-paragraph-runs",
  "docx-section-margins",
  "docx-table-width",
  "docx-inline-image-width",
];

const CHECK_ONLY_IDS = ["docx-font-size-count", "docx-page-number"];

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

function issueIds(issues: Array<{ ruleId: string }>): Set<string> {
  return new Set(issues.map((issue) => issue.ruleId));
}

/** Body paragraphs the blank-run rule would treat as empty (text, picture, page break and section break excluded). */
function blankBodyParagraphs(doc: DocxDocument): Element[] {
  return doc.bodyBlocks().filter((block) => {
    if (block.localName !== "p") return false;
    if (paragraphText(block).trim()) return false;
    if (paragraphHasDrawing(block)) return false;
    if (paragraphHasPageBreak(block)) return false;
    const properties = firstChild(block, "pPr");
    return !properties || !firstChild(properties, "sectPr");
  });
}

function longestBlankRun(doc: DocxDocument): number {
  const blank = new Set(blankBodyParagraphs(doc));
  let longest = 0;
  let current = 0;
  for (const block of doc.bodyBlocks()) {
    if (blank.has(block)) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function pictureDrawing(doc: DocxDocument): Element {
  const drawing = elements(doc.document, "drawing").find((element) => elements(element, "blip").length > 0);
  if (!drawing) throw new Error("fixture should contain an inline picture");
  return drawing;
}

describe("office lint / docx extra", () => {
  it("registers the six extra Word rules with the expected default and fixable flags", () => {
    const defaults = defaultRuleIds("docx");
    for (const id of NEW_IDS) {
      expect(defaults).toContain(id);
      const rule = RULE_BY_ID.get(id);
      expect(rule?.format, id).toBe("docx");
      expect(rule?.fixable, id).toBe(FIXABLE_IDS.includes(id));
    }
    expect(new Set(defaults).size).toBe(defaults.length);
  });

  it("detects all six extra issues in a real docx", async () => {
    const report = await lintOfficeFile(readFixture(SOURCE), SOURCE, NEW_IDS);
    expect(report.format).toBe("docx");
    expect(report.ruleCount).toBe(NEW_IDS.length);
    const ids = issueIds(report.issues);
    for (const id of NEW_IDS) expect(ids.has(id), id).toBe(true);

    // Both the missing-tblW/grid table and the explicit dxa table are reported.
    const tableIssues = report.issues.filter((issue) => issue.ruleId === "docx-table-width");
    expect(tableIssues.length).toBe(2);
    expect(tableIssues.some((issue) => issue.message.includes("网格宽"))).toBe(true);
    expect(tableIssues.some((issue) => issue.message.includes("表格宽"))).toBe(true);
  });

  it("fixes the fixable extra rules, keeps check-only findings and is idempotent", async () => {
    const source = readFixture(SOURCE);
    const fixed = await fixOfficeFile(source, SOURCE, NEW_IDS);
    const changedIds = new Set(fixed.changes.map((change) => change.ruleId));
    for (const id of FIXABLE_IDS) expect(changedIds.has(id), id).toBe(true);
    for (const id of CHECK_ONLY_IDS) expect(changedIds.has(id), id).toBe(false);

    const after = await lintOfficeFile(fixed.bytes, SOURCE, NEW_IDS);
    const ids = issueIds(after.issues);
    for (const id of FIXABLE_IDS) expect(ids.has(id), id).toBe(false);
    for (const id of CHECK_ONLY_IDS) expect(ids.has(id), id).toBe(true);

    const second = await fixOfficeFile(fixed.bytes, SOURCE, NEW_IDS);
    expect(second.changes).toEqual([]);
  });

  it("reopens the fixed package and verifies sections, tables, picture and blank runs", async () => {
    const sourceBytes = readFixture(SOURCE);
    const fixed = await fixOfficeFile(sourceBytes, SOURCE, NEW_IDS);

    const source = await DocxDocument.open(sourceBytes);
    const sourceExtent = firstElement(pictureDrawing(source), "extent");
    const sourceCx = Number(sourceExtent?.getAttribute("cx"));
    const sourceCy = Number(sourceExtent?.getAttribute("cy"));
    expect(sourceCx).toBeGreaterThan(0);
    expect(sourceCy).toBeGreaterThan(0);

    const reopened = await DocxDocument.open(fixed.bytes);
    const blocks = reopened.bodyBlocks();
    expect(blocks.at(-1)?.localName).toBe("sectPr");

    // Four consecutive blank paragraphs collapsed to one; the picture paragraph survives.
    expect(blankBodyParagraphs(source).length).toBe(4);
    expect(blankBodyParagraphs(reopened).length).toBe(1);
    expect(longestBlankRun(reopened)).toBe(1);
    expect(blocks.some((block) => block.localName === "p" && paragraphHasDrawing(block))).toBe(true);

    // Sections share the first section's margins.
    const sections = reopened.sections();
    expect(sections.length).toBe(2);
    const first = sections[0];
    for (const section of sections.slice(1)) {
      for (const key of ["top", "right", "bottom", "left"] as const) {
        expect(section.margins[key], key).toBe(first.margins[key]);
      }
    }

    // Both tables are 100% width with an autofit layout.
    const tables = (await reopened.tables()).filter((table) => !table.nested);
    expect(tables.length).toBe(2);
    for (const table of tables) {
      const properties = firstChild(table.element, "tblPr");
      expect(properties).not.toBeNull();
      const width = firstChild(properties!, "tblW");
      expect(wordAttribute(width, "type")).toBe("pct");
      expect(wordAttribute(width, "w")).toBe("5000");
      expect(wordAttribute(firstChild(properties!, "tblLayout"), "type")).toBe("autofit");
    }

    // The picture is scaled to the text width, keeps its ratio and updates both extents.
    const textWidthEmu = reopened.textWidthTwips() * EMU_PER_TWIP;
    const picture = pictureDrawing(reopened);
    const extent = firstElement(picture, "extent");
    expect(Number(extent?.getAttribute("cx"))).toBe(textWidthEmu);
    expect(elements(picture, "ext").some((element) => Number(element.getAttribute("cx")) === textWidthEmu)).toBe(true);
    const ratio = Number(extent?.getAttribute("cy")) / textWidthEmu;
    expect(ratio).toBeCloseTo(sourceCy / sourceCx, 3);

    // Keep the fixed file as evidence for the python-docx reopen check.
    const evidenceDir = path.resolve("target/docx-extra-fixture");
    fs.mkdirSync(evidenceDir, { recursive: true });
    const evidencePath = path.join(evidenceDir, "source-extra-fixed.docx");
    fs.writeFileSync(evidencePath, fixed.bytes);
    expect(fs.statSync(evidencePath).size).toBeGreaterThan(0);
  });

  it("only reports a missing PAGE field on long documents and accepts a real PAGE field", async () => {
    const source = readFixture(SOURCE);

    const withFieldDoc = await DocxDocument.open(source);
    const headerParts = await withFieldDoc.headerFooterParts();
    expect(headerParts.length).toBeGreaterThan(0);
    const header = await withFieldDoc.xml(headerParts[0]);
    const host = elements(header, "p")[0] ?? header.documentElement;
    const field = createWordElement(header, "fldSimple");
    setWordAttribute(field, "instr", "PAGE \\* MERGEFORMAT");
    const run = createWordElement(header, "r");
    const text = createWordElement(header, "t");
    text.textContent = "1";
    run.appendChild(text);
    field.appendChild(run);
    host.appendChild(field);
    withFieldDoc.package.setXml(headerParts[0], header);

    const withField = await lintOfficeFile(await withFieldDoc.save(), SOURCE, ["docx-page-number"]);
    expect(issueIds(withField.issues).has("docx-page-number")).toBe(false);

    const shortDoc = await DocxDocument.open(source);
    const body = shortDoc.body();
    expect(body).not.toBeNull();
    for (const block of shortDoc
      .bodyBlocks()
      .filter((element) => element.localName === "p")
      .slice(10)) {
      body?.removeChild(block);
    }
    shortDoc.package.setXml(MAIN_DOCUMENT_PART, shortDoc.document);
    const shortReport = await lintOfficeFile(await shortDoc.save(), SOURCE, ["docx-page-number"]);
    expect(issueIds(shortReport.issues).has("docx-page-number")).toBe(false);
  });
});

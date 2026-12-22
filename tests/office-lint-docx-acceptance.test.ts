import { describe, expect, it } from "vitest";
import {
  DocxDocument,
  MAIN_DOCUMENT_PART,
  paragraphHasPageBreak,
  paragraphText,
  wordAttribute,
  wordOn,
} from "@/lib/office-lint/docx";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { OfficePackage } from "@/lib/office-lint/package";
import { children, elements, firstChild, resolvePartPath } from "@/lib/office-lint/xml";
import {
  EMPTY_PARA,
  W_NS,
  footerPartsOf,
  footerXml,
  headerPartsOf,
  headerXml,
  longBodyXml,
  packDocx,
  pageBreakBeforePara,
  pageBreakStartPara,
  pageFieldPara,
  para,
  relationshipId,
  sectPrChangeXml,
  sectPrXml,
  sectionBreakPara,
  tableXml,
} from "./docx-acceptance-fixtures";

const MANUAL_RULE = "docx-manual-page-break";
const PAGE_NUMBER_RULE = "docx-page-number";
const PAGE_PATTERN = /\bPAGE\b/i;
const FOOTER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";
const HEADER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";

interface RelationshipInfo {
  id: string;
  type: string;
  target: string;
}

function findParagraph(blocks: Element[], needle: string): Element {
  const found = blocks.find((block) => block.localName === "p" && paragraphText(block).includes(needle));
  if (!found) throw new Error("未找到段落：" + needle);
  return found;
}

function pageBreakElements(element: Element): Element[] {
  return elements(element, "br").filter((br) => wordAttribute(br, "type") === "page");
}

function hasParagraphSectionBreak(block: Element): boolean {
  const properties = firstChild(block, "pPr");
  return Boolean(properties && firstChild(properties, "sectPr"));
}

async function documentRelationships(pkg: OfficePackage): Promise<RelationshipInfo[]> {
  const rels = await pkg.relationships(MAIN_DOCUMENT_PART);
  if (!rels) throw new Error("缺少 word/_rels/document.xml.rels");
  return elements(rels, "Relationship").map((element) => ({
    id: element.getAttribute("Id") ?? "",
    type: element.getAttribute("Type") ?? "",
    target: element.getAttribute("Target") ?? "",
  }));
}

async function contentTypeOverrides(pkg: OfficePackage): Promise<Array<{ part: string; type: string }>> {
  const doc = await pkg.xml("[Content_Types].xml");
  return elements(doc, "Override").map((element) => ({
    part: element.getAttribute("PartName") ?? "",
    type: element.getAttribute("ContentType") ?? "",
  }));
}

async function pageFieldInstructions(doc: DocxDocument, part: string): Promise<string[]> {
  const fields = await doc.headerFooterFields();
  return (fields.find((entry) => entry.part === part)?.instructions ?? []).filter((instruction) =>
    PAGE_PATTERN.test(instruction),
  );
}

async function paragraphTexts(bytes: Uint8Array): Promise<string[]> {
  const doc = await DocxDocument.open(bytes);
  return (await doc.paragraphs()).map((paragraph) => paragraph.text);
}

describe("office lint / docx acceptance — AC-07 手动分页转换", () => {
  it("AC-07 规则元数据符合契约", () => {
    const rule = RULE_BY_ID.get(MANUAL_RULE);
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("空段与分页");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("docx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(true);
    expect(rule?.description).toBeTruthy();
    expect(defaultRuleIds("docx")).toContain(MANUAL_RULE);
  });

  it("AC-07 检测：连续空段紧邻段首分页符报告一条 info，位置 word/document.xml", async () => {
    const bodyXml = para("A 段落") + EMPTY_PARA.repeat(3) + pageBreakStartPara("B 段落") + sectPrXml();
    const report = await lintOfficeFile(await packDocx({ bodyXml }), "page-break.docx", [MANUAL_RULE]);
    expect(report.issues).toHaveLength(1);
    const issue = report.issues[0];
    expect(issue.ruleId).toBe(MANUAL_RULE);
    expect(issue.severity).toBe("info");
    expect(issue.location?.part).toBe("word/document.xml");
    expect(issue.message.length).toBeGreaterThan(0);
  });

  it("AC-07 检测：1 个空段紧邻 pageBreakBefore 段落也报告", async () => {
    const bodyXml = para("A 段落") + EMPTY_PARA + pageBreakBeforePara("B 段落") + sectPrXml();
    const report = await lintOfficeFile(await packDocx({ bodyXml }), "page-break.docx", [MANUAL_RULE]);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.severity).toBe("info");
  });

  it("AC-07 负例：无空段、非段首分页、空段后普通段落、带 sectPr 的段落、表格内均不报告", async () => {
    const cases: Array<{ name: string; bodyXml: string }> = [
      {
        name: "分页符前没有空段",
        bodyXml: para("A 段落") + pageBreakStartPara("B 段落") + sectPrXml(),
      },
      {
        name: "空段后是普通段落",
        bodyXml: para("A 段落") + EMPTY_PARA + para("B 段落") + sectPrXml(),
      },
      {
        name: "分页符不在段首",
        bodyXml:
          para("A 段落") + EMPTY_PARA + '<w:p><w:r><w:t>B 段落</w:t><w:br w:type="page"/></w:r></w:p>' + sectPrXml(),
      },
      {
        name: "空段自身带 sectPr",
        bodyXml: para("A 段落") + "<w:p><w:pPr><w:sectPr/></w:pPr></w:p>" + pageBreakStartPara("B 段落") + sectPrXml(),
      },
      {
        name: "后续段落带 sectPr",
        bodyXml:
          para("A 段落") +
          EMPTY_PARA +
          '<w:p><w:pPr><w:sectPr/></w:pPr><w:r><w:br w:type="page"/></w:r><w:r><w:t>B 段落</w:t></w:r></w:p>' +
          sectPrXml(),
      },
      {
        name: "含图形的段落不算空段",
        bodyXml: para("A 段落") + "<w:p><w:r><w:drawing/></w:r></w:p>" + pageBreakStartPara("B 段落") + sectPrXml(),
      },
      {
        name: "表格内空段与分页段不参与",
        bodyXml:
          '<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="9000"/></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid>' +
          '<w:tr><w:tc><w:p/><w:p><w:r><w:br w:type="page"/></w:r><w:r><w:t>表内 B</w:t></w:r></w:p></w:tc></w:tr>' +
          "</w:tbl>" +
          sectPrXml(),
      },
    ];
    for (const entry of cases) {
      const report = await lintOfficeFile(await packDocx({ bodyXml: entry.bodyXml }), "negative.docx", [MANUAL_RULE]);
      expect(report.issues, entry.name).toHaveLength(0);
    }

    const headerReport = await lintOfficeFile(
      await packDocx({
        bodyXml: para("正文") + sectPrXml({ headerId: "rIdH" }),
        headerFooters: [
          {
            kind: "header",
            id: "rIdH",
            part: "word/header1.xml",
            xml: headerXml(EMPTY_PARA + pageBreakStartPara("页眉分页")),
          },
        ],
      }),
      "header.docx",
      [MANUAL_RULE],
    );
    expect(headerReport.issues).toHaveLength(0);

    const footerReport = await lintOfficeFile(
      await packDocx({
        bodyXml: para("正文") + sectPrXml({ footerId: "rIdF" }),
        headerFooters: [
          {
            kind: "footer",
            id: "rIdF",
            part: "word/footer1.xml",
            xml: footerXml(EMPTY_PARA + pageBreakStartPara("页脚分页")),
          },
        ],
      }),
      "footer.docx",
      [MANUAL_RULE],
    );
    expect(footerReport.issues).toHaveLength(0);
  });

  it("AC-07 修复：删除空段、B 获得 pageBreakBefore 且无重复段首分页符，sectPr 与表格不变，重检无 finding 且幂等", async () => {
    const table = tableXml([
      ["表头 1", "表头 2"],
      ["数据 A", "数据 B"],
    ]);
    const bodyXml = [
      para("A 段落"),
      EMPTY_PARA,
      EMPTY_PARA,
      EMPTY_PARA,
      pageBreakStartPara("B 段落"),
      para("C 段落"),
      EMPTY_PARA,
      table,
      sectionBreakPara(),
      para("第 2 节正文"),
      sectPrXml(),
    ].join("");
    const source = await packDocx({ bodyXml });
    const snapshot = Uint8Array.from(source);

    const sourceDoc = await DocxDocument.open(snapshot);
    const sourceBlocks = sourceDoc.bodyBlocks();
    const sourceTables = await sourceDoc.tables();
    const sourceGeometry = sourceDoc.sections().map((section) => ({
      pageWidth: section.pageWidth,
      pageHeight: section.pageHeight,
      margins: section.margins,
    }));
    expect(sourceTables).toHaveLength(1);
    expect(sourceDoc.sections()).toHaveLength(2);

    const fixed = await fixOfficeFile(source, "page-break.docx", [MANUAL_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(MANUAL_RULE);
    expect(Array.from(source)).toEqual(Array.from(snapshot));

    const fixedDoc = await DocxDocument.open(fixed.bytes);
    const blocks = fixedDoc.bodyBlocks();
    expect(blocks.length).toBe(sourceBlocks.length - 3);

    const aIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("A 段落"));
    expect(aIndex).toBeGreaterThanOrEqual(0);
    const following = blocks[aIndex + 1];
    expect(following).toBeDefined();
    expect(paragraphText(following as Element)).toBe("B 段落");

    const b = following as Element;
    const bProps = firstChild(b, "pPr");
    expect(bProps).not.toBeNull();
    expect(wordOn(firstChild(bProps as Element, "pageBreakBefore"))).toBe(true);
    expect(elements(b, "pageBreakBefore")).toHaveLength(1);
    expect(pageBreakElements(b)).toHaveLength(0);

    // 不紧邻分页段的孤立空段保留，其余内容顺序不变。
    const cIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("C 段落"));
    expect(cIndex).toBeGreaterThanOrEqual(0);
    expect(paragraphText(blocks[cIndex + 1] as Element)).toBe("");
    expect(blocks[cIndex + 2]?.localName).toBe("tbl");

    // 表格结构未变。
    const fixedTables = await fixedDoc.tables();
    expect(fixedTables).toHaveLength(sourceTables.length);
    const sourceTable = sourceTables[0] as (typeof sourceTables)[number];
    const fixedTable = fixedTables[0] as (typeof fixedTables)[number];
    expect(fixedTable.text).toBe(sourceTable.text);
    expect(fixedTable.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual(
      sourceTable.rows.map((row) => row.cells.map((cell) => cell.text)),
    );
    expect(elements(fixedTable.element, "gridCol").map((column) => wordAttribute(column, "w"))).toEqual(
      elements(sourceTable.element, "gridCol").map((column) => wordAttribute(column, "w")),
    );

    // 节属性（段落级 sectPr 与最终 sectPr）未变。
    expect(fixedDoc.sections()).toHaveLength(2);
    expect(
      fixedDoc.sections().map((section) => ({
        pageWidth: section.pageWidth,
        pageHeight: section.pageHeight,
        margins: section.margins,
      })),
    ).toEqual(sourceGeometry);
    expect(blocks.some((block) => block.localName === "p" && hasParagraphSectionBreak(block))).toBe(true);
    expect(blocks.at(-1)?.localName).toBe("sectPr");
    expect(paragraphText(findParagraph(blocks, "第 2 节正文"))).toBe("第 2 节正文");

    const recheck = await lintOfficeFile(fixed.bytes, "page-break.docx", [MANUAL_RULE]);
    expect(recheck.issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "page-break.docx", [MANUAL_RULE]);
    expect(second.changes).toEqual([]);
  });

  it("AC-07 修复：已有 pageBreakBefore 的段落保留分页且不重复", async () => {
    const bodyXml = para("A 段落") + EMPTY_PARA + EMPTY_PARA + pageBreakBeforePara("B 已有分页") + sectPrXml();
    const source = await packDocx({ bodyXml });
    const before = await lintOfficeFile(source, "page-break.docx", [MANUAL_RULE]);
    expect(before.issues).toHaveLength(1);

    const fixed = await fixOfficeFile(source, "page-break.docx", [MANUAL_RULE]);
    const doc = await DocxDocument.open(fixed.bytes);
    const blocks = doc.bodyBlocks();
    const aIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("A 段落"));
    const b = blocks[aIndex + 1] as Element;
    expect(paragraphText(b)).toBe("B 已有分页");
    expect(elements(b, "pageBreakBefore")).toHaveLength(1);
    expect(elements(b, "pPr")).toHaveLength(1);
    expect(pageBreakElements(b)).toHaveLength(0);

    expect((await lintOfficeFile(fixed.bytes, "page-break.docx", [MANUAL_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "page-break.docx", [MANUAL_RULE])).changes).toEqual([]);
  });

  it("AC-07 与既有 docx-empty-paragraph-runs 行为不变，并可与新规则同时修复", async () => {
    const bodyXml = para("A 段落") + EMPTY_PARA.repeat(3) + pageBreakStartPara("B 段落") + sectPrXml();
    const source = await packDocx({ bodyXml });

    // 既有规则单独运行：仍报告并折叠为 1 个空段，不改动分页方式。
    const legacyReport = await lintOfficeFile(source, "page-break.docx", ["docx-empty-paragraph-runs"]);
    expect(legacyReport.issues.filter((issue) => issue.ruleId === "docx-empty-paragraph-runs")).toHaveLength(1);
    const legacyFixed = await fixOfficeFile(source, "page-break.docx", ["docx-empty-paragraph-runs"]);
    const legacyDoc = await DocxDocument.open(legacyFixed.bytes);
    const legacyBlocks = legacyDoc.bodyBlocks();
    const legacyA = legacyBlocks.findIndex(
      (block) => block.localName === "p" && paragraphText(block).includes("A 段落"),
    );
    const legacyB = legacyBlocks.findIndex(
      (block) => block.localName === "p" && paragraphText(block).includes("B 段落"),
    );
    expect(legacyB - legacyA - 1).toBe(1);
    const legacyBElement = legacyBlocks[legacyB] as Element;
    expect(paragraphHasPageBreak(legacyBElement)).toBe(true);
    expect(pageBreakElements(legacyBElement)).toHaveLength(1);
    expect(elements(legacyBElement, "pageBreakBefore")).toHaveLength(0);

    // 两条规则同时修复：空段删除、分页转入 pageBreakBefore，重检无 finding 且幂等。
    const ruleIds = ["docx-empty-paragraph-runs", MANUAL_RULE];
    const combined = await fixOfficeFile(source, "page-break.docx", ruleIds);
    expect(combined.changes.map((change) => change.ruleId)).toContain(MANUAL_RULE);
    const combinedDoc = await DocxDocument.open(combined.bytes);
    const blocks = combinedDoc.bodyBlocks();
    const aIndex = blocks.findIndex((block) => block.localName === "p" && paragraphText(block).includes("A 段落"));
    const b = blocks[aIndex + 1] as Element;
    expect(paragraphText(b)).toBe("B 段落");
    const pPr = firstChild(b, "pPr");
    expect(wordOn(firstChild(pPr as Element, "pageBreakBefore"))).toBe(true);
    expect(pageBreakElements(b)).toHaveLength(0);

    const recheck = await lintOfficeFile(combined.bytes, "page-break.docx", ruleIds);
    expect(recheck.issues).toHaveLength(0);
    const second = await fixOfficeFile(combined.bytes, "page-break.docx", ruleIds);
    expect(second.changes).toEqual([]);
  });
});

describe("office lint / docx acceptance — AC-08 页码插入修复", () => {
  it("AC-08 元数据与 run：docx-page-number fixable true、defaultOn true，短文档不报告", async () => {
    const rule = RULE_BY_ID.get(PAGE_NUMBER_RULE);
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("页码");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("docx");
    expect(rule?.fixable).toBe(true);
    expect(rule?.defaultOn).toBe(true);
    expect(defaultRuleIds("docx")).toContain(PAGE_NUMBER_RULE);

    const shortBytes = await packDocx({ bodyXml: para("短文档") + sectPrXml() });
    const shortReport = await lintOfficeFile(shortBytes, "short.docx", [PAGE_NUMBER_RULE]);
    expect(shortReport.issues).toHaveLength(0);

    const longBytes = await packDocx({ bodyXml: longBodyXml(45) + sectPrXml() });
    const longReport = await lintOfficeFile(longBytes, "long.docx", [PAGE_NUMBER_RULE]);
    expect(longReport.issues.filter((issue) => issue.ruleId === PAGE_NUMBER_RULE)).toHaveLength(1);
    expect(longReport.fixableCount).toBe(1);
  });

  it("AC-08 短文档不修复：段落数 ≤ 40 时 fix 不产生变更、不新增 footer 部件与关系", async () => {
    for (const count of [1, 40]) {
      const label = "段落数 " + count;
      const source = await packDocx({ bodyXml: longBodyXml(count) + sectPrXml() });
      const report = await lintOfficeFile(source, "short.docx", [PAGE_NUMBER_RULE]);
      expect(report.issues, label).toHaveLength(0);

      const fixed = await fixOfficeFile(source, "short.docx", [PAGE_NUMBER_RULE]);
      expect(fixed.changes, label).toEqual([]);

      const pkg = await OfficePackage.open(fixed.bytes);
      expect(footerPartsOf(pkg), label).toEqual([]);
      const rels = await documentRelationships(pkg);
      expect(
        rels.filter((rel) => /\/footer$/.test(rel.type)),
        label,
      ).toHaveLength(0);
      const overrides = await contentTypeOverrides(pkg);
      expect(
        overrides.filter((entry) => entry.type === FOOTER_CONTENT_TYPE),
        label,
      ).toHaveLength(0);

      const doc = await DocxDocument.open(fixed.bytes);
      const section = doc.bodyBlocks().at(-1) as Element;
      expect(section.localName, label).toBe("sectPr");
      expect(elements(section, "footerReference"), label).toHaveLength(0);
    }
  });

  it("AC-08 负例：页脚或页眉已有 PAGE 域的长文档不报告", async () => {
    const footerBytes = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ footerId: "rIdFooter" }),
      headerFooters: [
        {
          kind: "footer",
          id: "rIdFooter",
          part: "word/footer1.xml",
          xml: footerXml('<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'),
        },
      ],
    });
    expect((await lintOfficeFile(footerBytes, "long.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);

    const headerBytes = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ headerId: "rIdHeader" }),
      headerFooters: [
        {
          kind: "header",
          id: "rIdHeader",
          part: "word/header1.xml",
          xml: headerXml('<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>'),
        },
      ],
    });
    expect((await lintOfficeFile(headerBytes, "long.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
  });

  it("AC-08 无 footer 的长文档修复：创建 footer 部件、关系、Override、footerReference，插入 PAGE 域与 pgNumType，保留页眉，重检无 finding 且幂等", async () => {
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ headerId: "rIdHeader1" }),
      headerFooters: [
        { kind: "header", id: "rIdHeader1", part: "word/header1.xml", xml: headerXml(para("页眉文本保持")) },
      ],
    });
    const snapshot = Uint8Array.from(source);
    const sourceTexts = await paragraphTexts(snapshot);
    expect(sourceTexts.length).toBeGreaterThan(40);

    const fixed = await fixOfficeFile(source, "long.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);
    expect(Array.from(source)).toEqual(Array.from(snapshot));

    const pkg = await OfficePackage.open(fixed.bytes);
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(1);
    const footerPart = footerParts[0] as string;
    expect(footerPart).toMatch(/^word\/footer\d+\.xml$/);

    const rels = await documentRelationships(pkg);
    const footerRels = rels.filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(1);
    const footerRel = footerRels[0] as RelationshipInfo;
    expect(resolvePartPath(MAIN_DOCUMENT_PART, footerRel.target)).toBe(footerPart);
    const headerRels = rels.filter((rel) => /\/header$/.test(rel.type));
    expect(headerRels).toHaveLength(1);
    expect(resolvePartPath(MAIN_DOCUMENT_PART, headerRels[0]?.target ?? "")).toBe("word/header1.xml");

    const overrides = await contentTypeOverrides(pkg);
    const footerOverride = overrides.find((entry) => entry.part === "/" + footerPart);
    expect(footerOverride?.type).toBe(FOOTER_CONTENT_TYPE);
    const headerOverride = overrides.find((entry) => entry.part === "/word/header1.xml");
    expect(headerOverride?.type).toBe(HEADER_CONTENT_TYPE);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(1);
    const section = sections[0] as (typeof sections)[number];
    const footerRefs = elements(section.element, "footerReference");
    expect(footerRefs).toHaveLength(1);
    expect(wordAttribute(footerRefs[0] ?? null, "type")).toBe("default");
    expect(relationshipId(footerRefs[0] ?? null)).toBe(footerRel.id);
    expect(wordAttribute(firstChild(section.element, "pgNumType"), "fmt")).toBe("decimal");

    expect((await pageFieldInstructions(doc, footerPart)).length).toBeGreaterThan(0);
    expect(await pkg.text(footerPart)).toMatch(PAGE_PATTERN);

    const headerTexts = await doc.headerFooterTexts();
    expect(headerTexts.find((entry) => entry.part === "word/header1.xml")?.text ?? "").toContain("页眉文本保持");
    expect(headerPartsOf(pkg)).toEqual(["word/header1.xml"]);
    expect(await paragraphTexts(fixed.bytes)).toEqual(sourceTexts);

    const recheck = await lintOfficeFile(fixed.bytes, "long.docx", [PAGE_NUMBER_RULE]);
    expect(recheck.issues).toHaveLength(0);

    const second = await fixOfficeFile(fixed.bytes, "long.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    const secondPkg = await OfficePackage.open(second.bytes);
    expect(footerPartsOf(secondPkg)).toEqual([footerPart]);
    const reopened = await DocxDocument.open(second.bytes);
    expect(await pageFieldInstructions(reopened, footerPart)).toHaveLength(1);
  });

  it("AC-08 已有 footer 复用：不新建 footer 部件，保留原文本并补 PAGE 域与 pgNumType", async () => {
    const footerId = "rIdFooter1";
    const headerId = "rIdHeader1";
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ headerId, footerId }),
      headerFooters: [
        { kind: "header", id: headerId, part: "word/header1.xml", xml: headerXml(para("既存ヘッダー テキスト")) },
        { kind: "footer", id: footerId, part: "word/footer1.xml", xml: footerXml(para("既存フッター テキスト")) },
      ],
    });

    const fixed = await fixOfficeFile(source, "existing-footer.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual(["word/footer1.xml"]);
    const rels = await documentRelationships(pkg);
    const footerRels = rels.filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(1);
    expect(footerRels[0]?.id).toBe(footerId);
    expect(resolvePartPath(MAIN_DOCUMENT_PART, footerRels[0]?.target ?? "")).toBe("word/footer1.xml");

    const overrides = await contentTypeOverrides(pkg);
    expect(overrides.filter((entry) => entry.part === "/word/footer1.xml")).toEqual([
      { part: "/word/footer1.xml", type: FOOTER_CONTENT_TYPE },
    ]);
    expect(overrides.filter((entry) => entry.part === "/word/header1.xml")).toHaveLength(1);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(1);
    const footerRefs = elements(sections[0]!.element, "footerReference");
    expect(footerRefs).toHaveLength(1);
    expect(wordAttribute(footerRefs[0] ?? null, "type")).toBe("default");
    expect(relationshipId(footerRefs[0] ?? null)).toBe(footerId);
    expect(wordAttribute(firstChild(sections[0]!.element, "pgNumType"), "fmt")).toBe("decimal");

    const footerFields = await pageFieldInstructions(doc, "word/footer1.xml");
    expect(footerFields).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toContain("既存フッター テキスト");
    expect(texts.find((entry) => entry.part === "word/header1.xml")?.text ?? "").toContain("既存ヘッダー テキスト");
    expect(headerPartsOf(pkg)).toEqual(["word/header1.xml"]);

    expect((await lintOfficeFile(fixed.bytes, "existing-footer.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "existing-footer.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    const secondPkg = await OfficePackage.open(second.bytes);
    expect(footerPartsOf(secondPkg)).toEqual(["word/footer1.xml"]);
    const secondDoc = await DocxDocument.open(second.bytes);
    expect(await pageFieldInstructions(secondDoc, "word/footer1.xml")).toHaveLength(1);
  });

  it("AC-08 已有 pgNumType 的节保留其格式，不覆盖为 decimal", async () => {
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ extra: '<w:pgNumType w:fmt="lowerRoman" w:start="1"/>' }),
    });
    const fixed = await fixOfficeFile(source, "roman.docx", [PAGE_NUMBER_RULE]);
    const doc = await DocxDocument.open(fixed.bytes);
    const section = doc.sections()[0] as ReturnType<DocxDocument["sections"]>[number];
    const pgNumType = firstChild(section.element, "pgNumType");
    expect(wordAttribute(pgNumType, "fmt")).toBe("lowerRoman");
    expect(wordAttribute(pgNumType, "start")).toBe("1");

    const pkg = await OfficePackage.open(fixed.bytes);
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(1);
    expect((await pageFieldInstructions(doc, footerParts[0] as string)).length).toBeGreaterThan(0);

    expect((await lintOfficeFile(fixed.bytes, "roman.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "roman.docx", [PAGE_NUMBER_RULE])).changes).toEqual([]);
  });

  it("AC-08 多节继承：第 1 节默认 footer 含 PAGE、第 2 节省略 footerReference 时沿用继承页码，不新建 footer、不改第 1 节", async () => {
    const footerId = "rIdFoot1";
    const source = await packDocx({
      bodyXml:
        para("第 1 节正文") + longBodyXml(45) + sectionBreakPara({ footerId }) + para("第 2 节正文") + sectPrXml(),
      headerFooters: [
        {
          kind: "footer",
          id: footerId,
          part: "word/footer1.xml",
          xml: footerXml(para("第 1 节页脚") + pageFieldPara()),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "two-sections.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes).toEqual([]);

    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual(["word/footer1.xml"]);
    const footerRels = (await documentRelationships(pkg)).filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(1);
    expect(footerRels[0]?.id).toBe(footerId);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    const firstFooterRefs = elements(sections[0]!.element, "footerReference");
    expect(firstFooterRefs.map((reference) => relationshipId(reference))).toEqual([footerId]);
    expect(elements(sections[1]!.element, "footerReference")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, "word/footer1.xml")).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toContain("第 1 节页脚");

    expect((await lintOfficeFile(fixed.bytes, "two-sections.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "two-sections.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    expect(footerPartsOf(await OfficePackage.open(second.bytes))).toEqual(["word/footer1.xml"]);
  });

  it("AC-08 多节继承：第 1 节默认 footer 无 PAGE、第 2 节省略 footerReference 时复制继承 footer 文本并追加 PAGE，第 1 节 footer 不变", async () => {
    const source = await packDocx({
      bodyXml:
        para("第 1 节正文") +
        longBodyXml(45) +
        sectionBreakPara({ headerId: "rIdH1", footerId: "rIdF1" }) +
        para("第 2 节正文") +
        sectPrXml({ headerId: "rIdH2" }),
      headerFooters: [
        {
          kind: "header",
          id: "rIdH1",
          part: "word/header1.xml",
          xml: headerXml(para("第 1 节页眉") + pageFieldPara()),
        },
        {
          kind: "header",
          id: "rIdH2",
          part: "word/header2.xml",
          xml: headerXml(para("第 2 节页眉")),
        },
        {
          kind: "footer",
          id: "rIdF1",
          part: "word/footer1.xml",
          xml: footerXml(para("继承的页脚文本")),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "inherit-footer.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(2);
    expect(footerParts).toContain("word/footer1.xml");
    const newFooterPart = footerParts.find((part) => part !== "word/footer1.xml") as string;
    expect(newFooterPart).toMatch(/^word\/footer\d+\.xml$/);

    const rels = await documentRelationships(pkg);
    const footerRels = rels.filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(2);
    const oldFooterRel = footerRels.find((rel) => rel.id === "rIdF1");
    expect(oldFooterRel && resolvePartPath(MAIN_DOCUMENT_PART, oldFooterRel.target)).toBe("word/footer1.xml");
    const newFooterRel = footerRels.find((rel) => resolvePartPath(MAIN_DOCUMENT_PART, rel.target) === newFooterPart);
    expect(newFooterRel).toBeDefined();

    const overrides = await contentTypeOverrides(pkg);
    expect(overrides.filter((entry) => entry.part === "/" + newFooterPart)).toEqual([
      { part: "/" + newFooterPart, type: FOOTER_CONTENT_TYPE },
    ]);
    expect(overrides.filter((entry) => entry.part === "/word/footer1.xml")).toEqual([
      { part: "/word/footer1.xml", type: FOOTER_CONTENT_TYPE },
    ]);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    expect(elements(sections[0]!.element, "footerReference").map((reference) => relationshipId(reference))).toEqual([
      "rIdF1",
    ]);
    expect(elements(sections[0]!.element, "headerReference").map((reference) => relationshipId(reference))).toEqual([
      "rIdH1",
    ]);
    const secondFooterRefs = elements(sections[1]!.element, "footerReference");
    expect(secondFooterRefs).toHaveLength(1);
    expect(wordAttribute(secondFooterRefs[0] ?? null, "type")).toBe("default");
    expect(relationshipId(secondFooterRefs[0] ?? null)).toBe(newFooterRel?.id);
    expect(elements(sections[1]!.element, "headerReference").map((reference) => relationshipId(reference))).toEqual([
      "rIdH2",
    ]);
    expect(wordAttribute(firstChild(sections[1]!.element, "pgNumType"), "fmt")).toBe("decimal");

    // 第 1 节 footer 部件未被修改；第 2 节的新 footer 复制了继承的文本并追加 PAGE 域。
    expect(await pageFieldInstructions(doc, "word/footer1.xml")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, newFooterPart)).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toBe("继承的页脚文本");
    expect(texts.find((entry) => entry.part === newFooterPart)?.text ?? "").toContain("继承的页脚文本");
    expect(await pageFieldInstructions(doc, "word/header1.xml")).toHaveLength(1);
    expect(await pageFieldInstructions(doc, "word/header2.xml")).toHaveLength(0);

    expect((await lintOfficeFile(fixed.bytes, "inherit-footer.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "inherit-footer.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    expect(footerPartsOf(await OfficePackage.open(second.bytes))).toHaveLength(2);
    const secondDoc = await DocxDocument.open(second.bytes);
    expect(await pageFieldInstructions(secondDoc, "word/footer1.xml")).toHaveLength(0);
    expect(await pageFieldInstructions(secondDoc, newFooterPart)).toHaveLength(1);
  });

  it("AC-08 多节继承：第 1 节默认页眉含 PAGE、第 2 节无默认页脚时第 2 节视为已有页码，不新建 footer", async () => {
    const source = await packDocx({
      bodyXml:
        para("第 1 节正文") +
        longBodyXml(45) +
        sectionBreakPara({ headerId: "rIdH1" }) +
        para("第 2 节正文") +
        sectPrXml(),
      headerFooters: [
        {
          kind: "header",
          id: "rIdH1",
          part: "word/header1.xml",
          xml: headerXml(para("第 1 节页眉") + pageFieldPara()),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "inherited-header.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes).toEqual([]);

    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual([]);
    const footerRels = (await documentRelationships(pkg)).filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(0);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    expect(elements(sections[0]!.element, "footerReference")).toHaveLength(0);
    expect(elements(sections[1]!.element, "footerReference")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, "word/header1.xml")).toHaveLength(1);

    expect((await lintOfficeFile(fixed.bytes, "inherited-header.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "inherited-header.docx", [PAGE_NUMBER_RULE])).changes).toEqual([]);
  });

  it("AC-08 显式 first/even 引用不当作 default：不视为已有页码、不复用且保留原引用", async () => {
    const source = await packDocx({
      bodyXml:
        longBodyXml(45) +
        sectPrXml({
          headerRefs: [{ type: "first", id: "rIdHF" }],
          footerRefs: [
            { type: "first", id: "rIdFF1" },
            { type: "even", id: "rIdFF2" },
          ],
        }),
      headerFooters: [
        {
          kind: "header",
          id: "rIdHF",
          part: "word/header1.xml",
          xml: headerXml(para("首页页眉") + pageFieldPara()),
        },
        {
          kind: "footer",
          id: "rIdFF1",
          part: "word/footer1.xml",
          xml: footerXml(para("首页页脚")),
        },
        {
          kind: "footer",
          id: "rIdFF2",
          part: "word/footer2.xml",
          xml: footerXml(para("偶数页页脚")),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "first-even.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(3);
    expect(footerParts).toEqual(expect.arrayContaining(["word/footer1.xml", "word/footer2.xml"]));
    const newFooterPart = footerParts.find(
      (part) => part !== "word/footer1.xml" && part !== "word/footer2.xml",
    ) as string;
    expect(newFooterPart).toMatch(/^word\/footer\d+\.xml$/);

    const newFooterRel = (await documentRelationships(pkg)).find(
      (rel) => resolvePartPath(MAIN_DOCUMENT_PART, rel.target) === newFooterPart,
    );
    expect(newFooterRel).toBeDefined();

    const doc = await DocxDocument.open(fixed.bytes);
    const section = doc.sections()[0] as ReturnType<DocxDocument["sections"]>[number];
    const footerRefs = elements(section.element, "footerReference").map((reference) => ({
      type: wordAttribute(reference, "type"),
      id: relationshipId(reference),
    }));
    expect(footerRefs).toHaveLength(3);
    expect(footerRefs).toContainEqual({ type: "first", id: "rIdFF1" });
    expect(footerRefs).toContainEqual({ type: "even", id: "rIdFF2" });
    expect(footerRefs).toContainEqual({ type: "default", id: newFooterRel?.id });
    expect(
      elements(section.element, "headerReference").map((reference) => ({
        type: wordAttribute(reference, "type"),
        id: relationshipId(reference),
      })),
    ).toEqual([{ type: "first", id: "rIdHF" }]);
    expect(wordAttribute(firstChild(section.element, "pgNumType"), "fmt")).toBe("decimal");

    expect(await pageFieldInstructions(doc, "word/footer1.xml")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, "word/footer2.xml")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, newFooterPart)).toHaveLength(1);
    expect(await pageFieldInstructions(doc, "word/header1.xml")).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toBe("首页页脚");
    expect(texts.find((entry) => entry.part === "word/footer2.xml")?.text ?? "").toBe("偶数页页脚");
    expect(texts.find((entry) => entry.part === "word/header1.xml")?.text ?? "").toContain("首页页眉");

    expect((await lintOfficeFile(fixed.bytes, "first-even.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "first-even.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    expect(footerPartsOf(await OfficePackage.open(second.bytes))).toHaveLength(3);
  });

  it("AC-08 多节逐节处理：两节各有显式 default footer 且都缺 PAGE 时分别复用并补 PAGE", async () => {
    const source = await packDocx({
      bodyXml:
        para("第 1 节正文") +
        longBodyXml(45) +
        sectionBreakPara({ footerId: "rIdF1" }) +
        para("第 2 节正文") +
        sectPrXml({ footerId: "rIdF2" }),
      headerFooters: [
        { kind: "footer", id: "rIdF1", part: "word/footer1.xml", xml: footerXml(para("第 1 节页脚")) },
        { kind: "footer", id: "rIdF2", part: "word/footer2.xml", xml: footerXml(para("第 2 节页脚")) },
      ],
    });

    const fixed = await fixOfficeFile(source, "sections.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    expect(footerPartsOf(pkg)).toEqual(["word/footer1.xml", "word/footer2.xml"]);
    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(2);
    expect(elements(sections[0]!.element, "footerReference").map((reference) => relationshipId(reference))).toEqual([
      "rIdF1",
    ]);
    expect(elements(sections[1]!.element, "footerReference").map((reference) => relationshipId(reference))).toEqual([
      "rIdF2",
    ]);
    expect(wordAttribute(firstChild(sections[0]!.element, "pgNumType"), "fmt")).toBe("decimal");
    expect(wordAttribute(firstChild(sections[1]!.element, "pgNumType"), "fmt")).toBe("decimal");
    expect(await pageFieldInstructions(doc, "word/footer1.xml")).toHaveLength(1);
    expect(await pageFieldInstructions(doc, "word/footer2.xml")).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toContain("第 1 节页脚");
    expect(texts.find((entry) => entry.part === "word/footer2.xml")?.text ?? "").toContain("第 2 节页脚");

    expect((await lintOfficeFile(fixed.bytes, "sections.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "sections.docx", [PAGE_NUMBER_RULE])).changes).toEqual([]);
  });

  it("AC-08 缺失 word/_rels/document.xml.rels 时 fix 新建关系部件", async () => {
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml(),
      omitDocumentRelationships: true,
    });
    expect(await (await OfficePackage.open(source)).relationships(MAIN_DOCUMENT_PART)).toBeNull();

    const fixed = await fixOfficeFile(source, "no-rels.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    expect(pkg.has("word/_rels/document.xml.rels")).toBe(true);
    const footerRels = (await documentRelationships(pkg)).filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(1);
    const footerRel = footerRels[0] as RelationshipInfo;
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(1);
    const footerPart = footerParts[0] as string;
    expect(resolvePartPath(MAIN_DOCUMENT_PART, footerRel.target)).toBe(footerPart);

    const overrides = await contentTypeOverrides(pkg);
    expect(overrides.filter((entry) => entry.part === "/" + footerPart)).toEqual([
      { part: "/" + footerPart, type: FOOTER_CONTENT_TYPE },
    ]);

    const doc = await DocxDocument.open(fixed.bytes);
    const sections = doc.sections();
    expect(sections).toHaveLength(1);
    const footerRefs = elements(sections[0]!.element, "footerReference");
    expect(footerRefs).toHaveLength(1);
    expect(wordAttribute(footerRefs[0] ?? null, "type")).toBe("default");
    expect(relationshipId(footerRefs[0] ?? null)).toBe(footerRel.id);
    expect(await pageFieldInstructions(doc, footerPart)).toHaveLength(1);

    expect((await lintOfficeFile(fixed.bytes, "no-rels.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    expect((await fixOfficeFile(fixed.bytes, "no-rels.docx", [PAGE_NUMBER_RULE])).changes).toEqual([]);
  });

  it("AC-08 新关系 id 与既有非 footer 关系不冲突，footer Override 唯一", async () => {
    const stylesType = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
    const themeType = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme";
    const stylesContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml";
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ headerId: "rIdHeader" }),
      headerFooters: [{ kind: "header", id: "rIdHeader", part: "word/header1.xml", xml: headerXml(para("页眉")) }],
      extraRelationships: [
        { id: "rId1", type: stylesType, target: "styles.xml" },
        { id: "rId2", type: themeType, target: "theme/theme1.xml" },
      ],
      extraParts: {
        "word/styles.xml":
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + `<w:styles xmlns:w="${W_NS}"/>`,
        "word/theme/theme1.xml":
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"/>',
      },
      extraOverrides: [{ part: "word/styles.xml", type: stylesContentType }],
    });
    const sourcePkg = await OfficePackage.open(source);
    const sourceRels = await documentRelationships(sourcePkg);
    const sourceRelIds = new Set(sourceRels.map((rel) => rel.id));
    const sourceOverrides = await contentTypeOverrides(sourcePkg);

    const fixed = await fixOfficeFile(source, "rel-ids.docx", [PAGE_NUMBER_RULE]);
    const pkg = await OfficePackage.open(fixed.bytes);
    const rels = await documentRelationships(pkg);
    expect(new Set(rels.map((rel) => rel.id)).size).toBe(rels.length);
    for (const old of sourceRels) {
      expect(rels.find((rel) => rel.id === old.id)).toEqual(old);
    }
    const footerRels = rels.filter((rel) => /\/footer$/.test(rel.type));
    expect(footerRels).toHaveLength(1);
    const footerRel = footerRels[0] as RelationshipInfo;
    expect(sourceRelIds.has(footerRel.id)).toBe(false);
    expect(footerRel.id).not.toBe("rId1");
    expect(footerRel.id).not.toBe("rId2");
    expect(rels.find((rel) => rel.id === "rId1")).toEqual({ id: "rId1", type: stylesType, target: "styles.xml" });
    expect(rels.find((rel) => rel.id === "rId2")).toEqual({ id: "rId2", type: themeType, target: "theme/theme1.xml" });

    const footerPart = footerPartsOf(pkg)[0] as string;
    expect(resolvePartPath(MAIN_DOCUMENT_PART, footerRel.target)).toBe(footerPart);
    const doc = await DocxDocument.open(fixed.bytes);
    const footerRef = elements(doc.sections()[0]!.element, "footerReference")[0] ?? null;
    expect(relationshipId(footerRef)).toBe(footerRel.id);

    const overrides = await contentTypeOverrides(pkg);
    expect(new Set(overrides.map((entry) => entry.part)).size).toBe(overrides.length);
    expect(overrides.filter((entry) => entry.part === "/" + footerPart)).toEqual([
      { part: "/" + footerPart, type: FOOTER_CONTENT_TYPE },
    ]);
    for (const old of sourceOverrides) {
      expect(overrides.filter((entry) => entry.part === old.part)).toEqual([old]);
    }
    expect(overrides).toHaveLength(sourceOverrides.length + 1);

    const second = await fixOfficeFile(fixed.bytes, "rel-ids.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    const secondOverrides = await contentTypeOverrides(await OfficePackage.open(second.bytes));
    expect(secondOverrides).toHaveLength(overrides.length);
  });

  it("AC-08 修订历史 w:sectPrChange 中的旧 sectPr 不被处理", async () => {
    const oldSectPr = sectPrXml({ footerId: "rIdOldFooter" });
    const source = await packDocx({
      bodyXml: longBodyXml(45) + sectPrXml({ extra: sectPrChangeXml(oldSectPr) }),
      headerFooters: [
        {
          kind: "footer",
          id: "rIdOldFooter",
          part: "word/footer1.xml",
          xml: footerXml(para("旧页脚文本")),
        },
      ],
    });

    const fixed = await fixOfficeFile(source, "revision.docx", [PAGE_NUMBER_RULE]);
    expect(fixed.changes.map((change) => change.ruleId)).toContain(PAGE_NUMBER_RULE);

    const pkg = await OfficePackage.open(fixed.bytes);
    const footerParts = footerPartsOf(pkg);
    expect(footerParts).toHaveLength(2);
    expect(footerParts).toContain("word/footer1.xml");
    const newFooterPart = footerParts.find((part) => part !== "word/footer1.xml") as string;
    expect(newFooterPart).toMatch(/^word\/footer\d+\.xml$/);

    const doc = await DocxDocument.open(fixed.bytes);
    const current = doc.bodyBlocks().at(-1) as Element;
    expect(current.localName).toBe("sectPr");
    const revisionChanges = elements(current, "sectPrChange");
    expect(revisionChanges).toHaveLength(1);
    const old = firstChild(revisionChanges[0] as Element, "sectPr");
    expect(old).not.toBeNull();
    expect(Array.from((old as Element).children).map((child) => child.localName)).toEqual([
      "footerReference",
      "pgSz",
      "pgMar",
    ]);
    const oldFooterRefs = children(old as Element, "footerReference");
    expect(oldFooterRefs).toHaveLength(1);
    expect(wordAttribute(oldFooterRefs[0] ?? null, "type")).toBe("default");
    expect(relationshipId(oldFooterRefs[0] ?? null)).toBe("rIdOldFooter");
    expect(firstChild(old as Element, "pgNumType")).toBeNull();

    const currentFooterRefs = children(current, "footerReference");
    expect(currentFooterRefs).toHaveLength(1);
    expect(wordAttribute(currentFooterRefs[0] ?? null, "type")).toBe("default");
    expect(wordAttribute(firstChild(current, "pgNumType"), "fmt")).toBe("decimal");
    const newRelId = relationshipId(currentFooterRefs[0] ?? null);
    const newRel = (await documentRelationships(pkg)).find((rel) => rel.id === newRelId);
    expect(newRel && resolvePartPath(MAIN_DOCUMENT_PART, newRel.target)).toBe(newFooterPart);

    expect(await pageFieldInstructions(doc, "word/footer1.xml")).toHaveLength(0);
    expect(await pageFieldInstructions(doc, newFooterPart)).toHaveLength(1);
    const texts = await doc.headerFooterTexts();
    expect(texts.find((entry) => entry.part === "word/footer1.xml")?.text ?? "").toBe("旧页脚文本");

    expect((await lintOfficeFile(fixed.bytes, "revision.docx", [PAGE_NUMBER_RULE])).issues).toHaveLength(0);
    const second = await fixOfficeFile(fixed.bytes, "revision.docx", [PAGE_NUMBER_RULE]);
    expect(second.changes).toEqual([]);
    expect(footerPartsOf(await OfficePackage.open(second.bytes))).toHaveLength(2);
  });
});

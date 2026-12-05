import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { findSensitiveInfo, maskSensitiveValue } from "@/lib/office-lint/sensitive";
import { writeZip } from "@/lib/office-lint/zip";

async function pack(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

function xml(...lines: string[]): string {
  return lines.join("\n");
}

const XLSX_PARTS: Record<string, string> = {
  "[Content_Types].xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    "</Types>",
  ),
  "_rels/.rels": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    "</Relationships>",
  ),
  "xl/workbook.xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    "  <sheets>",
    '    <sheet name="客户案例" sheetId="1" r:id="rId1"/>',
    "  </sheets>",
    "</workbook>",
  ),
  "xl/_rels/workbook.xml.rels": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
    "</Relationships>",
  ),
  "xl/worksheets/sheet1.xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    "  <sheetData>",
    '    <row r="1">',
    '      <c r="A1" t="inlineStr"><is><t>联系人：tanaka@example.com</t></is></c>',
    '      <c r="B1" t="inlineStr"><is><t>北京某某有限公司</t></is></c>',
    "    </row>",
    "  </sheetData>",
    "</worksheet>",
  ),
};

const PPTX_NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

const PPTX_PARTS: Record<string, string> = {
  "[Content_Types].xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>',
    "</Types>",
  ),
  "_rels/.rels": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>',
    "</Relationships>",
  ),
  "ppt/presentation.xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    "<p:presentation " + PPTX_NS + ">",
    '  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>',
    '  <p:sldSz cx="12192000" cy="6858000"/>',
    "</p:presentation>",
  ),
  "ppt/_rels/presentation.xml.rels": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>',
    "</Relationships>",
  ),
  "ppt/slides/slide1.xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    "<p:sld " + PPTX_NS + ">",
    "  <p:cSld><p:spTree>",
    '    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>',
    "    <p:sp>",
    '      <p:nvSpPr><p:cNvPr id="2" name="TextBox 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
    "      <p:spPr/>",
    "      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>顧客：k.tanaka@example.jp</a:t></a:r></a:p></p:txBody>",
    "    </p:sp>",
    "  </p:spTree></p:cSld>",
    "</p:sld>",
  ),
};

const DOCX_PARTS: Record<string, string> = {
  "[Content_Types].xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    "</Types>",
  ),
  "_rels/.rels": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    "</Relationships>",
  ),
  "word/document.xml": xml(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    "  <w:body>",
    "    <w:p><w:r><w:t>担当：090-1234-5678 / 13812345678</w:t></w:r></w:p>",
    "    <w:sectPr/>",
    "  </w:body>",
    "</w:document>",
  ),
};

describe("office lint / sensitive info", () => {
  describe("findSensitiveInfo", () => {
    it("matches e-mail, mainland mobile, landline, Japan phone and company names", () => {
      expect(findSensitiveInfo("联系人 tanaka.taro+sales@example.co.jp")).toEqual([
        { kind: "email", value: "tanaka.taro+sales@example.co.jp" },
      ]);
      expect(findSensitiveInfo("手机 13812345678，备用 19900001111")).toEqual([
        { kind: "phone", value: "13812345678" },
        { kind: "phone", value: "19900001111" },
      ]);
      expect(findSensitiveInfo("电话 010-12345678")).toEqual([{ kind: "phone", value: "010-12345678" }]);
      expect(findSensitiveInfo("TEL: 03-1234-5678")).toEqual([{ kind: "phone", value: "03-1234-5678" }]);
      expect(findSensitiveInfo("客户：北京某某有限公司。")).toEqual([{ kind: "company", value: "北京某某有限公司" }]);
      expect(findSensitiveInfo("事例：株式会社トヨタ。")).toEqual([{ kind: "company", value: "株式会社トヨタ" }]);
      expect(findSensitiveInfo("Acme Inc. の資料")).toEqual([{ kind: "company", value: "Acme Inc." }]);
    });

    it("keeps e-mail case and deduplicates identical values", () => {
      expect(findSensitiveInfo("Mail: Tanaka@Example.COM")).toEqual([{ kind: "email", value: "Tanaka@Example.COM" }]);
      const matches = findSensitiveInfo("a@b.com / a@b.com / 13812345678 / 13812345678");
      expect(matches.filter((match) => match.kind === "email")).toHaveLength(1);
      expect(matches).toHaveLength(2);
    });

    it("does not fire on ordinary text, full-width @, long digit runs or Latin word prefixes", () => {
      expect(findSensitiveInfo("2024 年度总结，无客户信息。")).toEqual([]);
      expect(findSensitiveInfo("ｔａｎａｋａ＠ｅｘａｍｐｌｅ．ｃｏｍ")).toEqual([]);
      expect(findSensitiveInfo("tanaka＠example.com")).toEqual([]);
      expect(findSensitiveInfo("编号 1381234567890 不是电话")).toEqual([]);
      expect(findSensitiveInfo("Included in the report")).toEqual([]);
    });
  });

  describe("maskSensitiveValue", () => {
    it("masks e-mail, phones and company names while keeping a readable shape", () => {
      expect(maskSensitiveValue("email", "tanaka@example.com")).toBe("t***@example.com");
      expect(maskSensitiveValue("phone", "13812345678")).toBe("138****5678");
      expect(maskSensitiveValue("phone", "010-12345678")).toBe("010-****");
      expect(maskSensitiveValue("phone", "03-1234-5678")).toBe("03-****5678");
      expect(maskSensitiveValue("company", "北京某某有限公司")).toBe("北京…公司");
      expect(maskSensitiveValue("company", "株式会社トヨタ")).toBe("株…タ");
    });
  });

  describe("rules", () => {
    it("registers the three rules as default-on, content, check-only warnings", () => {
      for (const id of ["xlsx-sensitive-info", "pptx-sensitive-info", "docx-sensitive-info"]) {
        const rule = RULE_BY_ID.get(id);
        expect(rule, id).toBeDefined();
        expect(rule).toMatchObject({ category: "content", fixable: false, defaultOn: true });
        expect(rule?.description).toContain("启发式");
        expect(rule?.description).toContain("可能误报");
      }
      expect(defaultRuleIds("xlsx")).toContain("xlsx-sensitive-info");
      expect(defaultRuleIds("pptx")).toContain("pptx-sensitive-info");
      expect(defaultRuleIds("docx")).toContain("docx-sensitive-info");
    });

    it("reports one masked finding per xlsx sheet and never fixes it", async () => {
      const report = await lintOfficeFile(await pack(XLSX_PARTS), "sample.xlsx", ["xlsx-sensitive-info"]);
      expect(report.issues).toHaveLength(1);
      const issue = report.issues[0];
      expect(issue.ruleId).toBe("xlsx-sensitive-info");
      expect(issue.severity).toBe("warning");
      expect(issue.location?.sheet).toBe("客户案例");
      expect(issue.message).toContain("2 处客户信息");
      expect(issue.message).toContain("t***@example.com");
      expect(issue.message).toContain("北京…公司");
      expect(issue.message).toContain("可能误报");
      expect(issue.message).not.toContain("tanaka@example.com");

      const fixed = await fixOfficeFile(await pack(XLSX_PARTS), "sample.xlsx", ["xlsx-sensitive-info"]);
      expect(fixed.changes).toEqual([]);
      const again = await lintOfficeFile(fixed.bytes, "sample.xlsx", ["xlsx-sensitive-info"]);
      expect(again.issues.map((entry) => entry.ruleId)).toEqual(["xlsx-sensitive-info"]);
    });

    it("reports one masked finding per pptx slide", async () => {
      const report = await lintOfficeFile(await pack(PPTX_PARTS), "sample.pptx", ["pptx-sensitive-info"]);
      expect(report.issues).toHaveLength(1);
      const issue = report.issues[0];
      expect(issue.ruleId).toBe("pptx-sensitive-info");
      expect(issue.severity).toBe("warning");
      expect(issue.location?.slide).toBe(1);
      expect(issue.message).toContain("1 处客户信息");
      expect(issue.message).toContain("k***@example.jp");
    });

    it("reports one masked finding for the docx body", async () => {
      const report = await lintOfficeFile(await pack(DOCX_PARTS), "sample.docx", ["docx-sensitive-info"]);
      expect(report.issues).toHaveLength(1);
      const issue = report.issues[0];
      expect(issue.ruleId).toBe("docx-sensitive-info");
      expect(issue.severity).toBe("warning");
      expect(issue.location?.part).toBe("word/document.xml");
      expect(issue.message).toContain("2 处客户信息");
      expect(issue.message).toContain("090****5678");
      expect(issue.message).toContain("138****5678");
    });
  });
});

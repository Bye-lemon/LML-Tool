import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { footerXml, headerXml, sectPrXml, type HeaderFooterPart } from "./docx-acceptance-fixtures";
import {
  STYLES_WITH_INHERITED_COLOR,
  colorPara,
  colorParagraphs,
  colorRun,
  packColorDocx,
} from "./office-lint-ui-fixtures";

const RULE = "docx-color-count";
const BLUE = "0000FF";

async function lintBody(bodyXml: string, options: { stylesXml?: string; headerFooters?: HeaderFooterPart[] } = {}) {
  const bytes = await packColorDocx({
    bodyXml,
    stylesXml: options.stylesXml,
    headerFooters: options.headerFooters,
  });
  return lintOfficeFile(bytes, "sample.docx", [RULE]);
}

function tableWithColoredRuns(): string {
  const cell = `<w:tc><w:tcPr><w:shd w:val="clear" w:fill="FF00FF"/></w:tcPr>${colorPara(
    colorRun("表内红", { color: "FF0000" }),
    colorRun("表内绿", { color: "00FF00" }),
    colorRun("表内紫", { color: "FF00FF" }),
    colorRun("表内橙", { color: "FFA500" }),
  )}</w:tc>`;
  return (
    '<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="9000"/></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid>' +
    "<w:tr>" +
    cell +
    "</w:tr></w:tbl>"
  );
}

describe("AC-04 Word 颜色数量规则 docx-color-count", () => {
  it("AC-04 规则元数据符合契约", () => {
    const rule = RULE_BY_ID.get(RULE);
    expect(rule, "引擎应注册 docx-color-count").toBeDefined();
    expect(rule?.label).toBe("颜色数量");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("docx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(false);
    expect(rule?.description).toMatch(/正文/);
    expect(rule?.description).toMatch(/蓝色系/);
    expect(rule?.description).toMatch(/非中性色/);
    expect(rule?.description).toMatch(/不超过(?:三|3)种/);
    expect(defaultRuleIds("docx")).toContain(RULE);
    expect(rule?.fix).toBeUndefined();
  });

  it("AC-04 正文 3 种非中性色（含蓝色系）不报告", async () => {
    const report = await lintBody(
      colorPara(
        colorRun("蓝", { color: BLUE }),
        colorRun("红", { color: "FF0000" }),
        colorRun("绿", { color: "00FF00" }),
        colorRun("黑", { color: "000000" }),
        colorRun("白", { color: "FFFFFF" }),
        colorRun("灰", { color: "808080" }),
      ),
    );
    expect(report.issues).toHaveLength(0);
  });

  it("AC-04 正文 4 种非中性色报告 warning，message 含数量与颜色列表", async () => {
    const report = await lintBody(
      colorPara(
        colorRun("红", { color: "FF0000" }),
        colorRun("绿", { color: "00FF00" }),
        colorRun("蓝", { color: BLUE }),
        colorRun("紫", { color: "FF00FF" }),
      ),
    );
    expect(report.issues).toHaveLength(1);
    const issue = report.issues[0]!;
    expect(issue.ruleId).toBe(RULE);
    expect(issue.severity).toBe("warning");
    expect(issue.location?.part).toBe("word/document.xml");
    expect(issue.message).toBe("正文使用了 4 种非中性色：FF0000、00FF00、0000FF、FF00FF");
  });

  it("AC-04 颜色列表沿用 compactList 截断：前 6 项加「等 N 项」", async () => {
    const report = await lintBody(
      colorParagraphs([BLUE, "FF0000", "00FF00", "FF00FF", "FFA500", "800000", "008000", "000080"]),
    );
    expect(report.issues).toHaveLength(1);
    const issue = report.issues[0]!;
    expect(issue.severity).toBe("warning");
    expect(issue.location?.part).toBe("word/document.xml");
    expect(issue.message).toBe("正文使用了 8 种非中性色：0000FF、FF0000、00FF00、FF00FF、FFA500、800000 等 8 项");
  });

  it("AC-04 中性色（000000、FFFFFF、灰色等）不计数", async () => {
    const report = await lintBody(colorParagraphs(["000000", "FFFFFF", "808080", "F0F0F0", "333333", "CCCCCC"]));
    expect(report.issues).toHaveLength(0);
  });

  it("AC-04 auto、不可解析值与仅 themeColor 的颜色跳过", async () => {
    const report = await lintBody(
      colorPara(
        colorRun("自动", { color: "auto" }),
        colorRun("缺位", { color: "12345" }),
        colorRun("非十六进制", { color: "GGGGGG" }),
        colorRun("三位", { color: "F00" }),
        colorRun("仅主题色", { themeColor: "accent1" }),
        colorRun("主题色加自动", { color: "auto", themeColor: "accent1" }),
        colorRun("无颜色属性"),
      ),
    );
    expect(report.issues).toHaveLength(0);
  });

  it("AC-04 重复颜色只计一次，大小写归一为大写并保留首次出现顺序", async () => {
    const report = await lintBody(
      colorPara(
        colorRun("一", { color: "ff0000" }),
        colorRun("二", { color: "FF0000" }),
        colorRun("三", { color: "0000ff" }),
        colorRun("四", { color: "FF0000" }),
        colorRun("五", { color: "00FF00" }),
        colorRun("六", { color: "FF00FF" }),
      ),
    );
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.message).toBe("正文使用了 4 种非中性色：FF0000、0000FF、00FF00、FF00FF");
  });

  it("AC-04 highlight、shd 与样式继承不计数", async () => {
    const bodyXml =
      colorPara(colorRun("高亮", { highlight: "yellow" })) +
      colorPara(colorRun("字符底纹", { shd: "FF00FF" })) +
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="FF00FF"/></w:pPr>' +
      colorRun("段落底纹") +
      "</w:p>" +
      '<w:p><w:pPr><w:pStyle w:val="RedPara"/></w:pPr>' +
      colorRun("段落样式继承") +
      "</w:p>" +
      colorPara(colorRun("字符样式继承", { rStyle: "RedChar" })) +
      tableWithColoredRuns().replace(/<w:color w:val="[^"]*"\/>/g, "") +
      sectPrXml();
    const report = await lintBody(bodyXml, { stylesXml: STYLES_WITH_INHERITED_COLOR });
    expect(report.issues).toHaveLength(0);
  });

  it("AC-04 无蓝色系主色但存在非中性色时报告 info", async () => {
    const infoMessage = "正文没有使用蓝色系主色，默认要求为蓝色系。";
    const short = await lintBody(colorPara(colorRun("红", { color: "FF0000" }), colorRun("绿", { color: "00FF00" })));
    expect(short.issues).toHaveLength(1);
    expect(short.issues[0]?.ruleId).toBe(RULE);
    expect(short.issues[0]?.severity).toBe("info");
    expect(short.issues[0]?.location?.part).toBe("word/document.xml");
    expect(short.issues[0]?.message).toBe(infoMessage);

    const long = await lintBody(
      colorPara(
        colorRun("红", { color: "FF0000" }),
        colorRun("绿", { color: "00FF00" }),
        colorRun("紫", { color: "FF00FF" }),
        colorRun("橙", { color: "FFA500" }),
      ),
    );
    const severities = long.issues.map((issue) => issue.severity).sort();
    expect(severities).toEqual(["info", "warning"]);
    expect(long.issues.some((issue) => issue.message === infoMessage)).toBe(true);
  });

  it("AC-04 只统计正文段落：表格内段落、页眉页脚与空文本 run 不计数", async () => {
    const header = headerXml(
      colorPara(
        colorRun("页眉红", { color: "FF0000" }),
        colorRun("页眉绿", { color: "00FF00" }),
        colorRun("页眉紫", { color: "FF00FF" }),
        colorRun("页眉橙", { color: "FFA500" }),
      ),
    );
    const footer = footerXml(
      colorPara(
        colorRun("页脚红", { color: "FF0000" }),
        colorRun("页脚绿", { color: "00FF00" }),
        colorRun("页脚紫", { color: "FF00FF" }),
        colorRun("页脚橙", { color: "FFA500" }),
      ),
    );
    const emptyColoredRuns = colorPara(
      colorRun("", { color: "FF0000" }),
      '<w:r><w:rPr><w:color w:val="00FF00"/></w:rPr><w:t xml:space="preserve">   </w:t></w:r>',
    );
    const bodyXml =
      colorPara(colorRun("正文蓝", { color: BLUE })) +
      emptyColoredRuns +
      tableWithColoredRuns() +
      sectPrXml({ headerId: "rIdH", footerId: "rIdF" });
    const report = await lintBody(bodyXml, {
      headerFooters: [
        { kind: "header", id: "rIdH", part: "word/header1.xml", xml: header },
        { kind: "footer", id: "rIdF", part: "word/footer1.xml", xml: footer },
      ],
    });
    expect(report.issues).toHaveLength(0);
  });

  it("AC-04 不产生修复，重检结果稳定", async () => {
    const bytes = await packColorDocx({
      bodyXml: colorPara(
        colorRun("红", { color: "FF0000" }),
        colorRun("绿", { color: "00FF00" }),
        colorRun("紫", { color: "FF00FF" }),
        colorRun("橙", { color: "FFA500" }),
      ),
    });
    const first = await lintOfficeFile(bytes, "colors.docx", [RULE]);
    const second = await lintOfficeFile(bytes, "colors.docx", [RULE]);
    expect(first.issues).toHaveLength(2);
    expect(second.issues).toEqual(first.issues);

    const fixed = await fixOfficeFile(bytes, "colors.docx", [RULE]);
    expect(fixed.changes).toEqual([]);
  });
});

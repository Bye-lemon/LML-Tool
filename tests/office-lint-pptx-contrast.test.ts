import { describe, expect, it } from "vitest";
import { lintOfficeFile } from "@/lib/office-lint/engine";
import { resolveDrawingColorAlpha } from "@/lib/office-lint/color";
import { parseXml } from "@/lib/office-lint/xml";
import { buildDeck, contrastRatio, solidBackground, solidFill, srgbClr, themeXml } from "./pptx-acceptance-fixtures";

type Report = Awaited<ReturnType<typeof lintOfficeFile>>;

function contrastIssues(report: Report) {
  return report.issues.filter((issue) => issue.ruleId === "pptx-text-contrast");
}

function themeWithFills(fills: string[], palette?: Parameters<typeof themeXml>[0]): string {
  const base = themeXml(palette);
  return base.replace(
    /<a:fillStyleLst>.*?<\/a:fillStyleLst>/,
    "<a:fillStyleLst>" + fills.join("") + "</a:fillStyleLst>",
  );
}

const PHCLR_SOLID = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const GRADIENT = '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="000000"/></a:gs></a:gsLst></a:gradFill>';
const PATTERN = '<a:pattFill prst="pct5"><a:fgClr><a:srgbClr val="000000"/></a:fgClr></a:pattFill>';

interface StyledShapeOptions {
  id: number;
  name: string;
  text: string;
  textFill: string;
  fillRef: string;
  fill?: string;
}

function styledTextShape(options: StyledShapeOptions): string {
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="' +
    options.id +
    '" name="' +
    options.name +
    '"/>' +
    "<p:cNvSpPr/><p:nvPr/></p:nvSpPr>" +
    "<p:spPr>" +
    (options.fill ?? "") +
    "</p:spPr>" +
    "<p:style>" +
    options.fillRef +
    "</p:style>" +
    "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r>" +
    '<a:rPr lang="zh-CN">' +
    options.textFill +
    "</a:rPr><a:t>" +
    options.text +
    "</a:t></a:r></a:p></p:txBody></p:sp>"
  );
}

describe("office lint / pptx text contrast / fillRef and alpha", () => {
  it("resolves p:style/a:fillRef solidFill via theme fmtScheme and fillRef color", async () => {
    const theme = themeWithFills([PHCLR_SOLID], { accent1: "202020" });
    const source = await buildDeck({
      extraParts: { "ppt/theme/theme1.xml": theme },
      slides: [
        {
          background: solidBackground(srgbClr("FFFFFF")),
          shapes: styledTextShape({
            id: 2,
            name: "主题填充深色卡片",
            text: "低对比正文",
            fillRef: '<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>',
            textFill: solidFill(srgbClr("333333")),
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "fillref.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.slide).toBe(1);
    expect(issues[0].location?.shape).toBe("主题填充深色卡片");
    expect(issues[0].message).toContain(contrastRatio("333333", "202020").toFixed(2));
  });

  it("uses the resolved fillRef fill instead of falling back to the slide background", async () => {
    const theme = themeWithFills([PHCLR_SOLID]);
    const source = await buildDeck({
      extraParts: { "ppt/theme/theme1.xml": theme },
      slides: [
        {
          background: solidBackground(srgbClr("1A1A1A")),
          shapes: styledTextShape({
            id: 2,
            name: "白底填充形状",
            text: "高对比正文",
            fillRef: '<a:fillRef idx="1"><a:srgbClr val="FFFFFF"/></a:fillRef>',
            textFill: solidFill(srgbClr("222222")),
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "fillref-light.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(0);
  });

  it("treats fillRef idx 0 as no fill and inherits the slide background", async () => {
    const theme = themeWithFills([PHCLR_SOLID]);
    const source = await buildDeck({
      extraParts: { "ppt/theme/theme1.xml": theme },
      slides: [
        {
          background: solidBackground(srgbClr("1A1A1A")),
          shapes: styledTextShape({
            id: 2,
            name: "无填充形状",
            text: "低对比正文",
            fillRef: '<a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef>',
            textFill: solidFill(srgbClr("222222")),
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "fillref-zero.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.shape).toBe("无填充形状");
  });

  it("skips shapes whose fillRef points to a gradient, pattern or out-of-range style", async () => {
    const theme = themeWithFills([PHCLR_SOLID, GRADIENT, PATTERN]);
    const base = {
      background: solidBackground(srgbClr("FFFFFF")),
      textFill: solidFill(srgbClr("222222")),
    };
    const source = await buildDeck({
      extraParts: { "ppt/theme/theme1.xml": theme },
      slides: [
        {
          background: base.background,
          shapes: styledTextShape({
            id: 2,
            name: "渐变样式形状",
            text: "正文",
            fillRef: '<a:fillRef idx="2"><a:srgbClr val="000000"/></a:fillRef>',
            textFill: base.textFill,
          }),
        },
        {
          background: base.background,
          shapes: styledTextShape({
            id: 2,
            name: "图案样式形状",
            text: "正文",
            fillRef: '<a:fillRef idx="3"><a:srgbClr val="000000"/></a:fillRef>',
            textFill: base.textFill,
          }),
        },
        {
          background: base.background,
          shapes: styledTextShape({
            id: 2,
            name: "越界样式形状",
            text: "正文",
            fillRef: '<a:fillRef idx="9"><a:srgbClr val="000000"/></a:fillRef>',
            textFill: base.textFill,
          }),
        },
        {
          background: base.background,
          shapes: styledTextShape({
            id: 2,
            name: "缺色引用形状",
            text: "正文",
            fillRef: '<a:fillRef idx="1"/>',
            textFill: base.textFill,
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "fillref-skip.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(0);
  });

  it("skips semi-transparent backgrounds and text colors via alpha transforms", async () => {
    const translucentWhite = solidFill(srgbClr("FFFFFF", '<a:alpha val="50000"/>'));
    const translucentText = solidFill(srgbClr("CCCCCC", '<a:alpha val="50000"/>'));
    const modulatedText = solidFill(srgbClr("CCCCCC", '<a:alpha val="100000"/><a:alphaMod val="50000"/>'));
    const source = await buildDeck({
      slides: [
        {
          background: solidBackground(srgbClr("FFFFFF")),
          shapes: styledTextShape({
            id: 2,
            name: "半透明形状填充",
            text: "正文",
            fill: '<a:solidFill><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr></a:solidFill>',
            fillRef: '<a:fillRef idx="0"/>',
            textFill: solidFill(srgbClr("222222")),
          }),
        },
        {
          background: "<p:bgPr>" + translucentWhite + "<a:effectLst/></p:bgPr>",
          shapes: styledTextShape({
            id: 2,
            name: "半透明背景文字",
            text: "正文",
            fillRef: '<a:fillRef idx="0"/>',
            textFill: solidFill(srgbClr("CCCCCC")),
          }),
        },
        {
          background: solidBackground(srgbClr("FFFFFF")),
          shapes: styledTextShape({
            id: 2,
            name: "半透明文字",
            text: "正文",
            fillRef: '<a:fillRef idx="0"/>',
            textFill: translucentText,
          }),
        },
        {
          background: solidBackground(srgbClr("FFFFFF")),
          shapes: styledTextShape({
            id: 2,
            name: "alphaMod 文字",
            text: "正文",
            fillRef: '<a:fillRef idx="0"/>',
            textFill: modulatedText,
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "alpha.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(0);
  });

  it("propagates fillRef color alpha into the referenced theme solid fill", async () => {
    const theme = themeWithFills([PHCLR_SOLID]);
    const source = await buildDeck({
      extraParts: { "ppt/theme/theme1.xml": theme },
      slides: [
        {
          background: solidBackground(srgbClr("FFFFFF")),
          shapes: styledTextShape({
            id: 2,
            name: "半透明主题填充",
            text: "正文",
            fillRef: '<a:fillRef idx="1"><a:schemeClr val="accent1"><a:alpha val="50000"/></a:schemeClr></a:fillRef>',
            textFill: solidFill(srgbClr("222222")),
          }),
        },
      ],
    });
    const issues = contrastIssues(await lintOfficeFile(source, "fillref-alpha.pptx", ["pptx-text-contrast"]));
    expect(issues).toHaveLength(0);
  });

  it("resolveDrawingColorAlpha reports opacity and phClr placeholder colors", () => {
    const doc = parseXml(
      '<root xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
        '<a:srgbClr val="102030"><a:alpha val="50000"/><a:alphaMod val="50000"/><a:alphaOff val="10000"/></a:srgbClr>' +
        '<a:schemeClr val="phClr"><a:alphaMod val="50000"/></a:schemeClr>' +
        "</root>",
    );
    const [plain, ph] = Array.from(doc.documentElement.children);
    const opaque = resolveDrawingColorAlpha(plain, []);
    expect(opaque?.rgb).toEqual({ r: 16, g: 32, b: 48 });
    expect(opaque?.alpha).toBeCloseTo(0.35);
    expect(resolveDrawingColorAlpha(ph, [])).toBeNull();
    const inherited = resolveDrawingColorAlpha(ph, [], opaque);
    expect(inherited?.rgb).toEqual({ r: 16, g: 32, b: 48 });
    expect(inherited?.alpha).toBeCloseTo(0.175);
  });
});

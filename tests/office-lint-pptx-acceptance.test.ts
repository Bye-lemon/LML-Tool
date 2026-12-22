import { describe, expect, it } from "vitest";
import { RULE_BY_ID, defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { PptxDocument } from "@/lib/office-lint/pptx";
import { elements, parseXml } from "@/lib/office-lint/xml";
import { ZipArchive } from "@/lib/office-lint/zip";
import {
  CONTENT_TYPE,
  EMU_PER_INCH,
  NS_ATTRS,
  REL_TYPE,
  buildDeck,
  contrastRatio,
  extractContrastRatios,
  fillReferenceStyle,
  gradientBackground,
  gradientFill,
  imageBackground,
  imageFill,
  mixWithWhite,
  noFillBackground,
  schemeClr,
  slideNumberPlaceholders,
  slideNumberShape,
  solidBackground,
  solidFill,
  srgbClr,
  textShape,
  type ShapeTransform,
} from "./pptx-acceptance-fixtures";

type Report = Awaited<ReturnType<typeof lintOfficeFile>>;

function issuesOf(report: Report, ruleId: string) {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

function expectMentionsRatio(message: string, expected: number, tolerance = 0.15): void {
  const ratios = extractContrastRatios(message);
  expect(
    ratios.some((value) => Math.abs(value - expected) <= tolerance),
    "message should mention contrast ratio near " + expected.toFixed(2) + ": " + message,
  ).toBe(true);
}

/**
 * Extract page numbers a finding message lists as pages. Accepts "第 3 页",
 * "3 页" and lists such as "第 3、5 页"; numbers not adjacent to 页 are ignored.
 */
function extractPageNumbers(message: string): number[] {
  const pages = new Set<number>();
  for (const match of message.matchAll(/第\s*([0-9]+(?:\s*[、,，和及]\s*[0-9]+)*)\s*页/g)) {
    for (const digit of match[1].matchAll(/[0-9]+/g)) pages.add(Number(digit[0]));
  }
  for (const match of message.matchAll(/([0-9]+)\s*页/g)) {
    pages.add(Number(match[1]));
  }
  return [...pages].sort((first, second) => first - second);
}

/**
 * Extract comment counts stated in a finding message. Accepts "N 条批注",
 * "N 个批注" and "批注数：N"; other numbers such as page numbers are ignored.
 */
function extractCommentCounts(message: string): number[] {
  const counts = new Set<number>();
  for (const match of message.matchAll(/([0-9]+)\s*[条个]\s*批注/g)) counts.add(Number(match[1]));
  for (const match of message.matchAll(/批注(?:数|数量)?\s*[：:]?\s*([0-9]+)/g)) counts.add(Number(match[1]));
  return [...counts].sort((first, second) => first - second);
}

function slideRelationships(xmlText: string): string[] {
  return elements(parseXml(xmlText), "Relationship").map((element) => element.getAttribute("Type") ?? "");
}

function contentTypesPartNames(xmlText: string): Array<string | null> {
  return elements(parseXml(xmlText), "Override").map((element) => element.getAttribute("PartName"));
}

describe("office lint / pptx acceptance AC-13 text contrast", () => {
  it("AC-13 文本对比度规则元数据符合契约", () => {
    const rule = RULE_BY_ID.get("pptx-text-contrast");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("文本对比度");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("pptx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(false);
    expect(defaultRuleIds("pptx")).toContain("pptx-text-contrast");
  });

  it("AC-13 深色文字叠加深色填充时触发，给出幻灯片、形状与对比度，黑字白底不触发", async () => {
    const source = await buildDeck({
      slides: [
        {
          shapes: textShape({
            id: 2,
            name: "深色卡片文字",
            text: "低对比正文",
            fill: solidFill(srgbClr("222222")),
            textFill: solidFill(srgbClr("333333")),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "白底黑字",
            text: "高对比正文",
            fill: solidFill(srgbClr("FFFFFF")),
            textFill: solidFill(srgbClr("000000")),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "白底中灰字",
            text: "可读正文",
            fill: solidFill(srgbClr("FFFFFF")),
            textFill: solidFill(srgbClr("777777")),
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "contrast.pptx", ["pptx-text-contrast"]);
    const issues = issuesOf(report, "pptx-text-contrast");
    expect(issues).toHaveLength(1);
    const issue = issues[0];
    expect(issue.severity).toBe("warning");
    expect(issue.location?.slide).toBe(1);
    expect(issue.location?.shape).toBe("深色卡片文字");
    expectMentionsRatio(issue.message, contrastRatio("333333", "222222"));
  });

  it("AC-13 schemeClr 主题映射与 lumMod/lumOff/tint/shade 变换参与对比度计算", async () => {
    const palette = { dk1: "222222", lt1: "FFFFFF", accent1: "1F4E79", accent2: "BFBFBF" };
    const whiteFill = solidFill(srgbClr("FFFFFF"));
    const source = await buildDeck({
      theme: palette,
      slides: [
        {
          shapes: textShape({
            id: 2,
            name: "主题深蓝文字",
            text: "主题色正文",
            fill: whiteFill,
            textFill: solidFill(schemeClr("accent1")),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "提亮变换文字",
            text: "亮度变换正文",
            fill: whiteFill,
            textFill: solidFill(schemeClr("accent1", '<a:lumMod val="0"/><a:lumOff val="100000"/>')),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "色调变换文字",
            text: "色调变换正文",
            fill: whiteFill,
            textFill: solidFill(schemeClr("accent1", '<a:tint val="50000"/>')),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "浅灰主题文字",
            text: "浅灰主题正文",
            fill: whiteFill,
            textFill: solidFill(schemeClr("accent2")),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "加深变换文字",
            text: "加深变换正文",
            fill: whiteFill,
            textFill: solidFill(schemeClr("accent2", '<a:shade val="50000"/>')),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "文本主题色文字",
            text: "文本主题色正文",
            fill: solidFill(srgbClr("1A1A1A")),
            textFill: solidFill(schemeClr("tx1")),
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "theme-contrast.pptx", ["pptx-text-contrast"]);
    const issues = issuesOf(report, "pptx-text-contrast");
    expect(issues.map((issue) => issue.location?.slide)).toEqual([2, 3, 4, 6]);
    const bySlide = new Map(issues.map((issue) => [issue.location?.slide, issue]));

    const lift = bySlide.get(2);
    expect(lift?.location?.shape).toBe("提亮变换文字");
    expectMentionsRatio(lift?.message ?? "", 1, 0.05);

    const tint = bySlide.get(3);
    expect(tint?.location?.shape).toBe("色调变换文字");
    expectMentionsRatio(tint?.message ?? "", contrastRatio(mixWithWhite("1F4E79", 0.5), "FFFFFF"));

    const gray = bySlide.get(4);
    expect(gray?.location?.shape).toBe("浅灰主题文字");
    expectMentionsRatio(gray?.message ?? "", contrastRatio("BFBFBF", "FFFFFF"));

    const textTheme = bySlide.get(6);
    expect(textTheme?.location?.shape).toBe("文本主题色文字");
    expectMentionsRatio(textTheme?.message ?? "", contrastRatio("222222", "1A1A1A"));
  });

  it("AC-13 背景按形状填充、幻灯片、版式、母版链解析，图片/渐变/透明背景跳过", async () => {
    const darkFill = solidFill(srgbClr("1A1A1A"));
    const darkBackground = solidBackground(srgbClr("1A1A1A"));
    const whiteBackground = solidBackground(srgbClr("FFFFFF"));
    const textFill = solidFill(srgbClr("222222"));
    const imageRels = [{ id: "rId3", type: REL_TYPE.image, target: "../media/image1.png" }];
    const source = await buildDeck({
      master: { background: darkBackground },
      layouts: [{ name: "White Layout", background: whiteBackground }, { name: "Inherit Master" }],
      slides: [
        {
          layout: 1,
          shapes: textShape({ id: 2, name: "版式白底文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          shapes: textShape({ id: 2, name: "母版深色背景文字", text: "正文", textFill }),
        },
        {
          layout: 1,
          background: darkBackground,
          shapes: textShape({ id: 2, name: "幻灯片深色背景文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          background: whiteBackground,
          shapes: textShape({ id: 2, name: "幻灯片白色背景文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          background: imageBackground("rId3"),
          rels: imageRels,
          shapes: textShape({ id: 2, name: "图片背景文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          background: gradientBackground(),
          shapes: textShape({ id: 2, name: "渐变背景文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          background: noFillBackground(),
          shapes: textShape({ id: 2, name: "透明背景文字", text: "正文", textFill }),
        },
        {
          layout: 2,
          background: imageBackground("rId3"),
          rels: imageRels,
          shapes: textShape({
            id: 2,
            name: "形状深色填充文字",
            text: "正文",
            fill: darkFill,
            textFill,
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "backgrounds.pptx", ["pptx-text-contrast"]);
    const issues = issuesOf(report, "pptx-text-contrast");
    expect(issues.map((issue) => issue.location?.slide)).toEqual([2, 3, 8]);
    expect(issues.map((issue) => issue.location?.shape)).toEqual([
      "母版深色背景文字",
      "幻灯片深色背景文字",
      "形状深色填充文字",
    ]);
  });

  it("AC-13 中等亮度 lumMod 按 HSL 明度缩放计算，期望独立于 fixture 公式", async () => {
    const source = await buildDeck({
      slides: [
        {
          shapes: textShape({
            id: 2,
            name: "中等亮度文字",
            text: "亮度缩放正文",
            fill: solidFill(srgbClr("FFFFFF")),
            textFill: solidFill(srgbClr("FFFFFF", '<a:lumMod val="60000"/>')),
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "lummod.pptx", ["pptx-text-contrast"]);
    const issues = issuesOf(report, "pptx-text-contrast");
    expect(issues).toHaveLength(1);
    expect(issues[0].location?.shape).toBe("中等亮度文字");
    // Independent expectation: white has HSL lightness 1; lumMod 60% gives lightness 0.6,
    // i.e. sRGB channel 153 (#999999). WCAG contrast against white is 1.05 / (0.3185 + 0.05) ≈ 2.85.
    expectMentionsRatio(issues[0].message, 2.85, 0.05);
  });

  it("AC-13 形状级渐变/图片背景与版式/母版链不可解析背景均跳过不误报", async () => {
    const textFill = solidFill(srgbClr("222222"));
    const imageRels = [{ id: "rId3", type: REL_TYPE.image, target: "../media/image1.png" }];
    const source = await buildDeck({
      master: { background: solidBackground(srgbClr("1A1A1A")) },
      layouts: [
        { name: "Base" },
        { name: "Gradient Inherit", background: gradientBackground() },
        { name: "Image Inherit", background: imageBackground("rId3") },
        { name: "Transparent Inherit", background: noFillBackground() },
      ],
      slides: [
        {
          layout: 1,
          shapes: textShape({
            id: 2,
            name: "形状渐变填充文字",
            text: "正文",
            fill: gradientFill(),
            textFill,
          }),
        },
        {
          layout: 1,
          shapes: textShape({
            id: 2,
            name: "形状图片填充文字",
            text: "正文",
            fill: imageFill("rId3"),
            textFill,
          }),
          rels: imageRels,
        },
        {
          layout: 2,
          shapes: textShape({ id: 2, name: "版式渐变背景文字", text: "正文", textFill }),
        },
        {
          layout: 3,
          shapes: textShape({ id: 2, name: "版式图片背景文字", text: "正文", textFill }),
        },
        {
          layout: 4,
          shapes: textShape({ id: 2, name: "版式透明背景文字", text: "正文", textFill }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "backgrounds-skip.pptx", ["pptx-text-contrast"]);
    expect(issuesOf(report, "pptx-text-contrast")).toHaveLength(0);
  });

  it("AC-13 形状仅用 p:style/a:fillRef 引用主题填充且无法解析时不回落幻灯片背景", async () => {
    const source = await buildDeck({
      theme: { accent1: "FFFFFF" },
      master: { background: solidBackground(srgbClr("1A1A1A")) },
      slides: [
        {
          shapes: textShape({
            id: 2,
            name: "主题填充引用文字",
            text: "正文",
            style: fillReferenceStyle(srgbClr("accent1"), 1),
            textFill: solidFill(srgbClr("222222")),
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "fillref.pptx", ["pptx-text-contrast"]);
    expect(issuesOf(report, "pptx-text-contrast")).toHaveLength(0);
  });

  it("AC-13 含 a:alpha 的半透明纯色背景视为透明并跳过", async () => {
    const semiTransparent = solidFill(srgbClr("000000", '<a:alpha val="50000"/>'));
    const source = await buildDeck({
      slides: [
        {
          background: solidBackground(srgbClr("000000", '<a:alpha val="50000"/>')),
          shapes: textShape({
            id: 2,
            name: "半透明幻灯片背景文字",
            text: "正文",
            textFill: solidFill(srgbClr("222222")),
          }),
        },
        {
          shapes: textShape({
            id: 2,
            name: "半透明形状填充文字",
            text: "正文",
            fill: semiTransparent,
            textFill: solidFill(srgbClr("222222")),
          }),
        },
      ],
    });

    const report = await lintOfficeFile(source, "alpha.pptx", ["pptx-text-contrast"]);
    expect(issuesOf(report, "pptx-text-contrast")).toHaveLength(0);
  });
});

describe("office lint / pptx acceptance AC-14 slide number position", () => {
  const majority: ShapeTransform = { x: 8000000, y: 6000000, cx: 800000, cy: 400000 };
  const shifted: ShapeTransform = { x: 1000000, y: 500000, cx: 800000, cy: 400000 };

  it("AC-14 页码位置规则元数据符合契约", () => {
    const rule = RULE_BY_ID.get("pptx-slide-number-position");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("页码位置");
    expect(rule?.category).toBe("format");
    expect(rule?.format).toBe("pptx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(true);
    expect(defaultRuleIds("pptx")).toContain("pptx-slide-number-position");
  });

  it("AC-14 3 页中 1 页位置或尺寸偏移超过 0.05 英寸时输出一条 finding 并列出不一致页码", async () => {
    const sizeShifted: ShapeTransform = {
      x: majority.x,
      y: majority.y,
      cx: majority.cx + Math.round(0.2 * EMU_PER_INCH),
      cy: majority.cy,
    };
    const positionDeck = await buildDeck({
      slides: [
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: shifted }) },
      ],
    });
    const positionReport = await lintOfficeFile(positionDeck, "numbers.pptx", ["pptx-slide-number-position"]);
    const positionIssues = issuesOf(positionReport, "pptx-slide-number-position");
    expect(positionIssues).toHaveLength(1);
    expect(positionIssues[0].severity).toBe("info");
    expect(extractPageNumbers(positionIssues[0].message)).toEqual([3]);

    const sizeDeck = await buildDeck({
      slides: [
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: sizeShifted }) },
      ],
    });
    const sizeReport = await lintOfficeFile(sizeDeck, "sizes.pptx", ["pptx-slide-number-position"]);
    const sizeIssues = issuesOf(sizeReport, "pptx-slide-number-position");
    expect(sizeIssues).toHaveLength(1);
    expect(sizeIssues[0].severity).toBe("info");
    expect(extractPageNumbers(sizeIssues[0].message)).toEqual([2]);
  });

  it("AC-14 位置与尺寸一致、差异不超过 0.05 英寸或不足 2 个显式位置时不触发", async () => {
    const delta = Math.round(0.03 * EMU_PER_INCH);
    const withinTolerance: ShapeTransform = {
      x: majority.x + delta,
      y: majority.y - delta,
      cx: majority.cx + delta,
      cy: majority.cy - delta,
    };
    const sameDeck = await buildDeck({
      slides: [1, 2, 3].map(() => ({ shapes: slideNumberShape({ id: 2, transform: majority }) })),
    });
    expect(
      issuesOf(
        await lintOfficeFile(sameDeck, "same.pptx", ["pptx-slide-number-position"]),
        "pptx-slide-number-position",
      ),
    ).toHaveLength(0);

    const toleranceDeck = await buildDeck({
      slides: [
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: withinTolerance }) },
      ],
    });
    expect(
      issuesOf(
        await lintOfficeFile(toleranceDeck, "tolerance.pptx", ["pptx-slide-number-position"]),
        "pptx-slide-number-position",
      ),
    ).toHaveLength(0);

    const singleExplicitDeck = await buildDeck({
      slides: [{ shapes: slideNumberShape({ id: 2, transform: majority }) }, { shapes: slideNumberShape({ id: 2 }) }],
    });
    expect(
      issuesOf(
        await lintOfficeFile(singleExplicitDeck, "single.pptx", ["pptx-slide-number-position"]),
        "pptx-slide-number-position",
      ),
    ).toHaveLength(0);
  });

  it("AC-14 修复将偏移的 sldNum 占位符对齐到多数位置与尺寸，重检无 finding、幂等且不改原文件", async () => {
    const sizeShifted: ShapeTransform = { x: majority.x, y: majority.y, cx: 1400000, cy: 700000 };
    const source = await buildDeck({
      slides: [
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: majority }) },
        { shapes: slideNumberShape({ id: 2, transform: shifted }) },
        { shapes: slideNumberShape({ id: 2, transform: sizeShifted }) },
        { shapes: slideNumberShape({ id: 2 }) },
      ],
    });
    const before = await lintOfficeFile(source, "numbers.pptx", ["pptx-slide-number-position"]);
    expect(issuesOf(before, "pptx-slide-number-position")).toHaveLength(1);

    const fixed = await fixOfficeFile(source, "numbers.pptx", ["pptx-slide-number-position"]);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-slide-number-position")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "numbers.pptx", ["pptx-slide-number-position"]);
    expect(issuesOf(after, "pptx-slide-number-position")).toHaveLength(0);

    const zip = await ZipArchive.read(fixed.bytes);
    for (const index of [1, 2, 3, 4]) {
      const states = slideNumberPlaceholders(await zip.text("ppt/slides/slide" + index + ".xml"));
      expect(states).toHaveLength(1);
      expect(states[0].hasTransform).toBe(true);
      expect(states[0].transform).toEqual(majority);
    }
    const untouched = slideNumberPlaceholders(await zip.text("ppt/slides/slide5.xml"));
    expect(untouched).toHaveLength(1);
    expect(untouched[0].hasTransform).toBe(false);

    const twice = await fixOfficeFile(fixed.bytes, "numbers.pptx", ["pptx-slide-number-position"]);
    expect(twice.changes.filter((change) => change.ruleId === "pptx-slide-number-position")).toHaveLength(0);

    const originalAgain = await lintOfficeFile(source, "numbers.pptx", ["pptx-slide-number-position"]);
    expect(issuesOf(originalAgain, "pptx-slide-number-position")).toHaveLength(1);
  });

  it("AC-14 并列时修复取第一页的位置与尺寸", async () => {
    const first: ShapeTransform = { x: 7000000, y: 5000000, cx: 900000, cy: 500000 };
    const second: ShapeTransform = { x: 2000000, y: 800000, cx: 900000, cy: 500000 };
    const source = await buildDeck({
      slides: [
        { shapes: slideNumberShape({ id: 2, transform: first }) },
        { shapes: slideNumberShape({ id: 2, transform: second }) },
      ],
    });
    const fixed = await fixOfficeFile(source, "tie.pptx", ["pptx-slide-number-position"]);
    const zip = await ZipArchive.read(fixed.bytes);
    for (const index of [1, 2]) {
      const states = slideNumberPlaceholders(await zip.text("ppt/slides/slide" + index + ".xml"));
      expect(states).toHaveLength(1);
      expect(states[0].transform).toEqual(first);
    }
    const after = await lintOfficeFile(fixed.bytes, "tie.pptx", ["pptx-slide-number-position"]);
    expect(issuesOf(after, "pptx-slide-number-position")).toHaveLength(0);
  });

  it("AC-14 既有 pptx-slide-number 检查行为不变", async () => {
    const numbered = await buildDeck({
      slides: [1, 2, 3].map(() => ({ shapes: slideNumberShape({ id: 2, transform: majority }) })),
    });
    expect(
      issuesOf(await lintOfficeFile(numbered, "numbers.pptx", ["pptx-slide-number"]), "pptx-slide-number"),
    ).toHaveLength(0);

    const plain = await buildDeck({
      slides: [1, 2, 3].map(() => ({
        shapes: textShape({ id: 2, name: "Title", text: "标题" }),
      })),
    });
    const plainIssues = issuesOf(await lintOfficeFile(plain, "plain.pptx", ["pptx-slide-number"]), "pptx-slide-number");
    expect(plainIssues).toHaveLength(1);
    expect(plainIssues[0].message).toContain("3 页");

    const fixedPlain = await fixOfficeFile(plain, "plain.pptx", ["pptx-slide-number-position"]);
    expect(
      issuesOf(await lintOfficeFile(fixedPlain.bytes, "plain.pptx", ["pptx-slide-number"]), "pptx-slide-number"),
    ).toHaveLength(1);
  });
});

function commentPartXml(count: number): string {
  let body = "";
  for (let index = 0; index < count; index += 1) {
    body +=
      '<p:cm authorId="0" dt="2026-01-01T00:00:00" idx="' +
      (index + 1) +
      '"><p:pos x="100" y="200"/><p:text>批注 ' +
      (index + 1) +
      "</p:text></p:cm>";
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:cmLst ' + NS_ATTRS + ">" + body + "</p:cmLst>";
}

const COMMENT_AUTHORS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:cmAuthorLst ' +
  NS_ATTRS +
  '><p:cmAuthor id="0" name="张三" initials="张" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>';

async function commentsDeck(): Promise<Uint8Array> {
  return buildDeck({
    slides: [
      {
        shapes: textShape({ id: 2, name: "正文", text: "第一页正文" }),
        rels: [{ id: "rId10", type: REL_TYPE.comments, target: "../comments/comment1.xml" }],
      },
      {
        shapes: textShape({ id: 2, name: "正文", text: "第二页正文" }),
        notes: "会议备注请保留",
        rels: [{ id: "rId10", type: REL_TYPE.comments, target: "../comments/comment2.xml" }],
      },
      {
        shapes: textShape({ id: 2, name: "正文", text: "第三页正文" }),
      },
    ],
    extraParts: {
      "ppt/comments/comment1.xml": commentPartXml(2),
      "ppt/comments/comment2.xml": commentPartXml(4),
      "ppt/commentAuthors.xml": COMMENT_AUTHORS_XML,
    },
    contentTypes: [
      { part: "/ppt/comments/comment1.xml", contentType: CONTENT_TYPE.comments },
      { part: "/ppt/comments/comment2.xml", contentType: CONTENT_TYPE.comments },
      { part: "/ppt/commentAuthors.xml", contentType: CONTENT_TYPE.commentAuthors },
    ],
    presentationRels: [{ id: "rId50", type: REL_TYPE.commentAuthors, target: "commentAuthors.xml" }],
  });
}

describe("office lint / pptx acceptance AC-15 comments", () => {
  it("AC-15 批注规则元数据符合契约", () => {
    const rule = RULE_BY_ID.get("pptx-comments");
    expect(rule).toBeDefined();
    expect(rule?.label).toBe("批注");
    expect(rule?.category).toBe("content");
    expect(rule?.format).toBe("pptx");
    expect(rule?.defaultOn).toBe(true);
    expect(rule?.fixable).toBe(true);
    expect(defaultRuleIds("pptx")).toContain("pptx-comments");
  });

  it("AC-15 按页报告被幻灯片关系引用的批注数量并提示外发前确认，不影响 pptx-notes", async () => {
    const source = await commentsDeck();
    const report = await lintOfficeFile(source, "comments.pptx", ["pptx-comments"]);
    const issues = issuesOf(report, "pptx-comments");
    expect(issues).toHaveLength(2);
    expect(issues.map((issue) => issue.location?.slide).sort((first, second) => (first ?? 0) - (second ?? 0))).toEqual([
      1, 2,
    ]);
    const expectedCounts = new Map<number, number>([
      [1, 2],
      [2, 4],
    ]);
    for (const issue of issues) {
      const slide = issue.location?.slide;
      expect(expectedCounts.has(slide ?? 0), "unexpected finding slide " + slide).toBe(true);
      expect(issue.severity).toBe("warning");
      expect(issue.message).toContain("批注");
      expect(issue.message).toContain("确认");
      expect(extractCommentCounts(issue.message)).toEqual([expectedCounts.get(slide ?? 0)]);
    }

    const withNotes = await lintOfficeFile(source, "comments.pptx", ["pptx-comments", "pptx-notes"]);
    expect(issuesOf(withNotes, "pptx-comments")).toHaveLength(2);
    expect(issuesOf(withNotes, "pptx-notes")).toHaveLength(1);
  });

  it("AC-15 修复删除批注部件、幻灯片批注关系、作者部件与相关关系/Override，保留备注并幂等", async () => {
    const source = await commentsDeck();
    const fixed = await fixOfficeFile(source, "comments.pptx", ["pptx-comments"]);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-comments")).toBe(true);

    const zip = await ZipArchive.read(fixed.bytes);
    expect(zip.has("ppt/comments/comment1.xml")).toBe(false);
    expect(zip.has("ppt/comments/comment2.xml")).toBe(false);
    expect(zip.has("ppt/commentAuthors.xml")).toBe(false);

    const slide1Types = slideRelationships(await zip.text("ppt/slides/_rels/slide1.xml.rels"));
    expect(slide1Types.some((type) => type.endsWith("/comments"))).toBe(false);
    expect(slide1Types.some((type) => type.endsWith("/slideLayout"))).toBe(true);
    const slide2Types = slideRelationships(await zip.text("ppt/slides/_rels/slide2.xml.rels"));
    expect(slide2Types.some((type) => type.endsWith("/comments"))).toBe(false);
    expect(slide2Types.some((type) => type.endsWith("/notesSlide"))).toBe(true);

    const presentationTypes = slideRelationships(await zip.text("ppt/_rels/presentation.xml.rels"));
    expect(presentationTypes.some((type) => type.endsWith("/commentAuthors"))).toBe(false);
    expect(presentationTypes.some((type) => type.endsWith("/slide"))).toBe(true);

    const partNames = contentTypesPartNames(await zip.text("[Content_Types].xml"));
    expect(partNames).not.toContain("/ppt/comments/comment1.xml");
    expect(partNames).not.toContain("/ppt/comments/comment2.xml");
    expect(partNames).not.toContain("/ppt/commentAuthors.xml");
    expect(partNames).toContain("/ppt/slides/slide1.xml");

    expect(zip.has("ppt/notesSlides/notesSlide2.xml")).toBe(true);
    expect(await zip.text("ppt/notesSlides/notesSlide2.xml")).toContain("会议备注请保留");
    expect(await zip.text("ppt/slides/slide1.xml")).toContain("第一页正文");
    expect(await zip.text("ppt/slides/slide2.xml")).toContain("第二页正文");

    for (const name of zip.names().filter((entry) => /\.(xml|rels)$/i.test(entry))) {
      const text = await zip.text(name);
      expect(() => parseXml(text), name).not.toThrow();
    }

    expect(await zip.text("ppt/slides/slide3.xml")).toContain("第三页正文");

    const reopened = await PptxDocument.open(fixed.bytes);
    expect(reopened.slides).toHaveLength(3);

    const after = await lintOfficeFile(fixed.bytes, "comments.pptx", ["pptx-comments"]);
    expect(issuesOf(after, "pptx-comments")).toHaveLength(0);
    const notesAfter = await lintOfficeFile(fixed.bytes, "comments.pptx", ["pptx-notes"]);
    expect(issuesOf(notesAfter, "pptx-notes")).toHaveLength(1);

    const twice = await fixOfficeFile(fixed.bytes, "comments.pptx", ["pptx-comments"]);
    expect(twice.changes.filter((change) => change.ruleId === "pptx-comments")).toHaveLength(0);

    const originalAgain = await lintOfficeFile(source, "comments.pptx", ["pptx-comments"]);
    expect(issuesOf(originalAgain, "pptx-comments")).toHaveLength(2);
  });

  it("AC-15 未选择 pptx-comments 时不修改批注", async () => {
    const source = await commentsDeck();
    const fixed = await fixOfficeFile(source, "comments.pptx", ["pptx-transitions"]);
    expect(fixed.changes.filter((change) => change.ruleId === "pptx-comments")).toHaveLength(0);
    const zip = await ZipArchive.read(fixed.bytes);
    expect(zip.has("ppt/comments/comment1.xml")).toBe(true);
    expect(zip.has("ppt/comments/comment2.xml")).toBe(true);
    const report = await lintOfficeFile(fixed.bytes, "comments.pptx", ["pptx-comments"]);
    expect(issuesOf(report, "pptx-comments")).toHaveLength(2);
  });

  it("AC-15 无批注或批注部件未被幻灯片引用时不触发", async () => {
    const clean = await buildDeck({
      slides: [{ shapes: textShape({ id: 2, name: "正文", text: "无批注内容" }) }],
    });
    const cleanReport = await lintOfficeFile(clean, "clean.pptx", ["pptx-comments"]);
    expect(issuesOf(cleanReport, "pptx-comments")).toHaveLength(0);

    const fixedClean = await fixOfficeFile(clean, "clean.pptx", ["pptx-comments"]);
    expect(fixedClean.changes.filter((change) => change.ruleId === "pptx-comments")).toHaveLength(0);

    const orphan = await buildDeck({
      slides: [{ shapes: textShape({ id: 2, name: "正文", text: "批注未引用" }) }],
      extraParts: { "ppt/comments/comment1.xml": commentPartXml(1) },
      contentTypes: [{ part: "/ppt/comments/comment1.xml", contentType: CONTENT_TYPE.comments }],
    });
    const orphanReport = await lintOfficeFile(orphan, "orphan.pptx", ["pptx-comments"]);
    expect(issuesOf(orphanReport, "pptx-comments")).toHaveLength(0);
  });
});

import { describe, expect, it } from "vitest";
import { DocxDocument } from "@/lib/office-lint/docx";
import { RULE_BY_ID } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { PptxDocument } from "@/lib/office-lint/pptx";
import type { RuleFinding } from "@/lib/office-lint/types";
import { DEFAULT_UNIFIED_FONTS, type UnifiedFonts } from "@/lib/office-lint/unified-fonts";
import {
  CHINESE_SAMPLE_TEXT,
  CJK_CUSTOM_FONT,
  ENGLISH_SAMPLE_TEXT,
  JAPANESE_SAMPLE_TEXT,
  LATIN_CUSTOM_FONT,
  excelThemeWithFonts,
  fontRun,
  packedFontDocx,
  packedFontDocxWith,
  pptxDeck,
  runsParagraph,
  styledParagraph,
  styledSlideShape,
  stylesDocument,
  themeFontScheme,
  typefacesOf,
  xlsxWithFonts,
  xlsxWithFontsAndDxfs,
  xlsxWithFontsAndParts,
  type ThemeFontSpec,
} from "./unified-fonts-fixtures";

const DEFAULT_LATIN = "Arial";
const DEFAULT_CJK = "阿里巴巴普惠体";
const CUSTOM_FONTS = { latin: LATIN_CUSTOM_FONT, cjk: CJK_CUSTOM_FONT };

interface FontRuleRunner {
  run(doc: unknown, context?: { fonts: UnifiedFonts }): Promise<RuleFinding[]> | RuleFinding[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expectTarget(message: string, font: string): void {
  expect(message).toMatch(new RegExp("应为[：:\\s]*" + escapeRegExp(font)));
}

async function runRule(ruleId: string, doc: unknown, fonts?: Partial<UnifiedFonts>): Promise<RuleFinding[]> {
  const rule = RULE_BY_ID.get(ruleId) as unknown as FontRuleRunner | undefined;
  if (!rule) throw new Error("缺少规则 " + ruleId);
  const context = fonts ? { fonts: { ...DEFAULT_UNIFIED_FONTS, ...fonts } } : undefined;
  return await rule.run(doc, context);
}

async function openDocx(paragraphs: string[]): Promise<DocxDocument> {
  return DocxDocument.open(await packedFontDocx(...paragraphs));
}

async function openXlsx(text: string, fontNames: string[]): Promise<XlsxDocument> {
  return XlsxDocument.open(await xlsxWithFonts(text, fontNames));
}

async function openPptx(shapes: string[], themeFonts?: ThemeFontSpec): Promise<PptxDocument> {
  return PptxDocument.open(await pptxDeck(shapes, themeFonts));
}

function messagesOf(findings: RuleFinding[]): string {
  return findings.map((finding) => finding.message).join("\n");
}

describe("AC-03 四个字体规则元数据与描述", () => {
  it("AC-03 四个规则的 id/label/category/format/fixable/defaultOn 不变，description 按西文/CJK 统一字体表述且不写死默认字体", () => {
    const expected = [
      { id: "docx-font-family", label: "字体规范", format: "docx" },
      { id: "xlsx-font-family", label: "字体规范", format: "xlsx" },
      { id: "pptx-font-family", label: "字体规范", format: "pptx" },
      { id: "pptx-theme-font", label: "主题字体", format: "pptx" },
    ] as const;
    for (const meta of expected) {
      const rule = RULE_BY_ID.get(meta.id);
      expect(rule, meta.id).toBeDefined();
      expect(rule).toMatchObject({
        id: meta.id,
        label: meta.label,
        category: "format",
        format: meta.format,
        fixable: true,
        defaultOn: true,
      });
      const description = rule?.description ?? "";
      expect(description, meta.id).toContain("统一字体");
      expect(description, meta.id).not.toMatch(/Arial|阿里巴巴普惠体|Alibaba\s*PuHuiTi|Meiryo/i);
      expect(description, meta.id).not.toMatch(/中文|日文/);
    }
    expect(themeFontScheme).toBeTypeOf("function");
    expect(typefacesOf).toBeTypeOf("function");
  });
});

describe("AC-03 docx-font-family 按槽位检测", () => {
  it("AC-03 docx-font-family 西文槽位 ascii/hAnsi 分别检查，纯拉丁 run 的显式槽位也纳入", async () => {
    const asciiBad = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Times New Roman" }))]),
      CUSTOM_FONTS,
    );
    expect(asciiBad).toHaveLength(1);
    expect(asciiBad[0]).toMatchObject({ severity: "warning", part: "word/document.xml" });
    expect(asciiBad[0].message).toContain("Times New Roman");
    expectTarget(asciiBad[0].message, LATIN_CUSTOM_FONT);

    const hAnsiBad = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT, { hAnsi: "Times New Roman" }))]),
      CUSTOM_FONTS,
    );
    expect(hAnsiBad.length).toBeGreaterThan(0);
    expect(messagesOf(hAnsiBad)).toContain("Times New Roman");
    expectTarget(messagesOf(hAnsiBad), LATIN_CUSTOM_FONT);

    expect(
      await runRule(
        "docx-font-family",
        await openDocx([
          runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT, { ascii: LATIN_CUSTOM_FONT, hAnsi: LATIN_CUSTOM_FONT })),
        ]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 docx-font-family CJK 槽位 eastAsia 检查，混合 run 两槽位分别判定，message 含两个目标", async () => {
    const mixed = await runRule(
      "docx-font-family",
      await openDocx([
        runsParagraph(
          fontRun(CHINESE_SAMPLE_TEXT, {
            ascii: "Times New Roman",
            hAnsi: "Times New Roman",
            eastAsia: "SimSun",
          }),
        ),
      ]),
      CUSTOM_FONTS,
    );
    expect(mixed).toHaveLength(1);
    expect(mixed[0]).toMatchObject({ severity: "warning", part: "word/document.xml" });
    expect(mixed[0].message).toContain("Times New Roman");
    expect(mixed[0].message).toContain("SimSun");
    expectTarget(mixed[0].message, LATIN_CUSTOM_FONT);
    expectTarget(mixed[0].message, CJK_CUSTOM_FONT);
    expect(mixed[0].message).not.toContain(DEFAULT_LATIN);
    expect(mixed[0].message).not.toContain(DEFAULT_CJK);

    const onlyCjk = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(CHINESE_SAMPLE_TEXT, { ascii: LATIN_CUSTOM_FONT, eastAsia: "SimSun" }))]),
      CUSTOM_FONTS,
    );
    expect(onlyCjk.length).toBeGreaterThan(0);
    expect(messagesOf(onlyCjk)).toContain("SimSun");
    expectTarget(messagesOf(onlyCjk), CJK_CUSTOM_FONT);
    expect(messagesOf(onlyCjk)).not.toContain("Times New Roman");

    const onlyLatin = await runRule(
      "docx-font-family",
      await openDocx([
        runsParagraph(fontRun(CHINESE_SAMPLE_TEXT, { ascii: "Times New Roman", eastAsia: CJK_CUSTOM_FONT })),
      ]),
      CUSTOM_FONTS,
    );
    expect(onlyLatin.length).toBeGreaterThan(0);
    expect(messagesOf(onlyLatin)).toContain("Times New Roman");
    expectTarget(messagesOf(onlyLatin), LATIN_CUSTOM_FONT);
  });

  it("AC-03 docx-font-family 缺失槽位不检查，含 CJK 文本不用 ascii/hAnsi 回退判定 CJK，无显式 rFonts 跳过", async () => {
    // ascii/hAnsi 是合法的西文目标、eastAsia 缺失：新契约不把它当作 CJK 字体回退判定。
    expect(
      await runRule(
        "docx-font-family",
        await openDocx([runsParagraph(fontRun(CHINESE_SAMPLE_TEXT, { ascii: "Arial", hAnsi: "Arial" }))]),
      ),
    ).toEqual([]);

    expect(
      await runRule(
        "docx-font-family",
        await openDocx([
          runsParagraph(
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: CJK_CUSTOM_FONT }),
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: LATIN_CUSTOM_FONT }),
            fontRun(CHINESE_SAMPLE_TEXT),
            fontRun(CHINESE_SAMPLE_TEXT, { cs: "SimSun" }),
          ),
        ]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 docx-font-family 跳过符号字体与 + 主题引用，cs 槽位不检查", async () => {
    expect(
      await runRule(
        "docx-font-family",
        await openDocx([
          runsParagraph(
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Wingdings" }),
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "+mn-lt" }),
            fontRun(ENGLISH_SAMPLE_TEXT, { hAnsi: "Wingdings" }),
            fontRun(ENGLISH_SAMPLE_TEXT, { hAnsi: "+mn-hAnsi" }),
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "Wingdings" }),
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "+mn-ea" }),
            fontRun(CHINESE_SAMPLE_TEXT, {
              ascii: LATIN_CUSTOM_FONT,
              hAnsi: LATIN_CUSTOM_FONT,
              eastAsia: CJK_CUSTOM_FONT,
              cs: "SimSun",
            }),
          ),
        ]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 docx-font-family 不解析样式继承、主题继承与页眉页脚字体", async () => {
    const bytes = await packedFontDocxWith({
      paragraphs: [
        styledParagraph("BadStyle", fontRun(CHINESE_SAMPLE_TEXT)),
        runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT)),
      ],
      headerParagraphs: [runsParagraph(fontRun("页眉文字", { ascii: "SimSun", hAnsi: "SimSun", eastAsia: "SimSun" }))],
      footerParagraphs: [runsParagraph(fontRun("页脚文字", { ascii: "SimSun", hAnsi: "SimSun", eastAsia: "SimSun" }))],
      stylesXml: stylesDocument("BadStyle", { ascii: "SimSun", hAnsi: "SimSun", eastAsia: "SimSun" }),
    });
    const doc = await DocxDocument.open(bytes);
    expect(await runRule("docx-font-family", doc, CUSTOM_FONTS)).toEqual([]);
  });

  it("AC-03 docx-font-family 默认配置保留普惠体与 Meiryo 别名，其余按 trim + 忽略大小写精确匹配", async () => {
    expect(
      await runRule(
        "docx-font-family",
        await openDocx([
          runsParagraph(
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "阿里巴巴普惠体" }),
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "Alibaba PuHuiTi" }),
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "alibaba puhuiti" }),
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Arial", hAnsi: "arial" }),
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: " Arial " }),
          ),
        ]),
      ),
    ).toEqual([]);

    const notAlias = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Arial Narrow" }))]),
    );
    expect(notAlias.length).toBeGreaterThan(0);
    expectTarget(messagesOf(notAlias), DEFAULT_LATIN);

    // 目标为 Meiryo / Meiryo UI 时匹配 Meiryo 族；其他 Meiryo 名称不匹配。
    for (const target of ["Meiryo", "Meiryo UI"]) {
      expect(
        await runRule(
          "docx-font-family",
          await openDocx([
            runsParagraph(
              fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "Meiryo" }),
              fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "Meiryo UI" }),
              fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "meiryo ui" }),
            ),
          ]),
          { cjk: target },
        ),
        target,
      ).toEqual([]);
    }
    const meiryoOther = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "Meiryo Pro" }))]),
      { cjk: "Meiryo" },
    );
    expect(meiryoOther.length).toBeGreaterThan(0);
    expectTarget(messagesOf(meiryoOther), "Meiryo");

    // 目标为 Alibaba PuHuiTi 时别名同样生效。
    expect(
      await runRule(
        "docx-font-family",
        await openDocx([runsParagraph(fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "阿里巴巴普惠体" }))]),
        { cjk: "Alibaba PuHuiTi" },
      ),
    ).toEqual([]);

    // 自定义目标按 trim 后忽略大小写精确匹配；默认别名不再视为合规。
    expect(
      await runRule(
        "docx-font-family",
        await openDocx([
          runsParagraph(
            fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: " 思源黑体 " }),
            fontRun(ENGLISH_SAMPLE_TEXT, { ascii: " calibri " }),
          ),
        ]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
    const customExact = await runRule(
      "docx-font-family",
      await openDocx([
        runsParagraph(
          fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "思源黑体 CN" }),
          fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "阿里巴巴普惠体" }),
        ),
      ]),
      CUSTOM_FONTS,
    );
    expect(customExact.length).toBeGreaterThan(0);
    expectTarget(messagesOf(customExact), CJK_CUSTOM_FONT);
    expect(messagesOf(customExact)).not.toMatch(new RegExp("应为[：:\\s]*" + escapeRegExp(DEFAULT_CJK)));
    expect(messagesOf(customExact)).toContain("思源黑体 CN");
    expect(messagesOf(customExact)).toContain(DEFAULT_CJK);
    const latinExact = await runRule(
      "docx-font-family",
      await openDocx([runsParagraph(fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Calibri Light" }))]),
      CUSTOM_FONTS,
    );
    expect(latinExact.length).toBeGreaterThan(0);
    expectTarget(messagesOf(latinExact), LATIN_CUSTOM_FONT);
  });
});

describe("AC-03 xlsx-font-family 单目标检测", () => {
  it("AC-03 xlsx-font-family 默认配置以 cjk 为唯一目标，不再区分中文/日文", async () => {
    const chineseReport = await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, ["SimSun"]));
    expect(chineseReport.length).toBeGreaterThan(0);
    expect(chineseReport[0].severity).toBe("warning");
    expect(messagesOf(chineseReport)).toContain("SimSun");
    expectTarget(messagesOf(chineseReport), DEFAULT_CJK);
    expect(messagesOf(chineseReport)).not.toMatch(/日文|Meiryo/);

    const japaneseReport = await runRule("xlsx-font-family", await openXlsx(JAPANESE_SAMPLE_TEXT, ["MS Gothic"]));
    expect(japaneseReport.length).toBeGreaterThan(0);
    expect(messagesOf(japaneseReport)).toContain("MS Gothic");
    expectTarget(messagesOf(japaneseReport), DEFAULT_CJK);
    expect(messagesOf(japaneseReport)).not.toMatch(/日文|Meiryo/);
  });

  it("AC-03 xlsx-font-family 自定义 cjk 目标：符合不报，符号跳过，默认别名不再合规", async () => {
    expect(
      await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, [CJK_CUSTOM_FONT]), {
        cjk: CJK_CUSTOM_FONT,
      }),
    ).toEqual([]);
    expect(
      await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, ["Wingdings"]), { cjk: CJK_CUSTOM_FONT }),
    ).toEqual([]);

    const bad = await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, ["SimSun"]), {
      cjk: CJK_CUSTOM_FONT,
    });
    expect(bad.length).toBeGreaterThan(0);
    expectTarget(messagesOf(bad), CJK_CUSTOM_FONT);
    expect(messagesOf(bad)).not.toContain(DEFAULT_CJK);

    const defaultAlias = await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, [DEFAULT_CJK]), {
      cjk: CJK_CUSTOM_FONT,
    });
    expect(defaultAlias.length).toBeGreaterThan(0);
    expectTarget(messagesOf(defaultAlias), CJK_CUSTOM_FONT);
    expect(messagesOf(defaultAlias)).not.toMatch(new RegExp("应为[：:\\s]*" + escapeRegExp(DEFAULT_CJK)));
    expect(messagesOf(defaultAlias)).toContain(DEFAULT_CJK);
  });

  it("AC-03 xlsx-font-family 默认配置保留普惠体与 Meiryo 别名", async () => {
    expect(
      await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, [DEFAULT_CJK, "Alibaba PuHuiTi"])),
    ).toEqual([]);
    expect(
      await runRule("xlsx-font-family", await openXlsx(JAPANESE_SAMPLE_TEXT, ["Meiryo", "Meiryo UI"]), {
        cjk: "Meiryo",
      }),
    ).toEqual([]);
    expect(
      await runRule("xlsx-font-family", await openXlsx(CHINESE_SAMPLE_TEXT, [" 思源黑体 "]), { cjk: CJK_CUSTOM_FONT }),
    ).toEqual([]);
  });

  it("AC-03 xlsx-font-family 检查范围覆盖 xl/styles.xml 的 dxfs 字体名：主 fonts 合规时仍报出不合规的 dxf 字体", async () => {
    expect(
      await runRule(
        "xlsx-font-family",
        await XlsxDocument.open(
          await xlsxWithFontsAndDxfs(CHINESE_SAMPLE_TEXT, [DEFAULT_CJK, "Wingdings"], ["Wingdings"]),
        ),
      ),
    ).toEqual([]);

    const dxfBad = await runRule(
      "xlsx-font-family",
      await XlsxDocument.open(await xlsxWithFontsAndDxfs(CHINESE_SAMPLE_TEXT, [DEFAULT_CJK], ["SimSun"])),
    );
    expect(dxfBad.length).toBeGreaterThan(0);
    expect(dxfBad[0].severity).toBe("warning");
    expect(messagesOf(dxfBad)).toContain("SimSun");
    expectTarget(messagesOf(dxfBad), DEFAULT_CJK);
  });

  it("AC-03 xlsx-font-family 只查 xl/styles.xml 字体名，不读主题字体方案", async () => {
    const bytes = await xlsxWithFontsAndParts(CHINESE_SAMPLE_TEXT, [DEFAULT_CJK], {
      "xl/theme/theme1.xml": excelThemeWithFonts("Calibri", "SimSun"),
    });
    expect(await runRule("xlsx-font-family", await XlsxDocument.open(bytes))).toEqual([]);
  });
});

describe("AC-03 pptx-font-family 按槽位检测", () => {
  it("AC-03 pptx-font-family 幻灯片 latin→西文目标、ea→CJK 目标，分别判定", async () => {
    const latinBad = await runRule(
      "pptx-font-family",
      await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: "Arial", ea: CJK_CUSTOM_FONT })]),
      CUSTOM_FONTS,
    );
    expect(latinBad.length).toBeGreaterThan(0);
    expect(latinBad[0].severity).toBe("warning");
    expect(messagesOf(latinBad)).toContain("Arial");
    expectTarget(messagesOf(latinBad), LATIN_CUSTOM_FONT);

    const eaBad = await runRule(
      "pptx-font-family",
      await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: LATIN_CUSTOM_FONT, ea: "SimSun" })]),
      CUSTOM_FONTS,
    );
    expect(eaBad.length).toBeGreaterThan(0);
    expect(messagesOf(eaBad)).toContain("SimSun");
    expectTarget(messagesOf(eaBad), CJK_CUSTOM_FONT);
    expect(messagesOf(eaBad)).not.toContain(DEFAULT_CJK);

    expect(
      await runRule(
        "pptx-font-family",
        await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: LATIN_CUSTOM_FONT, ea: CJK_CUSTOM_FONT })]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 pptx-font-family neutral 文档不再跳过，空值/+ 与符号字体仍跳过", async () => {
    const neutral = await runRule(
      "pptx-font-family",
      await openPptx([styledSlideShape(2, ENGLISH_SAMPLE_TEXT, { latin: "SimSun", ea: "SimSun" })]),
    );
    expect(neutral.length).toBeGreaterThan(0);
    expect(messagesOf(neutral)).toContain("SimSun");
    expectTarget(messagesOf(neutral), DEFAULT_LATIN);
    expectTarget(messagesOf(neutral), DEFAULT_CJK);

    expect(
      await runRule(
        "pptx-font-family",
        await openPptx([
          styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: "", ea: "" }),
          styledSlideShape(3, CHINESE_SAMPLE_TEXT, { latin: "+mn-lt", ea: "+mn-ea" }),
          styledSlideShape(4, CHINESE_SAMPLE_TEXT, { latin: "Wingdings", ea: "Wingdings" }),
          styledSlideShape(5, CHINESE_SAMPLE_TEXT),
        ]),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 pptx-font-family 默认配置保留别名匹配", async () => {
    expect(
      await runRule(
        "pptx-font-family",
        await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: "arial", ea: "Alibaba PuHuiTi" })]),
      ),
    ).toEqual([]);
  });
});

describe("AC-03 pptx-theme-font 按槽位检测", () => {
  const badTheme: ThemeFontSpec = {
    majorLatin: "Calibri",
    majorEa: "SimSun",
    minorLatin: "Calibri",
    minorEa: "SimSun",
  };

  it("AC-03 pptx-theme-font 主题 major/minor 的 latin→西文目标、ea→CJK 目标", async () => {
    const bad = await runRule(
      "pptx-theme-font",
      await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], badTheme),
      CUSTOM_FONTS,
    );
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0].severity).toBe("warning");
    expect(messagesOf(bad)).toContain("Calibri");
    expect(messagesOf(bad)).toContain("SimSun");
    expectTarget(messagesOf(bad), LATIN_CUSTOM_FONT);
    expectTarget(messagesOf(bad), CJK_CUSTOM_FONT);

    const compliant: ThemeFontSpec = {
      majorLatin: LATIN_CUSTOM_FONT,
      majorEa: CJK_CUSTOM_FONT,
      minorLatin: LATIN_CUSTOM_FONT,
      minorEa: CJK_CUSTOM_FONT,
    };
    expect(
      await runRule(
        "pptx-theme-font",
        await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], compliant),
        CUSTOM_FONTS,
      ),
    ).toEqual([]);
  });

  it("AC-03 pptx-theme-font neutral 不再跳过；空 typeface 不算合规并显示未设置，仅 + 引用与符号字体跳过", async () => {
    const neutral = await runRule(
      "pptx-theme-font",
      await openPptx([styledSlideShape(2, ENGLISH_SAMPLE_TEXT)], badTheme),
    );
    expect(neutral.length).toBeGreaterThan(0);
    expect(messagesOf(neutral)).toContain("Calibri");
    expectTarget(messagesOf(neutral), DEFAULT_LATIN);
    expectTarget(messagesOf(neutral), DEFAULT_CJK);

    const skippedTheme: ThemeFontSpec = {
      majorLatin: "+mn-lt",
      majorEa: "Wingdings",
      minorLatin: "",
      minorEa: "",
      majorCs: "SimSun",
      minorCs: "SimSun",
      majorScripts: [{ script: "Jpan", typeface: "MS Gothic" }],
      minorScripts: [{ script: "Hans", typeface: "SimSun" }],
    };
    const skippedFindings = await runRule(
      "pptx-theme-font",
      await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], skippedTheme),
      CUSTOM_FONTS,
    );
    expect(skippedFindings).toHaveLength(1);
    const skippedMessage = messagesOf(skippedFindings);
    expect(skippedMessage.match(/未设置/g)).toHaveLength(2);
    expectTarget(skippedMessage, LATIN_CUSTOM_FONT);
    expectTarget(skippedMessage, CJK_CUSTOM_FONT);
    expect(skippedMessage).not.toContain("+mn-lt");
    expect(skippedMessage).not.toContain("Wingdings");
    expect(skippedMessage).not.toContain("MS Gothic");
    expect(skippedMessage).not.toContain("SimSun");
  });

  it("AC-03 pptx-theme-font 默认配置保留别名匹配，按槽位分别合规", async () => {
    const compliant: ThemeFontSpec = {
      majorLatin: "Arial",
      majorEa: DEFAULT_CJK,
      minorLatin: "arial",
      minorEa: "Alibaba PuHuiTi",
    };
    expect(
      await runRule("pptx-theme-font", await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], compliant)),
    ).toEqual([]);

    const meiryoTheme: ThemeFontSpec = {
      majorLatin: "Arial",
      majorEa: "Meiryo UI",
      minorLatin: "Arial",
      minorEa: "Meiryo",
    };
    expect(
      await runRule("pptx-theme-font", await openPptx([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], meiryoTheme), {
        cjk: "Meiryo",
      }),
    ).toEqual([]);
  });
});

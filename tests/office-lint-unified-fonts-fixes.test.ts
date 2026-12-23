import { describe, expect, it } from "vitest";
import { DocxDocument } from "@/lib/office-lint/docx";
import { fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { XlsxDocument } from "@/lib/office-lint/excel";
import { PptxDocument } from "@/lib/office-lint/pptx";
import { DEFAULT_UNIFIED_FONTS } from "@/lib/office-lint/unified-fonts";
import { elements } from "@/lib/office-lint/xml";
import { ZipArchive } from "@/lib/office-lint/zip";
import {
  CHINESE_SAMPLE_TEXT,
  CJK_CUSTOM_FONT,
  ENGLISH_SAMPLE_TEXT,
  LATIN_CUSTOM_FONT,
  fontRun,
  packedFontDocx,
  pptxDeck,
  runsParagraph,
  styledSlideShape,
  typefacesOf,
  xlsxWithFonts,
  xlsxWithFontsAndDxfs,
  type ThemeFontSpec,
} from "./unified-fonts-fixtures";

const DEFAULT_LATIN = "Arial";
const DEFAULT_CJK = "阿里巴巴普惠体";
const CUSTOM_FONTS = { latin: LATIN_CUSTOM_FONT, cjk: CJK_CUSTOM_FONT };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expectTarget(message: string, font: string): void {
  expect(message).toMatch(new RegExp("应为[：:\\s]*" + escapeRegExp(font)));
}

function changesText(changes: Array<{ message: string }>): string {
  return changes.map((change) => change.message).join("\n");
}

async function partTexts(bytes: Uint8Array): Promise<Map<string, string>> {
  const zip = await ZipArchive.read(bytes);
  const texts = new Map<string, string>();
  for (const name of zip.names()) texts.set(name, await zip.text(name));
  return texts;
}

describe("AC-04 docx-font-family 按槽位自动修复", () => {
  it("AC-04 docx 自定义 latin/cjk：只改存在的不合规槽位，不新增缺失槽位，跳过项不变，重检清零、二次幂等、原文件不变", async () => {
    const source = await packedFontDocx(
      runsParagraph(
        fontRun(CHINESE_SAMPLE_TEXT, { ascii: "SimSun", hAnsi: "SimSun", eastAsia: "SimSun" }),
        fontRun(CHINESE_SAMPLE_TEXT, {
          ascii: LATIN_CUSTOM_FONT,
          hAnsi: LATIN_CUSTOM_FONT,
          eastAsia: "SimSun",
        }),
        fontRun(CHINESE_SAMPLE_TEXT, { eastAsia: "SimSun" }),
        fontRun(CHINESE_SAMPLE_TEXT, { ascii: "Wingdings", hAnsi: "Wingdings", eastAsia: "Wingdings" }),
        fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "+mn-lt", hAnsi: "+mn-hAnsi", eastAsia: "+mn-ea" }),
        fontRun(CHINESE_SAMPLE_TEXT),
        fontRun(CHINESE_SAMPLE_TEXT, {
          ascii: LATIN_CUSTOM_FONT,
          hAnsi: LATIN_CUSTOM_FONT,
          eastAsia: CJK_CUSTOM_FONT,
          cs: "SimSun",
        }),
        fontRun(ENGLISH_SAMPLE_TEXT, { ascii: "Times New Roman" }),
      ),
    );
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.docx", ["docx-font-family"], options);
    expect(before.issues).toHaveLength(1);
    expect(before.issues[0].message).toContain("SimSun");
    expectTarget(before.issues[0].message, LATIN_CUSTOM_FONT);
    expectTarget(before.issues[0].message, CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFile(source, "fonts.docx", ["docx-font-family"], options);
    expect(fixed.changes).toHaveLength(1);
    expect(fixed.changes[0].ruleId).toBe("docx-font-family");
    expect(fixed.changes[0].message).toContain(LATIN_CUSTOM_FONT);
    expect(fixed.changes[0].message).toContain(CJK_CUSTOM_FONT);
    expect(fixed.changes[0].message).not.toContain(DEFAULT_LATIN);
    expect(fixed.changes[0].message).not.toContain(DEFAULT_CJK);

    const fixedDoc = await DocxDocument.open(fixed.bytes);
    const runs = (await fixedDoc.paragraphs()).flatMap((paragraph) => paragraph.runs);
    expect(runs).toHaveLength(8);
    expect(runs[0].fonts).toEqual({
      ascii: LATIN_CUSTOM_FONT,
      hAnsi: LATIN_CUSTOM_FONT,
      eastAsia: CJK_CUSTOM_FONT,
    });
    expect(runs[1].fonts).toEqual({
      ascii: LATIN_CUSTOM_FONT,
      hAnsi: LATIN_CUSTOM_FONT,
      eastAsia: CJK_CUSTOM_FONT,
    });
    // 缺失的 ascii/hAnsi 槽位不被新增。
    expect(runs[2].fonts).toEqual({ ascii: null, hAnsi: null, eastAsia: CJK_CUSTOM_FONT });
    expect(runs[3].fonts).toEqual({ ascii: "Wingdings", hAnsi: "Wingdings", eastAsia: "Wingdings" });
    expect(runs[4].fonts).toEqual({ ascii: "+mn-lt", hAnsi: "+mn-hAnsi", eastAsia: "+mn-ea" });
    expect(runs[5].fonts).toEqual({ ascii: null, hAnsi: null, eastAsia: null });
    expect(runs[6].fonts).toEqual({
      ascii: LATIN_CUSTOM_FONT,
      hAnsi: LATIN_CUSTOM_FONT,
      eastAsia: CJK_CUSTOM_FONT,
    });
    expect(runs[7].fonts).toEqual({ ascii: LATIN_CUSTOM_FONT, hAnsi: null, eastAsia: null });

    const fixedParts = await partTexts(fixed.bytes);
    expect(fixedParts.get("word/document.xml")).toContain('w:cs="SimSun"');

    const after = await lintOfficeFile(fixed.bytes, "fonts.docx", ["docx-font-family"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.docx", ["docx-font-family"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });
});

describe("AC-04 xlsx-font-family 自动修复", () => {
  it("AC-04 xlsx 修复覆盖 dxfs 的 <font><name>：主 fonts 均合规时仍按 cjk 目标改写 dxf 字体名，重检清零、二次幂等、原文件不变", async () => {
    const source = await xlsxWithFontsAndDxfs(
      CHINESE_SAMPLE_TEXT,
      [CJK_CUSTOM_FONT, "Wingdings"],
      ["SimSun", "Wingdings"],
    );
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(before.issues).toHaveLength(1);
    expect(before.issues[0].message).toContain("SimSun");
    expectTarget(before.issues[0].message, CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(fixed.changes.length).toBeGreaterThan(0);
    expect(fixed.changes[0].ruleId).toBe("xlsx-font-family");
    expect(changesText(fixed.changes)).toContain(CJK_CUSTOM_FONT);

    const fixedDoc = await XlsxDocument.open(fixed.bytes);
    expect((await fixedDoc.styles()).fonts.map((font) => font.name)).toEqual([CJK_CUSTOM_FONT, "Wingdings"]);
    const fixedStyles = await fixedDoc.package.xml("xl/styles.xml");
    const dxfFontNames = elements(fixedStyles, "dxf").map((dxf) =>
      elements(dxf, "name")
        .map((name) => name.getAttribute("val") ?? "")
        .join("|"),
    );
    expect(dxfFontNames).toEqual([CJK_CUSTOM_FONT, "Wingdings"]);

    const beforeParts = await partTexts(source);
    const afterParts = await partTexts(fixed.bytes);
    for (const [name, text] of beforeParts) {
      if (name === "xl/styles.xml") continue;
      expect(afterParts.get(name), name).toBe(text);
    }

    const after = await lintOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });

  it("AC-04 xlsx 自定义 cjk：只改 xl/styles.xml 的非符号字体名，重检清零、二次幂等、原文件不变", async () => {
    const source = await xlsxWithFonts(CHINESE_SAMPLE_TEXT, ["SimSun", "Wingdings"]);
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(before.issues).toHaveLength(1);
    expect(before.issues[0].message).toContain("SimSun");
    expectTarget(before.issues[0].message, CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFile(source, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(fixed.changes.length).toBeGreaterThan(0);
    expect(fixed.changes[0].ruleId).toBe("xlsx-font-family");
    expect(changesText(fixed.changes)).toContain(CJK_CUSTOM_FONT);
    expect(changesText(fixed.changes)).not.toContain(DEFAULT_CJK);

    const fixedDoc = await XlsxDocument.open(fixed.bytes);
    const styles = await fixedDoc.styles();
    expect(styles.fonts.map((font) => font.name)).toEqual([CJK_CUSTOM_FONT, "Wingdings"]);

    // Excel 修复只改 styles.xml，其余部件保持原样。
    const beforeParts = await partTexts(source);
    const afterParts = await partTexts(fixed.bytes);
    expect(Array.from(afterParts.keys()).sort()).toEqual(Array.from(beforeParts.keys()).sort());
    for (const [name, text] of beforeParts) {
      if (name === "xl/styles.xml") continue;
      expect(afterParts.get(name), name).toBe(text);
    }
    expect(afterParts.get("xl/styles.xml")).not.toBe(beforeParts.get("xl/styles.xml"));

    const after = await lintOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.xlsx", ["xlsx-font-family"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });
});

describe("AC-04 pptx-font-family 自动修复", () => {
  it("AC-04 pptx 幻灯片自定义 latin/cjk：latin→西文目标、ea→CJK 目标，跳过项不变，重检清零、二次幂等、原文件不变", async () => {
    const source = await pptxDeck([
      styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: "Times New Roman", ea: "SimSun" }),
      styledSlideShape(3, CHINESE_SAMPLE_TEXT, { latin: LATIN_CUSTOM_FONT, ea: CJK_CUSTOM_FONT }),
      styledSlideShape(4, CHINESE_SAMPLE_TEXT, { latin: "+mn-lt", ea: "+mn-ea" }),
      styledSlideShape(5, CHINESE_SAMPLE_TEXT, { latin: "Wingdings", ea: "Wingdings" }),
      styledSlideShape(6, CHINESE_SAMPLE_TEXT, { latin: "", ea: "" }),
      styledSlideShape(7, ENGLISH_SAMPLE_TEXT, { latin: "MS Gothic" }),
    ]);
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.pptx", ["pptx-font-family"], options);
    expect(before.issues.length).toBeGreaterThan(0);
    expectTarget(before.issues.map((issue) => issue.message).join("\n"), LATIN_CUSTOM_FONT);
    expectTarget(before.issues.map((issue) => issue.message).join("\n"), CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFile(source, "fonts.pptx", ["pptx-font-family"], options);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-font-family")).toBe(true);
    expect(changesText(fixed.changes)).toContain(LATIN_CUSTOM_FONT);
    expect(changesText(fixed.changes)).toContain(CJK_CUSTOM_FONT);
    expect(changesText(fixed.changes)).not.toContain(DEFAULT_LATIN);
    expect(changesText(fixed.changes)).not.toContain(DEFAULT_CJK);

    const fixedDoc = await PptxDocument.open(fixed.bytes);
    const typefaces = typefacesOf(await fixedDoc.slideXml(fixedDoc.slides[0]));
    expect(typefaces.latin).toEqual([
      LATIN_CUSTOM_FONT,
      LATIN_CUSTOM_FONT,
      "+mn-lt",
      "Wingdings",
      "",
      LATIN_CUSTOM_FONT,
    ]);
    expect(typefaces.ea).toEqual([CJK_CUSTOM_FONT, CJK_CUSTOM_FONT, "+mn-ea", "Wingdings", ""]);

    const after = await lintOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-font-family"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-font-family"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });
});

describe("AC-04 pptx-theme-font 自动修复", () => {
  it("AC-04 pptx 主题自定义 latin/cjk：只改 major/minor 的 latin/ea，cs 与 script、+、符号不变，重检清零、二次幂等、原文件不变", async () => {
    const themeFonts: ThemeFontSpec = {
      majorLatin: "Arial",
      majorEa: "SimSun",
      minorLatin: LATIN_CUSTOM_FONT,
      minorEa: "Wingdings",
      majorCs: "SimSun",
      minorCs: "Wingdings",
      majorScripts: [{ script: "Jpan", typeface: "MS Gothic" }],
      minorScripts: [{ script: "Hans", typeface: "SimSun" }],
    };
    const source = await pptxDeck([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], themeFonts);
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.pptx", ["pptx-theme-font"], options);
    expect(before.issues.length).toBeGreaterThan(0);
    expect(before.issues[0].severity).toBe("warning");
    expectTarget(before.issues.map((issue) => issue.message).join("\n"), LATIN_CUSTOM_FONT);
    expectTarget(before.issues.map((issue) => issue.message).join("\n"), CJK_CUSTOM_FONT);

    const fixed = await fixOfficeFile(source, "fonts.pptx", ["pptx-theme-font"], options);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-theme-font")).toBe(true);
    expect(changesText(fixed.changes)).toContain(LATIN_CUSTOM_FONT);
    expect(changesText(fixed.changes)).toContain(CJK_CUSTOM_FONT);

    const fixedDoc = await PptxDocument.open(fixed.bytes);
    const typefaces = typefacesOf(await fixedDoc.package.xml("ppt/theme/theme1.xml"));
    expect(typefaces.latin).toEqual([LATIN_CUSTOM_FONT, LATIN_CUSTOM_FONT]);
    expect(typefaces.ea).toEqual([CJK_CUSTOM_FONT, "Wingdings"]);
    expect(typefaces.cs).toEqual(["SimSun", "Wingdings"]);
    expect(typefaces.scripts).toEqual(["MS Gothic", "SimSun"]);

    const after = await lintOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-theme-font"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-theme-font"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });

  it("AC-04 pptx 主题空 typeface：空 latin 写入西文目标、空 ea 写入 CJK 目标，+ 与符号不改，重检清零、二次幂等、原文件不变", async () => {
    const themeFonts: ThemeFontSpec = {
      majorLatin: "",
      majorEa: "",
      minorLatin: "+mn-lt",
      minorEa: "Wingdings",
      majorCs: "SimSun",
      minorCs: "SimSun",
      majorScripts: [{ script: "Jpan", typeface: "MS Gothic" }],
      minorScripts: [{ script: "Hans", typeface: "SimSun" }],
    };
    const source = await pptxDeck([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], themeFonts);
    const originalSnapshot = Array.from(source);
    const options = { fonts: CUSTOM_FONTS };

    const before = await lintOfficeFile(source, "fonts.pptx", ["pptx-theme-font"], options);
    expect(before.issues).toHaveLength(1);
    const beforeMessage = before.issues[0].message;
    expect(beforeMessage.match(/未设置/g)).toHaveLength(2);
    expectTarget(beforeMessage, LATIN_CUSTOM_FONT);
    expectTarget(beforeMessage, CJK_CUSTOM_FONT);
    expect(beforeMessage).not.toContain("+mn-lt");
    expect(beforeMessage).not.toContain("Wingdings");

    const fixed = await fixOfficeFile(source, "fonts.pptx", ["pptx-theme-font"], options);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-theme-font")).toBe(true);
    expect(changesText(fixed.changes)).toContain(LATIN_CUSTOM_FONT);
    expect(changesText(fixed.changes)).toContain(CJK_CUSTOM_FONT);

    const fixedDoc = await PptxDocument.open(fixed.bytes);
    const typefaces = typefacesOf(await fixedDoc.package.xml("ppt/theme/theme1.xml"));
    expect(typefaces.latin).toEqual([LATIN_CUSTOM_FONT, "+mn-lt"]);
    expect(typefaces.ea).toEqual([CJK_CUSTOM_FONT, "Wingdings"]);
    expect(typefaces.cs).toEqual(["SimSun", "SimSun"]);
    expect(typefaces.scripts).toEqual(["MS Gothic", "SimSun"]);

    const after = await lintOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-theme-font"], options);
    expect(after.issues).toEqual([]);
    const again = await fixOfficeFile(fixed.bytes, "fonts.pptx", ["pptx-theme-font"], options);
    expect(again.changes).toEqual([]);
    expect(Array.from(source)).toEqual(originalSnapshot);
  });
});

describe("AC-04 默认配置回归", () => {
  it("AC-04 不传配置与显式默认配置的修复结果一致，按默认 Arial/阿里巴巴普惠体 修复四个规则", async () => {
    const docxSource = await packedFontDocx(
      runsParagraph(
        fontRun(CHINESE_SAMPLE_TEXT, {
          ascii: "Times New Roman",
          hAnsi: "Times New Roman",
          eastAsia: "SimSun",
        }),
      ),
    );
    const docxDefault = await fixOfficeFile(docxSource, "fonts.docx", ["docx-font-family"]);
    const docxExplicit = await fixOfficeFile(docxSource, "fonts.docx", ["docx-font-family"], {
      fonts: DEFAULT_UNIFIED_FONTS,
    });
    expect(docxDefault.changes).toHaveLength(1);
    expect(docxDefault.changes[0].message).toContain(DEFAULT_LATIN);
    expect(docxDefault.changes[0].message).toContain(DEFAULT_CJK);
    expect(docxExplicit.changes).toEqual(docxDefault.changes);
    const docxFixedDoc = await DocxDocument.open(docxDefault.bytes);
    const docxRuns = (await docxFixedDoc.paragraphs()).flatMap((paragraph) => paragraph.runs);
    expect(docxRuns[0].fonts).toEqual({
      ascii: DEFAULT_LATIN,
      hAnsi: DEFAULT_LATIN,
      eastAsia: DEFAULT_CJK,
    });

    const xlsxSource = await xlsxWithFonts(CHINESE_SAMPLE_TEXT, ["SimSun"]);
    const xlsxDefault = await fixOfficeFile(xlsxSource, "fonts.xlsx", ["xlsx-font-family"]);
    const xlsxExplicit = await fixOfficeFile(xlsxSource, "fonts.xlsx", ["xlsx-font-family"], {
      fonts: DEFAULT_UNIFIED_FONTS,
    });
    expect(xlsxDefault.changes).toHaveLength(1);
    expect(xlsxDefault.changes[0].message).toContain(DEFAULT_CJK);
    expect(xlsxExplicit.changes).toEqual(xlsxDefault.changes);
    const xlsxFixedDoc = await XlsxDocument.open(xlsxDefault.bytes);
    expect((await xlsxFixedDoc.styles()).fonts.map((font) => font.name)).toEqual([DEFAULT_CJK]);

    const pptxSource = await pptxDeck([styledSlideShape(2, CHINESE_SAMPLE_TEXT, { latin: "SimSun", ea: "SimSun" })]);
    const pptxDefault = await fixOfficeFile(pptxSource, "fonts.pptx", ["pptx-font-family"]);
    const pptxExplicit = await fixOfficeFile(pptxSource, "fonts.pptx", ["pptx-font-family"], {
      fonts: DEFAULT_UNIFIED_FONTS,
    });
    expect(pptxDefault.changes).toHaveLength(1);
    expect(pptxDefault.changes[0].message).toContain(DEFAULT_LATIN);
    expect(pptxDefault.changes[0].message).toContain(DEFAULT_CJK);
    expect(pptxExplicit.changes).toEqual(pptxDefault.changes);
    const pptxFixedDoc = await PptxDocument.open(pptxDefault.bytes);
    const slideTypefaces = typefacesOf(await pptxFixedDoc.slideXml(pptxFixedDoc.slides[0]));
    expect(slideTypefaces.latin).toEqual([DEFAULT_LATIN]);
    expect(slideTypefaces.ea).toEqual([DEFAULT_CJK]);

    const themeSource = await pptxDeck([styledSlideShape(2, CHINESE_SAMPLE_TEXT)], {
      majorLatin: "Calibri",
      majorEa: "SimSun",
      minorLatin: "Calibri",
      minorEa: "SimSun",
    });
    const themeDefault = await fixOfficeFile(themeSource, "fonts.pptx", ["pptx-theme-font"]);
    const themeExplicit = await fixOfficeFile(themeSource, "fonts.pptx", ["pptx-theme-font"], {
      fonts: DEFAULT_UNIFIED_FONTS,
    });
    expect(themeDefault.changes.length).toBeGreaterThan(0);
    expect(changesText(themeDefault.changes)).toContain(DEFAULT_LATIN);
    expect(changesText(themeDefault.changes)).toContain(DEFAULT_CJK);
    expect(themeExplicit.changes).toEqual(themeDefault.changes);
    const themeFixedDoc = await PptxDocument.open(themeDefault.bytes);
    const themeTypefaces = typefacesOf(await themeFixedDoc.package.xml("ppt/theme/theme1.xml"));
    expect(themeTypefaces.latin).toEqual([DEFAULT_LATIN, DEFAULT_LATIN]);
    expect(themeTypefaces.ea).toEqual([DEFAULT_CJK, DEFAULT_CJK]);
  });
});

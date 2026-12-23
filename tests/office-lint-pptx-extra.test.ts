import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { PptxDocument } from "@/lib/office-lint/pptx";
import { elements, firstChild, firstElement } from "@/lib/office-lint/xml";
import { writeZip } from "@/lib/office-lint/zip";

const FIXTURES = path.resolve("tests/data/office-lint");
const THEME_FONT = "阿里巴巴普惠体";
const NEW_RULE_IDS = [
  "pptx-empty-placeholder",
  "pptx-title-missing",
  "pptx-slide-number",
  "pptx-picture-weight",
  "pptx-theme-font",
  "pptx-alt-text",
  "pptx-long-text",
] as const;

async function pack(parts: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(
    Object.entries(parts).map(([name, value]) => ({
      name,
      data: typeof value === "string" ? encoder.encode(value) : value,
    })),
  );
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const RELATIONSHIPS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';

const THEME_FONT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="宋体"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;

function deckParts(
  slides: string[],
  extra: Record<string, string | Uint8Array> = {},
): Record<string, string | Uint8Array> {
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`,
    "ppt/presentation.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation ${NS}>
  <p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`).join("")}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships ${RELATIONSHIPS}>${slides
      .map(
        (_, index) =>
          `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`,
      )
      .join("")}</Relationships>`,
    "ppt/theme/theme1.xml": THEME_FONT_XML,
    ...extra,
  };
  slides.forEach((xml, index) => {
    parts[`ppt/slides/slide${index + 1}.xml`] = xml;
  });
  return parts;
}

function textShape(id: number, name: string, placeholderXml: string, text: string): string {
  const paragraph = text ? `<a:p><a:r><a:rPr lang="zh-CN"/><a:t>${text}</a:t></a:r></a:p>` : "<a:p/>";
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${placeholderXml}</p:nvPr></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</p:txBody></p:sp>`
  );
}

function pictureShape(id: number, name: string, description: string | null): string {
  const attributes = description === null ? "" : ` descr="${description}"`;
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"${attributes}/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="rId${id}"/></p:blipFill><p:spPr/></p:pic>`
  );
}

function slideXml(shapes: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}><p:cSld><p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
    shapes +
    "</p:spTree></p:cSld></p:sld>"
  );
}

const LONG_SLIDE_TEXT = "长".repeat(210);
const LONG_NOTES_TEXT = "备".repeat(500);

function extraDeckParts(): Record<string, string | Uint8Array> {
  const slide1 = slideXml(
    [
      textShape(2, "Title 1", '<p:ph type="title"/>', "一季度经营分析"),
      textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', ""),
      textShape(4, "TextBox 1", "", LONG_SLIDE_TEXT),
      pictureShape(5, "Picture 1", null),
    ].join(""),
  );
  const slide2 = slideXml(
    [
      textShape(2, "Content Placeholder 2", '<p:ph idx="1"/>', "正文内容"),
      pictureShape(3, "Picture 2", "数据图表示例"),
    ].join(""),
  );
  const slide3 = slideXml(
    [
      textShape(2, "Title 1", '<p:ph type="title"/>', "总结"),
      textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', "要点"),
    ].join(""),
  );
  const notes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes ${NS}><p:cSld><p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
    textShape(2, "Notes", '<p:ph type="body" idx="1"/>', LONG_NOTES_TEXT) +
    "</p:spTree></p:cSld></p:notes>";
  return deckParts([slide1, slide2, slide3], {
    "ppt/slides/_rels/slide2.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships ${RELATIONSHIPS}>
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`,
    "ppt/notesSlides/notesSlide1.xml": notes,
  });
}

function issuesOf(report: Awaited<ReturnType<typeof lintOfficeFile>>, ruleId: string) {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

describe("office lint / pptx extra rules", () => {
  it("detects empty placeholders, missing titles, page numbers, theme fonts, alt text and long text", async () => {
    expect(defaultRuleIds("pptx")).toEqual(expect.arrayContaining([...NEW_RULE_IDS]));

    const report = await lintOfficeFile(await pack(extraDeckParts()), "extra.pptx", defaultRuleIds("pptx"));
    const ids = new Set(report.issues.map((issue) => issue.ruleId));
    for (const id of NEW_RULE_IDS) {
      if (id === "pptx-picture-weight") continue;
      expect(ids.has(id)).toBe(true);
    }

    const emptyPlaceholders = issuesOf(report, "pptx-empty-placeholder");
    expect(emptyPlaceholders).toHaveLength(1);
    expect(emptyPlaceholders[0].severity).toBe("warning");
    expect(emptyPlaceholders[0].location?.slide).toBe(1);
    expect(emptyPlaceholders[0].location?.shape).toBe("Content Placeholder 2");

    const missingTitles = issuesOf(report, "pptx-title-missing");
    expect(missingTitles.map((issue) => issue.location?.slide)).toEqual([2]);

    const pageNumbers = issuesOf(report, "pptx-slide-number");
    expect(pageNumbers).toHaveLength(1);
    expect(pageNumbers[0].severity).toBe("warning");
    expect(pageNumbers[0].message).toContain("3 页");

    const themeFonts = issuesOf(report, "pptx-theme-font");
    expect(themeFonts).toHaveLength(1);
    expect(themeFonts[0].severity).toBe("warning");
    expect(themeFonts[0].message).toContain("Calibri");
    expect(themeFonts[0].message).toContain("Arial");
    expect(themeFonts[0].message).toContain("阿里巴巴普惠体");

    const altText = issuesOf(report, "pptx-alt-text");
    expect(altText).toHaveLength(1);
    expect(altText[0].severity).toBe("warning");
    expect(altText[0].location?.slide).toBe(1);

    const longText = issuesOf(report, "pptx-long-text");
    expect(longText).toHaveLength(1);
    expect(longText[0].severity).toBe("info");
    expect(longText[0].location?.slide).toBe(1);
    expect(longText[0].message).toContain("210 字");

    expect(issuesOf(report, "pptx-picture-weight")).toHaveLength(0);
  });

  it("fixes empty placeholders and theme fonts, keeps the slide tree valid and is idempotent", async () => {
    const source = await pack(extraDeckParts());
    const fixed = await fixOfficeFile(source, "extra.pptx", defaultRuleIds("pptx"));
    const changed = new Set(fixed.changes.map((change) => change.ruleId));
    expect(changed.has("pptx-empty-placeholder")).toBe(true);
    expect(changed.has("pptx-theme-font")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "extra.pptx", defaultRuleIds("pptx"));
    const afterIds = new Set(after.issues.map((issue) => issue.ruleId));
    expect(afterIds.has("pptx-empty-placeholder")).toBe(false);
    expect(afterIds.has("pptx-theme-font")).toBe(false);
    expect(afterIds.has("pptx-title-missing")).toBe(true);
    expect(afterIds.has("pptx-slide-number")).toBe(true);
    expect(afterIds.has("pptx-alt-text")).toBe(true);
    expect(afterIds.has("pptx-long-text")).toBe(true);

    const twice = await fixOfficeFile(fixed.bytes, "extra.pptx", defaultRuleIds("pptx"));
    expect(
      twice.changes.filter(
        (change) => change.ruleId === "pptx-empty-placeholder" || change.ruleId === "pptx-theme-font",
      ),
    ).toEqual([]);

    const reopened = await PptxDocument.open(fixed.bytes);
    expect(reopened.slides).toHaveLength(3);
    const firstSlide = await reopened.slideXml(reopened.slides[0]);
    const tree = firstElement(firstSlide, "spTree");
    expect(tree).not.toBeNull();
    const directChildren = Array.from(tree!.children).map((child) => child.localName);
    expect(directChildren).toContain("nvGrpSpPr");
    expect(directChildren).toContain("grpSpPr");

    for (const slide of reopened.slides) {
      const xml = await reopened.slideXml(slide);
      for (const shape of elements(xml, "sp")) {
        const placeholder = firstElement(shape, "ph");
        if (!placeholder) continue;
        const type = placeholder.getAttribute("type") ?? "";
        if (["sldNum", "dt", "ftr", "hdr"].includes(type)) continue;
        expect((firstChild(shape, "txBody")?.textContent ?? "").trim()).not.toBe("");
      }
    }

    const themeXml = await reopened.package.xml("ppt/theme/theme1.xml");
    const scheme = firstElement(themeXml, "fontScheme");
    expect(scheme).not.toBeNull();
    const major = firstElement(scheme!, "majorFont");
    const minor = firstElement(scheme!, "minorFont");
    expect(firstChild(major!, "latin")?.getAttribute("typeface")).toBe("Arial");
    expect(firstChild(major!, "ea")?.getAttribute("typeface")).toBe(THEME_FONT);
    expect(firstChild(minor!, "latin")?.getAttribute("typeface")).toBe("Arial");
    expect(firstChild(minor!, "ea")?.getAttribute("typeface")).toBe(THEME_FONT);
  });

  it("flags oversized pictures from zip metadata without decoding images", async () => {
    const emptySlide = slideXml("");
    const media: Record<string, Uint8Array> = {
      "ppt/media/image1.png": new Uint8Array(Math.round(2.5 * 1024 * 1024)),
      "ppt/media/image2.png": new Uint8Array(Math.round(1.5 * 1024 * 1024)),
      "ppt/media/image3.png": new Uint8Array(Math.round(1.5 * 1024 * 1024)),
      "ppt/media/image4.png": new Uint8Array(Math.round(1.5 * 1024 * 1024)),
      "ppt/media/image5.png": new Uint8Array(Math.round(1.5 * 1024 * 1024)),
    };
    const report = await lintOfficeFile(
      await pack(deckParts([emptySlide], media)),
      "media.pptx",
      defaultRuleIds("pptx"),
    );
    const weight = issuesOf(report, "pptx-picture-weight");
    expect(weight).toHaveLength(2);
    expect(weight.every((issue) => issue.severity === "warning")).toBe(true);
    expect(weight.some((issue) => issue.message.includes("超过单张 2 MB"))).toBe(true);
    expect(weight.some((issue) => issue.message.includes("总体积 8.5 MB"))).toBe(true);
  });

  it("checks and fixes a real python-pptx deck", async () => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES, "source-extra.pptx")));
    const before = await lintOfficeFile(bytes, "source-extra.pptx", defaultRuleIds("pptx"));
    const beforeIds = new Set(before.issues.map((issue) => issue.ruleId));
    for (const id of [
      "pptx-empty-placeholder",
      "pptx-title-missing",
      "pptx-slide-number",
      "pptx-theme-font",
      "pptx-alt-text",
      "pptx-long-text",
    ]) {
      expect(beforeIds.has(id)).toBe(true);
    }
    expect(beforeIds.has("pptx-picture-weight")).toBe(false);

    const fixed = await fixOfficeFile(bytes, "source-extra.pptx", defaultRuleIds("pptx"));
    const changed = new Set(fixed.changes.map((change) => change.ruleId));
    expect(changed.has("pptx-empty-placeholder")).toBe(true);
    expect(changed.has("pptx-theme-font")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "source-extra.pptx", defaultRuleIds("pptx"));
    const afterIds = new Set(after.issues.map((issue) => issue.ruleId));
    expect(afterIds.has("pptx-empty-placeholder")).toBe(false);
    expect(afterIds.has("pptx-theme-font")).toBe(false);
    expect(afterIds.has("pptx-title-missing")).toBe(true);
    expect(afterIds.has("pptx-slide-number")).toBe(true);
    expect(afterIds.has("pptx-alt-text")).toBe(true);
    expect(afterIds.has("pptx-long-text")).toBe(true);

    const reopened = await PptxDocument.open(fixed.bytes);
    expect(reopened.slides).toHaveLength(3);
  });

  it("fixes the theme font to the default Latin/CJK targets for Japanese decks", async () => {
    const slide = slideXml(textShape(2, "Title 1", '<p:ph type="title"/>', "テスト資料"));
    const source = await pack(deckParts([slide]));
    const before = await lintOfficeFile(source, "japanese.pptx", defaultRuleIds("pptx"));
    const themeIssues = issuesOf(before, "pptx-theme-font");
    expect(themeIssues).toHaveLength(1);
    expect(themeIssues[0].message).not.toContain("日文");
    expect(themeIssues[0].message).toContain("Arial");
    expect(themeIssues[0].message).toContain(THEME_FONT);

    const fixed = await fixOfficeFile(source, "japanese.pptx", defaultRuleIds("pptx"));
    expect(fixed.changes.some((change) => change.ruleId === "pptx-theme-font")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "japanese.pptx", defaultRuleIds("pptx"));
    expect(issuesOf(after, "pptx-theme-font")).toHaveLength(0);

    const reopened = await PptxDocument.open(fixed.bytes);
    const themeXml = await reopened.package.xml("ppt/theme/theme1.xml");
    const scheme = firstElement(themeXml, "fontScheme");
    const major = firstElement(scheme!, "majorFont");
    expect(firstChild(major!, "latin")?.getAttribute("typeface")).toBe("Arial");
    expect(firstChild(major!, "ea")?.getAttribute("typeface")).toBe(THEME_FONT);
  });

  it("leaves theme font references and symbol fonts untouched", async () => {
    const slide = slideXml(textShape(2, "Title 1", '<p:ph type="title"/>', "季度回顾"));
    const parts = deckParts([slide]);
    parts["ppt/theme/theme1.xml"] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office"><a:majorFont><a:latin typeface="+mn-lt"/><a:ea typeface="Wingdings"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;

    const before = await lintOfficeFile(await pack(parts), "theme-refs.pptx", defaultRuleIds("pptx"));
    const themeIssues = issuesOf(before, "pptx-theme-font");
    expect(themeIssues).toHaveLength(1);
    expect(themeIssues[0].message).not.toContain("+mn-lt");
    expect(themeIssues[0].message).not.toContain("Wingdings");
    expect(themeIssues[0].message).toContain("未设置");

    const fixed = await fixOfficeFile(await pack(parts), "theme-refs.pptx", defaultRuleIds("pptx"));
    const after = await lintOfficeFile(fixed.bytes, "theme-refs.pptx", defaultRuleIds("pptx"));
    expect(issuesOf(after, "pptx-theme-font")).toHaveLength(0);

    const reopened = await PptxDocument.open(fixed.bytes);
    const themeXml = await reopened.package.xml("ppt/theme/theme1.xml");
    const scheme = firstElement(themeXml, "fontScheme");
    const major = firstElement(scheme!, "majorFont");
    const minor = firstElement(scheme!, "minorFont");
    expect(firstChild(major!, "latin")?.getAttribute("typeface")).toBe("+mn-lt");
    expect(firstChild(major!, "ea")?.getAttribute("typeface")).toBe("Wingdings");
    expect(firstChild(minor!, "latin")?.getAttribute("typeface")).toBe("Arial");
    expect(firstChild(minor!, "ea")?.getAttribute("typeface")).toBe(THEME_FONT);
  });

  it("ignores empty slide-number, date, footer and header placeholders", async () => {
    const slide = slideXml(
      [
        textShape(2, "Slide Number Placeholder", '<p:ph type="sldNum" idx="12"/>', ""),
        textShape(3, "Date Placeholder", '<p:ph type="dt" idx="10"/>', ""),
        textShape(4, "Footer Placeholder", '<p:ph type="ftr" idx="11"/>', ""),
        textShape(5, "Header Placeholder", '<p:ph type="hdr" idx="13"/>', ""),
      ].join(""),
    );
    const report = await lintOfficeFile(await pack(deckParts([slide])), "placeholders.pptx", defaultRuleIds("pptx"));
    expect(issuesOf(report, "pptx-empty-placeholder")).toHaveLength(0);
  });
});

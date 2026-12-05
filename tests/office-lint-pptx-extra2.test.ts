import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";
import { PptxDocument, imageSizeFromHeader } from "@/lib/office-lint/pptx";
import { writeZip } from "@/lib/office-lint/zip";

const FIXTURES = path.resolve("tests/fixtures/office-lint");
const EMU_PER_INCH = 914400;
const NEW_RULE_IDS = ["pptx-shape-overlap", "pptx-picture-distortion", "pptx-image-dpi", "pptx-title-size"] as const;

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

function deckParts(
  slides: string[],
  extra: Record<string, string | Uint8Array> = {},
): Record<string, string | Uint8Array> {
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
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
    ...extra,
  };
  slides.forEach((xml, index) => {
    parts[`ppt/slides/slide${index + 1}.xml`] = xml;
  });
  return parts;
}

function relationships(entries: Array<{ id: string; type: string; target: string }>): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships ${RELATIONSHIPS}>` +
    entries
      .map(
        (entry) =>
          `<Relationship Id="${entry.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${entry.type}" Target="${entry.target}"/>`,
      )
      .join("") +
    "</Relationships>"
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

function rectShape(id: number, name: string, left: number, top: number, width: number, height: number): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${left}" y="${top}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`
  );
}

function connectorShape(id: number, name: string, left: number, top: number, width: number, height: number): string {
  return (
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${left}" y="${top}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
    `<a:prstGeom prst="line"><a:avLst/></a:prstGeom></p:spPr></p:cxnSp>`
  );
}

function textShape(id: number, name: string, placeholderXml: string, text: string, size: number | null): string {
  const runProperties = size === null ? '<a:rPr lang="zh-CN"/>' : `<a:rPr lang="zh-CN" sz="${size}"/>`;
  const paragraph = text ? `<a:p><a:r>${runProperties}<a:t>${text}</a:t></a:r></a:p>` : "<a:p/>";
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${placeholderXml}</p:nvPr></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</p:txBody></p:sp>`
  );
}

function pictureShape(
  id: number,
  name: string,
  embed: string,
  left: number,
  top: number,
  width: number,
  height: number,
): string {
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr><a:xfrm><a:off x="${left}" y="${top}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  );
}

function writeUint32BE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function pngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  writeUint32BE(bytes, 16, width);
  writeUint32BE(bytes, 20, height);
  return bytes;
}

function gifBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(13);
  bytes.set(new TextEncoder().encode("GIF89a"), 0);
  bytes[6] = width & 0xff;
  bytes[7] = (width >>> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (height >>> 8) & 0xff;
  return bytes;
}

function jpegBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  bytes[7] = (height >>> 8) & 0xff;
  bytes[8] = height & 0xff;
  bytes[9] = (width >>> 8) & 0xff;
  bytes[10] = width & 0xff;
  return bytes;
}

function emfBytes(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x01, 0x00, 0x00, 0x00], 0);
  return bytes;
}

function wmfBytes(): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0xd7, 0xcd, 0xc6, 0x9a], 0);
  return bytes;
}

function svgBytes(): Uint8Array {
  return new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50"/></svg>',
  );
}

function issuesOf(report: Awaited<ReturnType<typeof lintOfficeFile>>, ruleId: string) {
  return report.issues.filter((issue) => issue.ruleId === ruleId);
}

describe("office lint / pptx extra2 rules", () => {
  it("parses PNG, JPEG and GIF headers and skips vector media", () => {
    expect(imageSizeFromHeader(pngBytes(320, 240))).toEqual({ width: 320, height: 240 });
    expect(imageSizeFromHeader(gifBytes(100, 50))).toEqual({ width: 100, height: 50 });
    expect(imageSizeFromHeader(jpegBytes(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSizeFromHeader(emfBytes())).toBeNull();
    expect(imageSizeFromHeader(svgBytes())).toBeNull();
    expect(imageSizeFromHeader(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("flags significant top-level shape overlap, ignores page backgrounds and caps per-slide findings", async () => {
    expect(defaultRuleIds("pptx")).toEqual(expect.arrayContaining([...NEW_RULE_IDS]));

    const slide1 = slideXml(
      [
        rectShape(2, "整页背景", 0, 0, 12192000, 6858000),
        rectShape(3, "卡片 A", 1000000, 1000000, 3000000, 2000000),
        rectShape(4, "卡片 B", 2000000, 1500000, 3000000, 2000000),
        connectorShape(5, "连接线 1", 1200000, 1200000, 1000000, 1000000),
      ].join(""),
    );
    const stackedSlide = slideXml(
      [0, 1, 2, 3]
        .map((index) =>
          rectShape(
            10 + index,
            "层叠 " + (index + 1),
            1000000 + index * 200000,
            1000000 + index * 200000,
            4000000,
            3000000,
          ),
        )
        .join(""),
    );
    const slightSlide = slideXml(
      [rectShape(2, "轻微 A", 0, 0, 3000000, 2000000), rectShape(3, "轻微 B", 2500000, 1600000, 3000000, 2000000)].join(
        "",
      ),
    );

    const report = await lintOfficeFile(await pack(deckParts([slide1, stackedSlide, slightSlide])), "overlap.pptx", [
      "pptx-shape-overlap",
    ]);
    const overlaps = issuesOf(report, "pptx-shape-overlap");
    expect(overlaps).toHaveLength(4);
    const firstSlide = overlaps.filter((issue) => issue.location?.slide === 1);
    expect(firstSlide).toHaveLength(1);
    expect(firstSlide[0].severity).toBe("warning");
    expect(firstSlide[0].message).toContain("卡片 A");
    expect(firstSlide[0].message).toContain("卡片 B");
    expect(firstSlide[0].message).not.toContain("整页背景");
    expect(firstSlide[0].message).not.toContain("连接线");
    expect(overlaps.filter((issue) => issue.location?.slide === 2)).toHaveLength(3);
    expect(overlaps.filter((issue) => issue.location?.slide === 3)).toHaveLength(0);
  });

  it("detects stretched pictures and off-target image DPI", async () => {
    const slide = slideXml(
      [
        pictureShape(2, "图片 A", "rId1", 0, 0, 5486400, 1828800),
        pictureShape(3, "图片 B", "rId2", 6096000, 0, 1828800, 2743200),
        pictureShape(4, "图片 C", "rId3", 9144000, 0, 3657600, 1828800),
        pictureShape(5, "图片 D", "rId4", 0, 4023360, 2743200, 1371600),
        pictureShape(6, "图片 E", "rId5", 6096000, 4023360, 1371600, 685800),
      ].join(""),
    );
    const parts = deckParts([slide], {
      "ppt/slides/_rels/slide1.xml.rels": relationships([
        { id: "rId1", type: "image", target: "../media/image1.png" },
        { id: "rId2", type: "image", target: "../media/image2.gif" },
        { id: "rId3", type: "image", target: "../media/image3.jpeg" },
        { id: "rId4", type: "image", target: "../media/image4.png" },
        { id: "rId5", type: "image", target: "../media/image5.png" },
      ]),
      "ppt/media/image1.png": pngBytes(400, 200),
      "ppt/media/image2.gif": gifBytes(300, 300),
      "ppt/media/image3.jpeg": jpegBytes(800, 400),
      "ppt/media/image4.png": pngBytes(200, 100),
      "ppt/media/image5.png": pngBytes(3000, 1500),
    });

    const report = await lintOfficeFile(await pack(parts), "pictures.pptx", [
      "pptx-picture-distortion",
      "pptx-image-dpi",
    ]);

    const distortion = issuesOf(report, "pptx-picture-distortion");
    expect(distortion).toHaveLength(2);
    expect(distortion.every((issue) => issue.severity === "warning")).toBe(true);
    expect(distortion.map((issue) => issue.location?.shape)).toEqual(["图片 A", "图片 B"]);

    const dpi = issuesOf(report, "pptx-image-dpi");
    expect(dpi).toHaveLength(3);
    expect(dpi.filter((issue) => issue.severity === "warning")).toHaveLength(2);
    expect(dpi.filter((issue) => issue.severity === "info")).toHaveLength(1);
    expect(dpi.some((issue) => issue.message.includes("约 67 DPI，低于 96 DPI"))).toBe(true);
    expect(dpi.some((issue) => issue.message.includes("约 2000 DPI，高于 600 DPI"))).toBe(true);
    expect(dpi.some((issue) => issue.location?.shape === "图片 C")).toBe(false);
  });

  it("fixes picture distortion by centering the intrinsic ratio and is idempotent", async () => {
    const slide = slideXml(
      [
        pictureShape(2, "图片 A", "rId1", 0, 0, 5486400, 1828800),
        pictureShape(3, "图片 B", "rId2", 6096000, 0, 1828800, 2743200),
      ].join(""),
    );
    const source = await pack(
      deckParts([slide], {
        "ppt/slides/_rels/slide1.xml.rels": relationships([
          { id: "rId1", type: "image", target: "../media/image1.png" },
          { id: "rId2", type: "image", target: "../media/image2.gif" },
        ]),
        "ppt/media/image1.png": pngBytes(400, 200),
        "ppt/media/image2.gif": gifBytes(300, 300),
      }),
    );

    const fixed = await fixOfficeFile(source, "pictures.pptx", ["pptx-picture-distortion"]);
    expect(fixed.changes.map((change) => change.ruleId)).toEqual(["pptx-picture-distortion"]);
    expect(fixed.changes[0].message).toContain("2 张");

    const after = await lintOfficeFile(fixed.bytes, "pictures.pptx", ["pptx-picture-distortion"]);
    expect(after.issues).toHaveLength(0);

    const reopened = await PptxDocument.open(fixed.bytes);
    const pictures = await reopened.pictures(reopened.slides[0]);
    expect(pictures).toHaveLength(2);
    const [first, second] = pictures;
    expect(first.width / first.height).toBeCloseTo(2, 5);
    expect(first.offset?.getAttribute("x")).toBe("914400");
    expect(Number(first.offset?.getAttribute("x")) + first.width / 2).toBeCloseTo(2743200, 0);
    expect(second.width / second.height).toBeCloseTo(1, 5);
    expect(Number(second.offset?.getAttribute("y")) + second.height / 2).toBeCloseTo(1371600, 0);

    const twice = await fixOfficeFile(fixed.bytes, "pictures.pptx", ["pptx-picture-distortion"]);
    expect(twice.changes).toHaveLength(0);
  });

  it("skips EMF, WMF and SVG pictures when checking distortion and DPI", async () => {
    const slide = slideXml(
      [
        pictureShape(2, "EMF 图片", "rId1", 0, 0, 6000000, 2000000),
        pictureShape(3, "SVG 图片", "rId2", 0, 3000000, 2000000, 6000000),
        pictureShape(4, "WMF 图片", "rId3", 7000000, 3000000, 3000000, 1000000),
      ].join(""),
    );
    const parts = deckParts([slide], {
      "ppt/slides/_rels/slide1.xml.rels": relationships([
        { id: "rId1", type: "image", target: "../media/image1.emf" },
        { id: "rId2", type: "image", target: "../media/image2.svg" },
        { id: "rId3", type: "image", target: "../media/image3.wmf" },
      ]),
      "ppt/media/image1.emf": emfBytes(),
      "ppt/media/image2.svg": svgBytes(),
      "ppt/media/image3.wmf": wmfBytes(),
    });

    const report = await lintOfficeFile(await pack(parts), "vector.pptx", [
      "pptx-picture-distortion",
      "pptx-image-dpi",
    ]);
    expect(issuesOf(report, "pptx-picture-distortion")).toHaveLength(0);
    expect(issuesOf(report, "pptx-image-dpi")).toHaveLength(0);
  });

  it("flags a title that is not larger than the body text", async () => {
    const violating = slideXml(
      [
        textShape(2, "Title 1", '<p:ph type="title"/>', "经营分析", 2400),
        textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', "正文内容", 3200),
      ].join(""),
    );
    const equalSizes = slideXml(
      [
        textShape(2, "Title 1", '<p:ph type="title"/>', "章节标题", 2400),
        textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', "正文内容", 2400),
      ].join(""),
    );
    const valid = slideXml(
      [
        textShape(2, "Title 1", '<p:ph type="title"/>', "资料标题", 4400),
        textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', "正文内容", 2000),
      ].join(""),
    );
    const inherited = slideXml(
      [
        textShape(2, "Title 1", '<p:ph type="title"/>', "继承标题字号", null),
        textShape(3, "Content Placeholder 2", '<p:ph idx="1"/>', "正文内容", 2800),
      ].join(""),
    );

    const report = await lintOfficeFile(
      await pack(deckParts([violating, equalSizes, valid, inherited])),
      "titles.pptx",
      ["pptx-title-size"],
    );
    const titles = issuesOf(report, "pptx-title-size");
    expect(titles.map((issue) => issue.location?.slide)).toEqual([1, 2]);
    expect(titles[0].severity).toBe("warning");
    expect(titles[0].message).toContain("24pt");
    expect(titles[0].message).toContain("32pt");
  });

  it("checks and fixes a real python-pptx deck with overlap, distortion, DPI and title-size problems", async () => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES, "source-extra2.pptx")));
    const enabled = defaultRuleIds("pptx");
    const before = await lintOfficeFile(bytes, "source-extra2.pptx", enabled);

    const overlaps = issuesOf(before, "pptx-shape-overlap");
    expect(overlaps.length).toBeGreaterThanOrEqual(1);
    expect(overlaps.length).toBeLessThanOrEqual(3);
    expect(overlaps.every((issue) => issue.location?.slide === 1)).toBe(true);
    expect(overlaps[0].severity).toBe("warning");
    expect(overlaps.every((issue) => !issue.message.includes("整页背景"))).toBe(true);

    const distortion = issuesOf(before, "pptx-picture-distortion");
    expect(distortion).toHaveLength(1);
    expect(distortion[0].location?.shape).toBe("拉伸图片");

    const dpi = issuesOf(before, "pptx-image-dpi");
    expect(dpi.some((issue) => issue.severity === "warning")).toBe(true);
    expect(dpi.some((issue) => issue.severity === "info")).toBe(true);

    const titleSize = issuesOf(before, "pptx-title-size");
    expect(titleSize).toHaveLength(1);
    expect(titleSize[0].location?.slide).toBe(1);
    expect(titleSize[0].message).toContain("24pt");
    expect(titleSize[0].message).toContain("32pt");

    const fixed = await fixOfficeFile(bytes, "source-extra2.pptx", enabled);
    expect(fixed.changes.some((change) => change.ruleId === "pptx-picture-distortion")).toBe(true);

    const after = await lintOfficeFile(fixed.bytes, "source-extra2.pptx", enabled);
    expect(issuesOf(after, "pptx-picture-distortion")).toHaveLength(0);
    const afterIds = new Set(after.issues.map((issue) => issue.ruleId));
    expect(afterIds.has("pptx-shape-overlap")).toBe(true);
    expect(afterIds.has("pptx-title-size")).toBe(true);
    expect(afterIds.has("pptx-slide-number")).toBe(true);
    expect(issuesOf(after, "pptx-slide-number")[0].message).toContain("3 页");

    const twice = await fixOfficeFile(fixed.bytes, "source-extra2.pptx", enabled);
    expect(twice.changes.filter((change) => change.ruleId === "pptx-picture-distortion")).toHaveLength(0);

    const reopened = await PptxDocument.open(fixed.bytes);
    expect(reopened.slides).toHaveLength(3);
    const pictures = await reopened.pictures(reopened.slides[1]);
    expect(pictures).toHaveLength(3);
    for (const picture of pictures) {
      const intrinsic = picture.pixelWidth / picture.pixelHeight;
      expect(Math.abs(picture.width / picture.height - intrinsic) / intrinsic).toBeLessThanOrEqual(0.03);
    }
    expect(Math.round((await reopened.pictures(reopened.slides[1]))[0].width / EMU_PER_INCH)).toBe(4);
  });
});

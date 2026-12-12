import { describe, expect, it } from "vitest";
import { glyphKey, representativeName } from "@/lib/sketch/glyph";
import { formatSketchMeta, parseSketchMeta, parseSketchPack } from "@/lib/sketch/pack";
import { groupMatches, type SketchCatalogView } from "@/lib/sketch/group";
import { variantLabel } from "@/hooks/useSketchSearch";

describe("glyphKey", () => {
  it("把同一图形的尺寸与权重复原成一个键", () => {
    expect(glyphKey("camera-16-regular")).toBe("camera");
    expect(glyphKey("camera-24-filled")).toBe("camera");
    expect(glyphKey("arrow-down-48-regular")).toBe("arrow-down");
    expect(glyphKey("camera-filled")).toBe("camera");
    expect(glyphKey("record-circle-24")).toBe("record-circle");
  });

  it("不误伤名称里的数字", () => {
    expect(glyphKey("trash-2")).toBe("trash-2");
    expect(glyphKey("layer-3")).toBe("layer-3");
    expect(glyphKey("battery-10")).toBe("battery-10");
  });
});

describe("representativeName", () => {
  it("优先 24 号常规体，其次最短名称", () => {
    expect(representativeName(["camera-16-regular", "camera-24-regular", "camera-48-filled"])).toBe(
      "camera-24-regular",
    );
    expect(representativeName(["lock-filled", "lock"])).toBe("lock");
  });
});

describe("parseSketchPack", () => {
  it("按制表符切出五段，剩下的都归 SVG", () => {
    const text =
      'camera\toutline\t24\t24\t<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>\ntrash\tfilled\t24\t24\t<svg/>\n';
    const entries = parseSketchPack(text);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      name: "camera",
      style: "outline",
      width: 24,
      height: 24,
      svg: '<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>',
    });
  });

  it("丢弃字段不足或数值非法的行", () => {
    expect(parseSketchPack("broken\tline\n")).toEqual([]);
    expect(parseSketchPack("name\toutline\tx\t24\t<svg/>\n")).toEqual([]);
  });

  it("meta 与 pack 使用同一套名称与风格", () => {
    const meta = formatSketchMeta(
      new Map([
        ["camera", "outline"],
        ["camera-filled", "filled"],
      ]),
    );
    expect(parseSketchMeta(meta)).toEqual(
      new Map([
        ["camera", "outline"],
        ["camera-filled", "filled"],
      ]),
    );
  });
});

describe("groupMatches", () => {
  const catalogs = new Map<string, SketchCatalogView>([
    [
      "lucide",
      {
        styles: new Map([
          ["camera", "outline"],
          ["camera-filled", "filled"],
          ["clock", "outline"],
        ]),
        glyphs: new Map([
          ["camera", ["camera", "camera-filled"]],
          ["clock", ["clock"]],
        ]),
      },
    ],
  ]);

  it("同一字形只留一张卡，取最高分并带上全部变体", () => {
    const matches = groupMatches(
      [
        { id: "lucide:camera", score: 0.91 },
        { id: "lucide:camera-filled", score: 0.94 },
        { id: "lucide:clock", score: 0.9 },
      ],
      catalogs,
      "all",
      10,
    );
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ key: "lucide:camera", name: "camera", score: 0.94, style: "filled" });
    expect(matches[0].variants).toEqual(["camera", "camera-filled"]);
    expect(matches[1].key).toBe("lucide:clock");
  });

  it("风格筛选在分组前生效，截断按分数", () => {
    const hits = [
      { id: "lucide:camera", score: 0.8 },
      { id: "lucide:camera-filled", score: 0.95 },
      { id: "lucide:clock", score: 0.7 },
    ];
    const outline = groupMatches(hits, catalogs, "outline", 10);
    expect(outline.map((match) => match.key)).toEqual(["lucide:camera", "lucide:clock"]);
    expect(groupMatches(hits, catalogs, "all", 1)).toHaveLength(1);
  });
});

describe("variantLabel", () => {
  it("优先显示尺寸，其次显示风格", () => {
    expect(variantLabel("camera-24-regular")).toBe("24");
    expect(variantLabel("camera-filled")).toBe("填充");
    expect(variantLabel("camera-solid")).toBe("填充");
    expect(variantLabel("camera")).toBe("camera");
  });
});

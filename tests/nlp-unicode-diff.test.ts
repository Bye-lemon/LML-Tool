import { describe, expect, it } from "vitest";
import { inspectUnicode, visibleCharacter, indexUnicodeEntries, filterUnicodeEntries } from "@/lib/nlp-unicode";
import { compareText, type DiffGranularity } from "@/lib/nlp-diff";

describe("Unicode inspection", () => {
  it("searches a reusable index by character, encoding and feature flags without changing offsets", () => {
    const analysis = inspectUnicode("A\u200bＡe\u0301👋");
    const index = indexUnicodeEntries(analysis.entries);
    expect(filterUnicodeEntries(index, "u+200b", false)).toEqual([analysis.entries[1]]);
    expect(filterUnicodeEntries(index, "零宽", true)).toEqual([analysis.entries[1]]);
    expect(filterUnicodeEntries(index, "全角", true)).toEqual([analysis.entries[2]]);
    expect(filterUnicodeEntries(index, "D83D DC4B", false)).toEqual([analysis.entries[5]]);
    expect(filterUnicodeEntries(index, "", false)).toEqual(analysis.entries);
    expect(filterUnicodeEntries(index, "A", true)).not.toContain(analysis.entries[0]);
  });
  it("tracks codepoints, UTF16 offsets, UTF8 bytes and combined graphemes", () => {
    const result = inspectUnicode("中👋e\u0301");
    expect(result.graphemes).toBe(3);
    expect(result.entries.map((entry) => entry.offset)).toEqual([0, 1, 3, 4]);
    expect(result.entries[1]).toMatchObject({ codepoint: "U+1F44B", utf16: "D83D DC4B", utf8: "F0 9F 91 8B" });
    expect(result.entries[3]).toMatchObject({ grapheme: 3, flags: ["组合标记"] });
    expect(result.bytes).toBe(10);
  });
  it("marks invisible controls and preserves normalization distinctions", () => {
    expect(visibleCharacter("\u202e")).toBe("\\u{202E}");
    expect(inspectUnicode("\u200b\u202e\ud800").entries.map((entry) => entry.flags)).toEqual([
      ["格式 / 隐形"],
      ["格式 / 隐形", "双向控制"],
      ["孤立代理项"],
    ]);
    expect("Ａe\u0301".normalize("NFC")).toBe("Ａé");
    expect("Ａe\u0301".normalize("NFKC")).toBe("Aé");
    expect(inspectUnicode("👨‍👩‍👧‍👦").graphemes).toBe(1);
  });
});
describe("text diff", () => {
  it.each<DiffGranularity>(["line", "word", "character"])(
    "reconstructs both inputs with %s segments",
    (granularity) => {
      const before = "你好，世界！ 👨‍👩‍👧‍👦\n第二行\n",
        after = "你好，朋友！ 👋\n新行";
      const parts = compareText(before, after, { granularity, ignoreWhitespace: false, ignoreCase: false });
      expect(
        parts
          .filter((part) => part.kind !== "insert")
          .map((part) => part.text)
          .join(""),
      ).toBe(before);
      expect(
        parts
          .filter((part) => part.kind !== "delete")
          .map((part) => part.text)
          .join(""),
      ).toBe(after);
    },
  );
  it("ignores whitespace and case without splitting emoji", () => {
    const options = { granularity: "character" as const, ignoreWhitespace: true, ignoreCase: true };
    expect(compareText("A 👨‍👩‍👧‍👦\n", "a👨‍👩‍👧‍👦", options)).toEqual([
      { kind: "equal", text: "a👨‍👩‍👧‍👦", beforeText: "A 👨‍👩‍👧‍👦\n", count: 2 },
    ]);
  });
  it("limits divergent regions while handling long shared prefixes", () => {
    const options = { granularity: "character" as const, ignoreWhitespace: false, ignoreCase: false };
    expect(() => compareText("a".repeat(1100), "b".repeat(1100), options)).toThrow("差异区域过大");
    expect(compareText("a".repeat(4000) + "x", "a".repeat(4000) + "y", options).at(-1)).toEqual({
      kind: "insert",
      text: "y",
      count: 1,
    });
  });
});

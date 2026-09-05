import { describe, expect, it } from "vitest";
import { chunkCharacters, chunkTokens, chunksToJsonl } from "@/lib/nlp-chunking";
const piece = (start: number, end: number, special = false) => ({ start, end, special, id: 1, token: "x" });

describe("text chunking", () => {
  it("preserves whitespace and Unicode code points with exact source offsets", () => {
    const text = " 👋a\n中  ";
    const chunks = chunkCharacters(text, 2, 0);
    expect(chunks.map((c) => c.text).join("")).toBe(text);
    expect(chunks[0]).toMatchObject({ text: " 👋", characters: 2, start: 0, end: 3 });
    for (const c of chunks) expect(text.slice(c.start, c.end)).toBe(c.text);
  });
  it("uses whole code points for overlap and guarantees progress near the limit", () => {
    expect(chunkCharacters("👋abc", 2, 1).map((c) => c.text)).toEqual(["👋a", "ab", "bc"]);
    expect(chunkCharacters("abcdef", 4, 3)).toHaveLength(3);
  });
  it("prefers sentence boundaries but splits long sentences without data loss", () => {
    const text = "甲。乙丙丁戊\n尾 ";
    const chunks = chunkCharacters(text, 4, 0, true);
    expect(chunks[0].text).toBe("甲。");
    expect(chunks.map((c) => c.text).join("")).toBe(text);
    expect(chunks.every((c) => c.characters <= 4)).toBe(true);
  });
  it("rejects invalid options and handles empty input", () => {
    for (const [size, overlap] of [
      [0, 0],
      [2, 2],
      [2, -1],
      [1.5, 0],
      [Infinity, 0],
      [3, NaN],
    ]) {
      expect(() => chunkCharacters("abc", size, overlap)).toThrow();
    }
    expect(chunkCharacters("", 1, 0)).toEqual([]);
    expect(chunkTokens("", [], 1, 0)).toEqual([]);
  });
  it("keeps ignored whitespace, including leading and trailing text", () => {
    const text = " hello  world\n";
    const chunks = chunkTokens(text, [piece(0, 0, true), piece(1, 6), piece(8, 13)], 1, 0);
    expect(chunks.map((c) => c.text)).toEqual([" hello  ", "world\n"]);
    expect(chunkTokens("   ", [], 1, 0)[0]).toMatchObject({ text: "   ", tokens: 0 });
  });
  it("keeps repeated emoji spans together and progresses with overlap", () => {
    const tokens = [piece(0, 2), piece(0, 2), piece(2, 3), piece(3, 4)];
    expect(chunkTokens("👋ab", tokens, 1, 0).map((c) => [c.text, c.tokens])).toEqual([
      ["👋", 2],
      ["a", 1],
      ["b", 1],
    ]);
    const chunks = chunkTokens("👋ab", tokens, 2, 1);
    expect(chunks.map((c) => c.text)).toEqual(["👋", "ab"]);
  });
  it("supports token overlap, rounds surrogate offsets, and rejects invalid ordering", () => {
    expect(chunkTokens("abcd", [piece(0, 1), piece(1, 2), piece(2, 3), piece(3, 4)], 3, 1).map((c) => c.text)).toEqual([
      "abc",
      "cd",
    ]);
    expect(chunkTokens("👋x", [piece(0, 1), piece(1, 2), piece(2, 3)], 1, 0).map((c) => c.text)).toEqual(["👋", "x"]);
    expect(() => chunkTokens("abc", [piece(2, 3), piece(0, 1)], 2, 0)).toThrow();
    expect(() => chunkTokens("abc", [piece(0, 7)], 2, 0)).toThrow();
  });
  it("exports valid JSONL preserving newline text and documenting offsets", () => {
    const text = "a\nb";
    const rows = chunksToJsonl(chunkCharacters(text, 2, 0), { mode: "characters", size: 2, overlap: 0 })
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(rows.map((c) => c.text).join("")).toBe(text);
    expect(rows[0].offset_unit).toBe("utf16");
  });
});

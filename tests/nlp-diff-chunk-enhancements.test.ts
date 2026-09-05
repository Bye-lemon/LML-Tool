import { describe, expect, it } from "vitest";
import { applyPatch } from "diff";
import { compareText } from "@/lib/nlp-diff";
import { createTextPatch, diffChangeGroups, visibleDiffWhitespace } from "@/lib/nlp-diff-presentation";
import { chunkCharacters, chunkStructured, summarizeChunks, chunksToJsonl } from "@/lib/nlp-chunking";

describe("portable diff output", () => {
  it.each([
    ["a\r\n\r\nb\r\n", "a\nbeta\n"],
    ["line\nlast", "line\nlast\n"],
    ["", "👨‍👩‍👧‍👦\n新行"],
    ["delete\nall", ""],
  ])("round trips exact CRLF, empty and EOF inputs", (before, after) => {
    const patch = createTextPatch(before, after);
    expect(patch).toContain("--- before.txt");
    expect(applyPatch(before, patch, { autoConvertLineEndings: false })).toBe(after);
  });
  it("exports actual differences even when visual equality ignores whitespace and case", () => {
    const before = "  A \r\n👋\t ",
      after = "a👋";
    const parts = compareText(before, after, { granularity: "character", ignoreCase: true, ignoreWhitespace: true });
    expect(parts.every((part) => part.kind === "equal")).toBe(true);
    expect(parts.map((part) => part.beforeText ?? part.text).join("")).toBe(before);
    expect(parts.map((part) => part.text).join("")).toBe(after);
    expect(applyPatch(before, createTextPatch(before, after))).toBe(after);
  });
  it.each([
    [" \n", ""],
    ["", " \t"],
    [" \n", "new"],
    ["old", " \n"],
  ])("retains whitespace-only input in split columns", (before, after) => {
    const parts = compareText(before, after, { granularity: "word", ignoreCase: true, ignoreWhitespace: true });
    expect(
      parts
        .filter((part) => part.kind !== "insert")
        .map((part) => part.beforeText ?? part.text)
        .join(""),
    ).toBe(before);
    expect(
      parts
        .filter((part) => part.kind !== "delete")
        .map((part) => part.text)
        .join(""),
    ).toBe(after);
  });
  it("groups adjacent removals and additions and marks display-only whitespace", () => {
    const parts = compareText("a\nb\nc\n", "a\nx\nc\ny\n", {
      granularity: "line",
      ignoreCase: false,
      ignoreWhitespace: false,
    });
    expect(diffChangeGroups(parts).map(({ deleted, inserted }) => [deleted, inserted])).toEqual([
      [1, 1],
      [0, 1],
    ]);
    expect(visibleDiffWhitespace(" \t\r\n")).toBe("·⇥\t␍↵\n");
  });
});

describe("structural chunking", () => {
  it("preserves paragraphs and every blank line including Windows line endings", () => {
    const text = "第一段 👋\r\n\r\n第二段\n \n第三段最后";
    const chunks = chunkStructured(text, 10, 0, "paragraphs");
    expect(chunks[0].text).toBe("第一段 👋\r\n\r\n");
    expect(chunks.map((item) => item.text).join("")).toBe(text);
    expect(chunks.every((item) => item.characters <= 10)).toBe(true);
  });
  it("recursively falls back to sentences, spaces and full code points", () => {
    const chunks = chunkStructured("甲乙。丙丁戊。long sentence 👋👋👋", 6, 0, "recursive");
    expect(chunks[0].text).toBe("甲乙。");
    expect(chunks.map((item) => item.text).join("")).toBe("甲乙。丙丁戊。long sentence 👋👋👋");
    expect(chunks.every((item) => item.characters <= 6 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(item.text))).toBe(
      true,
    );
  });
  it("guarantees progress for near-limit overlaps and accounts for repeated coverage", () => {
    const text = "👋abcdef\n\n1234567890";
    for (const mode of ["paragraphs", "recursive"] as const) {
      const chunks = chunkStructured(text, 4, 3, mode);
      expect(chunks.length).toBeLessThanOrEqual(Array.from(text).length);
      for (let i = 1; i < chunks.length; i++) expect(chunks[i].start).toBeGreaterThan(chunks[i - 1].start);
      expect(summarizeChunks(chunks).coveredCharacters).toBe(Array.from(text).length);
      expect(chunks.every((item) => text.slice(item.start, item.end) === item.text)).toBe(true);
    }
    expect(summarizeChunks(chunkCharacters("abcdef", 3, 1))).toMatchObject({
      count: 3,
      totalCharacters: 8,
      coveredCharacters: 6,
      repeatedCharacters: 2,
      repetitionRatio: 0.25,
      maximum: 3,
      minimum: 2,
    });
  });
  it("exports structured strategy, precise measurement metadata, and valid empty summaries", () => {
    expect(chunkStructured("", 100, 10, "recursive")).toEqual([]);
    expect(summarizeChunks([])).toMatchObject({ minimum: 0, average: 0, repetitionRatio: 0 });
    const chunks = chunkStructured("a\n\nb", 3, 0, "recursive");
    chunks[0].standalone_tokens = 2;
    const rows = chunksToJsonl(chunks, { mode: "recursive", size: 3, overlap: 0, measured_model: "test/model" })
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(rows[0]).toMatchObject({
      mode: "recursive",
      offset_unit: "utf16",
      character_unit: "unicode-codepoint",
      standalone_tokens: 2,
      measured_model: "test/model",
    });
    expect(rows[1]).not.toHaveProperty("standalone_tokens");
  });
});

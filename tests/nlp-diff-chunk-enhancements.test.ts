import { describe, expect, it } from "vitest";
import { applyPatch } from "diff";
import { compareText } from "@/lib/nlp-diff";
import { createTextPatch, diffChangeGroups, visibleDiffWhitespace } from "@/lib/nlp-diff-presentation";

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

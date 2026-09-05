import { expect, it } from "vitest";
import { compareTokens } from "@/lib/nlp-diff";
import { chunkCharacters, chunkOverlapSegments } from "@/lib/nlp-chunking";
const piece = (id: number, token = "x", special = false) => ({ id, token, special, start: 0, end: 2 });

it("compares vocabulary IDs despite identical token labels and overlapping emoji offsets", () => {
  const result = compareTokens([piece(1, "👋"), piece(2, "👋")], [piece(1, "👋"), piece(3, "👋")]);
  expect(result.map((part) => [part.kind, part.tokenIds])).toEqual([
    ["equal", [1]],
    ["delete", [2]],
    ["insert", [3]],
  ]);
});
it("keeps special-token differences and empty sequences", () => {
  expect(compareTokens([], [])).toEqual([]);
  expect(compareTokens([piece(1, "<s>", true)], [piece(1, "<s>", false)]).map((part) => part.kind)).toEqual([
    "delete",
    "insert",
  ]);
  expect(compareTokens([], [piece(1), piece(2)])[0]).toMatchObject({ count: 2, tokenIds: [1, 2] });
});
it("bounds pathological Token differences", () => {
  expect(() =>
    compareTokens(
      Array.from({ length: 1100 }, () => piece(1)),
      Array.from({ length: 1100 }, () => piece(2)),
    ),
  ).toThrow("差异区域过大");
});
it("partitions overlapping windows including regions shared by both neighbors without splitting emoji", () => {
  const chunks = chunkCharacters("a👋bcde", 4, 3);
  const parts = chunkOverlapSegments(chunks, 1);
  expect(parts.map((part) => part.text).join("")).toBe(chunks[1].text);
  expect(parts.map((part) => [part.text, part.previous, part.next])).toEqual([
    ["👋", true, false],
    ["bc", true, true],
    ["d", false, true],
  ]);
  expect(chunkOverlapSegments(chunks, 99)).toEqual([]);
});

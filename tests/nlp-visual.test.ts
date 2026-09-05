import { expect, it } from "vitest";
import { tokenTextGaps } from "@/lib/nlp-visual";

it("preserves omitted whitespace around words and ignores special-token offsets", () => {
  const piece = (start: number, end: number, special = false) => ({ id: 1, token: "x", start, end, special });
  expect(tokenTextGaps(" hello  world\n", [piece(0, 0, true), piece(1, 6), piece(8, 13), piece(0, 0, true)])).toEqual({
    before: ["", " ", "  ", ""],
    after: "\n",
  });
});

it("does not duplicate gaps for overlapping byte token spans", () => {
  const piece = { id: 1, token: "byte", start: 1, end: 3, special: false };
  expect(tokenTextGaps(" 👋 ", [piece, piece])).toEqual({ before: [" ", ""], after: " " });
});

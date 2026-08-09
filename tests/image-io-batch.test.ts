import { describe, expect, it } from "vitest";
import { filterAndSortImageNames, MAX_VISUAL_BATCH_IMAGES } from "../src/lib/visual/image-io";

describe("filterAndSortImageNames", () => {
  it("keeps only image extensions and sorts stably", () => {
    expect(filterAndSortImageNames(["b.JPG", "notes.txt", "a.png", "c.webp", "deep.gif"])).toEqual([
      "a.png",
      "b.JPG",
      "c.webp",
    ]);
  });

  it("returns empty for non-images", () => {
    expect(filterAndSortImageNames(["a.txt", "b.pdf"])).toEqual([]);
  });
});

describe("MAX_VISUAL_BATCH_IMAGES", () => {
  it("is a positive soft cap", () => {
    expect(MAX_VISUAL_BATCH_IMAGES).toBeGreaterThan(0);
  });
});

import { describe, expect, it } from "vitest";
import { blobColor, drawBlobOverlay, labelBlobs } from "@/lib/blob-lab/blobs";
import { drawContours, findContours } from "@/lib/threshold-contour/contours";

function mask(rows: string[]) {
  const image = new ImageData(rows[0].length, rows.length);
  rows.forEach((row, y) =>
    [...row].forEach((pixel, x) => {
      const value = pixel === "#" ? 255 : 0;
      image.data.set([value, value, value, 255], (y * image.width + x) * 4);
    }),
  );
  return image;
}

describe("shared four-connected regions", () => {
  it("keeps diagonal pixels separate and includes boundaries at image edges", () => {
    const image = mask(["#.", ".#"]);
    for (const regions of [labelBlobs(image), findContours(image, 1, 0)]) {
      expect(regions.map(({ area, perimeter, centroid }) => ({ area, perimeter, centroid }))).toEqual([
        { area: 1, perimeter: 1, centroid: { x: 0, y: 0 } },
        { area: 1, perimeter: 1, centroid: { x: 1, y: 1 } },
      ]);
    }
  });

  it("counts hole boundaries and keeps each caller's ranking and filtering semantics", () => {
    const image = mask(["#....", ".....", ".###.", ".#.#.", ".###."]);
    const blobs = labelBlobs(image);
    const contours = findContours(image, 1, 0);
    expect(blobs.map(({ id, area }) => [id, area])).toEqual([
      [0, 8],
      [1, 1],
    ]);
    expect(contours.map(({ id, area }) => [id, area])).toEqual([
      [1, 8],
      [0, 1],
    ]);
    expect(contours[0]).toMatchObject({
      perimeter: 8,
      centroid: { x: 2, y: 3 },
      bbox: { x: 1, y: 2, width: 3, height: 3 },
    });
    expect(contours[0].points).toHaveLength(8);
    expect(findContours(image, 2, 8).map(({ id, area }) => [id, area])).toEqual([[0, 8]]);
    expect(findContours(image, 2, 7)).toEqual([]);
  });

  it("draws edge-touching boxes on copies without wrapping into adjacent rows", () => {
    const image = mask(["..#", "..."]);
    const original = Array.from(image.data);
    const blob = drawBlobOverlay(image, labelBlobs(image));
    const contour = drawContours(image, findContours(image, 1, 0));
    expect(Array.from(blob.data.slice(8, 12))).toEqual([...blobColor(0), 255]);
    expect(Array.from(contour.data.slice(8, 12))).toEqual([0, 220, 80, 255]);
    expect(Array.from(contour.data.slice(12, 16))).toEqual([0, 0, 0, 255]);
    expect(Array.from(image.data)).toEqual(original);
  });
});

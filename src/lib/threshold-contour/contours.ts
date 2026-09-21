import { connectedComponents } from "@/lib/visual/connected-components";
import { drawRect, setPixel, type BBox } from "@/lib/visual/pixels";
export type { BBox } from "@/lib/visual/pixels";
import { cloneImageData } from "@/lib/visual/image-io";

export interface ContourInfo {
  id: number;
  area: number;
  perimeter: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  /** External boundary pixels (4-connected). */
  points: Array<{ x: number; y: number }>;
}

/** Find external contours via connected components; filter by pixel area. */
export function findContours(mask: ImageData, minArea: number, maxArea: number): ContourInfo[] {
  return [...connectedComponents(mask)]
    .filter(({ area }) => area >= minArea && (maxArea <= 0 || area <= maxArea))
    .map(({ area, perimeter, centroid, bbox, boundary }, id) => ({
      id,
      area,
      perimeter,
      centroid,
      bbox,
      points: boundary.map((pixel) => ({ x: pixel % mask.width, y: Math.floor(pixel / mask.width) })),
    }))
    .sort((a, b) => b.area - a.area);
}

/** Draw green contour strokes and bounding boxes on a copy of source. */
export function drawContours(
  source: ImageData,
  contours: ContourInfo[],
  opts?: { strokeRgb?: [number, number, number]; drawBbox?: boolean },
): ImageData {
  const out = cloneImageData(source);
  const { width: w, data } = out;
  const [sr, sg, sb] = opts?.strokeRgb ?? [0, 220, 80];
  const drawBbox = opts?.drawBbox ?? true;

  for (const c of contours) {
    for (const p of c.points) {
      setPixel(data, w, p.x, p.y, sr, sg, sb);
      setPixel(data, w, p.x + 1, p.y, sr, sg, sb);
      setPixel(data, w, p.x, p.y + 1, sr, sg, sb);
    }
    if (drawBbox) drawRect(data, w, c.bbox, sr, sg, sb);
  }
  return out;
}

export interface ContourExportEntry {
  id: number;
  area: number;
  perimeter: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  pointCount: number;
}

export function contoursToExport(contours: ContourInfo[]): ContourExportEntry[] {
  return contours.map((c) => ({
    id: c.id,
    area: c.area,
    perimeter: c.perimeter,
    centroid: { x: Math.round(c.centroid.x * 100) / 100, y: Math.round(c.centroid.y * 100) / 100 },
    bbox: c.bbox,
    pointCount: c.points.length,
  }));
}

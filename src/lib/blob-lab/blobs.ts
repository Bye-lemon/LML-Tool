import { connectedComponents } from "@/lib/visual/connected-components";
import { drawRect, type BBox } from "@/lib/visual/pixels";
export type { BBox } from "@/lib/visual/pixels";
import { cloneImageData } from "@/lib/visual/image-io";
import { thresholdGlobal, thresholdOtsu, toGrayscale } from "@/lib/threshold-contour/threshold";
import type { BlobLabParams } from "./params";

export interface BlobInfo {
  id: number;
  area: number;
  perimeter: number;
  /** 4π·area / perimeter², clamped to [0, 1]. */
  circularity: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  /** Overlay RGB for this blob. */
  color: [number, number, number];
  /** Foreground pixel indices (y * w + x). */
  pixels: number[];
}

/** Distinct overlay colors (cycled by blob id). */
const PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [0, 200, 120],
  [80, 140, 255],
  [240, 160, 40],
  [220, 80, 140],
  [140, 90, 255],
  [40, 200, 220],
  [200, 200, 60],
  [255, 100, 80],
];

export function blobColor(id: number): [number, number, number] {
  const c = PALETTE[id % PALETTE.length]!;
  return [c[0], c[1], c[2]];
}

export function computeCircularity(area: number, perimeter: number): number {
  if (area <= 0 || perimeter <= 0) return 0;
  const raw = (4 * Math.PI * area) / (perimeter * perimeter);
  return Math.max(0, Math.min(1, raw));
}

/** Threshold source image to a binary mask (0/255). */
export function applyBlobThreshold(img: ImageData, params: BlobLabParams): ImageData {
  const gray = toGrayscale(img);
  if (params.mode === "otsu") return thresholdOtsu(gray, params.invert);
  return thresholdGlobal(gray, params.thresh, params.invert);
}

/** Label four-connected foreground blobs in area rank order. */
export function labelBlobs(mask: ImageData): BlobInfo[] {
  return [...connectedComponents(mask)]
    .sort((a, b) => b.area - a.area)
    .map(({ area, perimeter, centroid, bbox, pixels }, id) => ({
      id,
      area,
      perimeter,
      centroid,
      bbox,
      pixels,
      circularity: computeCircularity(area, perimeter),
      color: blobColor(id),
    }));
}

export function filterBlobs(blobs: BlobInfo[], params: BlobLabParams): BlobInfo[] {
  return blobs.filter((b) => {
    if (b.area < params.minArea) return false;
    if (params.maxArea > 0 && b.area > params.maxArea) return false;
    if (b.circularity < params.minCircularity) return false;
    if (b.circularity > params.maxCircularity) return false;
    return true;
  });
}

/** Threshold → label → filter by area / circularity. */
export function findBlobs(img: ImageData, params: BlobLabParams): { mask: ImageData; blobs: BlobInfo[] } {
  const mask = applyBlobThreshold(img, params);
  const blobs = filterBlobs(labelBlobs(mask), params);
  return { mask, blobs };
}

/** Tint blob pixels and draw bbox outlines on a copy of source. */
export function drawBlobOverlay(
  source: ImageData,
  blobs: BlobInfo[],
  opts?: { alpha?: number; drawBbox?: boolean },
): ImageData {
  const out = cloneImageData(source);
  const { width: w, data } = out;
  const alpha = opts?.alpha ?? 0.45;
  const drawBbox = opts?.drawBbox ?? true;

  for (const blob of blobs) {
    const [cr, cg, cb] = blob.color;
    for (const pi of blob.pixels) {
      const o = pi * 4;
      data[o] = Math.round(data[o]! * (1 - alpha) + cr * alpha);
      data[o + 1] = Math.round(data[o + 1]! * (1 - alpha) + cg * alpha);
      data[o + 2] = Math.round(data[o + 2]! * (1 - alpha) + cb * alpha);
      data[o + 3] = 255;
    }
    if (drawBbox) drawRect(data, w, blob.bbox, cr, cg, cb);
  }
  return out;
}

export interface BlobExportEntry {
  id: number;
  area: number;
  perimeter: number;
  circularity: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  color: [number, number, number];
}

export function blobsToExport(blobs: BlobInfo[]): BlobExportEntry[] {
  return blobs.map((b) => ({
    id: b.id,
    area: b.area,
    perimeter: b.perimeter,
    circularity: Math.round(b.circularity * 1000) / 1000,
    centroid: { x: Math.round(b.centroid.x * 100) / 100, y: Math.round(b.centroid.y * 100) / 100 },
    bbox: b.bbox,
    color: b.color,
  }));
}

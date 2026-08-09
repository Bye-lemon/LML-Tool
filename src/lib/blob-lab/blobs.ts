import { cloneImageData } from "@/lib/visual/image-io";
import { thresholdGlobal, thresholdOtsu, toGrayscale } from "@/lib/threshold-contour/threshold";
import type { BlobLabParams } from "./params";

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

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

const NEIGHBORS_4: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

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

function maskForeground(mask: ImageData): Uint8Array {
  const { width: w, height: h, data } = mask;
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    fg[i] = data[i * 4]! >= 128 ? 1 : 0;
  }
  return fg;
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

/** Label 4-connected foreground blobs (no area/circularity filter). */
export function labelBlobs(mask: ImageData): BlobInfo[] {
  const w = mask.width;
  const h = mask.height;
  const fg = maskForeground(mask);
  const visited = new Uint8Array(w * h);
  const blobs: BlobInfo[] = [];
  let nextId = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!fg[start] || visited[start]) continue;

      const queue: number[] = [start];
      visited[start] = 1;
      const component: number[] = [];
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumX = 0;
      let sumY = 0;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cx = cur % w;
        const cy = (cur / w) | 0;
        component.push(cur);
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (const [dx, dy] of NEIGHBORS_4) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (!fg[ni] || visited[ni]) continue;
          visited[ni] = 1;
          queue.push(ni);
        }
      }

      const area = component.length;
      let perimeter = 0;
      for (const pi of component) {
        const px = pi % w;
        const py = (pi / w) | 0;
        for (const [dx, dy] of NEIGHBORS_4) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !fg[ny * w + nx]) {
            perimeter++;
            break;
          }
        }
      }

      const id = nextId++;
      blobs.push({
        id,
        area,
        perimeter,
        circularity: computeCircularity(area, perimeter),
        centroid: { x: sumX / area, y: sumY / area },
        bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        color: blobColor(id),
        pixels: component,
      });
    }
  }

  blobs.sort((a, b) => b.area - a.area);
  // Re-assign stable display ids by area rank while keeping palette by new id.
  return blobs.map((b, i) => ({
    ...b,
    id: i,
    color: blobColor(i),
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

function setPixel(data: Uint8ClampedArray, w: number, x: number, y: number, r: number, g: number, b: number, a = 255) {
  if (x < 0 || y < 0 || x >= w) return;
  const o = (y * w + x) * 4;
  if (o < 0 || o + 3 >= data.length) return;
  data[o] = r;
  data[o + 1] = g;
  data[o + 2] = b;
  data[o + 3] = a;
}

function drawRect(data: Uint8ClampedArray, w: number, bbox: BBox, r: number, g: number, b: number) {
  const x0 = bbox.x;
  const y0 = bbox.y;
  const x1 = bbox.x + bbox.width - 1;
  const y1 = bbox.y + bbox.height - 1;
  for (let x = x0; x <= x1; x++) {
    setPixel(data, w, x, y0, r, g, b);
    setPixel(data, w, x, y1, r, g, b);
  }
  for (let y = y0; y <= y1; y++) {
    setPixel(data, w, x0, y, r, g, b);
    setPixel(data, w, x1, y, r, g, b);
  }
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

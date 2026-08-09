import { cloneImageData } from "@/lib/visual/image-io";

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContourInfo {
  id: number;
  area: number;
  perimeter: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  /** External boundary pixels (4-connected). */
  points: Array<{ x: number; y: number }>;
}

const NEIGHBORS_4: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function maskForeground(mask: ImageData): Uint8Array {
  const { width: w, height: h, data } = mask;
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    fg[i] = data[i * 4]! >= 128 ? 1 : 0;
  }
  return fg;
}

/** Find external contours via connected components; filter by pixel area. */
export function findContours(mask: ImageData, minArea: number, maxArea: number): ContourInfo[] {
  const w = mask.width;
  const h = mask.height;
  const fg = maskForeground(mask);
  const visited = new Uint8Array(w * h);
  const contours: ContourInfo[] = [];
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
      if (area < minArea) continue;
      if (maxArea > 0 && area > maxArea) continue;

      const points: Array<{ x: number; y: number }> = [];
      let perimeter = 0;
      for (const pi of component) {
        const px = pi % w;
        const py = (pi / w) | 0;
        let boundary = false;
        for (const [dx, dy] of NEIGHBORS_4) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !fg[ny * w + nx]) {
            boundary = true;
            break;
          }
        }
        if (boundary) {
          perimeter++;
          points.push({ x: px, y: py });
        }
      }

      contours.push({
        id: nextId++,
        area,
        perimeter,
        centroid: { x: sumX / area, y: sumY / area },
        bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        points,
      });
    }
  }

  contours.sort((a, b) => b.area - a.area);
  return contours;
}

function setPixel(data: Uint8ClampedArray, w: number, x: number, y: number, r: number, g: number, b: number) {
  if (x < 0 || y < 0 || x >= w) return;
  const o = (y * w + x) * 4;
  if (o < 0 || o + 3 >= data.length) return;
  data[o] = r;
  data[o + 1] = g;
  data[o + 2] = b;
  data[o + 3] = 255;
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

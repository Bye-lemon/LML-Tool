import type { BBox } from "./pixels";

export interface ConnectedComponent {
  area: number;
  perimeter: number;
  centroid: { x: number; y: number };
  bbox: BBox;
  pixels: number[];
  boundary: number[];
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

/** Scan four-connected foreground regions; perimeter counts boundary pixels. */
export function* connectedComponents(mask: ImageData): Generator<ConnectedComponent> {
  const w = mask.width;
  const h = mask.height;
  const fg = maskForeground(mask);
  const visited = new Uint8Array(w * h);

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

      const boundaryPixels: number[] = [];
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
          boundaryPixels.push(pi);
        }
      }

      yield {
        pixels: component,
        area,
        perimeter,
        centroid: { x: sumX / area, y: sumY / area },
        bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        boundary: boundaryPixels,
      };
    }
  }
}

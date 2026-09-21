export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function setPixel(data: Uint8ClampedArray, w: number, x: number, y: number, r: number, g: number, b: number) {
  if (x < 0 || y < 0 || x >= w) return;
  const o = (y * w + x) * 4;
  if (o < 0 || o + 3 >= data.length) return;
  data[o] = r;
  data[o + 1] = g;
  data[o + 2] = b;
  data[o + 3] = 255;
}

export function drawRect(data: Uint8ClampedArray, w: number, bbox: BBox, r: number, g: number, b: number) {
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

/** Omitted options retain the original bilinear, transparent-border behavior. */
export interface GeometrySampling {
  interp?: "nearest" | "bilinear";
  opaqueBackground?: boolean;
}

export function validateGeometrySampling(options: GeometrySampling): string | null {
  if (options.interp !== undefined && options.interp !== "nearest" && options.interp !== "bilinear") {
    return "插值须为 nearest 或 bilinear";
  }
  if (options.opaqueBackground !== undefined && typeof options.opaqueBackground !== "boolean") {
    return "opaqueBackground 须为布尔值";
  }
  return null;
}

/** Nearest-neighbor sampling keeps mask values discrete, including at image edges. */
export function sampleNearest(img: ImageData, x: number, y: number): [number, number, number, number] {
  const sx = Math.round(x);
  const sy = Math.round(y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) {
    return [0, 0, 0, 0];
  }
  const i = (sy * img.width + sx) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!];
}

export function sampleBilinear(img: ImageData, x: number, y: number): [number, number, number, number] {
  const { width: w, height: h, data } = img;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return [0, 0, 0, 0];

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const x1 = x0 + 1;
  const y1 = y0 + 1;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const v00 = data[i00 + c]!;
    const v10 = data[i10 + c]!;
    const v01 = data[i01 + c]!;
    const v11 = data[i11 + c]!;
    const top = v00 + (v10 - v00) * fx;
    const bot = v01 + (v11 - v01) * fx;
    out[c] = Math.round(top + (bot - top) * fy);
  }
  return out;
}

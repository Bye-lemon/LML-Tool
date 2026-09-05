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

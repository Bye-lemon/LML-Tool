/** EXIF / image metadata helpers for the histogram page (and visual toolbox). */

import exifr from "exifr";

const EXIF_PICK = [
  "Orientation",
  "ColorSpace",
  "Make",
  "Model",
  "DateTimeOriginal",
  "DateTime",
  "CreateDate",
  "ModifyDate",
  "ExifImageWidth",
  "ExifImageHeight",
  "ImageWidth",
  "ImageHeight",
  "PixelXDimension",
  "PixelYDimension",
] as const;

export type ImageExifMeta = {
  /** Sniffed from magic bytes when possible. */
  mimeType: string | null;
  /** From EXIF dimensions when present (may be filled later from ImageData). */
  width: number | null;
  height: number | null;
  orientation: string | null;
  colorSpace: string | null;
  make: string | null;
  model: string | null;
  dateTime: string | null;
  /** True when at least one EXIF tag was parsed. */
  hasExif: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function asDisplayString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t || null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return null;
}

function formatColorSpace(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t || null;
  }
  const n = asFiniteNumber(value);
  if (n === 1) return "sRGB";
  if (n === 65535) return "Uncalibrated";
  if (n != null) return String(n);
  return null;
}

function pickDateTime(raw: Record<string, unknown>): string | null {
  return (
    asDisplayString(raw.DateTimeOriginal) ??
    asDisplayString(raw.CreateDate) ??
    asDisplayString(raw.DateTime) ??
    asDisplayString(raw.ModifyDate)
  );
}

function pickDimension(raw: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const n = asFiniteNumber(raw[key]);
    if (n != null && n > 0) return Math.round(n);
  }
  return null;
}

/** Detect common image MIME types from magic bytes. */
export function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return null;
}

/**
 * Parse EXIF (and related) metadata from raw image bytes.
 * Missing EXIF is not an error — returns `hasExif: false` with sniffed MIME when possible.
 */
export async function parseImageExif(bytes: Uint8Array): Promise<ImageExifMeta> {
  const mimeType = sniffImageMime(bytes);
  let raw: Record<string, unknown> | null = null;

  try {
    const parsed = await exifr.parse(bytes, {
      pick: [...EXIF_PICK],
      translateValues: true,
      reviveValues: true,
    });
    raw = asRecord(parsed);
    if (raw && Object.keys(raw).length === 0) raw = null;
  } catch {
    raw = null;
  }

  if (!raw) {
    return {
      mimeType,
      width: null,
      height: null,
      orientation: null,
      colorSpace: null,
      make: null,
      model: null,
      dateTime: null,
      hasExif: false,
    };
  }

  return {
    mimeType,
    width: pickDimension(raw, ["ExifImageWidth", "PixelXDimension", "ImageWidth"]),
    height: pickDimension(raw, ["ExifImageHeight", "PixelYDimension", "ImageHeight"]),
    orientation: asDisplayString(raw.Orientation),
    colorSpace: formatColorSpace(raw.ColorSpace),
    make: asDisplayString(raw.Make),
    model: asDisplayString(raw.Model),
    dateTime: pickDateTime(raw),
    hasExif: true,
  };
}

/** Prefer decoded ImageData size; fall back to EXIF dimensions. */
export function resolveImageSize(
  imageData: { width: number; height: number } | null,
  meta: ImageExifMeta | null,
): { width: number | null; height: number | null } {
  return {
    width: imageData?.width ?? meta?.width ?? null,
    height: imageData?.height ?? meta?.height ?? null,
  };
}

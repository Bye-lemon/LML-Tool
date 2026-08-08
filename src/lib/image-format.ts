export interface DetectedImageFormat {
  ext: string;
  mime: string;
  supportsAlpha: boolean;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 24) |
    ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) |
    (bytes[offset + 3] ?? 0)
  );
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/** 检测 PNG 是否含 alpha（RGBA / 灰度+alpha / 调色板 tRNS） */
export function pngHasAlphaChannel(bytes: Uint8Array): boolean {
  if (bytes.length < 26) return false;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return false;
  }
  if (chunkType(bytes, 12) !== "IHDR") return false;

  const colorType = bytes[25] ?? 0;
  if (colorType === 4 || colorType === 6) return true;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = readU32BE(bytes, offset);
    const type = chunkType(bytes, offset + 4);
    if (type === "tRNS") return true;
    if (type === "IEND") break;
    offset += 12 + len;
  }
  return false;
}

/** 检测 WebP 是否声明 alpha（VP8X 扩展头） */
export function webpHasAlphaChannel(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  if (chunkType(bytes, 0) !== "RIFF" || chunkType(bytes, 8) !== "WEBP") return false;
  if (bytes.length < 21) return false;
  if (chunkType(bytes, 12) !== "VP8X") return false;
  return (bytes[20] ?? 0) & 0x10 ? true : false;
}

/** 图片字节是否实际包含透明通道 */
export function imageHasAlphaChannel(bytes: Uint8Array): boolean {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return pngHasAlphaChannel(bytes);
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
    return webpHasAlphaChannel(bytes);
  }
  return false;
}

/** 根据文件头识别图片格式（用于保存时选择正确扩展名） */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return {
      ext: "png",
      mime: "image/png",
      supportsAlpha: pngHasAlphaChannel(bytes),
    };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg", supportsAlpha: false };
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
    return {
      ext: "webp",
      mime: "image/webp",
      supportsAlpha: webpHasAlphaChannel(bytes),
    };
  }
  return { ext: "png", mime: "image/png", supportsAlpha: false };
}

export function formatToExtension(format?: string | null): string {
  const f = (format ?? "png").trim().toLowerCase();
  if (f === "jpeg" || f === "jpg") return "jpg";
  if (f === "webp") return "webp";
  return "png";
}

export function saveExtensionsForImage(
  detected: DetectedImageFormat,
  requestedFormat?: string | null,
  requestedTransparent?: boolean,
): string[] {
  const req = requestedFormat?.trim().toLowerCase();
  if (req === "jpeg" || req === "jpg") return ["jpg", "jpeg"];
  if (req === "webp") return ["webp"];
  if (req === "png") return ["png"];
  if (requestedTransparent || detected.supportsAlpha) return ["png", "webp"];
  return ["png", "jpg", "jpeg", "webp"];
}

export const QUALITY_OPTIONS = [
  { value: "auto", label: "自动" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
] as const;

export const ASPECT_RATIO_OPTIONS = [
  { value: "auto", label: "自动" },
  { value: "1:1", label: "1:1" },
  { value: "16:9", label: "16:9" },
  { value: "9:16", label: "9:16" },
  { value: "4:3", label: "4:3" },
  { value: "3:4", label: "3:4" },
] as const;

export const COUNT_OPTIONS = Array.from({ length: 10 }, (_, i) => String(i + 1));

export const BACKGROUND_OPTIONS = [
  { value: "auto", label: "自动" },
  { value: "opaque", label: "不透明" },
  { value: "transparent", label: "透明" },
] as const;

export const OUTPUT_FORMAT_OPTIONS = [
  { value: "png", label: "PNG" },
  { value: "webp", label: "WebP" },
  { value: "jpeg", label: "JPEG" },
] as const;

export const IMAGE_FILTERS = [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }];
export const MASK_FILTERS = [{ name: "PNG Mask", extensions: ["png"] }];

import type { VisualResourceKind } from "./workspace";

export interface VisualDestination {
  toolId: string;
  feature: string;
  path: string;
  label: string;
  slot: string;
  slotLabel: string;
  accept: readonly VisualResourceKind[];
}
const images: readonly VisualResourceKind[] = ["image", "binary-mask"];
function single(toolId: string, feature: string, path: string, label: string): VisualDestination {
  return { toolId, feature, path, label, slot: "source", slotLabel: "输入图像", accept: images };
}
export const VISUAL_DESTINATIONS: readonly VisualDestination[] = [
  single("hsv-threshold", "color-lab", "/color-lab/hsv", "HSV 阈值"),
  single("color-adjust", "color-lab", "/color-lab/adjust", "色彩与光照"),
  single("analytics", "analytics-lab", "/analytics", "分析学实验室"),
  single("threshold-contour", "segment-lab", "/segment/threshold", "阈值与轮廓"),
  single("edge-canny", "segment-lab", "/segment/canny", "Canny 边缘"),
  single("hough-detect", "segment-lab", "/segment/hough", "Hough 检测"),
  single("image-resize", "geom-lab", "/geom/resize", "图像缩放"),
  single("image-reshape", "geom-lab", "/geom/reshape", "画布重排"),
  single("affine-warp", "geom-lab", "/geom/affine", "仿射变换"),
  single("perspective-warp", "geom-lab", "/geom/perspective", "透视变换"),
  single("morphology", "morphology", "/morphology", "形态学实验室"),
  single("filter-lab", "filter-lab", "/filter-lab", "滤波实验室"),
  single("blob-lab", "detect-lab", "/detect/blob", "连通域 Blob"),
  single("measure-annotate", "detect-lab", "/detect/measure", "测量标注"),
  ...[
    ["haystack", "搜索图"],
    ["needle", "模板图"],
  ].map(([slot, slotLabel]) => ({
    toolId: "template-match",
    feature: "template-match",
    path: "/template-match",
    label: "模板匹配",
    slot,
    slotLabel,
    accept: images,
  })),
  ...[
    ["a", "基准图 A"],
    ["b", "待比较图 B"],
  ].map(([slot, slotLabel]) => ({
    toolId: "image-diff",
    feature: "image-diff",
    path: "/image-diff",
    label: "图像差分",
    slot,
    slotLabel,
    accept: images,
  })),
  single("cv-bench", "cv-bench", "/cv-bench", "图像调试台"),
  single("look-scanned", "look-scanned", "/look-scanned", "扫描件效果"),
  {
    ...single("image-gen", "image-gen", "/image-gen", "GPT-Image"),
    slot: "reference",
    slotLabel: "生成参考图",
    accept: ["image"],
  },
  {
    ...single("image-gen", "image-gen", "/image-gen", "GPT-Image"),
    slot: "edit",
    slotLabel: "编辑原图",
    accept: ["image"],
  },
  {
    ...single("image-gen", "image-gen", "/image-gen", "GPT-Image"),
    slot: "mask",
    slotLabel: "编辑蒙版",
    accept: ["binary-mask", "alpha-mask"],
  },
];
export function visualToolAtPath(path: string) {
  if (path === "/webcam-capture") return "webcam-capture";
  return VISUAL_DESTINATIONS.find((target) => target.path === path)?.toolId;
}
export function visualToolLabel(toolId: string) {
  if (toolId === "webcam-capture") return "摄像头实况";
  return VISUAL_DESTINATIONS.find((target) => target.toolId === toolId)?.label ?? toolId;
}
export function compatibleVisualDestinations(kind: VisualResourceKind, enabled?: Set<string>) {
  return VISUAL_DESTINATIONS.filter(
    (target) => target.accept.includes(kind) && (!enabled || enabled.has(target.feature)),
  );
}
export function isVisualShareShortcut(
  event: Pick<KeyboardEvent, "ctrlKey" | "shiftKey" | "altKey" | "code" | "repeat" | "isComposing">,
) {
  return (
    event.ctrlKey && event.shiftKey && !event.altKey && event.code === "Space" && !event.repeat && !event.isComposing
  );
}

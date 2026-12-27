import { Channel } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tools-constants";
import { cancelMaterialTask } from "@/lib/materials";
import type {
  MaterialExportResult,
  MaterialImage_Serialize as MaterialImage,
  MaterialImageProgress_Serialize as MaterialImageProgress,
  MaterialImageSearchRequest,
  MaterialImageSearchResult_Serialize as MaterialImageSearchResult,
} from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";
export type {
  MaterialImage_Serialize as MaterialImage,
  MaterialImageProgress_Serialize as MaterialImageProgress,
  MaterialImageSearchResult_Serialize as MaterialImageSearchResult,
} from "@/lib/generated/specta-bindings";

export function imageLicenseLabel(item: MaterialImage) {
  if (item.license === "unsplash") return "Unsplash License";
  return `${item.license.toUpperCase() || "未知许可"} ${item.licenseVersion}`.trim();
}
export function imageAttribution(item: MaterialImage) {
  return [
    item.attribution,
    `作品：${item.title}`,
    `作者：${item.creator ?? "来源未提供"}`,
    `原始作品：${item.sourceUrl ?? "来源未提供"}`,
    `许可：${imageLicenseLabel(item)}`,
    `许可链接：${item.licenseUrl ?? "来源未提供"}`,
    "修改说明：本应用未修改图片；后续修改请补充说明。",
  ]
    .filter(Boolean)
    .join("\n");
}
function desktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中搜索和下载图片素材。");
}
export async function getMaterialImageSourceStatus(): Promise<boolean> {
  desktop();
  return wrapSpecta(spectaCommands.materialsImagesSourceStatus());
}
export async function setUnsplashAccessKey(accessKey: string): Promise<void> {
  desktop();
  return wrapSpectaVoid(spectaCommands.materialsImagesSetAccessKey(accessKey));
}
export async function removeUnsplashAccessKey(): Promise<void> {
  desktop();
  return wrapSpectaVoid(spectaCommands.materialsImagesRemoveAccessKey());
}
export async function searchMaterialImages(
  request: MaterialImageSearchRequest,
  signal: AbortSignal,
): Promise<MaterialImageSearchResult> {
  desktop();
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const cancel = () => {
    void cancelMaterialTask(id).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await wrapSpecta(spectaCommands.materialsImagesSearch(id, request));
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export async function exportMaterialImages(
  id: string,
  selected: MaterialImage[],
  progress: (event: MaterialImageProgress) => void,
): Promise<MaterialExportResult | null> {
  desktop();
  const output = new Channel<MaterialImageProgress>();
  output.onmessage = progress;
  const items = selected.map((item) => ({
    id: item.id,
    license: item.license,
    licenseVersion: item.licenseVersion,
    licenseUrl: item.licenseUrl ?? "",
  }));
  return wrapSpecta(spectaCommands.materialsImagesExport(id, { items }, output));
}

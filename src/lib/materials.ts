import { Channel } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tools-constants";
import type {
  MaterialExportRequest,
  MaterialExportResult,
  MaterialItem,
  MaterialProgress,
  MaterialRef,
  MaterialSearchRequest,
  MaterialSearchResult,
} from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";
export type {
  MaterialCollection,
  MaterialItem,
  MaterialProgress,
  MaterialRef,
  MaterialSearchResult,
} from "@/lib/generated/specta-bindings";

export const MATERIAL_COLLECTIONS = [
  { id: "fluent", name: "Fluent System Icons" },
  { id: "tabler", name: "Tabler Icons" },
  { id: "lucide", name: "Lucide" },
  { id: "heroicons", name: "Heroicons" },
] as const;
export const materialKey = (item: MaterialItem) =>
  JSON.stringify([item.asset.collection, item.asset.revision, item.asset.name]);
export const materialProgressKey = (item: MaterialItem) =>
  `${item.asset.collection}:${item.asset.revision}:${item.asset.name}`;
export const materialPreview = (item: MaterialItem, color: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svg.replaceAll("currentColor", /^#[0-9a-f]{6}$/i.test(color) ? color : "#0067c0"))}`;

function desktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中搜索、缓存和导出素材。");
}
export const cancelMaterialTask = (id: string) => wrapSpecta(spectaCommands.materialsCancel(id));

export async function searchMaterials(
  request: MaterialSearchRequest,
  signal: AbortSignal,
  progress: (event: MaterialProgress) => void,
): Promise<MaterialSearchResult> {
  desktop();
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const output = new Channel<MaterialProgress>();
  output.onmessage = (event) => {
    if (!signal.aborted) progress(event);
  };
  const cancel = () => {
    void cancelMaterialTask(id).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await wrapSpecta(spectaCommands.materialsSearch(id, request, output));
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export async function exportMaterials(
  id: string,
  request: MaterialExportRequest,
  progress: (event: MaterialProgress) => void,
): Promise<MaterialExportResult | null> {
  desktop();
  const output = new Channel<MaterialProgress>();
  output.onmessage = progress;
  return wrapSpecta(spectaCommands.materialsExport(id, request, output));
}
export async function copyMaterialSvg(asset: MaterialRef, size: number, color: string): Promise<string> {
  desktop();
  return wrapSpecta(spectaCommands.materialsCopySvg(asset, size, color));
}
export async function copyMaterialPng(asset: MaterialRef, longEdge: number, color: string): Promise<void> {
  desktop();
  return wrapSpectaVoid(spectaCommands.materialsCopyPng(asset, longEdge, color));
}

export async function sketchPack(collection: string): Promise<ArrayBuffer> {
  desktop();
  return wrapSpecta(spectaCommands.materialsSketchPack(collection)) as Promise<ArrayBuffer>;
}
export async function resolveMaterials(items: MaterialRef[]): Promise<MaterialItem[]> {
  desktop();
  return wrapSpecta(spectaCommands.materialsResolve(items));
}

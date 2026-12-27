import { Channel } from "@tauri-apps/api/core";
import { wrapSpectaVoid } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools-constants";
import { cancelMaterialTask } from "@/lib/materials";
import type {
  MaterialExportResult,
  MaterialLogoPrepared,
  MaterialLogoRef,
  MaterialLogoSearchRequest,
  MaterialLogoSearchResult,
  MaterialProgress,
} from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
export type { MaterialLogo, MaterialLogoPrepared, MaterialLogoSearchResult } from "@/lib/generated/specta-bindings";
export const LOGO_SOURCES = [
  { id: "svgl", name: "Svgl" },
  { id: "svg-logos", name: "SVG Logos" },
  { id: "lobehub", name: "LobeHub Icons" },
] as const;
export const logoKey = (asset: MaterialLogoRef) => JSON.stringify([asset.source, asset.revision, asset.id]);
export const logoPreview = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
function desktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中搜索和下载 Logo。");
}
async function cancellable<T>(run: (id: string) => Promise<T>, signal: AbortSignal): Promise<T> {
  desktop();
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const cancel = () => {
    void cancelMaterialTask(id).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await run(id);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export function searchMaterialLogos(
  request: MaterialLogoSearchRequest,
  signal: AbortSignal,
  progress: (event: MaterialProgress) => void,
): Promise<MaterialLogoSearchResult> {
  const output = new Channel<MaterialProgress>();
  output.onmessage = (event) => {
    if (!signal.aborted) progress(event);
  };
  return cancellable((id) => wrapSpecta(spectaCommands.materialsLogosSearch(id, request, output)), signal);
}
export function prepareMaterialLogo(asset: MaterialLogoRef, signal: AbortSignal): Promise<MaterialLogoPrepared> {
  return cancellable(
    (id) => wrapSpecta(spectaCommands.materialsLogosPrepare(id, asset)) as Promise<MaterialLogoPrepared>,
    signal,
  );
}
export function downloadMaterialLogo(
  id: string,
  asset: MaterialLogoRef,
  format: "svg" | "png",
  size: number,
): Promise<MaterialExportResult | null> {
  desktop();
  return wrapSpecta(spectaCommands.materialsLogosDownload(id, asset, format, size));
}
export function copyMaterialLogoPng(asset: MaterialLogoRef, size: number): Promise<void> {
  desktop();
  return wrapSpectaVoid(spectaCommands.materialsLogosCopyPng(asset, size));
}

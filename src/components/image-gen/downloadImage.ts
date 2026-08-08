import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { base64ToUint8Array } from "@/lib/base64";
import {
  detectImageFormatFromBytes,
  formatToExtension,
  imageHasAlphaChannel,
  saveExtensionsForImage,
} from "@/lib/image-format";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { isTauriRuntime } from "@/lib/tools";
import * as api from "@/lib/tauri-commands";
import type { GeneratedImageDto } from "@/lib/tauri-commands";

function downloadBytes(bytes: Uint8Array, mime: string, filename: string) {
  const blob = new Blob([Uint8Array.from(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function ensureExtension(filename: string, ext: string): string {
  const base = filename.replace(/\.[^./\\]+$/, "");
  return `${base || "image"}.${ext}`;
}

/** 在 Tauri 内弹出保存对话框并注册写入白名单 */
export async function pickSavePath(defaultName: string, extensions: string[] = ["png"]): Promise<string | null> {
  let savePath: string | null = null;
  const filterLabel = extensions.includes("py")
    ? "Python 脚本"
    : extensions.includes("json")
      ? "JSON"
      : extensions.includes("png") && extensions.includes("webp")
        ? "PNG / WebP 图片"
        : extensions.includes("jpg")
          ? "图片"
          : "PNG 图片";
  try {
    savePath = await saveDialog({
      defaultPath: defaultName,
      filters: [{ name: filterLabel, extensions }],
    });
  } catch {
    savePath = null;
  }
  if (!savePath) savePath = await api.pickSaveFileForDecode(defaultName);
  if (!savePath) return null;
  await api.syncFileSaveAllowlist(savePath);
  return savePath;
}

export async function saveImageWithDialog(
  image: GeneratedImageDto,
  defaultName: string,
  options?: { requestedTransparent?: boolean },
) {
  const bytes = base64ToUint8Array(image.b64);
  const detected = detectImageFormatFromBytes(bytes);
  const ext = formatToExtension(image.output_format ?? detected.ext);
  const filename = ensureExtension(defaultName, ext);
  const extensions = saveExtensionsForImage(detected, image.output_format, options?.requestedTransparent);
  const hasAlpha = imageHasAlphaChannel(bytes);

  if (isTauriRuntime()) {
    const savePath = await pickSavePath(filename, extensions);
    if (!savePath) return false;
    const finalPath = savePath.includes(".") ? savePath : `${savePath}.${ext}`;
    if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
    await api.writeBase64ToFile(image.b64, finalPath);
    return { saved: true, hasAlpha };
  }
  downloadBytes(bytes, detected.mime, filename);
  return { saved: true, hasAlpha };
}

export async function downloadGeneratedImage(
  image: GeneratedImageDto,
  index: number,
  prefix = "gpt-image",
  options?: { requestedTransparent?: boolean },
) {
  try {
    const ext = formatToExtension(image.output_format);
    const name = `${prefix}-${index + 1}.${ext}`;
    const result = await saveImageWithDialog(image, name, options);
    if (result === false) return;
    if (options?.requestedTransparent && !result.hasAlpha) {
      notifyOperationSuccess("已保存", `${name} · 文件无透明通道，请确认网关是否支持 background=transparent`);
      return;
    }
    notifyOperationSuccess("已保存", result.hasAlpha ? `${name} · 含透明通道` : name);
  } catch (err) {
    notifyOperationError("下载失败", err);
  }
}

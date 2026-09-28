import { open, save } from "@tauri-apps/plugin-dialog";
import { base64ToUint8Array } from "@/lib/base64";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { bytesToBase64, downloadBytes } from "@/lib/visual/image-io";

export async function pickFontFile(): Promise<{ buffer: ArrayBuffer; name: string } | null> {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "字体文件", extensions: ["ttf", "otf", "ttc", "otc", "woff", "woff2"] }],
  });
  if (!path || Array.isArray(path)) return null;
  return readFontPath(path);
}

export async function readFontPath(path: string): Promise<{ buffer: ArrayBuffer; name: string }> {
  await api.syncFileReadAllowlist(path);
  const bytes = base64ToUint8Array(await api.encodeFileAsBase64(path, false));
  return { buffer: Uint8Array.from(bytes).buffer, name: path.split(/[\\/]/).at(-1) || "font" };
}

export async function saveFontArtifact(name: string, content: string | Uint8Array, mime: string): Promise<boolean> {
  if (isTauriRuntime()) {
    const path = await save({
      defaultPath: name,
      filters: [{ name: "导出文件", extensions: [name.split(".").at(-1)!] }],
    });
    if (!path) return false;
    await api.syncFileSaveAllowlist(path);
    if (typeof content === "string") await api.writeTextToFile(content, path);
    else await api.writeBase64ToFile(bytesToBase64(content), path);
  } else return downloadBytes(typeof content === "string" ? new TextEncoder().encode(content) : content, mime, name);
  return true;
}

export async function svgToPng(svg: string, width: number, height: number): Promise<Uint8Array> {
  if (width > 16384 || height > 16384 || width * height > 32_000_000)
    throw new Error("PNG 画布过大，请缩短文本或降低字号；也可以导出 SVG");
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建 PNG 画布");
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("PNG 编码失败"))), "image/png"),
    );
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

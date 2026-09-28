import { save } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "@/lib/tools";
import { syncFileSaveAllowlist, writeBase64ToFile } from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";

let saveQueue: Promise<unknown> = Promise.resolve();
async function saveBlob(blob: Blob, filename: string): Promise<boolean> {
  let pending: string | number | undefined;
  try {
    // Match the existing native file writer limit before allocating a base64 copy.
    if (blob.size > 64 * 1024 * 1024) throw new Error("导出文件超过 64 MB，请缩小导出范围后重试。");
    const path = await save({ title: "保存导出文件", defaultPath: filename });
    if (!path) {
      toast.info("已取消保存", filename);
      return false;
    }
    pending = toast.loading("正在保存文件…");
    await syncFileSaveAllowlist(path);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    await writeBase64ToFile(btoa(chunks.join("")), path);
    toast.success("文件已保存", path);
    return true;
  } catch (error) {
    toast.error("保存失败", error instanceof Error ? error.message : String(error));
    return false;
  } finally {
    if (pending !== undefined) toast.dismiss(pending);
  }
}

/** Native saves report the actual write result; browser downloads only report dispatch. */
export function downloadBlob(blob: Blob, filename: string): Promise<boolean> {
  if (isTauriRuntime()) {
    const result = saveQueue.then(() => saveBlob(blob, filename));
    saveQueue = result;
    return result;
  }
  let url: string | undefined;
  let anchor: HTMLAnchorElement | undefined;
  try {
    url = URL.createObjectURL(blob);
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    toast.info("已提交浏览器下载", filename);
  } catch (error) {
    toast.error("下载失败", error instanceof Error ? error.message : String(error));
    return Promise.resolve(false);
  } finally {
    anchor?.remove();
    if (url !== undefined) {
      const objectUrl = url;
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
  }
  return Promise.resolve(true);
}

export function downloadBytes(bytes: Uint8Array, mime: string | null, filename: string): Promise<boolean> {
  return downloadBlob(new Blob([Uint8Array.from(bytes)], { type: mime || "application/octet-stream" }), filename);
}

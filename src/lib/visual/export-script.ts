import { pickSavePath } from "@/components/image-gen/downloadImage";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { downloadBytes } from "@/lib/visual/image-io";

/** Save a Python OpenCV script via Tauri dialog or browser download. */
export async function exportOpenCvScript(filename: string, content: string): Promise<void> {
  const name = filename.endsWith(".py") ? filename : `${filename}.py`;
  try {
    if (isTauriRuntime()) {
      const savePath = await pickSavePath(name, ["py"]);
      if (!savePath) return;
      const finalPath = savePath.toLowerCase().endsWith(".py") ? savePath : `${savePath}.py`;
      await api.syncFileSaveAllowlist(finalPath);
      await api.writeTextToFile(content, finalPath);
      notifyOperationSuccess("OpenCV 脚本已保存", name);
      return;
    }
    downloadBytes(new TextEncoder().encode(content), "text/x-python", name);
    notifyOperationSuccess("已下载", name);
  } catch (e) {
    notifyOperationError("导出脚本失败", e);
  }
}

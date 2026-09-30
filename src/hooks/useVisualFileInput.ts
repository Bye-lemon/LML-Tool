import { resolvePath } from "@/lib/base64";
import { notifyOperationError } from "@/lib/feedback";
import { readPathBytes } from "@/lib/native-file-io";
import { isTauriRuntime } from "@/lib/tools";
import { basenameFromPath, classifyImageName, VISUAL_IMAGE_EXTENSIONS } from "@/lib/visual/image-io";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useCallback } from "react";
import { useLatestTask } from "./useLatestTask";

/** Shared single-image import used by the native picker and browser dropzone. */
export function useVisualFileInput(loadBytes: (bytes: Uint8Array, name: string, signal: AbortSignal) => Promise<void>) {
  const { begin, cancel: cancelLoad } = useLatestTask();
  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      const signal = begin();
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        signal.throwIfAborted();
        await loadBytes(bytes, file.name, signal);
      } catch (e) {
        if (!signal.aborted) notifyOperationError("加载失败", e);
      }
    },
    [loadBytes, begin],
  );

  const pickNative = useCallback(async () => {
    if (!isTauriRuntime()) return;
    const signal = begin();
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
      });
      signal.throwIfAborted();
      if (!picked) return;
      const path = resolvePath(picked);
      const bytes = await readPathBytes(path);
      signal.throwIfAborted();
      await loadBytes(bytes, basenameFromPath(path), signal);
    } catch (e) {
      if (!signal.aborted) notifyOperationError("打开失败", e);
    }
  }, [loadBytes, begin]);
  return { loadFiles, pickNative, cancelLoad };
}

import { useCallback, useState } from "react";
import { notifyOperationError } from "@/lib/feedback";
import { classifyImageName } from "./image-io";
import { loadVisualImage, type LoadedVisualImage } from "./visual-worker-client";
import { yieldToMain } from "./yield-main";

export interface VisualSourceState {
  source: ImageData | null;
  previewSource: ImageData | null;
  previewScale: number;
  fileLabel: string | null;
  loading: boolean;
  status: string;
  setStatus: (s: string) => void;
  clear: () => void;
  loadBytes: (bytes: Uint8Array, name: string) => Promise<LoadedVisualImage | null>;
  loadFiles: (fileList: FileList | File[]) => Promise<void>;
}

/** Shared image source state: worker decode + preview downscale + loading flag. */
export function useVisualSource(idleStatus = "选择图片开始"): VisualSourceState {
  const [source, setSource] = useState<ImageData | null>(null);
  const [previewSource, setPreviewSource] = useState<ImageData | null>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(idleStatus);

  const clear = useCallback(() => {
    setSource(null);
    setPreviewSource(null);
    setPreviewScale(1);
    setFileLabel(null);
    setLoading(false);
    setStatus(idleStatus);
  }, [idleStatus]);

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    setLoading(true);
    setStatus(`正在解码 · ${name}`);
    await yieldToMain();
    try {
      const loaded = await loadVisualImage(bytes, name, 960);
      await yieldToMain();
      setSource(loaded.full);
      setPreviewSource(loaded.preview);
      setPreviewScale(loaded.scale);
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${loaded.full.width}×${loaded.full.height}`);
      return loaded;
    } catch (e) {
      notifyOperationError("加载失败", e);
      setStatus(`加载失败 · ${name}`);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      setLoading(true);
      setStatus(`正在读取 · ${file.name}`);
      await yieldToMain();
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await loadBytes(bytes, file.name);
      } catch (e) {
        notifyOperationError("加载失败", e);
        setLoading(false);
      }
    },
    [loadBytes],
  );

  return {
    source,
    previewSource,
    previewScale,
    fileLabel,
    loading,
    status,
    setStatus,
    clear,
    loadBytes,
    loadFiles,
  };
}

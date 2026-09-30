import { isTauriRuntime } from "@/lib/tools";
import { decodeImageBytes } from "@/lib/visual/image-io";
import type { VisualInput, VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useState } from "react";
import { useVisualFileInput } from "./useVisualFileInput";
import { useVisualState } from "./useVisualWorkbench";

/** Single-image source state shared by file imports and workspace transfers. */
export function useVisualSource(toolId: string) {
  const [source, storeSource] = useVisualState<ImageData | null>(toolId, "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>(toolId, "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>(toolId, "sourceKind", "image");
  const [status, setStatus] = useVisualState(toolId, "status", "");
  const [dropActive, setDropActive] = useState(false);
  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const { imageData } = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      storeSource(imageData);
      setSourceKind("image");
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${imageData.width}×${imageData.height}`);
    },
    [storeSource, setSourceKind, setFileLabel, setStatus],
  );
  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);
  const setSource = useCallback(
    (next: ImageData | null) => {
      cancelLoad();
      storeSource(next);
    },
    [cancelLoad, storeSource],
  );
  const input: VisualInput = {
    id: "source",
    label: "输入图像",
    accept: ["image", "binary-mask"],
    receive: (asset) => {
      setSource(asset.image);
      setSourceKind(asset.kind);
      setFileLabel(asset.label);
    },
  };
  const dropzone = {
    active: dropActive,
    hasImage: !!source,
    label: fileLabel,
    useNativePicker: isTauriRuntime(),
    onNativePick: () => void pickNative(),
    onDragState: setDropActive,
    onFiles: (files: FileList | File[]) => void loadFiles(files),
  };
  return { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone };
}

import { writePathBytes } from "@/lib/native-file-io";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { downloadEnvelopeJson, prepareEnvelopeSave, type VisualExportEnvelope } from "./export-schema";
import { downloadBytes } from "./image-io";

/** Preserve native path authorization and report cancellation without a success toast. */
export async function saveEnvelope(
  envelope: VisualExportEnvelope,
  _downloadDescription?: string,
  errorTitle = "保存参数失败",
): Promise<void> {
  try {
    if (isTauriRuntime()) {
      const { text, suggestedName } = prepareEnvelopeSave(envelope);
      const path = await pickSavePath(suggestedName, ["json"]);
      if (!path) return;
      const finalPath = path.includes(".") ? path : `${path}.json`;
      await syncFileSaveAllowlist(finalPath);
      await writeTextToFile(text, finalPath);
      notifyOperationSuccess("参数已保存");
    } else {
      await downloadEnvelopeJson(envelope);
    }
  } catch (error) {
    notifyOperationError(errorTitle, error);
  }
}

/** Save already encoded PNG bytes; callers own processing and error reporting. */
export async function savePngBytes(bytes: Uint8Array, name: string): Promise<void> {
  if (isTauriRuntime()) {
    const path = await pickSavePath(name, ["png"]);
    if (!path) return;
    const finalPath = path.includes(".") ? path : `${path}.png`;
    if (finalPath !== path) await syncFileSaveAllowlist(finalPath);
    await writePathBytes(finalPath, bytes);
    notifyOperationSuccess("已保存", name);
  } else {
    await downloadBytes(bytes, "image/png", name);
  }
}

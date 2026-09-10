import { useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError } from "@/lib/feedback";
import { readFileAsText, syncFileReadAllowlist } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

/** Parameter imports use the same entry, scope and validation for picker and drop. */
export function VisualJsonImport({
  onImport,
  label = "导入 JSON",
}: {
  onImport: (text: string) => void | Promise<void>;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const run = async (read: () => Promise<string | null>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const text = await read();
      if (text !== null) await onImport(text);
    } catch (error) {
      notifyOperationError("导入 JSON 失败", error);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <FileDropzone
      variant="button"
      label={label}
      accept="application/json,.json"
      disabled={busy}
      onFiles={(files) => void run(() => files[0].text())}
      onNativePick={
        isTauriRuntime()
          ? () =>
              void run(async () => {
                const picked = await open({ multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
                if (!picked) return null;
                const path = resolvePath(picked);
                if (!path.toLowerCase().endsWith(".json")) throw new Error("请选择 JSON 文件。");
                await syncFileReadAllowlist(path);
                return readFileAsText(path);
              })
          : undefined
      }
    />
  );
}

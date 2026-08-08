import { useEffect, useRef } from "react";
import { FileImage, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ScanSourceKind } from "@/lib/look-scanned";

interface LookScannedDropzoneProps {
  active: boolean;
  hasDocument: boolean;
  kind: ScanSourceKind | null;
  fileLabel: string | null;
  onDragState: (active: boolean) => void;
  onFiles: (files: FileList | File[]) => void;
  /** When true, click uses onNativePick instead of the hidden file input (Tauri dialog). */
  useNativePicker?: boolean;
  onNativePick?: () => void;
  disabled?: boolean;
}

export function LookScannedDropzone({
  active,
  hasDocument,
  kind,
  fileLabel,
  onDragState,
  onFiles,
  useNativePicker,
  onNativePick,
  disabled,
}: LookScannedDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hasDocument && inputRef.current) inputRef.current.value = "";
  }, [hasDocument]);

  const openPicker = () => {
    if (disabled) return;
    if (useNativePicker) {
      onNativePick?.();
      return;
    }
    inputRef.current?.click();
  };

  return (
    <div
      className={cn(
        "border-border/80 bg-muted/20 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
        active && "border-foreground/40 bg-muted/40",
        disabled && "pointer-events-none opacity-50",
      )}
      onDragEnter={(e) => {
        e.preventDefault();
        onDragState(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragState(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        onDragState(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDragState(false);
        if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files);
      }}
      onClick={openPicker}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept=".pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        multiple
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
        }}
      />
      {kind === "pdf" ? (
        <FileText className="text-muted-foreground h-8 w-8" />
      ) : (
        <FileImage className="text-muted-foreground h-8 w-8" />
      )}
      <div className="text-sm font-medium">{hasDocument ? fileLabel || "已加载" : "拖拽或点击选择"}</div>
      <p className="text-muted-foreground max-w-xs text-xs leading-relaxed">
        支持单个 PDF，或一张/多张图片（png / jpg / webp）。同一次不要混选 PDF 与图片。
      </p>
    </div>
  );
}

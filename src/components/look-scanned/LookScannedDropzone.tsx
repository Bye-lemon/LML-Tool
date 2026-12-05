import { FileImage, FileText } from "@/components/ui/fluent-icons";
import { FileDropzone } from "@/components/ui/file-dropzone";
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
  return (
    <FileDropzone
      label={hasDocument ? fileLabel || "已加载文档" : "选择 PDF 或图片"}
      icon={kind === "pdf" ? <FileText className="size-7" /> : <FileImage className="size-7" />}
      hint="单个 PDF 或多张 PNG / JPG / WebP；两者不能混选。"
      accept=".pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
      multiple
      disabled={disabled}
      active={active}
      onDragState={onDragState}
      onNativePick={useNativePicker ? onNativePick : undefined}
      onFiles={onFiles}
    />
  );
}

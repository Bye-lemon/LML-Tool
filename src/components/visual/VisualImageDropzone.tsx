import { FileImage } from "@/components/ui/fluent-icons";
import { FileDropzone } from "@/components/ui/file-dropzone";

interface VisualImageDropzoneProps {
  active: boolean;
  hasImage: boolean;
  label: string | null;
  imageLabel?: string;
  multiple?: boolean;
  hint?: string;
  disabled?: boolean;
  useNativePicker?: boolean;
  onNativePick?: () => void;
  onDragState: (active: boolean) => void;
  onFiles: (files: FileList | File[]) => void;
}

export function VisualImageDropzone({
  active,
  hasImage,
  label,
  imageLabel,
  multiple = false,
  hint = "支持 png / jpg / webp / bmp",
  disabled,
  useNativePicker,
  onNativePick,
  onDragState,
  onFiles,
}: VisualImageDropzoneProps) {
  return (
    <FileDropzone
      label={
        imageLabel
          ? hasImage
            ? `${imageLabel} · ${label || "已加载图片"}`
            : `选择${imageLabel}`
          : hasImage
            ? label || "已加载图片"
            : "选择图片"
      }
      icon={<FileImage className="text-muted-foreground size-7" />}
      hint={hint}
      accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
      multiple={multiple}
      disabled={disabled}
      active={active}
      onDragState={onDragState}
      onNativePick={useNativePicker ? onNativePick : undefined}
      onFiles={onFiles}
    />
  );
}

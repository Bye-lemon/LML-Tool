import { useEffect, useRef } from "react";
import { FileImage } from "lucide-react";
import { cn } from "@/lib/utils";

interface VisualImageDropzoneProps {
  active: boolean;
  hasImage: boolean;
  label: string | null;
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
  multiple = false,
  hint = "支持 png / jpg / webp / bmp",
  disabled,
  useNativePicker,
  onNativePick,
  onDragState,
  onFiles,
}: VisualImageDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hasImage && inputRef.current) inputRef.current.value = "";
  }, [hasImage]);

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
        "border-border/80 bg-muted/20 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors",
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
        accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
        multiple={multiple}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
        }}
      />
      <FileImage className="text-muted-foreground h-7 w-7" />
      <div className="text-sm font-medium">{hasImage ? label || "已加载" : "拖拽或点击选择图片"}</div>
      <p className="text-muted-foreground max-w-xs text-xs leading-relaxed">{hint}</p>
    </div>
  );
}

import { useEffect, useRef, type MouseEvent } from "react";
import { FileImage, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface VisualImageDropzoneProps {
  active: boolean;
  hasImage: boolean;
  label: string | null;
  multiple?: boolean;
  /** Show a secondary control to pick a folder of images. */
  allowFolder?: boolean;
  hint?: string;
  disabled?: boolean;
  useNativePicker?: boolean;
  onNativePick?: () => void;
  onNativeFolderPick?: () => void;
  onDragState: (active: boolean) => void;
  onFiles: (files: FileList | File[]) => void;
  /** Browser-only folder selection via webkitdirectory. */
  onFolderFiles?: (files: FileList | File[]) => void;
}

export function VisualImageDropzone({
  active,
  hasImage,
  label,
  multiple = false,
  allowFolder = false,
  hint = "支持 png / jpg / webp / bmp",
  disabled,
  useNativePicker,
  onNativePick,
  onNativeFolderPick,
  onDragState,
  onFiles,
  onFolderFiles,
}: VisualImageDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!hasImage && inputRef.current) inputRef.current.value = "";
    if (!hasImage && folderInputRef.current) folderInputRef.current.value = "";
  }, [hasImage]);

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el || !allowFolder) return;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, [allowFolder]);

  const openPicker = () => {
    if (disabled) return;
    if (useNativePicker) {
      onNativePick?.();
      return;
    }
    inputRef.current?.click();
  };

  const openFolderPicker = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    if (useNativePicker) {
      onNativeFolderPick?.();
      return;
    }
    folderInputRef.current?.click();
  };

  return (
    <div className="flex flex-col gap-2">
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
        {allowFolder ? (
          <input
            ref={folderInputRef}
            type="file"
            className="hidden"
            multiple
            onChange={(e) => {
              if (e.target.files?.length) (onFolderFiles ?? onFiles)(e.target.files);
            }}
          />
        ) : null}
        <FileImage className="text-muted-foreground h-7 w-7" />
        <div className="text-sm font-medium">
          {hasImage ? label || "已加载" : multiple ? "拖拽或点击选择图片（可多选）" : "拖拽或点击选择图片"}
        </div>
        <p className="text-muted-foreground max-w-xs text-xs leading-relaxed">{hint}</p>
      </div>
      {allowFolder ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          disabled={disabled}
          onClick={openFolderPicker}
        >
          <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
          选择文件夹
        </Button>
      ) : null}
    </div>
  );
}

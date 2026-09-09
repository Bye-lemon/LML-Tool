import { useId, useRef, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface FileDropzoneProps {
  label: string;
  inputLabel?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  icon?: ReactNode;
  className?: string;
  active?: boolean;
  onDragState?: (active: boolean) => void;
  onNativePick?: () => void;
  onFiles: (files: File[]) => void;
}

/** Shared shadcn Button/Input composition; picker and drop use the same validation. */
export function FileDropzone({
  label,
  inputLabel,
  accept,
  multiple = false,
  disabled = false,
  hint,
  icon,
  className,
  active,
  onDragState,
  onNativePick,
  onFiles,
}: FileDropzoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const dragState = (value: boolean) => {
    setDragging(value);
    onDragState?.(value);
  };
  const receive = (files: File[]) => {
    if (disabled || !files.length) return;
    if (!multiple && files.length > 1) {
      setError("请一次选择一个文件。");
      return;
    }
    const types = accept
      ?.toLowerCase()
      .split(",")
      .map((type) => type.trim())
      .filter(Boolean);
    if (
      types?.length &&
      files.some(
        (file) =>
          !types.some((type) =>
            type.startsWith(".")
              ? file.name.toLowerCase().endsWith(type)
              : type.endsWith("/*")
                ? file.type.toLowerCase().startsWith(type.slice(0, -1))
                : file.type.toLowerCase() === type,
          ),
      )
    ) {
      setError(`不支持的文件格式；可接受 ${accept}。`);
      return;
    }
    setError("");
    onFiles(files);
  };
  return (
    <div
      data-focus-region={label}
      aria-label={label}
      tabIndex={-1}
      className={cn("min-w-0 space-y-2", className)}
      onDragEnter={(event) => {
        event.preventDefault();
        if (!disabled && event.dataTransfer.types.includes("Files")) {
          depth.current++;
          dragState(true);
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        if (--depth.current <= 0) {
          depth.current = 0;
          dragState(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        depth.current = 0;
        dragState(false);
        receive(Array.from(event.dataTransfer.files));
      }}
    >
      <Input
        ref={input}
        type="file"
        className="hidden"
        tabIndex={-1}
        aria-label={inputLabel ?? label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          receive(files);
        }}
      />
      <Button
        data-workbench-command="open"
        aria-keyshortcuts="Control+O"
        title={`${label}（Ctrl+O）`}
        type="button"
        variant="outline"
        disabled={disabled}
        aria-label={label}
        aria-describedby={hint || error ? id : undefined}
        className={cn(
          "bg-muted/20 hover:bg-muted/40 grid h-auto w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border-dashed px-4 py-3 text-left whitespace-normal shadow-none",
          !disabled && (active ?? dragging) && "border-foreground/40 bg-muted/40",
        )}
        onClick={() => {
          if (!disabled) {
            setError("");
            if (onNativePick) onNativePick();
            else input.current?.click();
          }
        }}
      >
        <span className="text-muted-foreground row-span-2">
          {icon ?? <Upload className="size-5" aria-hidden="true" />}
        </span>
        <span className="max-w-full text-sm font-medium break-all">{label}</span>
        <span className="text-muted-foreground text-xs font-normal">拖拽文件到此处，或点击选择</span>
      </Button>
      {(hint || error) && (
        <div id={id} className="text-muted-foreground text-xs leading-relaxed">
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : (
            hint
          )}
        </div>
      )}
    </div>
  );
}

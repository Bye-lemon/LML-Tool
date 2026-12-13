import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  createFileInputController,
  type FileRejection,
} from "@ui-sdk/react/file-input";
import { buttonVariants } from "@/components/ui/button";
import { Upload } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

interface FileDropzoneProps {
  label: string;
  inputLabel?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  accessory?: ReactNode;
  icon?: ReactNode;
  className?: string;
  variant?: "area" | "button";
  active?: boolean;
  onDragState?: (active: boolean) => void;
  onNativePick?: () => void;
  onFiles: (files: File[]) => void;
}

const silentAnnouncement = () => null;

function rejectionMessage(accept: string | undefined, rejected: FileRejection[]) {
  if (rejected.some((item) => item.reasons.includes("file-type"))) {
    return accept ? `不支持的文件格式；可接受 ${accept}。` : "不支持的文件格式。";
  }
  if (rejected.some((item) => item.reasons.includes("too-many-files"))) {
    return "请一次选择一个文件。";
  }
  return "无法添加该文件。";
}

/** Reports the SDK drag state to callers that keep their own highlight. */
function DragReporter({ active, onChange }: { active: boolean; onChange?: (active: boolean) => void }) {
  const latest = useRef(onChange);
  const first = useRef(true);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    latest.current?.(active);
  }, [active]);
  return null;
}

/**
 * File choice, drop and paste through the UI SDK file-input. The primitive never holds the
 * files: every accepted batch goes to `onFiles` and the change is canceled, so callers stay
 * the single owner of the value and a rejected batch never leaks a partial selection.
 */
export function FileDropzone({
  label,
  inputLabel,
  accept,
  multiple = false,
  disabled = false,
  hint,
  accessory,
  icon,
  className,
  variant = "area",
  active,
  onDragState,
  onNativePick,
  onFiles,
}: FileDropzoneProps) {
  const [error, setError] = useState("");
  const [controller] = useState(createFileInputController);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  // The SDK reports the change before onReject for the same drop; remember the event we already
  // answered so onReject does not overwrite the message or repeat the work.
  const handledEvent = useRef<Event | null>(null);

  // The SDK marks its native input aria-hidden and has no hook for its name; keep inputLabel working.
  useEffect(() => {
    const input = root.current?.querySelector<HTMLInputElement>("input[type='file']");
    input?.setAttribute("aria-label", inputLabel ?? label);
    // The SDK clips the input and disables its pointer events; testing and keyboard flows open it.
    if (input) input.style.pointerEvents = "auto";
  }, [inputLabel, label]);

  return (
    <FileInput
      ref={root}
      controller={controller}
      accept={accept}
      multiple={multiple}
      disabled={disabled}
      announcement={silentAnnouncement}
      className={cn("min-w-0", className)}
      data-focus-region={label}
      aria-label={label}
      tabIndex={-1}
      onDropCapture={(event) => {
        const data = event.dataTransfer;
        if (!data?.files.length || Array.from(data.types ?? []).includes("Files")) return;
        // Some embedded and synthetic drops omit the "Files" type browsers add; take them here so
        // the SDK never sees a drop it would ignore. The SDK still validates and reports the batch.
        event.preventDefault();
        event.stopPropagation();
        controller.addFiles(Array.from(data.files), { reason: "drop" });
      }}
      onValueChange={(_value, details) => {
        if (details.reason !== "picker" && details.reason !== "drop" && details.reason !== "paste") return;
        handledEvent.current = details.event ?? null;
        const batch = [...details.added, ...details.rejected.map((item) => item.file)];
        if (!multiple && batch.length > 1) {
          setError("请一次选择一个文件。");
          details.cancel();
          return;
        }
        if (details.rejected.length) {
          setError(rejectionMessage(accept, details.rejected));
          details.cancel();
          return;
        }
        setError("");
        if (details.added.length) onFiles(details.added);
        // Keep the SDK value empty: the caller owns the files, so picking the same file again still reports it.
        details.cancel();
      }}
      onReject={(rejected, details) => {
        if (details.event && handledEvent.current === details.event) return;
        setError(rejectionMessage(accept, rejected));
      }}
    >
      <FileInputDropzone className="space-y-2">
        {(zone) => {
          const highlighted = !disabled && (active ?? zone.dragging);
          return (
            <>
              <DragReporter active={zone.dragging} onChange={onDragState} />
              <div className={cn(accessory && "flex items-center gap-1")}>
                <FileInputTrigger
                  type="button"
                  data-workbench-command={variant === "area" ? "open" : undefined}
                  aria-keyshortcuts={variant === "area" ? "Control+O" : undefined}
                  title={variant === "area" ? label + "（Ctrl+O）" : label}
                  aria-label={label}
                  aria-describedby={hint || error ? id : undefined}
                  className={cn(
                    buttonVariants({ variant: "outline", size: variant === "button" ? "sm" : "default" }),
                    variant === "area" &&
                      "bg-muted/20 hover:bg-muted/40 grid h-auto w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border-dashed px-4 py-3 text-left whitespace-normal shadow-none",
                    highlighted && "border-foreground/40 bg-muted/40",
                  )}
                  onClick={(event) => {
                    if (disabled) return;
                    setError("");
                    if (onNativePick) {
                      event.preventDefault();
                      onNativePick();
                    }
                  }}
                >
                  <span className={variant === "area" ? "text-muted-foreground row-span-2" : undefined}>
                    {icon ?? <Upload className="size-5" aria-hidden="true" />}
                  </span>
                  <span className={variant === "area" ? "max-w-full text-sm font-medium break-all" : undefined}>
                    {label}
                  </span>
                  {variant === "area" && (
                    <span className="text-muted-foreground text-xs font-normal">拖拽文件到此处，或点击选择</span>
                  )}
                </FileInputTrigger>
                {accessory}
              </div>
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
            </>
          );
        }}
      </FileInputDropzone>
    </FileInput>
  );
}

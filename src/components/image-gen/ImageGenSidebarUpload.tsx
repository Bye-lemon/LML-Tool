import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ImagePlus, X } from "@/components/ui/fluent-icons";
import { IMAGE_FILTERS } from "@/components/image-gen/imageGenConstants";
import { MAX_IMAGE_ATTACHMENTS } from "@/components/image-gen/imageGenTypes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { notifyOperationError } from "@/lib/feedback";
import { encodeFileAsBase64, syncFileReadAllowlist } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

function resolveDialogPath(file: string | string[] | null): string[] {
  if (!file) return [];
  return Array.isArray(file) ? file.filter(Boolean) : [file];
}

function basename(path: string): string {
  return path.split(/[/\\]/).pop() ?? path;
}

interface ThumbProps {
  path: string;
  onRemove: () => void;
  disabled?: boolean;
}

function UploadThumb({ path, onRemove, disabled }: ThumbProps) {
  const [thumb, setThumb] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void syncFileReadAllowlist(path)
      .then(() => encodeFileAsBase64(path, true))
      .then((dataUrl) => {
        if (!cancelled) setThumb(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setThumb(null);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  return (
    <div className="bg-muted/40 flex items-center gap-1.5 rounded-lg border p-1" title={path}>
      <div className="bg-background h-10 w-10 shrink-0 overflow-hidden rounded-md border">
        {thumb ? (
          <img src={thumb} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="text-muted-foreground flex h-full w-full items-center justify-center text-[10px]">…</div>
        )}
      </div>
      <span className="min-w-0 flex-1 truncate text-xs">{basename(path)}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="press-feedback h-8 w-8 shrink-0"
        disabled={disabled}
        onClick={onRemove}
        tooltip="移除"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

interface ImageGenSidebarUploadProps {
  label: string;
  paths: string[];
  onPathsChange: (paths: string[]) => void;
  disabled?: boolean;
}

export function ImageGenSidebarUpload({ label, paths, onPathsChange, disabled }: ImageGenSidebarUploadProps) {
  const appendPaths = (incoming: string[]) => {
    if (incoming.length === 0) return;
    const merged = [...paths];
    for (const p of incoming) {
      if (merged.length >= MAX_IMAGE_ATTACHMENTS) break;
      if (!merged.includes(p)) merged.push(p);
    }
    onPathsChange(merged);
  };

  const pickImages = async () => {
    if (!isTauriRuntime()) {
      notifyOperationError("不可用", "请在 Tauri 桌面端使用文件选择。");
      return;
    }
    try {
      const picked = await openDialog({
        multiple: true,
        directory: false,
        filters: IMAGE_FILTERS,
      });
      const next = resolveDialogPath(picked).slice(0, MAX_IMAGE_ATTACHMENTS);
      if (next.length > 0) appendPaths(next);
    } catch (err) {
      notifyOperationError("选择图片失败", err);
    }
  };

  return (
    <div className="space-y-2 border-t pt-4">
      <Label>{label}</Label>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="press-feedback w-full gap-2"
        disabled={disabled || paths.length >= MAX_IMAGE_ATTACHMENTS}
        onClick={() => void pickImages()}
      >
        <ImagePlus className="h-4 w-4" />
        选择图片
      </Button>
      {paths.length > 0 ? (
        <div className="space-y-1.5">
          {paths.map((path) => (
            <UploadThumb
              key={path}
              path={path}
              disabled={disabled}
              onRemove={() => onPathsChange(paths.filter((p) => p !== path))}
            />
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-full text-xs"
            disabled={disabled}
            onClick={() => onPathsChange([])}
          >
            清除全部
          </Button>
        </div>
      ) : null}
    </div>
  );
}

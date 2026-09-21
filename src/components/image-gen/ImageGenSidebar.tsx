import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Paintbrush } from "lucide-react";
import { ImageGenSidebarUpload } from "@/components/image-gen/ImageGenSidebarUpload";
import {
  ASPECT_RATIO_OPTIONS,
  BACKGROUND_OPTIONS,
  COUNT_OPTIONS,
  MASK_FILTERS,
  OUTPUT_FORMAT_OPTIONS,
  QUALITY_OPTIONS,
} from "@/components/image-gen/imageGenConstants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { notifyOperationError } from "@/lib/feedback";
import { isTauriRuntime } from "@/lib/tools";
import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";

function resolveDialogPath(file: string | string[] | null): string[] {
  if (!file) return [];
  return Array.isArray(file) ? file.filter(Boolean) : [file];
}

interface ImageGenSidebarProps {
  mode: ImageGenMode;
  serviceId: string;
  onServiceIdChange: (value: string) => void;
  services: Array<{ id: string; label: string; model: string }>;
  quality: string;
  onQualityChange: (value: string) => void;
  aspectRatio: string;
  onAspectRatioChange: (value: string) => void;
  count: string;
  onCountChange: (value: string) => void;
  background: string;
  onBackgroundChange: (value: string) => void;
  outputFormat: string;
  onOutputFormatChange: (value: string) => void;
  imagePaths: string[];
  onImagePathsChange: (paths: string[]) => void;
  maskPath: string | null;
  onMaskPathChange: (path: string | null) => void;
  disabled?: boolean;
}

export function ImageGenSidebar({
  mode,
  serviceId,
  onServiceIdChange,
  services,
  quality,
  onQualityChange,
  aspectRatio,
  onAspectRatioChange,
  count,
  onCountChange,
  background,
  onBackgroundChange,
  outputFormat,
  onOutputFormatChange,
  imagePaths,
  onImagePathsChange,
  maskPath,
  onMaskPathChange,
  disabled,
}: ImageGenSidebarProps) {
  const activeModel = services.find((s) => s.id === serviceId)?.model ?? "—";

  const pickMask = async () => {
    if (!isTauriRuntime()) {
      notifyOperationError("不可用", "请在 Tauri 桌面端使用文件选择。");
      return;
    }
    try {
      const picked = await openDialog({ multiple: false, directory: false, filters: MASK_FILTERS });
      const paths = resolveDialogPath(picked);
      onMaskPathChange(paths[0] ?? null);
    } catch (err) {
      notifyOperationError("选择 Mask 失败", err);
    }
  };

  return (
    <aside className="bg-card flex max-h-72 min-h-0 w-full shrink-0 flex-col gap-4 overflow-y-auto rounded-xl border p-4 @min-[60rem]/page:max-h-none @min-[60rem]/page:w-60">
      <div className="space-y-2">
        <Label>服务</Label>
        <Select value={serviceId} onValueChange={onServiceIdChange} disabled={disabled}>
          <SelectTrigger>
            <SelectValue placeholder="选择服务" />
          </SelectTrigger>
          <SelectContent>
            {services.map((svc) => (
              <SelectItem key={svc.id} value={svc.id}>
                {svc.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>模型</Label>
        <Input readOnly value={activeModel} className="bg-muted/40 font-mono text-xs" tabIndex={-1} />
      </div>

      <div className="space-y-2">
        <Label>图像尺寸</Label>
        <Select value={aspectRatio} onValueChange={onAspectRatioChange} disabled={disabled}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ASPECT_RATIO_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>画质</Label>
        <Select value={quality} onValueChange={onQualityChange} disabled={disabled}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {QUALITY_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>数量</Label>
        <Select value={count} onValueChange={onCountChange} disabled={disabled}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNT_OPTIONS.map((n) => (
              <SelectItem key={n} value={n}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>背景</Label>
        <Select
          value={background}
          onValueChange={(v) => {
            onBackgroundChange(v);
            if (v === "transparent" && outputFormat === "jpeg") onOutputFormatChange("png");
          }}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BACKGROUND_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>输出格式</Label>
        <Select value={outputFormat} onValueChange={onOutputFormatChange} disabled={disabled}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OUTPUT_FORMAT_OPTIONS.map((opt) => (
              <SelectItem
                key={opt.value}
                value={opt.value}
                disabled={background === "transparent" && opt.value === "jpeg"}
              >
                {opt.label}
                {background === "transparent" && opt.value === "jpeg" ? "（不可用）" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {mode === "generate" ? (
        <ImageGenSidebarUpload
          label="参考图"
          paths={imagePaths}
          onPathsChange={onImagePathsChange}
          disabled={disabled}
        />
      ) : (
        <>
          <ImageGenSidebarUpload
            label="待修改原图"
            paths={imagePaths}
            onPathsChange={(paths) => {
              onImagePathsChange(paths);
              if (paths.length === 0) onMaskPathChange(null);
            }}
            disabled={disabled}
          />

          <div className="space-y-2 border-t pt-4">
            <Label className="flex items-center gap-1.5">
              <Paintbrush className="h-3.5 w-3.5" />
              蒙版
            </Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => void pickMask()}
              disabled={disabled || imagePaths.length === 0}
            >
              上传 PNG Mask
            </Button>
            {maskPath ? (
              <>
                <p className="text-muted-foreground text-xs">已选：{maskPath.split(/[/\\]/).pop()}</p>
                <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => onMaskPathChange(null)}>
                  清除文件 Mask
                </Button>
              </>
            ) : null}
          </div>
        </>
      )}
    </aside>
  );
}

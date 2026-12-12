import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Paintbrush, Cpu, SlidersHorizontal } from "@/components/ui/fluent-icons";
import { ImageGenSidebarUpload } from "@/components/image-gen/ImageGenSidebarUpload";
import {
  ASPECT_RATIO_OPTIONS,
  BACKGROUND_OPTIONS,
  COUNT_OPTIONS,
  MASK_FILTERS,
  OUTPUT_FORMAT_OPTIONS,
  QUALITY_OPTIONS,
} from "@/components/image-gen/imageGenConstants";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { notifyOperationError } from "@/lib/feedback";
import { isTauriRuntime } from "@/lib/tools";
import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";
import { Card } from "@/components/ui/card";

function resolveDialogPath(file: string | string[] | null): string[] {
  if (!file) return [];
  return Array.isArray(file) ? file.filter(Boolean) : [file];
}

interface ImageGenSidebarProps {
  mode: ImageGenMode;
  serviceId: string;
  onServiceIdChange: (value: string) => void;
  services: Array<{ id: string; label: string; model: string }>;
  model: string;
  onModelChange: (value: string) => void;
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
  model,
  onModelChange,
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
    <Card
      as="aside"
      className="flex max-h-72 min-h-0 w-full shrink-0 flex-col gap-3 overflow-y-auto p-4 @min-[60rem]/page:max-h-none @min-[60rem]/page:w-60"
    >
      <div className="flex items-center gap-2 text-sm font-semibold">
        <SlidersHorizontal className="text-muted-foreground size-4" aria-hidden="true" />
        生成设置
      </div>
      <div className="space-y-2">
        <Label>服务</Label>
        <Select value={serviceId} onValueChange={onServiceIdChange} disabled={disabled}>
          <SelectTrigger aria-label="服务">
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
        <Label htmlFor="image-gen-model" className="flex items-center gap-1.5">
          <Cpu className="size-3.5" aria-hidden="true" />
          模型
        </Label>
        <Input
          id="image-gen-model"
          value={model}
          onChange={(event) => onModelChange(event.target.value)}
          disabled={disabled}
          placeholder="输入服务支持的模型名称"
          className="font-mono text-xs"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!model.trim()}
        />
        {!model.trim() && <p className="text-destructive text-xs">请输入模型名称</p>}
      </div>

      <div className="space-y-2">
        <Label>图像尺寸</Label>
        <Select value={aspectRatio} onValueChange={onAspectRatioChange} disabled={disabled}>
          <SelectTrigger aria-label="图像尺寸">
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
        <ToggleGroup
          type="single"
          value={quality}
          onValueChange={(value) => {
            if (value) onQualityChange(value);
          }}
          disabled={disabled}
          variant="outline"
          size="sm"
          aria-label="画质"
          className="grid grid-cols-4"
        >
          {QUALITY_OPTIONS.map((opt) => (
            <ToggleGroupItem
              key={opt.value}
              value={opt.value}
              aria-label={`${opt.label}画质`}
              className="min-w-0 px-1 whitespace-nowrap"
            >
              {opt.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="space-y-2">
        <Label>数量</Label>
        <Select value={count} onValueChange={onCountChange} disabled={disabled}>
          <SelectTrigger aria-label="数量">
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
          <SelectTrigger aria-label="背景">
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
        <ToggleGroup
          type="single"
          value={outputFormat}
          onValueChange={(value) => {
            if (value) onOutputFormatChange(value);
          }}
          disabled={disabled}
          variant="outline"
          size="sm"
          aria-label="输出格式"
          className="grid grid-cols-3"
        >
          {OUTPUT_FORMAT_OPTIONS.map((opt) => (
            <ToggleGroupItem
              key={opt.value}
              value={opt.value}
              className="min-w-0 px-1 whitespace-nowrap"
              disabled={background === "transparent" && opt.value === "jpeg"}
              aria-label={background === "transparent" && opt.value === "jpeg" ? "JPEG（不支持透明背景）" : opt.label}
            >
              {opt.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
                <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => onMaskPathChange(null)}>
                  清除文件 Mask
                </Button>
              </>
            ) : null}
          </div>
        </>
      )}
    </Card>
  );
}

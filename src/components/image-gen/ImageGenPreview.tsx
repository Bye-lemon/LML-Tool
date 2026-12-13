import { ImageGenPromptButton } from "./ImageGenPromptDialog";
import { ChevronLeft, ChevronRight, Download, Trash2 } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { downloadGeneratedImage } from "@/components/image-gen/downloadImage";
import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatToExtension, imageHasAlphaChannel } from "@/lib/image-format";
import { base64ToUint8Array } from "@/lib/base64";
import type { GeneratedImageDto } from "@/lib/tauri-commands";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

function imageDataUrl(image: GeneratedImageDto): string {
  const ext = formatToExtension(image.output_format);
  const mime = ext === "jpg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  return `data:${mime};base64,${image.b64}`;
}

interface ImageGenPreviewProps {
  mode: ImageGenMode;
  results: GeneratedImageDto[];
  selectedIndex: number;
  onSelectedIndexChange: (index: number) => void;
  sourceImageSrc: string | null;
  referencePreviewSrc?: string | null;
  requestedTransparent?: boolean;
  onDelete?: () => void;
  deleteDisabled?: boolean;
}

export function ImageGenPreview({
  mode,
  results,
  selectedIndex,
  onSelectedIndexChange,
  sourceImageSrc,
  referencePreviewSrc,
  requestedTransparent,
  onDelete,
  deleteDisabled,
}: ImageGenPreviewProps) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const current = results[selectedIndex];
  const total = results.length;
  const prefix = mode === "edit" ? "gpt-edit" : "gpt-image";
  const currentBytes = current ? base64ToUint8Array(current.b64) : null;
  const showTransparencyGrid = currentBytes ? imageHasAlphaChannel(currentBytes) : Boolean(requestedTransparent);

  const goPrev = () => onSelectedIndexChange(Math.max(0, selectedIndex - 1));
  const goNext = () => onSelectedIndexChange(Math.min(total - 1, selectedIndex + 1));

  if (!current) {
    const previewSrc = mode === "generate" ? referencePreviewSrc : sourceImageSrc;
    if (previewSrc) {
      return (
        <div className="bg-muted/30 min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border">
          <img
            src={previewSrc}
            alt={mode === "generate" ? "参考图预览" : "原图预览"}
            className="h-full w-full object-contain"
          />
        </div>
      );
    }

    return (
      <EmptyState
        className="min-h-0 min-w-0 flex-1 justify-center"
        illustration={<DrawerArt className="w-[160px]" />}
        title={STATE_COPY.empty.title}
        description="生成结果会出现在这里。"
        quote={STATE_COPY.empty.quote}
        quoteBy={STATE_COPY.empty.quoteBy}
      />
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="group relative min-h-0 flex-1">
        <div
          className={cn(
            "h-full w-full overflow-hidden rounded-xl border",
            showTransparencyGrid ? "image-gen-checkerboard" : "bg-muted/30",
          )}
        >
          <img src={imageDataUrl(current)} alt={`结果 ${selectedIndex + 1}`} className="h-full w-full object-contain" />
        </div>
        <div className="absolute top-2 right-2 flex gap-1">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="h-8 w-8"
            onClick={() =>
              void downloadGeneratedImage(current, selectedIndex, prefix, {
                requestedTransparent,
              })
            }
            tooltip="下载"
            aria-label="下载当前图片"
          >
            <Download className="h-4 w-4" />
          </Button>
          {onDelete && (
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="hover:text-destructive h-8 w-8"
              disabled={deleteDisabled}
              onClick={onDelete}
              tooltip="删除当前图片"
              aria-label="删除当前图片"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {total > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="上一张图片"
            ref={previousRef}
            onClick={(e) => navigate("previous", e.currentTarget, goPrev)}
            disabled={selectedIndex <= 0}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-muted-foreground text-sm tabular-nums">
            {selectedIndex + 1} / {total}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="下一张图片"
            ref={nextRef}
            onClick={(e) => navigate("next", e.currentTarget, goNext)}
            disabled={selectedIndex >= total - 1}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}

      {current.revised_prompt ? <ImageGenPromptButton prompt={current.revised_prompt} title="调整后提示词" /> : null}
    </div>
  );
}

import { useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";
import { blitImageDataToCanvas } from "@/lib/visual/preview-perf";
import { cn } from "@/lib/utils";

interface VisualCanvasPreviewProps {
  imageData: ImageData | null;
  loading?: boolean;
  emptyText?: string;
  className?: string;
  canvasClassName?: string;
  /** Cap display canvas longest side (CSS pixels of backing store). */
  maxCssSide?: number;
}

export function VisualCanvasPreview({
  imageData,
  loading,
  emptyText = "预览将在加载图片后显示",
  className,
  canvasClassName,
  maxCssSide = 1400,
}: VisualCanvasPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageData) return;
    blitImageDataToCanvas(canvas, imageData, maxCssSide);
  }, [imageData, maxCssSide]);

  return (
    <div
      className={cn(
        "border-border/60 bg-muted/15 relative flex min-h-[12rem] max-h-[min(70vh,44rem)] flex-1 items-center justify-center overflow-hidden rounded-lg border",
        className,
      )}
    >
      {loading ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Spinner className="h-4 w-4" />
          处理中…
        </div>
      ) : null}
      {!loading && !imageData ? <p className="text-muted-foreground px-6 text-center text-sm">{emptyText}</p> : null}
      <canvas
        ref={canvasRef}
        className={cn(imageData && !loading ? "max-h-full max-w-full object-contain shadow-sm" : "hidden", canvasClassName)}
      />
    </div>
  );
}

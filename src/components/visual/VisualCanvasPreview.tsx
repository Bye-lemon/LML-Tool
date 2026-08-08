import { useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";
import { blitImageDataToCanvas } from "@/lib/visual/preview-perf";
import { cn } from "@/lib/utils";

interface VisualCanvasPreviewProps {
  imageData: ImageData | null;
  loading?: boolean;
  loadingText?: string;
  emptyText?: string;
  className?: string;
  canvasClassName?: string;
  /** Cap display canvas longest side (CSS pixels of backing store). */
  maxCssSide?: number;
}

export function VisualCanvasPreview({
  imageData,
  loading,
  loadingText = "处理中…",
  emptyText = "预览将在加载图片后显示",
  className,
  canvasClassName,
  maxCssSide = 1400,
}: VisualCanvasPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageData) return;
    void blitImageDataToCanvas(canvas, imageData, maxCssSide);
  }, [imageData, maxCssSide]);

  const showCanvas = !!imageData;
  const showEmpty = !loading && !imageData;

  return (
    <div
      className={cn(
        "border-border/60 bg-muted/15 relative flex min-h-[12rem] max-h-[min(70vh,44rem)] flex-1 items-center justify-center overflow-hidden rounded-lg border",
        className,
      )}
    >
      {showEmpty ? <p className="text-muted-foreground px-6 text-center text-sm">{emptyText}</p> : null}
      <canvas
        ref={canvasRef}
        className={cn(
          showCanvas ? "max-h-full max-w-full object-contain shadow-sm transition-opacity duration-200" : "hidden",
          loading && showCanvas ? "opacity-45" : "opacity-100",
          canvasClassName,
        )}
      />
      {loading ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center justify-center",
            showCanvas ? "bg-background/35 backdrop-blur-[1px]" : "",
          )}
        >
          <div className="bg-background/80 border-border/60 flex items-center gap-2 rounded-full border px-3 py-1.5 shadow-sm">
            <Spinner size="sm" label={loadingText} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

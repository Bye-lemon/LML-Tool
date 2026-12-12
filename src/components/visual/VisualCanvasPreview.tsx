import { useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

interface VisualCanvasPreviewProps {
  imageData: ImageData | null;
  canvasLabel: string;
  loading?: boolean;
  emptyText?: string;
  className?: string;
  canvasClassName?: string;
}

export function VisualCanvasPreview({
  imageData,
  canvasLabel,
  loading,
  emptyText = "预览将在加载图片后显示",
  className,
  canvasClassName,
}: VisualCanvasPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageData) return;
    canvas.width = imageData.width;
    canvas.height = imageData.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(imageData, 0, 0);
  }, [imageData]);

  return (
    <div
      className={cn(
        "border-border/60 bg-muted/15 relative flex min-h-[18rem] flex-1 items-center justify-center overflow-auto rounded-lg border",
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
        role="img"
        aria-label={canvasLabel}
        className={cn(
          imageData && !loading ? "max-h-full max-w-full shadow-[var(--shadow-raised)]" : "hidden",
          canvasClassName,
        )}
      />
    </div>
  );
}

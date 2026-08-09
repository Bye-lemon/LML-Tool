import { useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface LookScannedPreviewProps {
  imageData: ImageData | null;
  pageIndex: number;
  pageCount: number;
  loading: boolean;
  status: string;
  onPageChange: (index: number) => void;
}

export function LookScannedPreview({
  imageData,
  pageIndex,
  pageCount,
  loading,
  status,
  onPageChange,
}: LookScannedPreviewProps) {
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground min-h-5 text-xs">{status}</p>
        {pageCount > 1 ? (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              disabled={pageIndex <= 0 || loading}
              onClick={() => onPageChange(pageIndex - 1)}
              aria-label="上一页"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-muted-foreground min-w-16 text-center text-xs tabular-nums">
              {pageIndex + 1} / {pageCount}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              disabled={pageIndex >= pageCount - 1 || loading}
              onClick={() => onPageChange(pageIndex + 1)}
              aria-label="下一页"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : null}
      </div>

      <div className="border-border/60 bg-muted/15 relative flex min-h-[28rem] flex-1 items-center justify-center overflow-auto rounded-lg border">
        {loading ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner className="h-4 w-4" />
            处理中…
          </div>
        ) : null}
        {!loading && !imageData ? (
          <p className="text-muted-foreground px-6 text-center text-sm">预览将在加载文件后显示</p>
        ) : null}
        <canvas ref={canvasRef} className={imageData && !loading ? "max-h-full max-w-full shadow-sm" : "hidden"} />
      </div>
    </div>
  );
}

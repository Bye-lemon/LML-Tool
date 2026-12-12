import { Slider } from "@/components/ui/slider";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  DEFAULT_OVERLAY_ALPHA,
  DEFAULT_WIPE_RATIO,
  composeOverlay,
  composeSideBySide,
  wipeSplitX,
  type VisualCompareMode,
} from "@/lib/visual/compare";
import { imageDataToCanvas } from "@/lib/visual/image-io";
import { cn } from "@/lib/utils";

const MODE_OPTIONS: { id: VisualCompareMode; label: string }[] = [
  { id: "side-by-side", label: "并排" },
  { id: "wipe", label: "滑杆" },
  { id: "overlay", label: "叠加" },
];

export interface VisualComparePreviewProps {
  before: ImageData | null;
  after: ImageData | null;
  canvasLabel: string;
  mode: VisualCompareMode;
  onModeChange?: (mode: VisualCompareMode) => void;
  /** Alpha for overlay mode; default ~0.45 */
  overlayAlpha?: number;
  /** Wipe split 0..1; left = before, right = after. Uncontrolled when omitted. */
  wipeRatio?: number;
  onWipeRatioChange?: (ratio: number) => void;
  loading?: boolean;
  className?: string;
  emptyText?: string;
  /** Fired when the preview canvas is clicked (not mode / wipe controls). */
  onCanvasClick?: (e: ReactMouseEvent<HTMLCanvasElement>) => void;
}

export type { VisualCompareMode };

function drawWipe(
  ctx: CanvasRenderingContext2D,
  beforeCanvas: HTMLCanvasElement,
  afterCanvas: HTMLCanvasElement,
  wipeRatio: number,
): { width: number; height: number } {
  const outW = Math.max(beforeCanvas.width, afterCanvas.width);
  const outH = Math.max(beforeCanvas.height, afterCanvas.height);
  ctx.canvas.width = outW;
  ctx.canvas.height = outH;
  ctx.fillStyle = "rgb(24, 24, 24)";
  ctx.fillRect(0, 0, outW, outH);

  const split = wipeSplitX(outW, wipeRatio);

  // Left: before
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, split, outH);
  ctx.clip();
  ctx.drawImage(beforeCanvas, 0, 0);
  ctx.restore();

  // Right: after
  ctx.save();
  ctx.beginPath();
  ctx.rect(split, 0, outW - split, outH);
  ctx.clip();
  ctx.drawImage(afterCanvas, 0, 0);
  ctx.restore();

  const x = Math.min(outW - 1, Math.max(0, split));
  ctx.fillStyle = "rgba(250, 250, 250, 0.85)";
  ctx.fillRect(x, 0, 1, outH);
  ctx.fillStyle = "rgba(23, 23, 23, 0.55)";
  ctx.fillRect(x + 1, 0, 1, outH);

  return { width: outW, height: outH };
}

export function VisualComparePreview({
  before,
  after,
  canvasLabel,
  mode,
  onModeChange,
  overlayAlpha = DEFAULT_OVERLAY_ALPHA,
  wipeRatio: wipeRatioProp,
  onWipeRatioChange,
  loading,
  className,
  emptyText = "预览将在加载图片后显示",
  onCanvasClick,
}: VisualComparePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [internalWipe, setInternalWipe] = useState(DEFAULT_WIPE_RATIO);
  const wipeControlled = wipeRatioProp !== undefined;
  const wipeRatio = wipeControlled ? wipeRatioProp : internalWipe;

  const setWipeRatio = (ratio: number) => {
    const next = Math.min(1, Math.max(0, ratio));
    if (!wipeControlled) setInternalWipe(next);
    onWipeRatioChange?.(next);
  };

  // Cache ImageData → canvas only when buffers change (not on every wipe tick).
  useEffect(() => {
    beforeCanvasRef.current = before ? imageDataToCanvas(before) : null;
  }, [before]);

  useEffect(() => {
    afterCanvasRef.current = after ? imageDataToCanvas(after) : null;
  }, [after]);

  const staticComposite = useMemo(() => {
    if (!before || !after) return before ?? after;
    if (mode === "wipe") return null;
    if (mode === "overlay") return composeOverlay(before, after, overlayAlpha);
    return composeSideBySide(before, after);
  }, [before, after, mode, overlayAlpha]);

  const hasContent = !!(before || after);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || loading || !hasContent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (mode === "wipe" && before && after) {
      const bc = beforeCanvasRef.current;
      const ac = afterCanvasRef.current;
      if (!bc || !ac) return;
      drawWipe(ctx, bc, ac, wipeRatio);
      return;
    }

    const composed = staticComposite;
    if (!composed) return;
    canvas.width = composed.width;
    canvas.height = composed.height;
    ctx.putImageData(composed, 0, 0);
  }, [mode, wipeRatio, before, after, staticComposite, loading, hasContent]);

  const updateWipeFromPointer = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    setWipeRatio((clientX - rect.left) / rect.width);
  };

  const showCanvas = hasContent && !loading;

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {MODE_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              type="button"
              size="sm"
              variant={mode === opt.id ? "secondary" : "ghost"}
              className="h-8 px-2.5"
              aria-pressed={mode === opt.id}
              onClick={() => onModeChange?.(opt.id)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        {mode === "wipe" ? (
          <div className="text-muted-foreground ml-auto flex max-w-xs min-w-[10rem] flex-1 items-center gap-2 text-xs">
            <span className="shrink-0">分界</span>
            <Slider
              min={0}
              max={1}
              step={0.01}
              value={[wipeRatio]}
              onValueChange={(e) => setWipeRatio(Number(e[0]))}
              className="accent-primary h-1.5 w-full"
              aria-label="擦除对比分界"
            />
            <span className="w-8 text-right tabular-nums">{Math.round(wipeRatio * 100)}</span>
          </div>
        ) : null}
      </div>

      <div
        className={cn(
          "border-border/60 bg-muted/15 relative flex min-h-[18rem] flex-1 items-center justify-center overflow-auto rounded-lg border",
        )}
      >
        {loading ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner className="h-4 w-4" />
            处理中…
          </div>
        ) : null}
        {!loading && !hasContent ? <p className="text-muted-foreground px-6 text-center text-sm">{emptyText}</p> : null}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={canvasLabel}
          className={cn(
            showCanvas ? "max-h-full max-w-full shadow-[var(--shadow-raised)]" : "hidden",
            mode === "wipe" && "cursor-ew-resize",
          )}
          onClick={onCanvasClick}
          onPointerDown={(e) => {
            if (mode !== "wipe" || !before || !after) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateWipeFromPointer(e.clientX);
          }}
          onPointerMove={(e) => {
            if (mode !== "wipe" || !before || !after) return;
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            updateWipeFromPointer(e.clientX);
          }}
        />
      </div>
      {mode === "wipe" && before && after && !loading ? (
        <p className="text-muted-foreground text-xs">左：原图 · 右：结果 · 拖动预览或滑杆调整分界</p>
      ) : null}
    </div>
  );
}

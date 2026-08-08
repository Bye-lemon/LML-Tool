import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  DEFAULT_OVERLAY_ALPHA,
  DEFAULT_WIPE_RATIO,
  composeCompare,
  type VisualCompareMode,
} from "@/lib/visual/compare";
import { cn } from "@/lib/utils";

const MODE_OPTIONS: { id: VisualCompareMode; label: string }[] = [
  { id: "side-by-side", label: "并排" },
  { id: "wipe", label: "滑杆" },
  { id: "overlay", label: "叠加" },
];

export interface VisualComparePreviewProps {
  before: ImageData | null;
  after: ImageData | null;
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
}

export type { VisualCompareMode };

export function VisualComparePreview({
  before,
  after,
  mode,
  onModeChange,
  overlayAlpha = DEFAULT_OVERLAY_ALPHA,
  wipeRatio: wipeRatioProp,
  onWipeRatioChange,
  loading,
  className,
  emptyText = "预览将在加载图片后显示",
}: VisualComparePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [internalWipe, setInternalWipe] = useState(DEFAULT_WIPE_RATIO);
  const wipeControlled = wipeRatioProp !== undefined;
  const wipeRatio = wipeControlled ? wipeRatioProp : internalWipe;

  const setWipeRatio = (ratio: number) => {
    const next = Math.min(1, Math.max(0, ratio));
    if (!wipeControlled) setInternalWipe(next);
    onWipeRatioChange?.(next);
  };

  const composed = useMemo(() => {
    if (before && after) return composeCompare(before, after, mode, { wipeRatio, overlayAlpha });
    return before ?? after;
  }, [before, after, mode, wipeRatio, overlayAlpha]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !composed || loading) return;
    canvas.width = composed.width;
    canvas.height = composed.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(composed, 0, 0);

    if (mode === "wipe" && before && after) {
      const x = Math.min(composed.width - 1, Math.max(0, Math.floor(wipeRatio * composed.width)));
      ctx.fillStyle = "rgba(250, 250, 250, 0.85)";
      ctx.fillRect(x, 0, 1, composed.height);
      ctx.fillStyle = "rgba(23, 23, 23, 0.55)";
      ctx.fillRect(x + 1, 0, 1, composed.height);
    }
  }, [composed, loading, mode, wipeRatio, before, after]);

  const updateWipeFromPointer = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    setWipeRatio((clientX - rect.left) / rect.width);
  };

  const showCanvas = !!composed && !loading;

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
              className="h-7 px-2.5"
              aria-pressed={mode === opt.id}
              onClick={() => onModeChange?.(opt.id)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        {mode === "wipe" ? (
          <label className="text-muted-foreground ml-auto flex max-w-xs min-w-[10rem] flex-1 items-center gap-2 text-xs">
            <span className="shrink-0">分界</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={wipeRatio}
              onChange={(e) => setWipeRatio(Number(e.target.value))}
              className="accent-primary h-1.5 w-full"
              aria-label="擦除对比分界"
            />
            <span className="w-8 text-right tabular-nums">{Math.round(wipeRatio * 100)}</span>
          </label>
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
        {!loading && !composed ? <p className="text-muted-foreground px-6 text-center text-sm">{emptyText}</p> : null}
        <canvas
          ref={canvasRef}
          className={cn(
            showCanvas ? "max-h-full max-w-full shadow-sm" : "hidden",
            mode === "wipe" && "cursor-ew-resize",
          )}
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

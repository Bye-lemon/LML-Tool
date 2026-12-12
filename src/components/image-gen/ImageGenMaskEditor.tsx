import { Slider } from "@/components/ui/slider";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Eraser, Eye, EyeOff, Paintbrush, RotateCcw } from "@/components/ui/fluent-icons";
import { Image as KonvaImage, Layer, Line, Stage } from "react-konva";
import type Konva from "konva";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface MaskStroke {
  id: string;
  tool: "brush" | "eraser";
  points: number[];
  strokeWidth: number;
}

export interface ImageGenMaskEditorHandle {
  exportMaskBase64: () => Promise<string | null>;
  clearMask: () => void;
  hasMask: () => boolean;
}

interface ImageGenMaskEditorProps {
  imageSrc: string;
  strokes: MaskStroke[];
  onStrokesChange: (strokes: MaskStroke[]) => void;
  className?: string;
}

function exportMaskPng(strokes: MaskStroke[], width: number, height: number): string | null {
  if (width <= 0 || height <= 0 || strokes.length === 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "rgba(0,0,0,1)";
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const stroke of strokes) {
    if (stroke.points.length < 4) continue;
    ctx.lineWidth = stroke.strokeWidth;
    ctx.beginPath();
    ctx.moveTo(stroke.points[0], stroke.points[1]);
    for (let i = 2; i < stroke.points.length; i += 2) {
      ctx.lineTo(stroke.points[i], stroke.points[i + 1]);
    }
    if (stroke.tool === "brush") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    }
    ctx.stroke();
  }

  const dataUrl = canvas.toDataURL("image/png");
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : null;
}

function useLoadedImage(src: string) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => setImage(img);
    img.onerror = () => setImage(null);
    img.src = src;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [src]);
  return image;
}

export const ImageGenMaskEditor = forwardRef<ImageGenMaskEditorHandle, ImageGenMaskEditorProps>(
  function ImageGenMaskEditor({ imageSrc, strokes, onStrokesChange, className }, ref) {
    const image = useLoadedImage(imageSrc);
    const [activeStroke, setActiveStroke] = useState<MaskStroke | null>(null);
    const [tool, setTool] = useState<"brush" | "eraser">("brush");
    const [brushSize, setBrushSize] = useState(24);
    const [showOverlay, setShowOverlay] = useState(true);
    const [stageSize, setStageSize] = useState({ width: 512, height: 512 });
    const containerRef = useRef<HTMLDivElement>(null);
    const isDrawing = useRef(false);

    const naturalWidth = image?.naturalWidth ?? 0;
    const naturalHeight = image?.naturalHeight ?? 0;
    const [previousImageSrc, setPreviousImageSrc] = useState(imageSrc);
    if (previousImageSrc !== imageSrc) {
      setPreviousImageSrc(imageSrc);
      setActiveStroke(null);
    }

    useEffect(() => {
      isDrawing.current = false;
    }, [imageSrc]);

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const ro = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        setStageSize({ width: Math.max(1, width), height: Math.max(1, height) });
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const scale = naturalWidth > 0 ? Math.min(stageSize.width / naturalWidth, stageSize.height / naturalHeight) : 1;
    const displayWidth = naturalWidth * scale;
    const displayHeight = naturalHeight * scale;
    const offsetX = (stageSize.width - displayWidth) / 2;
    const offsetY = (stageSize.height - displayHeight) / 2;

    const toImageCoords = useCallback(
      (stageX: number, stageY: number) => {
        const x = (stageX - offsetX) / scale;
        const y = (stageY - offsetY) / scale;
        return [x, y];
      },
      [offsetX, offsetY, scale],
    );

    const pointerFromEvent = (stage: Konva.Stage | null) => {
      const pos = stage?.getPointerPosition();
      if (!pos || !image) return null;
      return toImageCoords(pos.x, pos.y);
    };

    const handlePointerDown = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      const coords = pointerFromEvent(e.target.getStage());
      if (!coords) return;
      isDrawing.current = true;
      const [x, y] = coords;
      setActiveStroke({
        id: crypto.randomUUID(),
        tool,
        points: [x, y],
        strokeWidth: brushSize / scale,
      });
    };

    const handlePointerMove = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (!isDrawing.current || !activeStroke) return;
      const coords = pointerFromEvent(e.target.getStage());
      if (!coords) return;
      const [x, y] = coords;
      setActiveStroke((prev) => (prev ? { ...prev, points: [...prev.points, x, y] } : prev));
    };

    const handlePointerUp = () => {
      if (!isDrawing.current) return;
      isDrawing.current = false;
      if (activeStroke && activeStroke.points.length >= 4) {
        onStrokesChange([...strokes, activeStroke]);
      }
      setActiveStroke(null);
    };

    useImperativeHandle(ref, () => ({
      exportMaskBase64: async () => exportMaskPng(strokes, naturalWidth, naturalHeight),
      clearMask: () => {
        onStrokesChange([]);
        setActiveStroke(null);
      },
      hasMask: () => strokes.length > 0,
    }));

    const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;

    return (
      <div className={cn("flex min-h-0 flex-1 flex-col gap-2", className)}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-muted/50 flex items-center gap-1 rounded-full border p-0.5">
            <Button
              type="button"
              variant={tool === "brush" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 rounded-full px-2.5"
              onClick={() => setTool("brush")}
              tooltip="画笔"
            >
              <Paintbrush className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant={tool === "eraser" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 rounded-full px-2.5"
              onClick={() => setTool("eraser")}
              tooltip="橡皮"
            >
              <Eraser className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex min-w-[120px] flex-1 items-center gap-2">
            <Label className="text-muted-foreground shrink-0 text-xs">粗细</Label>
            <Slider
              min={4}
              max={80}
              value={[brushSize]}
              onValueChange={(e) => setBrushSize(Number(e[0]))}
              className="accent-primary h-1.5 flex-1"
              aria-label="画笔粗细"
            />
            <span className="text-muted-foreground w-6 text-xs tabular-nums">{brushSize}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={() => {
              onStrokesChange([]);
              setActiveStroke(null);
            }}
            tooltip="清除蒙版"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            清除
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={() => setShowOverlay((v) => !v)}
            tooltip={showOverlay ? "隐藏蒙版" : "显示蒙版"}
          >
            {showOverlay ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showOverlay ? "隐藏" : "显示"}
          </Button>
        </div>

        <div ref={containerRef} className="bg-muted/20 relative min-h-0 flex-1 overflow-hidden rounded-xl border">
          {!image ? (
            <div className="text-muted-foreground flex h-full min-h-[280px] items-center justify-center text-sm">
              加载原图…
            </div>
          ) : (
            <Stage
              width={stageSize.width}
              height={stageSize.height}
              onMouseDown={handlePointerDown}
              onMousemove={handlePointerMove}
              onMouseup={handlePointerUp}
              onMouseLeave={handlePointerUp}
              onTouchStart={handlePointerDown}
              onTouchMove={handlePointerMove}
              onTouchEnd={handlePointerUp}
              className="cursor-crosshair"
            >
              <Layer x={offsetX} y={offsetY} scaleX={scale} scaleY={scale}>
                <KonvaImage image={image} width={naturalWidth} height={naturalHeight} listening={false} />
                {showOverlay
                  ? allStrokes.map((stroke) => (
                      <Line
                        key={stroke.id}
                        points={stroke.points}
                        stroke={stroke.tool === "brush" ? "rgba(239, 68, 68, 0.55)" : "rgba(255,255,255,0.6)"}
                        strokeWidth={stroke.strokeWidth}
                        lineCap="round"
                        lineJoin="round"
                        tension={0.4}
                        globalCompositeOperation={stroke.tool === "eraser" ? "destination-out" : "source-over"}
                      />
                    ))
                  : null}
              </Layer>
            </Stage>
          )}
        </div>
      </div>
    );
  },
);

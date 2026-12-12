import { useEffect, useRef, useState } from "react";
import type { SketchStroke } from "@/lib/sketch/types";

type SketchPadProps = {
  strokes: readonly SketchStroke[];
  disabled?: boolean;
  label: string;
  onStroke(stroke: SketchStroke): void;
};

function paint(canvas: HTMLCanvasElement, strokes: readonly SketchStroke[], active: SketchStroke | null) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  const color = getComputedStyle(canvas).color || "#1a1a1a";
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, canvas.width / ratio, canvas.height / ratio);
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.lineCap = "round";
  context.lineJoin = "round";
  const all = active ? [...strokes, active] : strokes;
  for (const stroke of all) {
    if (stroke.length < 2) continue;
    context.beginPath();
    context.moveTo(stroke[0][0], stroke[0][1]);
    for (let index = 1; index < stroke.length; index += 1) {
      context.lineTo(stroke[index][0], stroke[index][1]);
    }
    context.stroke();
  }
}

/**
 * 手绘画板：只在抬笔时把整条笔画交给上层，抬笔后由上层防抖查询。
 * 画的过程中直接画在 canvas 上，不触发 React 重渲染。
 */
export function SketchPad({ strokes, disabled, label, onStroke }: SketchPadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef<SketchStroke | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !box.width || !box.height) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(box.width * ratio);
    const height = Math.round(box.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    paint(canvas, strokes, activeRef.current);
  }, [strokes, box]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  return (
    <canvas
      ref={canvasRef}
      aria-label={label}
      className="text-foreground block size-full cursor-crosshair touch-none"
      onPointerDown={(event) => {
        if (disabled) return;
        const canvas = event.currentTarget;
        canvas.setPointerCapture(event.pointerId);
        activeRef.current = [point(event)];
        paint(canvas, strokes, activeRef.current);
      }}
      onPointerMove={(event) => {
        if (disabled || !activeRef.current) return;
        activeRef.current.push(point(event));
        paint(event.currentTarget, strokes, activeRef.current);
      }}
      onPointerUp={(event) => {
        const stroke = activeRef.current;
        activeRef.current = null;
        if (disabled || !stroke) return;
        if (stroke.length > 1) onStroke(stroke);
        else paint(event.currentTarget, strokes, null);
      }}
      onPointerCancel={() => {
        activeRef.current = null;
      }}
    />
  );
}

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualJsonImport } from "@/components/visual/VisualJsonImport";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { notifyOperationError } from "@/lib/feedback";
import {
  DEFAULT_OUTPUT_SIZE,
  buildPerspectiveWarpOpenCvScript,
  defaultInsetQuad,
  defaultOutputSize,
  parsePerspectiveWarpJson,
  runPerspectiveWarp,
  validateOutputSize,
  validateQuadPoints,
  type Point,
} from "@/lib/perspective-warp";
import { isTauriRuntime } from "@/lib/tools";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import type { GeometrySampling } from "@/lib/visual/geometry-sampling";
import { decodeImageBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { Download, FileCode, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

const PERSPECTIVE_WARP_TOOL_ID = "perspective-warp";

const HANDLE_LABELS = ["左上", "右上", "右下", "左下"] as const;

function PointCoordinateInput({
  corner,
  axis,
  value,
  max,
  onCommit,
}: {
  corner: (typeof HANDLE_LABELS)[number];
  axis: "X" | "Y";
  value: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => String(Math.round(value)));

  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
    setDraft(String(Math.round(value)));
  }

  const commit = () => {
    const parsed = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(String(Math.round(value)));
      return;
    }
    const next = Math.round(Math.max(0, Math.min(max, parsed)));
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-muted-foreground text-[10px]">
        {axis}
      </Label>
      <Input
        id={id}
        type="number"
        min={0}
        max={max}
        step={1}
        inputMode="numeric"
        aria-label={`${corner}角点 ${axis} 坐标`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commit();
        }}
        className="h-8 px-2 text-xs tabular-nums"
      />
    </div>
  );
}

function fitContain(imgW: number, imgH: number, boxW: number, boxH: number) {
  const scale = Math.min(boxW / imgW, boxH / imgH, 1);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const offsetX = (boxW - drawW) / 2;
  const offsetY = (boxH - drawH) / 2;
  return { scale, offsetX, offsetY, drawW, drawH };
}

function SourceQuadCanvas({
  imageData,
  points,
  onPointsChange,
}: {
  imageData: ImageData;
  points: Point[];
  onPointsChange: (next: Point[]) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<number | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const applySize = (width: number, height: number) => {
      const w = Math.max(1, Math.floor(width));
      const h = Math.max(280, Math.floor(height));
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      applySize(rect.width, rect.height);
    });
    ro.observe(el);
    applySize(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(
    () => fitContain(imageData.width, imageData.height, Math.max(1, box.w), Math.max(1, box.h)),
    [imageData.width, imageData.height, box.w, box.h],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.w < 1 || box.h < 1) return;
    canvas.width = box.w;
    canvas.height = box.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, box.w, box.h);
    ctx.fillStyle = "rgba(0,0,0,0.04)";
    ctx.fillRect(0, 0, box.w, box.h);

    const off = document.createElement("canvas");
    off.width = imageData.width;
    off.height = imageData.height;
    off.getContext("2d")?.putImageData(imageData, 0, 0);
    ctx.drawImage(off, layout.offsetX, layout.offsetY, layout.drawW, layout.drawH);

    const toScreen = (p: Point) => ({
      x: layout.offsetX + p.x * layout.scale,
      y: layout.offsetY + p.y * layout.scale,
    });

    const screenPts = points.map(toScreen);

    ctx.strokeStyle = "rgba(59,130,246,0.95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(screenPts[0]!.x, screenPts[0]!.y);
    for (let i = 1; i < 4; i++) ctx.lineTo(screenPts[i]!.x, screenPts[i]!.y);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.strokeStyle = "rgba(37,99,235,1)";
    for (let i = 0; i < 4; i++) {
      const sp = screenPts[i]!;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }, [imageData, points, layout, box.w, box.h]);

  const screenToImage = useCallback(
    (sx: number, sy: number): Point => ({
      x: Math.max(0, Math.min(imageData.width, (sx - layout.offsetX) / layout.scale)),
      y: Math.max(0, Math.min(imageData.height, (sy - layout.offsetY) / layout.scale)),
    }),
    [imageData.width, imageData.height, layout.offsetX, layout.offsetY, layout.scale],
  );

  const hitHandle = useCallback(
    (sx: number, sy: number): number | null => {
      for (let i = 0; i < 4; i++) {
        const p = points[i]!;
        const px = layout.offsetX + p.x * layout.scale;
        const py = layout.offsetY + p.y * layout.scale;
        if (Math.hypot(sx - px, sy - py) <= 12) return i;
      }
      return null;
    },
    [points, layout.offsetX, layout.offsetY, layout.scale],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const hit = hitHandle(sx, sy);
    if (hit == null) return;
    dragRef.current = hit;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current == null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const imgPt = screenToImage(sx, sy);
    const next = points.map((p, i) => (i === dragRef.current ? imgPt : p));
    onPointsChange(next);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current != null) {
      dragRef.current = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Measure only the canvas host — keep captions outside to avoid ResizeObserver height feedback. */}
      <div ref={wrapRef} className="relative min-h-[18rem] flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="border-border/60 bg-muted/15 block h-full max-h-full w-full max-w-full cursor-crosshair rounded-lg border shadow-[var(--shadow-raised)]"
          role="img"
          aria-label="源图与透视区域预览；下方角点坐标可用键盘调整"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
        />
      </div>
      <p className="text-muted-foreground mt-2 shrink-0 text-xs">拖拽角点或输入坐标（源图像素）</p>
      <div className="responsive-cards mt-2 shrink-0 gap-2" aria-label="透视区域角点坐标">
        {HANDLE_LABELS.map((label, i) => (
          <div key={label} role="group" aria-label={`${label}角点坐标`} className="min-w-0 rounded-md border p-2">
            <p className="mb-1 text-xs font-medium">{label}</p>
            <div className="grid grid-cols-2 gap-2">
              <PointCoordinateInput
                corner={label}
                axis="X"
                value={points[i]!.x}
                max={imageData.width}
                onCommit={(x) => onPointsChange(points.map((point, index) => (index === i ? { ...point, x } : point)))}
              />
              <PointCoordinateInput
                corner={label}
                axis="Y"
                value={points[i]!.y}
                max={imageData.height}
                onCommit={(y) => onPointsChange(points.map((point, index) => (index === i ? { ...point, y } : point)))}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PerspectiveWarpPage() {
  const [source, setSource] = useVisualState<ImageData | null>("perspective-warp", "source", null);
  const [points, setPoints] = useVisualState<Point[]>("perspective-warp", "points", []);
  const [outW, setOutW] = useVisualState<number>("perspective-warp", "outW", DEFAULT_OUTPUT_SIZE.width);
  const [outH, setOutH] = useVisualState<number>("perspective-warp", "outH", DEFAULT_OUTPUT_SIZE.height);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("perspective-warp", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("perspective-warp", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("perspective-warp", "status", "");

  const [sampling, setSampling] = useVisualState<GeometrySampling>("perspective-warp", "sampling", {});
  const binaryMask = sourceKind === "binary-mask";
  const effectiveParams = useMemo(
    () => ({
      points,
      outW,
      outH,
      ...sampling,
      ...(binaryMask ? { interp: "nearest" as const, opaqueBackground: true } : {}),
    }),
    [points, outW, outH, sampling, binaryMask],
  );

  const warped = useMemo(() => {
    if (!source || points.length !== 4) return null;
    const quadErr = validateQuadPoints(points, source.width, source.height);
    const sizeErr = validateOutputSize(outW, outH);
    if (quadErr || sizeErr) return null;
    try {
      return runPerspectiveWarp(source, effectiveParams);
    } catch {
      return null;
    }
  }, [source, points, outW, outH, effectiveParams]);

  useVisualWorkbench({
    toolId: "perspective-warp",
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
          cancelLoad();
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
          const quad = defaultInsetQuad(asset.image.width, asset.image.height);
          const size = defaultOutputSize(quad);
          setPoints(quad);
          setOutW(size.width);
          setOutH(size.height);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "透视矫正结果", kind: binaryMask ? "binary-mask" : "image", image: warped },
    ],
    params: effectiveParams,
  });

  useEffect(() => {
    if (!source) {
      setStatus("");
      return;
    }
    const quadErr = validateQuadPoints(points, source.width, source.height);
    const sizeErr = validateOutputSize(outW, outH);
    if (quadErr) setStatus(quadErr);
    else if (sizeErr) setStatus(sizeErr);
    else if (warped) setStatus(`已矫正 · 输出 ${outW}×${outH}`);
    else setStatus("无法生成预览");
  }, [source, points, outW, outH, warped, setStatus]);

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      const quad = defaultInsetQuad(decoded.imageData.width, decoded.imageData.height);
      const size = defaultOutputSize(quad);
      setSource(decoded.imageData);
      setSourceKind("image");
      setPoints(quad);
      setOutW(size.width);
      setOutH(size.height);
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setOutH, setOutW, setPoints, setSource, setSourceKind, setStatus],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const resetQuad = useCallback(() => {
    if (!source) return;
    const quad = defaultInsetQuad(source.width, source.height);
    setPoints(quad);
    const size = defaultOutputSize(quad);
    setOutW(size.width);
    setOutH(size.height);
  }, [setOutH, setOutW, setPoints, source]);

  const exportPng = useCallback(async () => {
    if (!warped) return;
    try {
      const bytes = await imageDataToPngBytes(warped);
      const name = `${(fileLabel || "warp").replace(/\.[^.]+$/, "")}-perspective.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [warped, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(PERSPECTIVE_WARP_TOOL_ID, effectiveParams);
    await saveEnvelope(envelope, "perspective-warp-params.json", "保存参数失败");
  }, [effectiveParams]);

  const parseImportedPerspectiveJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === PERSPECTIVE_WARP_TOOL_ID ? envelope.params : raw;
    return parsePerspectiveWarpJson(payload);
  }, []);

  const importJson = useVisualJsonImport(
    parseImportedPerspectiveJson,
    (parsed) => {
      setPoints(parsed.points);
      setOutW(parsed.outW);
      setOutH(parsed.outH);
      setSampling({ interp: parsed.interp, opaqueBackground: parsed.opaqueBackground });
    },
    "需要 points[4]、outW、outH",
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!source}
          onClick={() => {
            cancelLoad();
            setSource(null);
          }}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={resetQuad}>
          重置角点
        </Button>
        <VisualJsonImport onImport={importJson} />
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => void exportJson()}>
          导出 JSON
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={points.length !== 4}
          onClick={() =>
            void exportOpenCvScript(
              "perspective-warp-opencv.py",
              buildPerspectiveWarpOpenCvScript(points, outW, outH, effectiveParams),
            )
          }
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!warped} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="PerspectiveWarp">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <VisualImageDropzone
              active={dropActive}
              hasImage={!!source}
              label={fileLabel}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickNative()}
              onDragState={setDropActive}
              onFiles={(f) => void loadFiles(f)}
            />
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">输出尺寸</Label>
              <VisualParamRow
                label="宽度"
                hint="透视矫正后的输出宽度。调大→横向像素更多；调小→输出更窄。"
                value={outW}
                min={64}
                max={4096}
                onChange={setOutW}
              />
              <VisualParamRow
                label="高度"
                hint="透视矫正后的输出高度。调大→纵向像素更多；调小→输出更矮。"
                value={outH}
                min={64}
                max={4096}
                onChange={setOutH}
              />
            </div>
            <div>
              <Label htmlFor="perspective-interp" className="text-muted-foreground text-xs">
                插值
              </Label>
              <NativeSelect
                id="perspective-interp"
                className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                value={effectiveParams.interp ?? "bilinear"}
                disabled={binaryMask}
                onChange={(e) => setSampling((p) => ({ ...p, interp: e.target.value as GeometrySampling["interp"] }))}
              >
                <NativeSelectOption value="nearest">最近邻</NativeSelectOption>
                <NativeSelectOption value="bilinear">双线性</NativeSelectOption>
              </NativeSelect>
              {binaryMask && (
                <p className="text-muted-foreground mt-1 text-xs">
                  二值掩膜固定使用最近邻插值，边界填充不透明黑色，保留 0/255 像素值。
                </p>
              )}
            </div>
            {status && (
              <p role="status" aria-atomic="true" className="text-muted-foreground text-xs">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="responsive-panels min-h-0 flex-1">
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">源图与角点</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              {source ? (
                <SourceQuadCanvas imageData={source} points={points} onPointsChange={setPoints} />
              ) : (
                <VisualCanvasPreview
                  imageData={null}
                  canvasLabel="透视校正输入图像"
                  emptyText="加载图片后在此调整四角"
                />
              )}
            </CardContent>
          </Card>

          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">矫正预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={warped} canvasLabel="透视校正结果" emptyText="调整角点后显示矫正结果" />
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </div>
  );
}

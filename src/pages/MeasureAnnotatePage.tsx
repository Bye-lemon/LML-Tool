import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import {
  annotationSummary,
  clampPointToImage,
  MEASURE_MODE_LABELS,
  MEASURE_MODES,
  POINTS_NEEDED,
  recalibrateAnnotations,
  serializeMeasureAnnotateExport,
  serializeMeasureCalibration,
  tryCompleteAnnotation,
  type MeasureAnnotation,
  type MeasureCalibration,
  type MeasureMode,
  type Point,
} from "@/lib/measure-annotate";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { decodeImageBytes, downloadBytes } from "@/lib/visual/image-io";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { RotateCcw, Trash2 } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function fitContain(imgW: number, imgH: number, boxW: number, boxH: number) {
  const scale = Math.min(boxW / imgW, boxH / imgH, 1);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const offsetX = (boxW - drawW) / 2;
  const offsetY = (boxH - drawH) / 2;
  return { scale, offsetX, offsetY, drawW, drawH };
}

const KIND_COLORS: Record<MeasureAnnotation["kind"], string> = {
  distance: "rgba(37,99,235,0.95)",
  angle: "rgba(16,185,129,0.95)",
  rect: "rgba(234,88,12,0.95)",
};

function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  annotations: MeasureAnnotation[],
  draft: Point[],
  mode: MeasureMode,
  layout: { scale: number; offsetX: number; offsetY: number },
) {
  const toScreen = (p: Point) => ({
    x: layout.offsetX + p.x * layout.scale,
    y: layout.offsetY + p.y * layout.scale,
  });

  const drawHandle = (p: Point, color: string) => {
    const sp = toScreen(p);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  for (const ann of annotations) {
    const color = KIND_COLORS[ann.kind];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;

    if (ann.kind === "distance") {
      const a = toScreen(ann.points[0]);
      const b = toScreen(ann.points[1]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      drawHandle(ann.points[0], color);
      drawHandle(ann.points[1], color);
    } else if (ann.kind === "angle") {
      const a = toScreen(ann.points[0]);
      const v = toScreen(ann.points[1]);
      const b = toScreen(ann.points[2]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(v.x, v.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      drawHandle(ann.points[0], color);
      drawHandle(ann.points[1], color);
      drawHandle(ann.points[2], color);
    } else {
      const a = toScreen(ann.points[0]);
      const b = toScreen(ann.points[1]);
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = "rgba(234,88,12,0.12)";
      ctx.fillRect(x, y, w, h);
      drawHandle(ann.points[0], color);
      drawHandle(ann.points[1], color);
    }
  }

  if (draft.length > 0) {
    const color = KIND_COLORS[mode === "distance" ? "distance" : mode === "angle" ? "angle" : "rect"];
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 2;
    if (mode === "rect" && draft.length === 1) {
      // only first corner while waiting for second
    } else if (draft.length >= 2 && (mode === "distance" || mode === "rect")) {
      const a = toScreen(draft[0]!);
      const b = toScreen(draft[1]!);
      if (mode === "distance") {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else {
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        ctx.strokeRect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      }
    } else if (mode === "angle" && draft.length >= 2) {
      ctx.beginPath();
      const first = toScreen(draft[0]!);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < draft.length; i++) {
        const sp = toScreen(draft[i]!);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const p of draft) drawHandle(p, color);
  }
}

function MeasureCanvas({
  imageData,
  annotations,
  draft,
  mode,
  onImageClick,
}: {
  imageData: ImageData;
  annotations: MeasureAnnotation[];
  draft: Point[];
  mode: MeasureMode;
  onImageClick: (p: Point) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setBox({ w: el.clientWidth, h: Math.max(280, el.clientHeight) });
    });
    ro.observe(el);
    setBox({ w: el.clientWidth, h: Math.max(280, el.clientHeight) });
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

    drawAnnotations(ctx, annotations, draft, mode, layout);
  }, [imageData, annotations, draft, mode, layout, box.w, box.h]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (
      sx < layout.offsetX ||
      sy < layout.offsetY ||
      sx > layout.offsetX + layout.drawW ||
      sy > layout.offsetY + layout.drawH
    ) {
      return;
    }
    const imgPt = clampPointToImage(
      {
        x: (sx - layout.offsetX) / layout.scale,
        y: (sy - layout.offsetY) / layout.scale,
      },
      imageData.width,
      imageData.height,
    );
    onImageClick(imgPt);
  };

  return (
    <div
      ref={wrapRef}
      className="border-border/60 bg-muted/15 relative flex min-h-[18rem] flex-1 overflow-hidden rounded-lg border"
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-crosshair"
        onPointerDown={onPointerDown}
        aria-label="测量标注画布"
        role="img"
      />
    </div>
  );
}

export default function MeasureAnnotatePage() {
  const [mode, setMode] = useVisualState<MeasureMode>("measure-annotate", "mode", "distance");
  const [calibration, setCalibration] = useVisualState<MeasureCalibration>("measure-annotate", "calibration", () =>
    serializeMeasureCalibration({ pxPerUnit: null, unitLabel: "px" }),
  );
  const [pxPerUnitInput, setPxPerUnitInput] = useVisualState("measure-annotate", "pxPerUnitInput", "");
  const [source, setSource] = useVisualState<ImageData | null>("measure-annotate", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("measure-annotate", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("measure-annotate", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [annotations, setAnnotations] = useVisualState<MeasureAnnotation[]>("measure-annotate", "annotations", []);
  const [draft, setDraft] = useVisualState<Point[]>("measure-annotate", "draft", []);
  const [status, setStatus] = useVisualState("measure-annotate", "status", "");
  const [manualX, setManualX] = useState("");
  const [manualY, setManualY] = useState("");

  const need = POINTS_NEEDED[mode];

  useVisualWorkbench({
    toolId: "measure-annotate",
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
          setAnnotations([]);
          setDraft([]);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "测量标注叠加图",
        kind: "image",
        preview: annotations.length ? source : null,
        prepare:
          source && annotations.length
            ? async () => {
                if (!source || !annotations.length) return null;
                const canvas = document.createElement("canvas");
                canvas.width = source.width;
                canvas.height = source.height;
                const ctx = canvas.getContext("2d");
                if (!ctx) throw new Error("无法绘制测量标注");
                ctx.putImageData(source, 0, 0);
                drawAnnotations(ctx, annotations, [], mode, { scale: 1, offsetX: 0, offsetY: 0 });
                return ctx.getImageData(0, 0, source.width, source.height);
              }
            : undefined,
      },
    ],
    params: { calibration, annotations },
  });

  useEffect(() => {
    setAnnotations((prev) => recalibrateAnnotations(prev, calibration));
  }, [calibration, setAnnotations]);

  useEffect(() => {
    if (!source) {
      setStatus("");
      return;
    }
    const remaining = need - draft.length;
    const modeLabel = MEASURE_MODE_LABELS[mode];
    if (remaining > 0) {
      setStatus(`${modeLabel}：再点击 ${remaining} 个点（已选 ${draft.length}/${need}）`);
    } else {
      setStatus(`${modeLabel} · 已标注 ${annotations.length} 项`);
    }
  }, [source, mode, draft.length, need, annotations.length, setStatus]);

  const patchCalibration = useCallback(
    (partial: Partial<MeasureCalibration>) => {
      setCalibration((c) => serializeMeasureCalibration({ ...c, ...partial }));
    },
    [setCalibration],
  );

  const applyPxPerUnit = useCallback(
    (raw: string) => {
      setPxPerUnitInput(raw);
      const trimmed = raw.trim();
      if (!trimmed) {
        patchCalibration({ pxPerUnit: null });
        return;
      }
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) patchCalibration({ pxPerUnit: n });
    },
    [patchCalibration, setPxPerUnitInput],
  );

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setAnnotations([]);
      setDraft([]);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setAnnotations, setDraft, setFileLabel, setSource, setSourceKind, setStatus],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const clearAll = useCallback(() => {
    cancelLoad();
    setSource(null);
    setFileLabel(null);
    setAnnotations([]);
    setDraft([]);
  }, [cancelLoad, setAnnotations, setDraft, setFileLabel, setSource]);

  const clearAnnotations = useCallback(() => {
    setAnnotations([]);
    setDraft([]);
  }, [setAnnotations, setDraft]);

  const undoDraft = useCallback(() => {
    setDraft((d) => d.slice(0, -1));
  }, [setDraft]);

  const removeAnnotation = useCallback(
    (id: string) => {
      setAnnotations((list) => list.filter((a) => a.id !== id));
    },
    [setAnnotations],
  );

  const onImageClick = useCallback(
    (p: Point) => {
      setDraft((prev) => {
        const next = [...prev, p];
        const completed = tryCompleteAnnotation(mode, next, calibration);
        if (completed) {
          setAnnotations((list) => [...list, completed]);
          return [];
        }
        return next;
      });
    },
    [setDraft, mode, calibration, setAnnotations],
  );

  const addCoordinatePoint = useCallback(() => {
    if (!source || !manualX.trim() || !manualY.trim()) return;
    const x = Number(manualX);
    const y = Number(manualY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < 0 || x > source.width || y < 0 || y > source.height) return;
    onImageClick({ x, y });
    setManualX("");
    setManualY("");
  }, [source, manualX, manualY, onImageClick]);

  const changeMode = useCallback(
    (next: MeasureMode) => {
      setMode(next);
      setDraft([]);
    },
    [setDraft, setMode],
  );

  const exportJson = useCallback(async () => {
    const payload = {
      version: 1 as const,
      toolId: "measure-annotate" as const,
      calibration,
      image: source ? { width: source.width, height: source.height, label: fileLabel } : undefined,
      annotations,
    };
    const text = serializeMeasureAnnotateExport(payload);
    const name = "measure-annotate.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("标注已保存");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("保存标注失败", e);
    }
  }, [calibration, source, fileLabel, annotations]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={clearAll}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={annotations.length === 0 && draft.length === 0}
          onClick={clearAnnotations}
        >
          清空标注
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={draft.length === 0} onClick={undoDraft}>
          撤销点
        </Button>
        <Button type="button" size="sm" disabled={annotations.length === 0} onClick={() => void exportJson()}>
          导出标注 JSON
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="MeasureAnnotate">
        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle>输入与测量</CardTitle>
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
              <Label className="text-muted-foreground text-xs">点击模式</Label>
              <div className="flex flex-wrap gap-2">
                {MEASURE_MODES.map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={mode === m ? "default" : "outline"}
                    className="h-8"
                    onClick={() => changeMode(m)}
                  >
                    {MEASURE_MODE_LABELS[m]}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2" role="group" aria-label="图像像素坐标输入">
              <p className="text-muted-foreground text-xs">
                可点击画布，也可输入像素坐标；范围 X 0–{source?.width ?? "—"}、Y 0–{source?.height ?? "—"}。
              </p>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="measure-coordinate-x" className="text-xs">
                    X
                  </Label>
                  <Input
                    id="measure-coordinate-x"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={source?.width}
                    step="any"
                    value={manualX}
                    onChange={(event) => setManualX(event.target.value)}
                    disabled={!source}
                    className="h-8 tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="measure-coordinate-y" className="text-xs">
                    Y
                  </Label>
                  <Input
                    id="measure-coordinate-y"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={source?.height}
                    step="any"
                    value={manualY}
                    onChange={(event) => setManualY(event.target.value)}
                    disabled={!source}
                    className="h-8 tabular-nums"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8"
                  disabled={
                    !source ||
                    !manualX.trim() ||
                    !manualY.trim() ||
                    !Number.isFinite(Number(manualX)) ||
                    !Number.isFinite(Number(manualY)) ||
                    Number(manualX) < 0 ||
                    Number(manualX) > source.width ||
                    Number(manualY) < 0 ||
                    Number(manualY) > source.height
                  }
                  onClick={addCoordinatePoint}
                >
                  添加点
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">标定（可选）</Label>
              <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
                <span className="text-muted-foreground text-xs">px / 单位</span>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="留空=像素"
                  value={pxPerUnitInput}
                  onChange={(e) => applyPxPerUnit(e.target.value)}
                  className="border-border bg-background h-8 w-full rounded border px-2 text-xs tabular-nums"
                  aria-label="像素每单位"
                />
              </label>
              <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
                <span className="text-muted-foreground text-xs">单位标签</span>
                <Input
                  type="text"
                  value={calibration.unitLabel}
                  onChange={(e) => patchCalibration({ unitLabel: e.target.value || "px" })}
                  className="border-border bg-background h-8 w-full rounded border px-2 text-xs"
                  aria-label="单位标签"
                  disabled={calibration.pxPerUnit == null}
                />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">计算结果</Label>
              {annotations.length === 0 ? (
                <EmptyState
                  className="py-6"
                  illustration={<DrawerArt className="w-[112px]" />}
                  title={STATE_COPY.empty.title}
                  description="点画布或输入坐标后，结果会列在这里。"
                  quote={STATE_COPY.empty.quote}
                  quoteBy={STATE_COPY.empty.quoteBy}
                />
              ) : (
                <ul className="flex max-h-64 flex-col gap-2 overflow-auto">
                  {annotations.map((ann, i) => (
                    <li
                      key={ann.id}
                      className="border-border/60 bg-muted/20 flex items-start justify-between gap-2 rounded border px-2 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium">
                          #{i + 1} · {MEASURE_MODE_LABELS[ann.kind]}
                        </p>
                        <p className="text-muted-foreground text-xs tabular-nums">
                          {annotationSummary(ann, calibration)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 w-8 shrink-0 p-0"
                        aria-label={`删除标注 ${i + 1}`}
                        onClick={() => removeAnnotation(ann.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {status && (
              <p role="status" className="text-muted-foreground text-xs tabular-nums">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle>预览与标注</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            {source ? (
              <MeasureCanvas
                imageData={source}
                annotations={annotations}
                draft={draft}
                mode={mode}
                onImageClick={onImageClick}
              />
            ) : (
              <VisualCanvasPreview imageData={null} canvasLabel="测量图像画布" emptyText="加载图片后点击画布进行测量" />
            )}
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

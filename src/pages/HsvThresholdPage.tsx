import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { notifyOperationError } from "@/lib/feedback";
import {
  applyHsvPreset,
  buildHsvThresholdOpenCvScript,
  defaultHsvRange,
  expandHsvAroundSample,
  HSV_PRESETS,
  parseHsvRangeJson,
  rgbToHsvOpenCvInt,
  validateHsvRange,
  type HsvPresetId,
  type HsvRange,
  type HsvTolerance,
} from "@/lib/hsv-threshold";
import { isTauriRuntime } from "@/lib/tools";
import { cn } from "@/lib/utils";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";
import { processVisualPipeline } from "@/lib/visual/processing";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { Download, Pipette, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

const HSV_TOOL_ID = "hsv-threshold";
const DEFAULT_TOLERANCE: HsvTolerance = { h: 10, s: 40, v: 40 };

function sampleSourceAt(
  source: ImageData,
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement,
  mode: VisualCompareMode,
): { r: number; g: number; b: number; x: number; y: number } | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const relX = clientX - rect.left;
  const relY = clientY - rect.top;
  if (relY < 0 || relY >= rect.height) return null;

  let mapWidth = rect.width;
  if (mode === "side-by-side") {
    // Left panel is source; gap + after fill the rest (composeSideBySide gap=4).
    const gap = 4;
    const total = source.width * 2 + gap;
    mapWidth = rect.width * (source.width / total);
    if (relX < 0 || relX >= mapWidth) return null;
  } else if (relX < 0 || relX >= rect.width) {
    return null;
  }

  const x = Math.min(source.width - 1, Math.max(0, Math.floor((relX / mapWidth) * source.width)));
  const y = Math.min(source.height - 1, Math.max(0, Math.floor((relY / rect.height) * source.height)));
  return sampleSourcePixel(source, x, y);
}

function sampleSourcePixel(
  source: ImageData,
  x: number,
  y: number,
): { r: number; g: number; b: number; x: number; y: number } | null {
  if (x < 0 || y < 0 || x >= source.width || y >= source.height) return null;
  const i = (y * source.width + x) * 4;
  return { r: source.data[i]!, g: source.data[i + 1]!, b: source.data[i + 2]!, x, y };
}

export default function HsvThresholdPage() {
  const [range, setRange] = useVisualState<HsvRange>("hsv-threshold", "range", defaultHsvRange);
  const [source, setSource] = useVisualState<ImageData | null>("hsv-threshold", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("hsv-threshold", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("hsv-threshold", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("hsv-threshold", "compareMode", "wipe");
  const [pickMode, setPickMode] = useVisualState("hsv-threshold", "pickMode", false);
  const [tolerance, setTolerance] = useVisualState<HsvTolerance>("hsv-threshold", "tolerance", DEFAULT_TOLERANCE);
  const [pickCoordinates, setPickCoordinates] = useState({ x: 0, y: 0 });
  const [sampled, setSampled] = useVisualState<{ h: number; s: number; v: number } | null>(
    "hsv-threshold",
    "sampled",
    null,
  );
  const [status, setStatus] = useVisualState("hsv-threshold", "status", "");
  const previewWrapRef = useRef<HTMLDivElement>(null);

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "hsv", type: "hsvInRange", enabled: true, range }] }),
    [range],
  );
  const {
    result: fullResult,
    preview: mask,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateHsvRange(range) });

  useVisualWorkbench({
    toolId: "hsv-threshold",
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
          setPickCoordinates({ x: 0, y: 0 });
          setSampled(null);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "HSV 掩码",
        kind: "binary-mask",
        preview: mask,
        prepare: source
          ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
    ],
    params: { range, tolerance },
  });

  useEffect(() => {
    const err = validateHsvRange(range);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (source) {
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      const sampleLabel = sampled ? `已取色 HSV(${sampled.h}, ${sampled.s}, ${sampled.v})` : "对比预览";
      setStatus(
        computing ? `${sampleLabel} · ${modeLabel} · 计算中…` : `${sampleLabel} · ${modeLabel} · 白=命中 · 预览≤1024`,
      );
    } else setStatus("");
  }, [range, source, compareMode, computing, processingError, sampled, setStatus]);

  useEffect(() => {
    if (!sampled) return;
    setRange(expandHsvAroundSample(sampled, tolerance));
  }, [sampled, setRange, tolerance]);

  const patch = (partial: Partial<HsvRange>) => {
    setSampled(null);
    setRange((r) => ({ ...r, ...partial }));
  };
  const patchTol = (partial: Partial<HsvTolerance>) => setTolerance((t) => ({ ...t, ...partial }));

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setPickCoordinates({ x: 0, y: 0 });
      setSampled(null);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setSampled, setSource, setSourceKind, setStatus],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const exportMask = useCallback(async () => {
    if (!source) return;
    const err = validateHsvRange(range);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const fullMask = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(fullMask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-hsv-mask.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [source, range, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(HSV_TOOL_ID, range);
    await saveEnvelope(envelope, "hsv-threshold-params.json", "保存参数失败");
  }, [range]);

  const parseImportedHsvJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === HSV_TOOL_ID ? envelope.params : raw;
    return parseHsvRangeJson(payload);
  }, []);

  const importJson = useVisualJsonImport(
    parseImportedHsvJson,
    (parsed) => {
      setSampled(null);
      setRange(parsed);
    },
    "需要 hmin/hmax/smin/smax/vmin/vmax",
  );

  const onPreviewClick = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      if (!pickMode || !source) return;
      const canvas = e.currentTarget;
      const px = sampleSourceAt(source, e.clientX, e.clientY, canvas, compareMode);
      if (!px) return;
      const hsv = rgbToHsvOpenCvInt(px.r, px.g, px.b);
      setPickCoordinates({ x: px.x, y: px.y });
      setSampled(hsv);
      setStatus(`取色 HSV(${hsv.h}, ${hsv.s}, ${hsv.v}) · (${px.x}, ${px.y})`);
    },
    [pickMode, source, compareMode, setSampled, setStatus],
  );

  const validPickCoordinates =
    !!source &&
    Number.isInteger(pickCoordinates.x) &&
    Number.isInteger(pickCoordinates.y) &&
    pickCoordinates.x >= 0 &&
    pickCoordinates.y >= 0 &&
    pickCoordinates.x < source.width &&
    pickCoordinates.y < source.height;

  const applyPickCoordinates = () => {
    if (!source || !validPickCoordinates) return;
    const pixel = sampleSourcePixel(source, pickCoordinates.x, pickCoordinates.y);
    if (!pixel) return;
    const hsv = rgbToHsvOpenCvInt(pixel.r, pixel.g, pixel.b);
    setSampled(hsv);
    setStatus(`取色 HSV(${hsv.h}, ${hsv.s}, ${hsv.v}) · (${pixel.x}, ${pixel.y})`);
  };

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
            setFileLabel(null);
            setSampled(null);
            setPickCoordinates({ x: 0, y: 0 });
            setPickMode(false);
            setStatus("");
          }}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <VisualRecipeActions
          onImport={importJson}
          onExportJson={() => void exportJson()}
          onExportScript={() =>
            void exportOpenCvScript("hsv-threshold-opencv.py", buildHsvThresholdOpenCvScript(range))
          }
        />
        <Button type="button" size="sm" disabled={!source} onClick={() => void exportMask()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出掩码
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="HsvThreshold">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与阈值</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <VisualImageDropzone
              active={dropActive}
              hasImage={!!source}
              label={fileLabel}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickNative()}
              onDragState={setDropActive}
              onFiles={(f) => void loadFiles(f)}
            />
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(HSV_PRESETS) as HsvPresetId[]).map((id) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => {
                    setSampled(null);
                    setRange(applyHsvPreset(id));
                  }}
                >
                  {HSV_PRESETS[id].label}
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={pickMode ? "default" : "outline"}
                  className="h-8"
                  disabled={!source}
                  aria-pressed={pickMode}
                  onClick={() => setPickMode((v) => !v)}
                >
                  <Pipette className="mr-1.5 h-3.5 w-3.5" />
                  {pickMode ? "退出取色" : "取色"}
                </Button>
              </div>
              {pickMode ? (
                <p className="text-muted-foreground text-xs">
                  在预览上点击像素，按容差扩展 H/S/V 范围（H 支持跨 0 环绕）。
                </p>
              ) : null}
              {sampled ? (
                <p className="text-foreground text-xs tabular-nums">
                  已取色 HSV({sampled.h}, {sampled.s}, {sampled.v})
                </p>
              ) : null}
              {pickMode && source ? (
                <div role="group" aria-label="取色像素坐标" className="grid grid-cols-2 items-end gap-2">
                  <p className="text-muted-foreground col-span-2 text-xs">
                    输入像素坐标后可通过键盘取色（0–{source.width - 1}，0–{source.height - 1}）。
                  </p>
                  <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
                    X 坐标
                    <Input
                      type="number"
                      min={0}
                      max={source.width - 1}
                      step={1}
                      aria-label="取色 X 坐标"
                      value={pickCoordinates.x}
                      onChange={(event) => setPickCoordinates((point) => ({ ...point, x: Number(event.target.value) }))}
                      className="h-8 tabular-nums"
                    />
                  </label>
                  <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
                    Y 坐标
                    <Input
                      type="number"
                      min={0}
                      max={source.height - 1}
                      step={1}
                      aria-label="取色 Y 坐标"
                      value={pickCoordinates.y}
                      onChange={(event) => setPickCoordinates((point) => ({ ...point, y: Number(event.target.value) }))}
                      className="h-8 tabular-nums"
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="col-span-2"
                    disabled={!validPickCoordinates}
                    onClick={applyPickCoordinates}
                  >
                    按坐标取色
                  </Button>
                </div>
              ) : null}
              {(pickMode || sampled) && (
                <>
                  <VisualParamRow
                    label="H 容差"
                    hint="围绕取样色相扩展 Hue 范围。调大→命中更多相近颜色；调小→只保留更接近取样色的色相。"
                    value={tolerance.h}
                    min={0}
                    max={90}
                    onChange={(h) => patchTol({ h })}
                  />
                  <VisualParamRow
                    label="S 容差"
                    hint="围绕取样饱和度扩展范围。调大→允许颜色鲜艳度差异更大；调小→饱和度匹配更严格。"
                    value={tolerance.s}
                    min={0}
                    max={255}
                    onChange={(s) => patchTol({ s })}
                  />
                  <VisualParamRow
                    label="V 容差"
                    hint="围绕取样明度扩展范围。调大→允许亮暗差异更大；调小→亮度匹配更严格。"
                    value={tolerance.v}
                    min={0}
                    max={255}
                    onChange={(v) => patchTol({ v })}
                  />
                </>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <VisualParamRow
                label="H min"
                hint="色相下界（OpenCV H: 0-180）。调大→排除更低色相；调小→包含更多低色相。"
                value={range.hmin}
                min={0}
                max={180}
                onChange={(hmin) => patch({ hmin })}
              />
              <VisualParamRow
                label="H max"
                hint="色相上界（OpenCV H: 0-180）。调大→包含更多高色相；调小→更早截断高色相。"
                value={range.hmax}
                min={0}
                max={180}
                onChange={(hmax) => patch({ hmax })}
              />
              <VisualParamRow
                label="S min"
                hint="饱和度下界。调大→过滤灰淡区域；调小→允许更低饱和度进入掩码。"
                value={range.smin}
                min={0}
                max={255}
                onChange={(smin) => patch({ smin })}
              />
              <VisualParamRow
                label="S max"
                hint="饱和度上界。调大→允许更鲜艳颜色；调小→排除过饱和区域。"
                value={range.smax}
                min={0}
                max={255}
                onChange={(smax) => patch({ smax })}
              />
              <VisualParamRow
                label="V min"
                hint="明度下界。调大→过滤暗部；调小→保留更暗区域。"
                value={range.vmin}
                min={0}
                max={255}
                onChange={(vmin) => patch({ vmin })}
              />
              <VisualParamRow
                label="V max"
                hint="明度上界。调大→保留更亮区域；调小→排除高亮区域。"
                value={range.vmax}
                min={0}
                max={255}
                onChange={(vmax) => patch({ vmax })}
              />
            </div>
            {status && (
              <p role="status" aria-live="polite" aria-atomic="true" className="text-muted-foreground text-xs">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <div
              ref={previewWrapRef}
              className={cn("flex min-h-0 flex-1 flex-col", pickMode && source && "cursor-crosshair")}
            >
              <VisualComparePreview
                before={previewSource}
                after={mask}
                canvasLabel="HSV 阈值掩码对比"
                mode={compareMode}
                onModeChange={setCompareMode}
                loading={computing && !!previewSource}
                emptyText={pickMode ? "加载图片后点击预览取色" : "加载图片后显示 HSV 掩码对比"}
                className="min-h-[18rem] flex-1"
                onCanvasClick={onPreviewClick}
              />
            </div>
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

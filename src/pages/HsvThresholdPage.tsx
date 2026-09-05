import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline } from "@/lib/visual/processing";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, Pipette, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadEnvelopeJson, makeEnvelope, parseEnvelope, prepareEnvelopeSave } from "@/lib/visual/export-schema";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";
import { base64ToUint8Array } from "@/lib/base64";
import { cn } from "@/lib/utils";

const HSV_TOOL_ID = "hsv-threshold";
const DEFAULT_TOLERANCE: HsvTolerance = { h: 10, s: 40, v: 40 };

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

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
  const [sampled, setSampled] = useVisualState<{ h: number; s: number; v: number } | null>(
    "hsv-threshold",
    "sampled",
    null,
  );
  const [status, setStatus] = useVisualState("hsv-threshold", "status", "选择图片开始");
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
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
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
      setStatus(computing ? `对比预览 · ${modeLabel} · 计算中…` : `对比预览 · ${modeLabel} · 白=命中 · 预览≤1024`);
    }
  }, [range, source, compareMode, computing, processingError, setStatus]);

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
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setSampled(null);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setSampled, setSource, setSourceKind, setStatus],
  );

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      try {
        await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (e) {
        notifyOperationError("加载失败", e);
      }
    },
    [loadBytes],
  );

  const pickNative = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
      });
      if (!picked) return;
      const path = resolvePath(picked);
      await loadBytes(await readPathBytes(path), basenameFromPath(path));
    } catch (e) {
      notifyOperationError("打开失败", e);
    }
  }, [loadBytes]);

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
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        await api.writeBase64ToFile(bytesToBase64(bytes), savePath.includes(".") ? savePath : `${savePath}.png`);
        notifyOperationSuccess("已保存", name);
      } else {
        downloadBytes(bytes, "image/png", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [source, range, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(HSV_TOOL_ID, range);
    try {
      if (isTauriRuntime()) {
        const { text, suggestedName } = prepareEnvelopeSave(envelope);
        const savePath = await pickSavePath(suggestedName, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("参数已保存");
      } else {
        downloadEnvelopeJson(envelope);
        notifyOperationSuccess("已下载", "hsv-threshold-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [range]);

  const parseImportedHsvJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === HSV_TOOL_ID ? envelope.params : raw;
    return parseHsvRangeJson(payload);
  }, []);

  const importJson = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        await api.syncFileReadAllowlist(path);
        const text = await api.readFileAsText(path);
        const parsed = parseImportedHsvJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 hmin/hmax/smin/smax/vmin/vmax");
          return;
        }
        setSampled(null);
        setRange(parsed);
        notifyOperationSuccess("已载入参数");
        return;
      }
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const parsed = parseImportedHsvJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 hmin/hmax/smin/smax/vmin/vmax");
            return;
          }
          setSampled(null);
          setRange(parsed);
          notifyOperationSuccess("已载入参数");
        } catch (e) {
          notifyOperationError("读取失败", e);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, [parseImportedHsvJson, setRange, setSampled]);

  const onPreviewClick = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      if (!pickMode || !source) return;
      const canvas = e.currentTarget;
      const px = sampleSourceAt(source, e.clientX, e.clientY, canvas, compareMode);
      if (!px) return;
      const hsv = rgbToHsvOpenCvInt(px.r, px.g, px.b);
      setSampled(hsv);
      setStatus(`取色 HSV(${hsv.h}, ${hsv.s}, ${hsv.v}) · (${px.x}, ${px.y})`);
    },
    [pickMode, source, compareMode, setSampled, setStatus],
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
            setSource(null);
            setFileLabel(null);
            setSampled(null);
            setPickMode(false);
          }}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
          导入 JSON
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void exportJson()}>
          导出 JSON
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void exportOpenCvScript("hsv-threshold-opencv.py", buildHsvThresholdOpenCvScript(range))}
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!source} onClick={() => void exportMask()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出掩码
        </Button>
      </VisualHubToolbar>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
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
                  className="h-7"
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
                <Label className="text-muted-foreground text-xs">取色</Label>
                <Button
                  type="button"
                  size="sm"
                  variant={pickMode ? "default" : "outline"}
                  className="h-7"
                  disabled={!source}
                  onClick={() => setPickMode((v) => !v)}
                >
                  <Pipette className="mr-1.5 h-3.5 w-3.5" />
                  {pickMode ? "取色中" : "取色"}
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
            <p className="text-muted-foreground text-xs">{status}</p>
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
      </div>
    </div>
  );
}

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { NumericFields } from "@/components/visual/NumericFields";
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
  buildImageReshapeOpenCvScript,
  defaultImageReshapeParams,
  parseImageReshapeParamsJson,
  RESHAPE_PARAM_LIMITS,
  validateImageReshapeParams,
  type ImageReshapeParams,
} from "@/lib/image-reshape";
import { isTauriRuntime } from "@/lib/tools";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { processVisualPipeline } from "@/lib/visual/processing";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { Download, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useState } from "react";

const TOOL_ID = "reshape";

const MODE_LABELS = { pad: "填充", crop: "中心裁剪", reinterpret: "像素重排" } as const;

export default function ImageReshapePage() {
  const [params, setParams] = useVisualState<ImageReshapeParams>("image-reshape", "params", defaultImageReshapeParams);
  const [source, setSource] = useVisualState<ImageData | null>("image-reshape", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("image-reshape", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("image-reshape", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("image-reshape", "status", "");
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>(
    "image-reshape",
    "compareMode",
    "side-by-side",
  );

  const binaryMask = sourceKind === "binary-mask";
  const effectiveParams = useMemo<ImageReshapeParams>(
    () => (binaryMask ? { ...params, fillR: 0, fillG: 0, fillB: 0 } : params),
    [binaryMask, params],
  );
  const paramError = validateImageReshapeParams(effectiveParams, source ? source.width * source.height : undefined);

  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "reshape", type: "reshape", enabled: true, ...effectiveParams }] }),
    [effectiveParams],
  );
  const {
    result: fullResult,
    preview: result,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, {
    enabled: !paramError,
  });

  useVisualWorkbench({
    toolId: "image-reshape",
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
          setParams((p) => ({ ...p, width: asset.image.width, height: asset.image.height }));
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "画布结果",
        kind: binaryMask ? "binary-mask" : "image",
        preview: result,
        prepare:
          source && !paramError
            ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
            : undefined,
      },
    ],
    params: effectiveParams,
  });

  useEffect(() => {
    const pixels = source ? source.width * source.height : undefined;
    const err = validateImageReshapeParams(effectiveParams, pixels);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("");
    else {
      setStatus(
        computing
          ? `${MODE_LABELS[params.mode]} → ${params.width}×${params.height} · 计算中…`
          : `${MODE_LABELS[params.mode]} → ${params.width}×${params.height} · 源 ${source.width}×${source.height}`,
      );
    }
  }, [params, effectiveParams, source, computing, processingError, setStatus]);

  const patch = (partial: Partial<ImageReshapeParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setParams((p) => ({
        ...p,
        width: decoded.imageData.width,
        height: decoded.imageData.height,
      }));
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setParams, setSource, setSourceKind, setStatus],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const suggestReinterpret = useCallback(() => {
    if (!source) return;
    const n = source.width * source.height;
    // Prefer a factor near square
    let bestW = source.width;
    let bestH = source.height;
    for (let w = 1; w * w <= n; w++) {
      if (n % w === 0) {
        const h = n / w;
        if (Math.abs(w - h) < Math.abs(bestW - bestH)) {
          bestW = w;
          bestH = h;
        }
      }
    }
    setParams((p) => ({ ...p, mode: "reinterpret", width: bestW, height: bestH }));
  }, [setParams, source]);

  const exportPng = useCallback(async () => {
    if (!source) return;
    const err = validateImageReshapeParams(effectiveParams, source.width * source.height);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "reshape").replace(/\.[^.]+$/, "")}-reshape.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [source, effectiveParams, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(TOOL_ID, effectiveParams);
    await saveEnvelope(envelope, undefined, "保存失败");
  }, [effectiveParams]);

  const importJson = useVisualJsonImport(
    (raw) => {
      const envelope = parseEnvelope(raw);
      return parseImageReshapeParamsJson(envelope?.toolId === TOOL_ID ? envelope.params : raw);
    },
    setParams,
    "reshape 参数不正确",
  );

  const L = RESHAPE_PARAM_LIMITS;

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
        <VisualRecipeActions
          onImport={importJson}
          onExportJson={() => void exportJson()}
          onExportScript={() =>
            void exportOpenCvScript("image-reshape-opencv.py", buildImageReshapeOpenCvScript(effectiveParams))
          }
        />
        <Button type="button" size="sm" disabled={!source || !!paramError} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="ImageReshape">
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
            <div className="flex flex-col gap-3">
              <div>
                <Label htmlFor="reshape-mode" className="text-muted-foreground text-xs">
                  模式
                </Label>
                <NativeSelect
                  id="reshape-mode"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={params.mode}
                  onChange={(e) => patch({ mode: e.target.value as ImageReshapeParams["mode"] })}
                >
                  <NativeSelectOption value="pad">填充（pad）</NativeSelectOption>
                  <NativeSelectOption value="crop">中心裁剪（crop）</NativeSelectOption>
                  <NativeSelectOption value="reinterpret">像素重排（reinterpret）</NativeSelectOption>
                </NativeSelect>
              </div>
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  [
                    "width",
                    "宽度（像素）",
                    L.size.min,
                    L.size.max,
                    "目标画布宽度。调大→画布更宽；调小→画布更窄或裁剪更多。",
                  ],
                  [
                    "height",
                    "高度（像素）",
                    L.size.min,
                    L.size.max,
                    "目标画布高度。调大→画布更高；调小→画布更矮或裁剪更多。",
                  ],
                ]}
              />
              {params.mode === "pad" ? (
                <>
                  <VisualParamRow
                    label="填 R"
                    hint="填充背景红色通道。调大→背景更偏红/更亮；调小→红色成分更少。"
                    value={effectiveParams.fillR}
                    disabled={binaryMask}
                    min={0}
                    max={255}
                    onChange={(fillR) => patch({ fillR })}
                  />
                  <VisualParamRow
                    label="填 G"
                    hint="填充背景绿色通道。调大→背景更偏绿/更亮；调小→绿色成分更少。"
                    value={effectiveParams.fillG}
                    disabled={binaryMask}
                    min={0}
                    max={255}
                    onChange={(fillG) => patch({ fillG })}
                  />
                  <VisualParamRow
                    label="填 B"
                    hint="填充背景蓝色通道。调大→背景更偏蓝/更亮；调小→蓝色成分更少。"
                    value={effectiveParams.fillB}
                    disabled={binaryMask}
                    min={0}
                    max={255}
                    onChange={(fillB) => patch({ fillB })}
                  />
                </>
              ) : null}
              {params.mode === "reinterpret" ? (
                <Button type="button" variant="secondary" size="sm" disabled={!source} onClick={suggestReinterpret}>
                  建议近方形尺寸
                </Button>
              ) : null}
            </div>
            {binaryMask && (
              <p className="text-muted-foreground text-xs">二值掩膜保留 0/255 像素值，新增画布固定填充黑色背景。</p>
            )}
            {status && (
              <p role="status" aria-live="polite" className="text-muted-foreground text-xs">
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
            <VisualComparePreview
              before={source}
              after={result}
              canvasLabel="图像重塑前后对比"
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!source}
              emptyText="加载图片后显示重排对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

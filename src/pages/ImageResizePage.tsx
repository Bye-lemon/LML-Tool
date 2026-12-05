import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { notifyOperationError } from "@/lib/feedback";
import {
  buildImageResizeOpenCvScript,
  defaultImageResizeParams,
  parseImageResizeParamsJson,
  RESIZE_PARAM_LIMITS,
  resolveResizeOutputSize,
  validateImageResizeParams,
  type ImageResizeParams,
} from "@/lib/image-resize";
import { isTauriRuntime } from "@/lib/tools";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";
import { processVisualPipeline } from "@/lib/visual/processing";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { Download, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useState } from "react";

const TOOL_ID = "resize";

export default function ImageResizePage() {
  const [params, setParams] = useVisualState<ImageResizeParams>("image-resize", "params", defaultImageResizeParams);
  const [source, setSource] = useVisualState<ImageData | null>("image-resize", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("image-resize", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("image-resize", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("image-resize", "status", "");
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>(
    "image-resize",
    "compareMode",
    "side-by-side",
  );

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const binaryMask = sourceKind === "binary-mask";
  const effectiveParams = useMemo<ImageResizeParams>(
    () => (binaryMask ? { ...params, interp: "nearest" } : params),
    [binaryMask, params],
  );

  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "resize", type: "resize", enabled: true, ...effectiveParams }] }),
    [effectiveParams],
  );
  const {
    result: fullResult,
    preview: result,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateImageResizeParams(effectiveParams) });

  useVisualWorkbench({
    toolId: "image-resize",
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
        label: "缩放结果",
        kind: binaryMask ? "binary-mask" : "image",
        preview: result,
        prepare: source
          ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
    ],
    params: effectiveParams,
  });

  useEffect(() => {
    const err = validateImageResizeParams(effectiveParams);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("");
    else {
      const size = resolveResizeOutputSize(source.width, source.height, params);
      setStatus(
        computing
          ? `正在计算输出 ${size.outW}×${size.outH}…`
          : `输出 ${size.outW}×${size.outH} 像素 · ${effectiveParams.interp === "nearest" ? "最近邻" : "双线性"}`,
      );
    }
  }, [params, effectiveParams, source, computing, processingError, setStatus]);

  const patch = (partial: Partial<ImageResizeParams>) => setParams((p) => ({ ...p, ...partial }));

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

  const exportPng = useCallback(async () => {
    if (!source) return;
    const err = validateImageResizeParams(effectiveParams);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "resize").replace(/\.[^.]+$/, "")}-resize.png`;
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
      return parseImageResizeParamsJson(envelope?.toolId === TOOL_ID ? envelope.params : raw);
    },
    setParams,
    "resize 参数不正确",
  );

  const L = RESIZE_PARAM_LIMITS;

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
            void exportOpenCvScript("image-resize-opencv.py", buildImageResizeOpenCvScript(effectiveParams))
          }
        />
        <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="ImageResize">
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
                <Label htmlFor="resize-mode" className="text-muted-foreground text-xs">
                  模式
                </Label>
                <NativeSelect
                  id="resize-mode"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={params.mode}
                  onChange={(e) => patch({ mode: e.target.value as ImageResizeParams["mode"] })}
                >
                  <NativeSelectOption value="absolute">绝对尺寸</NativeSelectOption>
                  <NativeSelectOption value="scale">比例缩放</NativeSelectOption>
                </NativeSelect>
              </div>
              {params.mode === "absolute" ? (
                <>
                  <NumericFields
                    value={params}
                    onPatch={patch}
                    fields={[
                      ["width", "宽度（像素）", L.size.min, L.size.max, "目标输出宽度。调大→图像更宽；调小→图像更窄。"],
                      [
                        "height",
                        "高度（像素）",
                        L.size.min,
                        L.size.max,
                        "目标输出高度。调大→图像更高；调小→图像更矮。",
                      ],
                    ]}
                  />
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox checked={params.keepAspect} onCheckedChange={(e) => patch({ keepAspect: e === true })} />
                    保持原图比例（空白处补黑边）
                  </label>
                </>
              ) : (
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    [
                      "scale",
                      "缩放比例",
                      L.scale.min,
                      L.scale.max,
                      "相对于原图尺寸的倍数；1 倍保持原尺寸。调大→放大输出；调小→缩小输出。",
                      0.05,
                    ],
                  ]}
                />
              )}
              <div>
                <div className="flex items-center gap-1">
                  <Label htmlFor="resize-interp" className="text-muted-foreground text-xs">
                    插值方式
                  </Label>
                  <HelpTooltip label="插值方式说明">
                    最近邻直接取最接近的源像素，适合文字、像素画和二值掩膜；双线性混合相邻像素，缩放照片通常更平滑。二值掩膜固定使用最近邻。
                  </HelpTooltip>
                </div>
                <NativeSelect
                  id="resize-interp"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={effectiveParams.interp}
                  disabled={binaryMask}
                  onChange={(e) => patch({ interp: e.target.value as ImageResizeParams["interp"] })}
                >
                  <NativeSelectOption value="nearest">最近邻</NativeSelectOption>
                  <NativeSelectOption value="bilinear">双线性</NativeSelectOption>
                </NativeSelect>
                {binaryMask && (
                  <p className="text-muted-foreground mt-1 text-xs">
                    二值掩膜固定使用最近邻插值，补边为黑色，保留 0/255 像素值。
                  </p>
                )}
              </div>
            </div>
            <p className={status ? "text-muted-foreground text-xs" : "sr-only"} role="status">
              {status}
            </p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              before={previewSource}
              after={result}
              canvasLabel="图像缩放前后对比"
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!previewSource}
              emptyText="加载图片后显示缩放对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

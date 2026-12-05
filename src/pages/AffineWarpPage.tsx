import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useDeferredImagePreview } from "@/hooks/useDeferredImagePreview";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import {
  AFFINE_PARAM_LIMITS,
  buildAffineWarpOpenCvScript,
  defaultAffineWarpParams,
  formatAffineMatrix,
  matrixToJson,
  parseAffineWarpJson,
  runAffineWarp,
  serializeAffineWarpParams,
  validateAffineWarpParams,
  type AffineOutputMode,
  type AffineWarpParams,
} from "@/lib/affine-warp";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { savePngBytes } from "@/lib/visual/export-file";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes, downloadBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { Download, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useState } from "react";

export default function AffineWarpPage() {
  const [params, setParams] = useVisualState<AffineWarpParams>("affine-warp", "params", defaultAffineWarpParams);
  const [source, setSource] = useVisualState<ImageData | null>("affine-warp", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("affine-warp", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("affine-warp", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("affine-warp", "status", "");

  const binaryMask = sourceKind === "binary-mask";
  const effectiveParams = useMemo<AffineWarpParams>(
    () => (binaryMask ? { ...params, interp: "nearest", opaqueBackground: true } : params),
    [binaryMask, params],
  );

  const { result, computing } = useDeferredImagePreview(
    () => {
      if (!source) return null;
      const err = validateAffineWarpParams(effectiveParams);
      if (err) return null;
      try {
        return runAffineWarp(source, effectiveParams);
      } catch {
        return null;
      }
    },
    [source, effectiveParams],
    { enabled: !!source && !validateAffineWarpParams(effectiveParams) },
  );

  const matrixText = result ? formatAffineMatrix(result.matrix) : null;

  useVisualWorkbench({
    toolId: "affine-warp",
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
          setParams((p) => ({ ...p, outW: p.outW ?? asset.image.width, outH: p.outH ?? asset.image.height }));
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "仿射变换结果", kind: binaryMask ? "binary-mask" : "image", image: result?.image ?? null },
    ],
    params: effectiveParams,
  });

  useEffect(() => {
    const err = validateAffineWarpParams(effectiveParams);
    if (err) {
      setStatus(err);
      return;
    }
    if (!source) {
      setStatus("");
      return;
    }
    if (computing) {
      setStatus("正在计算仿射变换…");
    } else if (result) {
      const mode = params.outputMode ?? "fit";
      setStatus(`已变换 · ${result.outW}×${result.outH} · ${mode === "fit" ? "适应包围盒" : "固定尺寸"}`);
    } else {
      setStatus("无法生成预览");
    }
  }, [params, effectiveParams, source, result, computing, setStatus]);

  const patch = (partial: Partial<AffineWarpParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setParams((p) => ({
        ...p,
        outW: p.outW ?? decoded.imageData.width,
        outH: p.outH ?? decoded.imageData.height,
      }));
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setParams, setSource, setSourceKind, setStatus],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const resetParams = useCallback(() => {
    setParams(defaultAffineWarpParams());
  }, [setParams]);

  const exportPng = useCallback(async () => {
    if (!result) return;
    try {
      const bytes = await imageDataToPngBytes(result.image);
      const name = `${(fileLabel || "warp").replace(/\.[^.]+$/, "")}-affine.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [result, fileLabel]);

  const exportJson = useCallback(async () => {
    const text = serializeAffineWarpParams(effectiveParams);
    const name = "affine-warp.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("参数已保存");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [effectiveParams]);

  const exportMatrix = useCallback(async () => {
    if (!result) return;
    const text = JSON.stringify({ matrix: matrixToJson(result.matrix) }, null, 2);
    const name = "affine-matrix.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("矩阵已保存");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("保存矩阵失败", e);
    }
  }, [result]);

  const importJson = useVisualJsonImport(
    parseAffineWarpJson,
    setParams,
    "需要 rotationDeg/scale/translate/flip 等字段",
  );

  const L = AFFINE_PARAM_LIMITS;
  const mode: AffineOutputMode = params.outputMode ?? "fit";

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
        <Button type="button" variant="outline" size="sm" onClick={resetParams}>
          重置参数
        </Button>
        <VisualRecipeActions
          onImport={importJson}
          onExportJson={() => void exportJson()}
          onExportScript={() =>
            void exportOpenCvScript("affine-warp-opencv.py", buildAffineWarpOpenCvScript(effectiveParams))
          }
        />
        <Button type="button" variant="outline" size="sm" disabled={!result} onClick={() => void exportMatrix()}>
          导出矩阵
        </Button>
        <Button type="button" size="sm" disabled={!result} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="AffineWarp">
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
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  [
                    "rotationDeg",
                    "旋转 °",
                    L.rotationDeg.min,
                    L.rotationDeg.max,
                    "围绕中心旋转角度。调大→顺时针旋转更多；调小→逆时针方向更多。",
                    1,
                  ],
                  ["scale", "缩放", L.scale.min, L.scale.max, "整体缩放倍率。调大→图像放大；调小→图像缩小。", 0.05],
                  [
                    "translateX",
                    "平移 X",
                    L.translateX.min,
                    L.translateX.max,
                    "水平平移像素。调大→向右移动；调小→向左移动。",
                    1,
                  ],
                  [
                    "translateY",
                    "平移 Y",
                    L.translateY.min,
                    L.translateY.max,
                    "垂直平移像素。调大→向下移动；调小→向上移动。",
                    1,
                  ],
                ]}
              />
              <VisualParamRow
                label="Shear X"
                hint="水平错切系数。调大→上/下边水平错位更明显；调小→反向错切。"
                value={params.shearX ?? 0}
                min={L.shearX.min}
                max={L.shearX.max}
                step={0.01}
                onChange={(shearX) => patch({ shearX })}
              />
            </div>
            <div role="group" aria-label="翻转" className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={params.flipH ? "default" : "outline"}
                className="h-8"
                aria-pressed={params.flipH}
                onClick={() => patch({ flipH: !params.flipH })}
              >
                水平翻转
              </Button>
              <Button
                type="button"
                size="sm"
                variant={params.flipV ? "default" : "outline"}
                className="h-8"
                aria-pressed={params.flipV}
                onClick={() => patch({ flipV: !params.flipV })}
              >
                垂直翻转
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">输出尺寸</Label>
              <div role="group" aria-label="输出尺寸模式" className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "fit" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={mode === "fit"}
                  onClick={() => patch({ outputMode: "fit" })}
                >
                  适应 (fit)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "fixed" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={mode === "fixed"}
                  onClick={() =>
                    patch({
                      outputMode: "fixed",
                      outW: params.outW ?? source?.width ?? 512,
                      outH: params.outH ?? source?.height ?? 512,
                    })
                  }
                >
                  固定
                </Button>
              </div>
            </div>
            {mode === "fixed" && (
              <div className="flex flex-col gap-2">
                <VisualParamRow
                  label="宽度"
                  hint="固定输出画布宽度。调大→水平画布更宽；调小→可能裁掉左右内容。"
                  value={params.outW ?? source?.width ?? 512}
                  min={L.outSize.min}
                  max={L.outSize.max}
                  onChange={(outW) => patch({ outW })}
                />
                <VisualParamRow
                  label="高度"
                  hint="固定输出画布高度。调大→垂直画布更高；调小→可能裁掉上下内容。"
                  value={params.outH ?? source?.height ?? 512}
                  min={L.outSize.min}
                  max={L.outSize.max}
                  onChange={(outH) => patch({ outH })}
                />
              </div>
            )}
            {matrixText && (
              <div>
                <Label className="text-muted-foreground text-xs">2×3 仿射矩阵</Label>
                <pre className="border-border bg-muted/30 mt-1 overflow-x-auto rounded border p-2 font-mono text-[11px] leading-relaxed">
                  {matrixText}
                </pre>
              </div>
            )}
            <div>
              <Label htmlFor="affine-interp" className="text-muted-foreground text-xs">
                插值
              </Label>
              <NativeSelect
                id="affine-interp"
                className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                value={effectiveParams.interp ?? "bilinear"}
                disabled={binaryMask}
                onChange={(e) => patch({ interp: e.target.value as AffineWarpParams["interp"] })}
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
              <p role="status" aria-live="polite" className="text-muted-foreground text-xs">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="responsive-panels min-h-0 flex-1">
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">原图</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={source} canvasLabel="仿射变换输入图像" emptyText="加载图片后显示原图" />
            </CardContent>
          </Card>

          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">变换预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview
                imageData={result?.image ?? null}
                canvasLabel="仿射变换结果"
                emptyText="调整参数后显示变换结果"
              />
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </div>
  );
}

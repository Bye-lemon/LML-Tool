import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualJsonImport } from "@/components/visual/VisualJsonImport";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import {
  applyBlobThreshold,
  blobsToExport,
  buildBlobLabOpenCvScript,
  defaultBlobLabParams,
  drawBlobOverlay,
  filterBlobs,
  labelBlobs,
  parseBlobLabParamsJson,
  serializeBlobLabParams,
  validateBlobLabParams,
  type BlobLabParams,
  type BlobThresholdMode,
} from "@/lib/blob-lab";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { savePngBytes } from "@/lib/visual/export-file";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { Download, FileCode, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useMemo } from "react";

const MODE_OPTIONS: { id: BlobThresholdMode; label: string }[] = [
  { id: "global", label: "全局阈值" },
  { id: "otsu", label: "Otsu 自动" },
];

export default function BlobLabPage() {
  const [params, setParams] = useVisualState<BlobLabParams>("blob-lab", "params", defaultBlobLabParams);
  const { source, setSource, fileLabel, sourceKind, input, dropzone } = useVisualSource("blob-lab");

  const [showOverlay, setShowOverlay] = useVisualState("blob-lab", "showOverlay", true);
  const paramsError = validateBlobLabParams(params);

  const mask = useMemo(() => {
    if (!source) return null;
    if (validateBlobLabParams(params)) return null;
    return sourceKind === "binary-mask" ? source : applyBlobThreshold(source, params);
  }, [source, sourceKind, params]);

  const blobs = useMemo(() => {
    if (!mask) return [];
    return filterBlobs(labelBlobs(mask), params);
  }, [mask, params]);

  const overlayImage = useMemo(() => (source && mask ? drawBlobOverlay(source, blobs) : null), [source, mask, blobs]);

  const preview = useMemo(() => {
    if (!source || !mask) return null;
    if (!showOverlay) return mask;
    return overlayImage;
  }, [source, mask, showOverlay, overlayImage]);

  useVisualWorkbench({
    toolId: "blob-lab",
    inputs: [input],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "Blob 掩码", kind: "binary-mask", image: mask },
      { id: "overlay", label: "Blob 叠加图", kind: "image", image: overlayImage },
    ],
    params: { ...params, sourceKind },
  });

  const patch = (partial: Partial<BlobLabParams>) => setParams((p) => serializeBlobLabParams({ ...p, ...partial }));

  const exportMask = useCallback(async () => {
    if (!mask) return;
    try {
      const bytes = await imageDataToPngBytes(mask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-blob-mask.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [mask, fileLabel]);

  const exportBlobsJson = useCallback(async () => {
    const payload = {
      params: serializeBlobLabParams(params),
      blobs: blobsToExport(blobs),
    };
    const text = JSON.stringify(payload, null, 2);
    const name = `${(fileLabel || "blobs").replace(/\.[^.]+$/, "")}-blobs.json`;
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("Blob 列表已保存");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [blobs, fileLabel, params]);

  const importJson = useVisualJsonImport(
    (raw) => parseBlobLabParamsJson(raw && typeof raw === "object" && "params" in raw ? raw.params : raw),
    setParams,
    "需要 Blob 参数对象",
  );

  const topBlobs = blobs.slice(0, 50);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <VisualJsonImport onImport={importJson} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!blobs.length}
          onClick={() => void exportBlobsJson()}
        >
          导出 Blob JSON
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void exportOpenCvScript(
              "blob-lab-opencv.py",
              buildBlobLabOpenCvScript(
                sourceKind === "binary-mask" ? { ...params, mode: "global", thresh: 0, invert: false } : params,
              ),
            )
          }
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!mask} onClick={() => void exportMask()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出掩码
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="BlobLab">
        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle>输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <VisualImageDropzone {...dropzone} />

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">阈值模式</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                disabled={sourceKind === "binary-mask"}
                value={params.mode}
                onChange={(e) => patch({ mode: e.target.value as BlobThresholdMode })}
              >
                {MODE_OPTIONS.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            {sourceKind !== "binary-mask" && params.mode === "global" ? (
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[["thresh", "阈值", 0, 255, "全局前景阈值。调大→需要更亮才成为 Blob；调小→前景区域更多。"]]}
              />
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <Label id="blob-invert-label" className="text-muted-foreground text-xs">
                反色
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                aria-labelledby="blob-invert-label"
                aria-pressed={sourceKind !== "binary-mask" && params.invert}
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ invert: !params.invert })}
              >
                {sourceKind === "binary-mask" ? "沿用掩码" : params.invert ? "已反色" : "正常"}
              </Button>
            </div>

            <NumericFields
              value={params}
              onPatch={patch}
              fields={[
                ["minArea", "最小面积", 0, 5000, "按像素数过滤 Blob。调大→剔除小噪点；调小→保留更小目标。"],
                [
                  "maxArea",
                  "最大面积上限",
                  0,
                  500000,
                  "按像素数过滤 Blob；设为 0 表示不限制。调大→允许更大连通域；调小→排除大块区域。",
                ],
                [
                  "minCircularity",
                  "最小圆度",
                  0,
                  1,
                  "圆度下界。调大→只保留更接近圆形的 Blob；调小→允许细长/不规则形状。",
                  0.01,
                ],
                ["maxCircularity", "最大圆度", 0, 1, "圆度上界。调大→允许更圆的 Blob；调小→排除过圆目标。", 0.01],
              ]}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">预览</Label>
              <div role="group" aria-label="预览" className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={showOverlay ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={showOverlay}
                  onClick={() => setShowOverlay(true)}
                >
                  彩色叠加
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={showOverlay ? "outline" : "default"}
                  className="h-8"
                  aria-pressed={!showOverlay}
                  onClick={() => setShowOverlay(false)}
                >
                  仅掩码
                </Button>
              </div>
            </div>

            {paramsError ? (
              <p role="alert" aria-live="assertive" aria-atomic="true" className="text-destructive text-xs">
                {paramsError}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <div className="visual-result-stack flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <CardTitle>预览</CardTitle>
                <span role="status" aria-live="polite" className="text-muted-foreground text-xs tabular-nums">
                  {!source
                    ? ""
                    : showOverlay
                      ? `Blob 叠加 · ${blobs.length} 个`
                      : `掩码预览 · 白=前景 · ${blobs.length} 个`}
                </span>
              </div>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={preview} canvasLabel="Blob 检测结果" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <CardTitle>Blob 列表</CardTitle>
                <span className="text-muted-foreground text-xs tabular-nums">按面积从大到小 · {blobs.length} 个</span>
              </div>
            </CardHeader>
            <CardContent>
              {topBlobs.length > 0 ? (
                <p className="text-muted-foreground mb-2 text-xs">
                  显示前 {topBlobs.length} 项，共 {blobs.length} 项；导出 JSON 包含全部结果。
                </p>
              ) : null}
              {topBlobs.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {!source ? "加载图片后显示 Blob 列表" : "无符合面积/圆度条件的 Blob"}
                </p>
              ) : (
                <DataGridScrollRegion
                  label="Blob 检测结果列表，最多显示前 50 项，可滚动查看"
                  className="max-h-[min(56dvh,38rem)] min-h-24"
                >
                  <DataGridRecords
                    unwrapped
                    aria-label="Blob 检测结果"
                    className="w-full text-left text-xs"
                    records={topBlobs.map((b, __gridIndex) => {
                      return {
                        id: String(b.id),
                        cells: [
                          <DataGridHead scope="row" className="h-auto py-1.5 pr-2 font-normal tabular-nums">
                            {b.id}
                          </DataGridHead>,
                          <DataGridCell className="py-1.5 pr-2">
                            <span
                              className="inline-block h-3 w-3 rounded-sm"
                              style={{ backgroundColor: `rgb(${b.color[0]},${b.color[1]},${b.color[2]})` }}
                              title={`rgb(${b.color.join(",")})`}
                            />
                          </DataGridCell>,
                          <DataGridCell className="py-1.5 pr-2 tabular-nums">{b.area}</DataGridCell>,
                          <DataGridCell className="py-1.5 pr-2 tabular-nums">{b.circularity.toFixed(3)}</DataGridCell>,
                          <DataGridCell className="py-1.5 pr-2 tabular-nums">
                            {b.centroid.x.toFixed(1)}, {b.centroid.y.toFixed(1)}
                          </DataGridCell>,
                          <DataGridCell className="py-1.5 tabular-nums">
                            {b.bbox.x},{b.bbox.y} {b.bbox.width}×{b.bbox.height}
                          </DataGridCell>,
                        ],
                        renderRow: (__gridCells: DataGridRowContent) => (
                          <DataGridRow className="border-border/40 border-b last:border-0">{__gridCells}</DataGridRow>
                        ),
                      };
                    })}
                    header={
                      <>
                        <DataGridHeader>
                          <DataGridRow className="text-muted-foreground border-b">
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              编号
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              色
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              面积（像素²）
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              圆度
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              质心（像素）
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 font-medium">
                              外接框（像素）
                            </DataGridHead>
                          </DataGridRow>
                        </DataGridHeader>
                      </>
                    }
                  />
                </DataGridScrollRegion>
              )}
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </div>
  );
}

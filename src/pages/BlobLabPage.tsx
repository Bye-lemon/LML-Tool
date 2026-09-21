import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
import { Download, FileCode, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

const MODE_OPTIONS: { id: BlobThresholdMode; label: string }[] = [
  { id: "global", label: "全局阈值" },
  { id: "otsu", label: "Otsu 自动" },
];

export default function BlobLabPage() {
  const [params, setParams] = useVisualState<BlobLabParams>("blob-lab", "params", defaultBlobLabParams);
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } = useVisualSource("blob-lab");

  const [showOverlay, setShowOverlay] = useVisualState("blob-lab", "showOverlay", true);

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

  useEffect(() => {
    const err = validateBlobLabParams(params);
    if (err) setStatus(err);
    else if (source) {
      setStatus(showOverlay ? `Blob 叠加 · ${blobs.length} 个` : `掩码预览 · 白=前景 · ${blobs.length} 个`);
    }
  }, [params, source, showOverlay, blobs.length, setStatus]);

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
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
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
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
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
              <Label className="text-muted-foreground text-xs">反色</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ invert: !params.invert })}
              >
                {params.invert ? "已反色" : "正常"}
              </Button>
            </div>

            <NumericFields
              value={params}
              onPatch={patch}
              fields={[
                ["minArea", "minArea", 0, 5000, "Blob 最小面积过滤。调大→剔除小噪点；调小→保留更小目标。"],
                ["maxArea", "maxArea", 0, 500000, "Blob 最大面积过滤。调大→允许更大连通域；调小→排除大块区域。"],
                [
                  "minCircularity",
                  "min圆度",
                  0,
                  1,
                  "圆度下界。调大→只保留更接近圆形的 Blob；调小→允许细长/不规则形状。",
                  0.01,
                ],
                ["maxCircularity", "max圆度", 0, 1, "圆度上界。调大→允许更圆的 Blob；调小→排除过圆目标。", 0.01],
              ]}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">预览</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? "彩色叠加" : "仅掩码"}
              </Button>
            </div>

            <p className="text-muted-foreground text-xs">
              {sourceKind === "binary-mask" && source ? "沿用输入掩码 · " : ""}
              {status}
            </p>
          </CardContent>
        </Card>

        <div className="flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={preview} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Blob 列表（前 {topBlobs.length} 个）</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {topBlobs.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {!source ? "加载图片后显示 Blob 列表" : "无符合面积/圆度条件的 Blob"}
                </p>
              ) : (
                <Table unwrapped className="w-full text-left text-xs">
                  <TableHeader>
                    <TableRow className="text-muted-foreground border-b">
                      <TableHead className="py-1.5 pr-2 font-medium">#</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">色</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">面积</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">圆度</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">质心</TableHead>
                      <TableHead className="py-1.5 font-medium">外接框</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {topBlobs.map((b) => (
                      <TableRow key={b.id} className="border-border/40 border-b last:border-0">
                        <TableCell className="py-1.5 pr-2 tabular-nums">{b.id}</TableCell>
                        <TableCell className="py-1.5 pr-2">
                          <span
                            className="inline-block h-3 w-3 rounded-sm"
                            style={{ backgroundColor: `rgb(${b.color[0]},${b.color[1]},${b.color[2]})` }}
                            title={`rgb(${b.color.join(",")})`}
                          />
                        </TableCell>
                        <TableCell className="py-1.5 pr-2 tabular-nums">{b.area}</TableCell>
                        <TableCell className="py-1.5 pr-2 tabular-nums">{b.circularity.toFixed(3)}</TableCell>
                        <TableCell className="py-1.5 pr-2 tabular-nums">
                          {b.centroid.x.toFixed(1)}, {b.centroid.y.toFixed(1)}
                        </TableCell>
                        <TableCell className="py-1.5 tabular-nums">
                          {b.bbox.x},{b.bbox.y} {b.bbox.width}×{b.bbox.height}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </div>
  );
}

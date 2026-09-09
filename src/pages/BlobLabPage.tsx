import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { base64ToUint8Array } from "@/lib/base64";

const MODE_OPTIONS: { id: BlobThresholdMode; label: string }[] = [
  { id: "global", label: "全局阈值" },
  { id: "otsu", label: "Otsu 自动" },
];

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function BlobLabPage() {
  const [params, setParams] = useVisualState<BlobLabParams>("blob-lab", "params", defaultBlobLabParams);
  const [source, setSource] = useVisualState<ImageData | null>("blob-lab", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("blob-lab", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("blob-lab", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [showOverlay, setShowOverlay] = useVisualState("blob-lab", "showOverlay", true);
  const [status, setStatus] = useVisualState("blob-lab", "status", "选择图片开始");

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
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
        },
      },
    ],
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

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setSource, setSourceKind, setStatus],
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
    if (!mask) return;
    try {
      const bytes = await imageDataToPngBytes(mask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-blob-mask.png`;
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
        const raw = JSON.parse(text) as unknown;
        const fromRoot =
          raw && typeof raw === "object" && "params" in (raw as object)
            ? parseBlobLabParamsJson((raw as { params: unknown }).params)
            : parseBlobLabParamsJson(raw);
        if (!fromRoot) {
          notifyOperationError("JSON 无效", "需要 Blob 参数对象");
          return;
        }
        setParams(fromRoot);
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
          const raw = JSON.parse(await file.text()) as unknown;
          const fromRoot =
            raw && typeof raw === "object" && "params" in (raw as object)
              ? parseBlobLabParamsJson((raw as { params: unknown }).params)
              : parseBlobLabParamsJson(raw);
          if (!fromRoot) {
            notifyOperationError("JSON 无效", "需要 Blob 参数对象");
            return;
          }
          setParams(fromRoot);
          notifyOperationSuccess("已载入参数");
        } catch (e) {
          notifyOperationError("读取失败", e);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, [setParams]);

  const topBlobs = blobs.slice(0, 50);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
          导入 JSON
        </Button>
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

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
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
              <VisualParamRow
                label="阈值"
                hint="全局前景阈值。调大→需要更亮才成为 Blob；调小→前景区域更多。"
                value={params.thresh}
                min={0}
                max={255}
                onChange={(thresh) => patch({ thresh })}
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

            <VisualParamRow
              label="minArea"
              hint="Blob 最小面积过滤。调大→剔除小噪点；调小→保留更小目标。"
              value={params.minArea}
              min={0}
              max={5000}
              onChange={(minArea) => patch({ minArea })}
            />
            <VisualParamRow
              label="maxArea"
              hint="Blob 最大面积过滤。调大→允许更大连通域；调小→排除大块区域。"
              value={params.maxArea}
              min={0}
              max={500000}
              onChange={(maxArea) => patch({ maxArea })}
            />
            <VisualParamRow
              label="min圆度"
              hint="圆度下界。调大→只保留更接近圆形的 Blob；调小→允许细长/不规则形状。"
              value={params.minCircularity}
              min={0}
              max={1}
              step={0.01}
              onChange={(minCircularity) => patch({ minCircularity })}
            />
            <VisualParamRow
              label="max圆度"
              hint="圆度上界。调大→允许更圆的 Blob；调小→排除过圆目标。"
              value={params.maxCircularity}
              min={0}
              max={1}
              step={0.01}
              onChange={(maxCircularity) => patch({ maxCircularity })}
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
      </div>
    </div>
  );
}

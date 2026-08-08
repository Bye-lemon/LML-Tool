import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import {
  applyBrightnessContrast,
  applyClahe,
  applyGamma,
  applyHistogramEqualize,
  applyHistogramStretch,
  buildColorLabOpenCvScript,
  composeBeforeAfter,
  composeChannelGrid,
  defaultColorLabParams,
  parseColorLabParamsJson,
  serializeColorLabParams,
  splitColorSpace,
  validateColorLabParams,
  type ColorLabParams,
  type ColorSpaceId,
  type EnhanceKind,
} from "@/lib/color-lab";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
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
import { downscaleImageData } from "@/lib/visual/preview-perf";
import { useDebouncedValue } from "@/lib/visual/use-debounced-value";
import { exportOpenCvScript } from "@/lib/visual/export-script";

const SPACE_OPTIONS: { id: ColorSpaceId; label: string }[] = [
  { id: "rgb", label: "RGB" },
  { id: "hsv", label: "HSV" },
  { id: "lab", label: "Lab" },
  { id: "ycrcb", label: "YCrCb" },
];

const ENHANCE_OPTIONS: { id: EnhanceKind; label: string }[] = [
  { id: "clahe", label: "CLAHE" },
  { id: "gamma", label: "Gamma" },
  { id: "brightness", label: "亮度/对比度" },
  { id: "histEqualize", label: "直方图均衡化" },
  { id: "histStretch", label: "直方图拉伸" },
];

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

function applyEnhance(img: ImageData, params: ColorLabParams): ImageData {
  switch (params.enhance) {
    case "clahe":
      return applyClahe(img, params.clahe);
    case "gamma":
      return applyGamma(img, params.gamma);
    case "brightness":
      return applyBrightnessContrast(img, params.brightness, params.contrast);
    case "histEqualize":
      return applyHistogramEqualize(img);
    case "histStretch":
      return applyHistogramStretch(img, params.histStretch);
    default:
      return img;
  }
}

export default function ColorLabPage() {
  const [params, setParams] = useState<ColorLabParams>(defaultColorLabParams);
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");

  const previewSource = useMemo(() => (source ? downscaleImageData(source, 960).image : null), [source]);
  const debouncedParams = useDebouncedValue(params, 80);

  const enhanced = useMemo(() => {
    if (!previewSource || debouncedParams.viewMode !== "enhance") return null;
    const err = validateColorLabParams(debouncedParams);
    if (err) return null;
    return applyEnhance(previewSource, debouncedParams);
  }, [previewSource, debouncedParams]);

  const channelSplit = useMemo(() => {
    if (!previewSource || debouncedParams.viewMode !== "space") return null;
    return splitColorSpace(previewSource, debouncedParams.colorSpace);
  }, [previewSource, debouncedParams.viewMode, debouncedParams.colorSpace]);

  const enhanceCompare = useMemo(() => {
    if (!previewSource || !enhanced || debouncedParams.viewMode !== "enhance") return null;
    return composeBeforeAfter(previewSource, enhanced, 6);
  }, [previewSource, enhanced, debouncedParams.viewMode]);

  useEffect(() => {
    const err = validateColorLabParams(params);
    if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else if (params.viewMode === "space") {
      const spaceLabel = SPACE_OPTIONS.find((s) => s.id === params.colorSpace)?.label ?? params.colorSpace;
      setStatus(`通道预览 · ${spaceLabel}（各子窗口标注分量）`);
    } else {
      const enhanceLabel = ENHANCE_OPTIONS.find((e) => e.id === params.enhance)?.label ?? params.enhance;
      setStatus(`增强对比 · 左原图 / 右${enhanceLabel}`);
    }
  }, [params, source]);

  const patch = (partial: Partial<ColorLabParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    setSource(decoded.imageData);
    setFileLabel(name);
    setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
  }, []);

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

  const exportPng = useCallback(async () => {
    if (!source) return;
    try {
      let exportImg: ImageData;
      if (params.viewMode === "space") {
        const split = splitColorSpace(source, params.colorSpace);
        exportImg = composeChannelGrid(split.channels, split.names, { columns: 2, gap: 6 });
      } else {
        const err = validateColorLabParams(params);
        if (err) {
          notifyOperationError("参数无效", err);
          return;
        }
        exportImg = composeBeforeAfter(source, applyEnhance(source, params), 6);
      }
      const bytes = await imageDataToPngBytes(exportImg);
      const stem = (fileLabel || "color-lab").replace(/\.[^.]+$/, "");
      const suffix = params.viewMode === "space" ? params.colorSpace : params.enhance;
      const name = `${stem}-${suffix}.png`;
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
  }, [source, fileLabel, params]);

  const exportJson = useCallback(async () => {
    const text = JSON.stringify(serializeColorLabParams(params), null, 2);
    const name = "color-lab-params.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("参数已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [params]);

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
        const parsed = parseColorLabParamsJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "参数格式或范围不正确");
          return;
        }
        setParams(parsed);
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
          const parsed = parseColorLabParamsJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "参数格式或范围不正确");
            return;
          }
          setParams(parsed);
          notifyOperationSuccess("已载入参数");
        } catch (e) {
          notifyOperationError("读取失败", e);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, []);

  const canExport = !!source && (params.viewMode === "space" || !validateColorLabParams(params));

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="色彩与光照"
        lead="拆分 RGB / HSV / Lab / YCrCb 通道（子窗口标注分量），或做 CLAHE、Gamma、直方图均衡化/拉伸与亮度对比度增强。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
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
              onClick={() => void exportOpenCvScript("color-lab.py", buildColorLabOpenCvScript(params))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!canExport} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出预览
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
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

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">视图模式</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={params.viewMode === "space" ? "default" : "outline"}
                  className="h-7"
                  onClick={() => patch({ viewMode: "space" })}
                >
                  通道拆分
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={params.viewMode === "enhance" ? "default" : "outline"}
                  className="h-7"
                  onClick={() => patch({ viewMode: "enhance" })}
                >
                  光照增强
                </Button>
              </div>
            </div>

            {params.viewMode === "space" ? (
              <div className="flex flex-col gap-2">
                <Label className="text-muted-foreground text-xs">色彩空间</Label>
                <div className="flex flex-wrap gap-1.5">
                  {SPACE_OPTIONS.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={params.colorSpace === opt.id ? "default" : "outline"}
                      className="h-7"
                      onClick={() => patch({ colorSpace: opt.id })}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {ENHANCE_OPTIONS.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={params.enhance === opt.id ? "default" : "outline"}
                      className="h-7"
                      onClick={() => patch({ enhance: opt.id })}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
                {params.enhance === "clahe" ? (
                  <div className="flex flex-col gap-2">
                    <VisualParamRow
                      label="clipLimit"
                      hint="CLAHE 对比度限制。调大→局部对比更强但可能过曝；调小→更柔和"
                      value={params.clahe.clipLimit}
                      min={1}
                      max={100}
                      onChange={(clipLimit) => patch({ clahe: { ...params.clahe, clipLimit } })}
                    />
                    <VisualParamRow
                      label="tilesX"
                      hint="水平分块数。调大→更细粒度局部均衡；调小→块更大更平滑"
                      value={params.clahe.tilesX}
                      min={1}
                      max={16}
                      onChange={(tilesX) => patch({ clahe: { ...params.clahe, tilesX } })}
                    />
                    <VisualParamRow
                      label="tilesY"
                      hint="垂直分块数。调大→更细粒度局部均衡；调小→块更大更平滑"
                      value={params.clahe.tilesY}
                      min={1}
                      max={16}
                      onChange={(tilesY) => patch({ clahe: { ...params.clahe, tilesY } })}
                    />
                  </div>
                ) : null}
                {params.enhance === "gamma" ? (
                  <VisualParamRow
                    label="gamma"
                    hint="Gamma 校正。调大→中间调更亮；调小→中间调更暗"
                    value={params.gamma}
                    min={0.1}
                    max={3}
                    step={0.05}
                    onChange={(gamma) => patch({ gamma })}
                  />
                ) : null}
                {params.enhance === "brightness" ? (
                  <div className="flex flex-col gap-2">
                    <VisualParamRow
                      label="亮度"
                      hint="整体亮度偏移。调大→更亮；调小→更暗"
                      value={params.brightness}
                      min={-128}
                      max={128}
                      onChange={(brightness) => patch({ brightness })}
                    />
                    <VisualParamRow
                      label="对比度"
                      hint="对比度系数。调大→明暗差异更强；调小→更平淡"
                      value={params.contrast}
                      min={0}
                      max={3}
                      step={0.05}
                      onChange={(contrast) => patch({ contrast })}
                    />
                  </div>
                ) : null}
                {params.enhance === "histStretch" ? (
                  <div className="flex flex-col gap-2">
                    <VisualParamRow
                      label="低百分位"
                      hint="拉伸下限百分位。调大→裁掉更多暗部；调小→保留更多暗部细节"
                      value={params.histStretch.lowPercentile}
                      min={0}
                      max={49}
                      onChange={(lowPercentile) => patch({ histStretch: { ...params.histStretch, lowPercentile } })}
                    />
                    <VisualParamRow
                      label="高百分位"
                      hint="拉伸上限百分位。调小→裁掉更多亮部；调大→保留更多高光"
                      value={params.histStretch.highPercentile}
                      min={51}
                      max={100}
                      onChange={(highPercentile) => patch({ histStretch: { ...params.histStretch, highPercentile } })}
                    />
                    <p className="text-muted-foreground text-[11px]">按亮度百分位拉伸对比度，导出时用全分辨率。</p>
                  </div>
                ) : null}
                {params.enhance === "histEqualize" ? (
                  <p className="text-muted-foreground text-[11px]">全局直方图均衡化（亮度域，保色度比例）。</p>
                ) : null}
              </div>
            )}

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        {params.viewMode === "space" ? (
          <div className="grid min-h-0 content-start gap-3 sm:grid-cols-2">
            {channelSplit ? (
              channelSplit.channels.map((ch, i) => (
                <Card key={channelSplit.names[i]} className="flex min-h-0 flex-col">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">{channelSplit.names[i]}</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <VisualCanvasPreview
                      imageData={ch}
                      className="max-h-[min(40vh,22rem)] min-h-[10rem]"
                      emptyText={channelSplit.names[i]}
                    />
                  </CardContent>
                </Card>
              ))
            ) : (
              <Card className="sm:col-span-2">
                <CardContent className="pt-6">
                  <VisualCanvasPreview imageData={null} emptyText="通道子窗口将在加载图片后显示" />
                </CardContent>
              </Card>
            )}
          </div>
        ) : (
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">增强对比预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={enhanceCompare} emptyText="左右对比预览将在加载图片后显示" />
            </CardContent>
          </Card>
        )}
      </div>
    </PageShell>
  );
}

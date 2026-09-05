import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import {
  applyBrightnessContrast,
  applyClahe,
  applyGamma,
  buildColorLabOpenCvScript,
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
import { base64ToUint8Array } from "@/lib/base64";

const COLOR_LAB_TOOL_ID = "color-lab";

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
    default:
      return img;
  }
}

export default function ColorLabPage() {
  const [params, setParams] = useVisualState<ColorLabParams>("color-adjust", "params", defaultColorLabParams);
  const [source, setSource] = useVisualState<ImageData | null>("color-adjust", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("color-adjust", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("color-adjust", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("color-adjust", "compareMode", "wipe");
  const [status, setStatus] = useVisualState("color-adjust", "status", "选择图片开始");

  const enhanced = useMemo(() => {
    if (!source || params.viewMode !== "enhance") return null;
    const err = validateColorLabParams(params);
    if (err) return null;
    return applyEnhance(source, params);
  }, [source, params]);

  const channelSplit = useMemo(() => {
    if (!source || params.viewMode !== "space") return null;
    return splitColorSpace(source, params.colorSpace);
  }, [source, params.viewMode, params.colorSpace]);

  const spacePreview = useMemo(() => {
    if (!source || params.viewMode !== "space" || !channelSplit) return null;
    return composeChannelGrid(channelSplit.channels, channelSplit.names, { columns: 2, gap: 6 });
  }, [source, params.viewMode, channelSplit]);

  const exportImage = params.viewMode === "space" ? spacePreview : enhanced;

  useVisualWorkbench({
    toolId: "color-adjust",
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
      { id: "result", label: "色彩增强结果", kind: "image", image: enhanced },
      ...(channelSplit?.channels.map((image, index) => ({
        id: `channel-${index}`,
        label: `${channelSplit.names[index]} 通道`,
        kind: "image" as const,
        image,
      })) ?? []),
    ],
    params: params,
  });

  useEffect(() => {
    const err = validateColorLabParams(params);
    if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else if (params.viewMode === "space") {
      const spaceLabel = SPACE_OPTIONS.find((s) => s.id === params.colorSpace)?.label ?? params.colorSpace;
      setStatus(`通道预览 · ${spaceLabel}`);
    } else {
      const enhanceLabel = ENHANCE_OPTIONS.find((e) => e.id === params.enhance)?.label ?? params.enhance;
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      setStatus(`增强对比 · ${modeLabel} · ${enhanceLabel}`);
    }
  }, [params, source, compareMode, setStatus]);

  const patch = (partial: Partial<ColorLabParams>) => setParams((p) => ({ ...p, ...partial }));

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

  const exportPng = useCallback(async () => {
    if (!exportImage) return;
    try {
      const bytes = await imageDataToPngBytes(exportImage);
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
  }, [exportImage, fileLabel, params.viewMode, params.colorSpace, params.enhance]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(COLOR_LAB_TOOL_ID, serializeColorLabParams(params));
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
        notifyOperationSuccess("已下载", "color-lab-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [params]);

  const parseImportedColorLabJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === COLOR_LAB_TOOL_ID ? envelope.params : raw;
    return parseColorLabParamsJson(payload);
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
        const parsed = parseImportedColorLabJson(JSON.parse(text));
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
          const parsed = parseImportedColorLabJson(JSON.parse(await file.text()));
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
  }, [parseImportedColorLabJson, setParams]);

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
        <Button type="button" variant="outline" size="sm" onClick={() => void exportJson()}>
          导出 JSON
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void exportOpenCvScript("color-lab-opencv.py", buildColorLabOpenCvScript(params))}
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!exportImage} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出预览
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
                {channelSplit ? (
                  <p className="text-muted-foreground text-xs">通道：{channelSplit.names.join(" · ")}</p>
                ) : null}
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
                      hint="CLAHE 对比度裁剪上限。调大→局部对比更强但噪声更明显；调小→增强更温和。"
                      value={params.clahe.clipLimit}
                      min={1}
                      max={100}
                      onChange={(clipLimit) => patch({ clahe: { ...params.clahe, clipLimit } })}
                    />
                    <VisualParamRow
                      label="tilesX"
                      hint="CLAHE 横向网格数量。调大→局部适应更细；调小→增强更平滑、块更少。"
                      value={params.clahe.tilesX}
                      min={1}
                      max={16}
                      onChange={(tilesX) => patch({ clahe: { ...params.clahe, tilesX } })}
                    />
                    <VisualParamRow
                      label="tilesY"
                      hint="CLAHE 纵向网格数量。调大→局部适应更细；调小→增强更平滑、块更少。"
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
                    hint="Gamma 非线性亮度校正。调大→暗部更压暗；调小→暗部提亮。"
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
                      hint="整体亮度偏移。调大→画面更亮；调小→画面更暗。"
                      value={params.brightness}
                      min={-128}
                      max={128}
                      onChange={(brightness) => patch({ brightness })}
                    />
                    <VisualParamRow
                      label="对比度"
                      hint="线性对比度倍率。调大→明暗差更大；调小→画面更平。"
                      value={params.contrast}
                      min={0}
                      max={3}
                      step={0.05}
                      onChange={(contrast) => patch({ contrast })}
                    />
                  </div>
                ) : null}
              </div>
            )}

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{params.viewMode === "enhance" ? "对比预览" : "预览"}</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            {params.viewMode === "enhance" ? (
              <VisualComparePreview
                before={source}
                after={enhanced}
                mode={compareMode}
                onModeChange={setCompareMode}
                emptyText="加载图片后显示增强对比"
                className="min-h-[18rem] flex-1"
              />
            ) : (
              <VisualCanvasPreview imageData={spacePreview} emptyText="通道网格将在加载图片后显示" />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

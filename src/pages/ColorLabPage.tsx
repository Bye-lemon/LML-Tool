import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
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
import { notifyOperationError } from "@/lib/feedback";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { imageDataToPngBytes } from "@/lib/visual/image-io";
import { Download, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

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
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("color-adjust");
  const paramsError = useMemo(() => validateColorLabParams(params), [params]);

  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("color-adjust", "compareMode", "wipe");

  const enhanced = useMemo(() => {
    if (!source || params.viewMode !== "enhance") return null;
    if (paramsError) return null;
    return applyEnhance(source, params);
  }, [source, params, paramsError]);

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
    inputs: [input],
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
    if (paramsError) setStatus(paramsError);
    else if (!source) setStatus("");
    else if (params.viewMode === "space") {
      const spaceLabel = SPACE_OPTIONS.find((s) => s.id === params.colorSpace)?.label ?? params.colorSpace;
      setStatus(`通道预览 · ${spaceLabel}`);
    } else {
      const enhanceLabel = ENHANCE_OPTIONS.find((e) => e.id === params.enhance)?.label ?? params.enhance;
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      setStatus(`增强对比 · ${modeLabel} · ${enhanceLabel}`);
    }
  }, [params, paramsError, source, compareMode, setStatus]);

  const patch = (partial: Partial<ColorLabParams>) => setParams((p) => ({ ...p, ...partial }));

  const exportPng = useCallback(async () => {
    if (!exportImage) return;
    try {
      const bytes = await imageDataToPngBytes(exportImage);
      const stem = (fileLabel || "color-lab").replace(/\.[^.]+$/, "");
      const suffix = params.viewMode === "space" ? params.colorSpace : params.enhance;
      const name = `${stem}-${suffix}.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [exportImage, fileLabel, params.viewMode, params.colorSpace, params.enhance]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(COLOR_LAB_TOOL_ID, serializeColorLabParams(params));
    await saveEnvelope(envelope, "color-lab-params.json", "保存参数失败");
  }, [params]);

  const parseImportedColorLabJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === COLOR_LAB_TOOL_ID ? envelope.params : raw;
    return parseColorLabParamsJson(payload);
  }, []);

  const importJson = useVisualJsonImport(parseImportedColorLabJson, setParams, "参数格式或范围不正确");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <VisualRecipeActions
          onImport={importJson}
          onExportJson={() => void exportJson()}
          onExportScript={() => void exportOpenCvScript("color-lab-opencv.py", buildColorLabOpenCvScript(params))}
        />
        <Button type="button" size="sm" disabled={!exportImage} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出预览
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="ColorLab">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <VisualImageDropzone {...dropzone} />

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">视图模式</Label>
              <div role="group" aria-label="视图模式" className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={params.viewMode === "space" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={params.viewMode === "space"}
                  onClick={() => patch({ viewMode: "space" })}
                >
                  通道拆分
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={params.viewMode === "enhance" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={params.viewMode === "enhance"}
                  onClick={() => patch({ viewMode: "enhance" })}
                >
                  光照增强
                </Button>
              </div>
            </div>

            {params.viewMode === "space" ? (
              <div className="flex flex-col gap-2">
                <Label className="text-muted-foreground text-xs">色彩空间</Label>
                <div role="group" aria-label="色彩空间" className="flex flex-wrap gap-1.5">
                  {SPACE_OPTIONS.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={params.colorSpace === opt.id ? "default" : "outline"}
                      className="h-8"
                      aria-pressed={params.colorSpace === opt.id}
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
                <div role="group" aria-label="增强方式" className="flex flex-wrap gap-1.5">
                  {ENHANCE_OPTIONS.map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={params.enhance === opt.id ? "default" : "outline"}
                      className="h-8"
                      aria-pressed={params.enhance === opt.id}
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
                  <NumericFields
                    value={params}
                    onPatch={patch}
                    fields={[
                      ["gamma", "gamma", 0.1, 3, "Gamma 非线性亮度校正。调大→暗部更压暗；调小→暗部提亮。", 0.05],
                    ]}
                  />
                ) : null}
                {params.enhance === "brightness" ? (
                  <div className="flex flex-col gap-2">
                    <NumericFields
                      value={params}
                      onPatch={patch}
                      fields={[
                        ["brightness", "亮度", -128, 128, "整体亮度偏移。调大→画面更亮；调小→画面更暗。"],
                        ["contrast", "对比度", 0, 3, "线性对比度倍率。调大→明暗差更大；调小→画面更平。", 0.05],
                      ]}
                    />
                  </div>
                ) : null}
              </div>
            )}

            {status && (
              <p
                role={paramsError ? "alert" : "status"}
                aria-live={paramsError ? "assertive" : "polite"}
                aria-atomic="true"
                className="text-muted-foreground text-xs"
              >
                {status}
              </p>
            )}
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
                canvasLabel="颜色增强前后对比"
                mode={compareMode}
                onModeChange={setCompareMode}
                emptyText="加载图片后显示增强对比"
                className="min-h-[18rem] flex-1"
              />
            ) : (
              <VisualCanvasPreview
                imageData={spacePreview}
                canvasLabel="颜色空间通道网格"
                emptyText="通道网格将在加载图片后显示"
              />
            )}
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

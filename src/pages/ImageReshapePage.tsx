import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline } from "@/lib/visual/processing";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  buildImageReshapeOpenCvScript,
  defaultImageReshapeParams,
  parseImageReshapeParamsJson,
  RESHAPE_PARAM_LIMITS,
  validateImageReshapeParams,
  type ImageReshapeParams,
} from "@/lib/image-reshape";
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

const TOOL_ID = "reshape";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

export default function ImageReshapePage() {
  const [params, setParams] = useVisualState<ImageReshapeParams>("image-reshape", "params", defaultImageReshapeParams);
  const [source, setSource] = useVisualState<ImageData | null>("image-reshape", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("image-reshape", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("image-reshape", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("image-reshape", "status", "选择图片开始");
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
    enabled: !validateImageReshapeParams(effectiveParams, source ? source.width * source.height : undefined),
  });

  useVisualWorkbench({
    toolId: "image-reshape",
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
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
        prepare: source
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
    else if (!source) setStatus("选择图片开始");
    else {
      setStatus(
        computing
          ? `${params.mode} → ${params.width}×${params.height} · 计算中…`
          : `${params.mode} → ${params.width}×${params.height} · 源 ${source.width}×${source.height}`,
      );
    }
  }, [params, effectiveParams, source, computing, processingError, setStatus]);

  const patch = (partial: Partial<ImageReshapeParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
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
  }, [source, effectiveParams, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(TOOL_ID, effectiveParams);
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
        notifyOperationSuccess("已下载");
      }
    } catch (e) {
      notifyOperationError("保存失败", e);
    }
  }, [effectiveParams]);

  const importJson = useCallback(async () => {
    try {
      const parse = (raw: unknown) => {
        const env = parseEnvelope(raw);
        return parseImageReshapeParamsJson(env?.toolId === TOOL_ID ? env.params : raw);
      };
      if (isTauriRuntime()) {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        await api.syncFileReadAllowlist(path);
        const parsed = parse(JSON.parse(await api.readFileAsText(path)));
        if (!parsed) {
          notifyOperationError("JSON 无效", "reshape 参数不正确");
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
          const parsed = parse(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "reshape 参数不正确");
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
  }, [setParams]);

  const L = RESHAPE_PARAM_LIMITS;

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
          onClick={() =>
            void exportOpenCvScript("image-reshape-opencv.py", buildImageReshapeOpenCvScript(effectiveParams))
          }
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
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
            <div className="flex flex-col gap-3">
              <div>
                <Label htmlFor="reshape-mode" className="text-xs">
                  模式
                </Label>
                <NativeSelect
                  id="reshape-mode"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={params.mode}
                  onChange={(e) => patch({ mode: e.target.value as ImageReshapeParams["mode"] })}
                >
                  <NativeSelectOption value="pad">填充 pad</NativeSelectOption>
                  <NativeSelectOption value="crop">中心裁剪 crop</NativeSelectOption>
                  <NativeSelectOption value="reinterpret">重排 reinterpret</NativeSelectOption>
                </NativeSelect>
              </div>
              <VisualParamRow
                label="宽"
                hint="目标画布宽度。调大→画布更宽；调小→画布更窄或裁剪更多。"
                value={params.width}
                min={L.size.min}
                max={2048}
                onChange={(width) => patch({ width })}
              />
              <VisualParamRow
                label="高"
                hint="目标画布高度。调大→画布更高；调小→画布更矮或裁剪更多。"
                value={params.height}
                min={L.size.min}
                max={2048}
                onChange={(height) => patch({ height })}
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
            <p className="text-muted-foreground text-xs">{status}</p>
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
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!source}
              emptyText="加载图片后显示 reshape 对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline } from "@/lib/visual/processing";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { base64ToUint8Array } from "@/lib/base64";
import {
  FILTER_KINDS,
  FILTER_KIND_LABELS,
  FILTER_PARAM_LIMITS,
  buildFilterLabOpenCvScript,
  defaultFilterLabParams,
  parseFilterLabParamsJson,
  serializeFilterLabParams,
  validateFilterLabParams,
  type FilterLabParams,
} from "@/lib/filter-lab";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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
import { downsampleForPreview } from "@/lib/visual/preview";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function FilterLabPage() {
  const [params, setParams] = useVisualState<FilterLabParams>("filter-lab", "params", defaultFilterLabParams);
  const [source, setSource] = useVisualState<ImageData | null>("filter-lab", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("filter-lab", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("filter-lab", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("filter-lab", "status", "选择图片开始");
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("filter-lab", "compareMode", "wipe");

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "filter", type: "filter", enabled: true, ...params }] }),
    [params],
  );
  const {
    result: fullResult,
    preview: filtered,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateFilterLabParams(params) });

  useVisualWorkbench({
    toolId: "filter-lab",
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
      {
        id: "result",
        label: "滤波结果",
        kind: "image",
        preview: filtered,
        prepare: source
          ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
    ],
    params: params,
  });

  useEffect(() => {
    const err = validateFilterLabParams(params);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else if (computing) setStatus(`${FILTER_KIND_LABELS[params.kind]} · 计算中…`);
    else setStatus(`${FILTER_KIND_LABELS[params.kind]} · ${compareMode} · 预览≤1024`);
  }, [params, source, compareMode, computing, processingError, setStatus]);

  const patch = (partial: Partial<FilterLabParams>) => setParams((p) => ({ ...p, ...partial }));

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
    if (!source) return;
    const err = validateFilterLabParams(params);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(full);
      const stem = (fileLabel || "filter-lab").replace(/\.[^.]+$/, "");
      const name = `${stem}-${params.kind}.png`;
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
  }, [source, params, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const text = JSON.stringify(serializeFilterLabParams(params), null, 2);
    const name = "filter-lab-params.json";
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
        const parsed = parseFilterLabParamsJson(JSON.parse(text));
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
          const parsed = parseFilterLabParamsJson(JSON.parse(await file.text()));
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
  }, [setParams]);

  const L = FILTER_PARAM_LIMITS;
  const showRadius =
    params.kind === "box" || params.kind === "gaussian" || params.kind === "median" || params.kind === "unsharp";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="滤波实验室"
        lead="方框、高斯、中值、双边与反锐化对比预览；支持 JSON 与 PNG 导出。"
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
              onClick={() => void exportOpenCvScript("filter-lab-opencv.py", buildFilterLabOpenCvScript(params))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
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
              <Label className="text-muted-foreground text-xs">滤波类型</Label>
              <div className="flex flex-wrap gap-1.5">
                {FILTER_KINDS.map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    size="sm"
                    variant={params.kind === kind ? "default" : "outline"}
                    className="h-7"
                    onClick={() => patch({ kind })}
                  >
                    {FILTER_KIND_LABELS[kind]}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {showRadius ? (
                <VisualParamRow
                  label="radius"
                  hint="滤波核半径。调大→模糊/平滑更强；调小→保留更多细节。"
                  value={params.radius}
                  min={L.radius.min}
                  max={L.radius.max}
                  onChange={(radius) => patch({ radius })}
                />
              ) : null}
              {params.kind === "bilateral" ? (
                <>
                  <VisualParamRow
                    label="radius"
                    hint="双边滤波邻域直径。调大→参考范围更广、速度更慢；调小→只平滑近邻。"
                    value={params.bilateralRadius}
                    min={L.bilateralRadius.min}
                    max={L.bilateralRadius.max}
                    onChange={(bilateralRadius) => patch({ bilateralRadius })}
                  />
                  <VisualParamRow
                    label="σ color"
                    hint="颜色相似度容忍。调大→跨颜色平滑更强；调小→更保护颜色边缘。"
                    value={params.sigmaColor}
                    min={L.sigmaColor.min}
                    max={L.sigmaColor.max}
                    onChange={(sigmaColor) => patch({ sigmaColor })}
                  />
                  <VisualParamRow
                    label="σ space"
                    hint="空间距离权重。调大→更大范围参与平滑；调小→影响更局部。"
                    value={params.sigmaSpace}
                    min={L.sigmaSpace.min}
                    max={L.sigmaSpace.max}
                    onChange={(sigmaSpace) => patch({ sigmaSpace })}
                  />
                </>
              ) : null}
              {params.kind === "unsharp" ? (
                <>
                  <VisualParamRow
                    label="amount"
                    hint="反锐化增强强度。调大→边缘更锐但易出光晕；调小→锐化更弱。"
                    value={params.amount}
                    min={L.amount.min}
                    max={L.amount.max}
                    step={0.05}
                    onChange={(amount) => patch({ amount })}
                  />
                  <VisualParamRow
                    label="threshold"
                    hint="反锐化差异阈值。调大→只锐化明显边缘；调小→细微纹理也被增强。"
                    value={params.threshold}
                    min={L.threshold.min}
                    max={L.threshold.max}
                    onChange={(threshold) => patch({ threshold })}
                  />
                </>
              ) : null}
            </div>

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              before={previewSource}
              after={filtered}
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!previewSource}
              emptyText="加载图片后显示滤波对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

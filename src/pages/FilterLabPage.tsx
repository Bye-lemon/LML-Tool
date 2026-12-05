import { pickSavePath } from "@/components/image-gen/downloadImage";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { savePngBytes } from "@/lib/visual/export-file";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";
import { processVisualPipeline } from "@/lib/visual/processing";
import { Download, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo } from "react";

export default function FilterLabPage() {
  const [params, setParams] = useVisualState<FilterLabParams>("filter-lab", "params", defaultFilterLabParams);
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("filter-lab");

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
  const parameterError = validateFilterLabParams(params);

  useVisualWorkbench({
    toolId: "filter-lab",
    inputs: [input],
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
    if (processingError) setStatus(processingError);
    else if (parameterError) setStatus(parameterError);
    else if (!source) setStatus("");
    else if (computing) setStatus(`${FILTER_KIND_LABELS[params.kind]} · 计算中…`);
    else setStatus(`${FILTER_KIND_LABELS[params.kind]} · 预览≤1024`);
  }, [params, parameterError, source, computing, processingError, setStatus]);

  const patch = (partial: Partial<FilterLabParams>) => setParams((p) => ({ ...p, ...partial }));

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
      await savePngBytes(bytes, name);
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
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [params]);

  const importJson = useVisualJsonImport(parseFilterLabParamsJson, setParams, "参数格式或范围不正确");

  const L = FILTER_PARAM_LIMITS;
  const showRadius =
    params.kind === "box" || params.kind === "gaussian" || params.kind === "median" || params.kind === "unsharp";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="滤波实验室"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <VisualRecipeActions
              onImport={importJson}
              onExportJson={() => void exportJson()}
              onExportScript={() => void exportOpenCvScript("filter-lab-opencv.py", buildFilterLabOpenCvScript(params))}
            />
            <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
            </Button>
          </div>
        }
      />

      <VisualWorkbench storageKey="FilterLab">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <VisualImageDropzone {...dropzone} />

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">滤波类型</Label>
              <div role="group" aria-label="滤波类型" className="flex flex-wrap gap-1.5">
                {FILTER_KINDS.map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    size="sm"
                    variant={params.kind === kind ? "default" : "outline"}
                    className="h-8"
                    aria-pressed={params.kind === kind}
                    onClick={() => patch({ kind })}
                  >
                    {FILTER_KIND_LABELS[kind]}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {showRadius ? (
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    [
                      "radius",
                      "核半径（像素）",
                      L.radius.min,
                      L.radius.max,
                      "滤波核半径。调大→模糊/平滑更强；调小→保留更多细节。",
                    ],
                  ]}
                />
              ) : null}
              {params.kind === "bilateral" ? (
                <>
                  <NumericFields
                    value={params}
                    onPatch={patch}
                    fields={[
                      [
                        "bilateralRadius",
                        "邻域半径（像素）",
                        L.bilateralRadius.min,
                        L.bilateralRadius.max,
                        "双边滤波邻域半径，直径为 2×半径+1 像素。调大→参考范围更广、速度更慢；调小→只平滑近邻。",
                      ],
                      [
                        "sigmaColor",
                        "颜色容差",
                        L.sigmaColor.min,
                        L.sigmaColor.max,
                        "颜色相似度容忍。调大→跨颜色平滑更强；调小→更保护颜色边缘。",
                      ],
                      [
                        "sigmaSpace",
                        "空间尺度（像素）",
                        L.sigmaSpace.min,
                        L.sigmaSpace.max,
                        "空间距离权重。调大→更大范围参与平滑；调小→影响更局部。",
                      ],
                    ]}
                  />
                </>
              ) : null}
              {params.kind === "unsharp" ? (
                <>
                  <NumericFields
                    value={params}
                    onPatch={patch}
                    fields={[
                      [
                        "amount",
                        "锐化强度",
                        L.amount.min,
                        L.amount.max,
                        "反锐化增强强度。调大→边缘更锐但易出光晕；调小→锐化更弱。",
                        0.05,
                      ],
                      [
                        "threshold",
                        "差异阈值",
                        L.threshold.min,
                        L.threshold.max,
                        "反锐化差异阈值。调大→只锐化明显边缘；调小→细微纹理也被增强。",
                      ],
                    ]}
                  />
                </>
              ) : null}
            </div>

            <p
              role={processingError || parameterError ? "alert" : "status"}
              aria-atomic="true"
              className={status ? "text-muted-foreground text-xs" : "sr-only"}
            >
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
              after={filtered}
              canvasLabel="滤波前后对比"
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!previewSource}
              emptyText="加载图片后显示滤波对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </PageShell>
  );
}

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import {
  buildCannyOpenCvScript,
  CANNY_PARAM_LIMITS,
  defaultCannyParams,
  parseCannyParamsJson,
  runSobelMagnitude,
  validateCannyParams,
  type CannyParams,
} from "@/lib/edge-canny";
import { notifyOperationError } from "@/lib/feedback";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { imageDataToPngBytes } from "@/lib/visual/image-io";
import { processVisualPipeline } from "@/lib/visual/processing";
import { Download, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

const CANNY_TOOL_ID = "edge-canny";

export default function EdgeCannyPage() {
  const [params, setParams] = useVisualState<CannyParams>("edge-canny", "params", defaultCannyParams);
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("edge-canny");

  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("edge-canny", "compareMode", "wipe");
  const [showSobel, setShowSobel] = useVisualState("edge-canny", "showSobel", false);

  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "canny", type: "canny", enabled: true, ...params }] }),
    [params],
  );
  const {
    result: edges,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateCannyParams(params) });

  const sobel = useMemo(() => {
    if (!source || !showSobel) return null;
    return runSobelMagnitude(source, params.l2gradient);
  }, [source, showSobel, params.l2gradient]);

  const after = showSobel ? sobel : edges;

  useVisualWorkbench({
    toolId: "edge-canny",
    inputs: [input],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "Canny 边缘掩码",
        kind: "binary-mask",
        preview: edges,
        prepare: source
          ? async (signal) => edges ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
      { id: "sobel", label: "Sobel 梯度幅值", kind: "image", image: sobel },
    ],
    params: params,
  });

  useEffect(() => {
    const err = validateCannyParams(params);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("");
    else if (showSobel) setStatus("Sobel 梯度幅值对比");
    else {
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      setStatus(`对比预览 · ${modeLabel} · 白=边缘`);
    }
  }, [params, source, compareMode, showSobel, processingError, setStatus]);

  const patch = (partial: Partial<CannyParams>) => setParams((p) => ({ ...p, ...partial }));

  const exportEdges = useCallback(async () => {
    if (!edges) return;
    try {
      const bytes = await imageDataToPngBytes(edges);
      const name = `${(fileLabel || "edges").replace(/\.[^.]+$/, "")}-canny.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [edges, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(CANNY_TOOL_ID, params);
    await saveEnvelope(envelope, "edge-canny-params.json", "保存参数失败");
  }, [params]);

  const parseImportedCannyJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === CANNY_TOOL_ID ? envelope.params : raw;
    return parseCannyParamsJson(payload);
  }, []);

  const importJson = useVisualJsonImport(parseImportedCannyJson, setParams, "需要 blurRadius、t1、t2");

  const L = CANNY_PARAM_LIMITS;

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
          onExportScript={() => void exportOpenCvScript("edge-canny-opencv.py", buildCannyOpenCvScript(params))}
        />
        <Button type="button" size="sm" disabled={!edges} onClick={() => void exportEdges()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出边缘
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="EdgeCanny">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <VisualImageDropzone {...dropzone} />
            <div className="flex flex-col gap-2">
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  [
                    "blurRadius",
                    "模糊",
                    L.blurRadius.min,
                    L.blurRadius.max,
                    "Canny 前的降噪模糊半径。调大→抑制噪声但边缘更钝；调小→细节更多但噪点也更容易成边。",
                  ],
                ]}
              />
              <VisualParamRow
                label="t1"
                hint="Canny 低阈值，决定弱边缘保留。调大→弱边更少；调小→更多弱边缘和噪声进入。"
                value={params.t1}
                min={L.t1.min}
                max={L.t1.max}
                onChange={(t1) => patch({ t1: Math.min(t1, params.t2) })}
              />
              <VisualParamRow
                label="t2"
                hint="Canny 高阈值，决定强边缘种子。调大→只保留更强边；调小→边缘更密集。"
                value={params.t2}
                min={L.t2.min}
                max={L.t2.max}
                onChange={(t2) => patch({ t2: Math.max(t2, params.t1) })}
              />
            </div>
            <div role="group" aria-label="梯度范数" className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">L2 梯度</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                aria-label="L2 梯度"
                aria-pressed={params.l2gradient}
                onClick={() => patch({ l2gradient: !params.l2gradient })}
              >
                {params.l2gradient ? "L2" : "L1"}
              </Button>
            </div>
            <div role="group" aria-label="Sobel 预览" className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">Sobel 预览</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                disabled={!source}
                aria-label="Sobel 梯度预览"
                aria-pressed={showSobel}
                onClick={() => setShowSobel((v) => !v)}
              >
                {showSobel ? "Sobel 开" : "Sobel 关"}
              </Button>
            </div>
            {status && (
              <p role="status" aria-live="polite" className="text-muted-foreground text-xs">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              loading={computing && !!source && !showSobel}
              before={source}
              after={after}
              canvasLabel={showSobel ? "Sobel 边缘对比" : "Canny 边缘检测对比"}
              mode={compareMode}
              onModeChange={setCompareMode}
              emptyText={showSobel ? "加载图片后显示 Sobel 对比" : "加载图片后显示边缘对比"}
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

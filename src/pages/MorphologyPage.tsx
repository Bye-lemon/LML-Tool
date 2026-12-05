import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { notifyOperationError } from "@/lib/feedback";
import {
  buildMorphologyOpenCvScript,
  coerceOddKernelSize,
  defaultMorphologyParams,
  MORPH_OPS,
  MORPH_PARAM_LIMITS,
  MORPH_SHAPES,
  parseMorphologyParamsJson,
  validateMorphologyParams,
  type MorphologyParams,
  type MorphOp,
  type MorphShape,
} from "@/lib/morphology";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { makeEnvelope, parseEnvelope } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { imageDataToPngBytes } from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";
import { processVisualPipeline } from "@/lib/visual/processing";
import { Download, RotateCcw } from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo } from "react";

export default function MorphologyPage() {
  const [params, setParams] = useVisualState<MorphologyParams>("morphology", "params", defaultMorphologyParams);
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("morphology");

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const pipeline = useMemo<CvPipeline>(
    () => ({
      version: 1,
      ops: [
        {
          id: "morphology",
          type: "morphology",
          enabled: true,
          morph: params.op,
          kernelSize: params.kernelSize,
          shape: params.shape,
          iterations: params.iterations,
          binary: sourceKind === "binary-mask" ? false : params.binary,
          binaryThreshold: params.binaryThreshold,
        },
      ],
    }),
    [params, sourceKind],
  );
  const parameterError = validateMorphologyParams(params);
  const {
    result: fullResult,
    preview: result,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !parameterError });

  useVisualWorkbench({
    toolId: "morphology",
    inputs: [input],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "形态学结果",
        kind: sourceKind === "binary-mask" || params.binary ? "binary-mask" : "image",
        preview: result,
        prepare: source
          ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
    ],
    params: { ...params, sourceKind },
  });

  useEffect(() => {
    if (processingError) setStatus(processingError);
    else if (parameterError) setStatus(parameterError);
    else if (!source) setStatus("");
    else {
      const opLabel = MORPH_OPS.find((o) => o.id === params.op)?.label ?? params.op;
      const shapeLabel = MORPH_SHAPES.find((shape) => shape.id === params.shape)?.label ?? params.shape;
      const base =
        `${opLabel} · 核 ${params.kernelSize}×${params.kernelSize} ${shapeLabel} · ${params.iterations} 次` +
        (sourceKind === "binary-mask"
          ? " · 沿用输入掩码"
          : params.binary
            ? ` · 二值>${params.binaryThreshold}`
            : " · 灰度");
      setStatus(computing ? `${base} · 计算中…` : `${base} · 预览≤1024`);
    }
  }, [params, parameterError, source, computing, processingError, setStatus, sourceKind]);

  const patch = (partial: Partial<MorphologyParams>) => setParams((p) => ({ ...p, ...partial }));

  const exportPng = useCallback(async () => {
    if (!source) return;
    const err = validateMorphologyParams(params);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "morph").replace(/\.[^.]+$/, "")}-morph.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [source, params, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope("morphology", params);
    await saveEnvelope(envelope, "morphology-params.json", "保存参数失败");
  }, [params]);

  const parseImportedMorphologyJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === "morphology" ? envelope.params : raw;
    return parseMorphologyParamsJson(payload);
  }, []);

  const importJson = useVisualJsonImport(parseImportedMorphologyJson, setParams, "需要 op/kernelSize/shape/iterations");

  const L = MORPH_PARAM_LIMITS;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="形态学实验室"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <VisualRecipeActions
              onImport={importJson}
              onExportJson={() => void exportJson()}
              onExportScript={() =>
                void exportOpenCvScript(
                  "morphology-opencv.py",
                  buildMorphologyOpenCvScript(sourceKind === "binary-mask" ? { ...params, binary: false } : params),
                )
              }
            />
            <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出结果
            </Button>
          </div>
        }
      />

      <VisualWorkbench storageKey="Morphology">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <VisualImageDropzone {...dropzone} />

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">运算</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.op}
                onChange={(e) => patch({ op: e.target.value as MorphOp })}
              >
                {MORPH_OPS.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">核形状</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.shape}
                onChange={(e) => patch({ shape: e.target.value as MorphShape })}
              >
                {MORPH_SHAPES.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            <div className="flex flex-col gap-2">
              <VisualParamRow
                label="核大小"
                hint="形态学结构元素尺寸。调大→腐蚀/膨胀影响范围更大；调小→更保留细节。"
                value={params.kernelSize}
                min={L.kernelSize.min}
                max={L.kernelSize.max}
                step={2}
                onChange={(kernelSize) => patch({ kernelSize: coerceOddKernelSize(kernelSize) })}
              />
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  [
                    "iterations",
                    "迭代",
                    L.iterations.min,
                    L.iterations.max,
                    "重复执行次数。调大→形态学效果更强；调小→变化更轻。",
                  ],
                ]}
              />
              {sourceKind !== "binary-mask" && params.binary ? (
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    [
                      "binaryThreshold",
                      "阈值",
                      L.binaryThreshold.min,
                      L.binaryThreshold.max,
                      "二值化输入阈值。调大→更亮才进入前景；调小→前景范围更大。",
                    ],
                  ]}
                />
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label id="morphology-binary-label" className="text-muted-foreground text-xs">
                二值化输入
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                aria-labelledby="morphology-binary-label"
                aria-pressed={sourceKind === "binary-mask" || params.binary}
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ binary: !params.binary })}
              >
                {sourceKind === "binary-mask" ? "输入为掩码" : params.binary ? "二值开" : "灰度"}
              </Button>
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
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview
              imageData={result}
              canvasLabel="形态学处理结果"
              loading={computing && !!previewSource}
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </PageShell>
  );
}

import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { CvOp } from "@/lib/cv-bench";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import {
  buildThresholdContourOpenCvScript,
  contoursToExport,
  defaultThresholdContourParams,
  drawContours,
  findContours,
  parseThresholdContourParamsJson,
  serializeThresholdContourParams,
  validateThresholdContourParams,
  type MorphMode,
  type ThresholdContourParams,
  type ThresholdMode,
} from "@/lib/threshold-contour";
import { isTauriRuntime } from "@/lib/tools";
import { saveEnvelope, savePngBytes } from "@/lib/visual/export-file";
import { downloadEnvelopeJson, makeEnvelope, parseEnvelope, prepareEnvelopeSave } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { imageDataToPngBytes } from "@/lib/visual/image-io";
import { Download, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

const THRESHOLD_CONTOUR_TOOL_ID = "threshold-contour";

const MODE_OPTIONS: { id: ThresholdMode; label: string }[] = [
  { id: "global", label: "全局阈值" },
  { id: "otsu", label: "Otsu 自动" },
  { id: "adaptive-mean", label: "自适应均值" },
  { id: "adaptive-gaussian", label: "自适应高斯" },
];

const MORPH_OPTIONS: { id: MorphMode; label: string }[] = [
  { id: "none", label: "无" },
  { id: "open", label: "开运算" },
  { id: "close", label: "闭运算" },
];

export default function ThresholdContourPage() {
  const [params, setParams] = useVisualState<ThresholdContourParams>(
    "threshold-contour",
    "params",
    defaultThresholdContourParams,
  );
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("threshold-contour");

  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("threshold-contour", "compareMode", "wipe");
  const [afterKind, setAfterKind] = useVisualState<"contours" | "mask">("threshold-contour", "afterKind", "contours");

  const maskOps: CvOp[] = [];
  if (sourceKind !== "binary-mask")
    maskOps.push({
      id: "threshold",
      type: "threshold",
      enabled: true,
      mode: params.mode,
      thresh: params.thresh,
      blockSize: params.blockSize,
      C: params.C,
      invert: params.invert,
    });
  if (params.morph !== "none")
    maskOps.push({
      id: "morph",
      type: params.morph === "open" ? "morphOpen" : "morphClose",
      enabled: true,
      kernel: params.morphKernel % 2 === 0 ? params.morphKernel + 1 : params.morphKernel,
      iterations: params.morphIterations,
    });
  const maskProcessing = useVisualPipelinePreview(
    source,
    { version: 1, ops: maskOps },
    {
      enabled: !validateThresholdContourParams(params),
    },
  );
  const mask = maskProcessing.result;

  const contours = useMemo(() => {
    if (!mask) return [];
    return findContours(mask, params.minArea, params.maxArea);
  }, [mask, params.minArea, params.maxArea]);

  const contourImage = useMemo(
    () => (source && mask ? drawContours(source, contours) : null),
    [source, mask, contours],
  );

  const after = useMemo(() => {
    if (!source || !mask) return null;
    if (afterKind === "mask") return mask;
    return contourImage;
  }, [source, mask, afterKind, contourImage]);

  useVisualWorkbench({
    toolId: "threshold-contour",
    inputs: [input],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "阈值掩码", kind: "binary-mask", image: mask },
      { id: "contours", label: "轮廓叠加图", kind: "image", image: contourImage },
    ],
    params: { ...params, sourceKind },
  });

  useEffect(() => {
    const err = validateThresholdContourParams(params);
    if (err || maskProcessing.error) setStatus(err ?? maskProcessing.error!);
    else if (!source) setStatus("");
    else if (maskProcessing.computing) setStatus("正在计算阈值掩码…");
    else if (source) {
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      const afterLabel = afterKind === "contours" ? "轮廓" : "掩码";
      setStatus(`对比预览 · ${modeLabel} · ${afterLabel} · ${contours.length} 个区域`);
    }
  }, [
    params,
    source,
    compareMode,
    afterKind,
    contours.length,
    maskProcessing.error,
    maskProcessing.computing,
    setStatus,
  ]);

  const patch = (partial: Partial<ThresholdContourParams>) =>
    setParams((p) => serializeThresholdContourParams({ ...p, ...partial }));

  const exportMask = useCallback(async () => {
    if (!mask) return;
    try {
      const bytes = await imageDataToPngBytes(mask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-threshold-mask.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [mask, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(THRESHOLD_CONTOUR_TOOL_ID, serializeThresholdContourParams(params));
    await saveEnvelope(envelope, "threshold-contour-params.json", "保存参数失败");
  }, [params]);

  const exportContoursJson = useCallback(async () => {
    const envelope = makeEnvelope(THRESHOLD_CONTOUR_TOOL_ID, {
      ...serializeThresholdContourParams(params),
      contours: contoursToExport(contours),
    });
    try {
      if (isTauriRuntime()) {
        const { text } = prepareEnvelopeSave(envelope);
        const name = `${(fileLabel || "contours").replace(/\.[^.]+$/, "")}-contours.json`;
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("轮廓已保存");
      } else {
        const name = `${(fileLabel || "contours").replace(/\.[^.]+$/, "")}-contours.json`;
        await downloadEnvelopeJson(envelope, name);
      }
    } catch (e) {
      notifyOperationError("导出轮廓失败", e);
    }
  }, [contours, fileLabel, params]);

  const parseImportedThresholdJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    if (envelope?.toolId === THRESHOLD_CONTOUR_TOOL_ID) {
      return parseThresholdContourParamsJson(envelope.params);
    }
    // Legacy: bare params or `{ params, contours }`
    if (raw && typeof raw === "object" && "params" in (raw as object)) {
      const nested = parseThresholdContourParamsJson((raw as { params: unknown }).params);
      if (nested) return nested;
    }
    return parseThresholdContourParamsJson(raw);
  }, []);

  const importJson = useVisualJsonImport(parseImportedThresholdJson, setParams, "需要阈值参数对象");

  const topContours = contours.slice(0, 20);
  const adaptive = params.mode === "adaptive-mean" || params.mode === "adaptive-gaussian";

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
          onExportScript={() =>
            void exportOpenCvScript(
              "threshold-contour-opencv.py",
              buildThresholdContourOpenCvScript(
                sourceKind === "binary-mask" ? { ...params, mode: "global", thresh: 0, invert: false } : params,
              ),
            )
          }
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!contours.length}
          onClick={() => void exportContoursJson()}
        >
          导出轮廓 JSON
        </Button>
        <Button type="button" size="sm" disabled={!mask} onClick={() => void exportMask()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出掩码
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="ThresholdContour">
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
                onChange={(e) => patch({ mode: e.target.value as ThresholdMode })}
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
                fields={[["thresh", "阈值", 0, 255, "全局二值化阈值。调大→需要更亮才变白；调小→更多区域进入前景。"]]}
              />
            ) : null}

            {sourceKind !== "binary-mask" && adaptive ? (
              <>
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    [
                      "blockSize",
                      "局部窗口尺寸",
                      3,
                      99,
                      "自适应阈值的局部像素窗口大小。调大→参考范围更广更平滑；调小→更贴近局部细节。",
                      2,
                    ],
                    [
                      "C",
                      "阈值偏移 C",
                      -20,
                      20,
                      "从局部灰度参考值中减去的偏移量。调大→阈值更低、前景更多；调小→阈值更高、前景更少。",
                    ],
                  ]}
                />
              </>
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <Label id="threshold-invert-label" className="text-muted-foreground text-xs">
                反色
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                aria-labelledby="threshold-invert-label"
                aria-pressed={sourceKind !== "binary-mask" && params.invert}
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ invert: !params.invert })}
              >
                {sourceKind === "binary-mask" ? "沿用掩码" : params.invert ? "已反色" : "正常"}
              </Button>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">形态学（可选）</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.morph}
                onChange={(e) => patch({ morph: e.target.value as MorphMode })}
              >
                {MORPH_OPTIONS.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            {params.morph !== "none" ? (
              <>
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    ["morphKernel", "形态核", 1, 9, "开/闭运算核尺寸。调大→去噪或补洞更强；调小→更保留细小结构。", 2],
                    ["morphIterations", "迭代", 1, 5, "形态学重复次数。调大→开/闭效果更强；调小→只做轻微修正。"],
                  ]}
                />
              </>
            ) : null}

            <NumericFields
              value={params}
              onPatch={patch}
              fields={[
                ["minArea", "最小面积", 0, 5000, "按像素数过滤轮廓。调大→剔除更多小区域；调小→保留更小轮廓。"],
                [
                  "maxArea",
                  "最大面积上限",
                  0,
                  500000,
                  "按像素数过滤轮廓；设为 0 表示不限制。调大→允许更大区域；调小→排除大块连通域。",
                ],
              ]}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">结果层</Label>
              <div role="group" aria-label="结果层" className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={afterKind === "contours" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={afterKind === "contours"}
                  onClick={() => setAfterKind("contours")}
                >
                  轮廓叠加
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={afterKind === "mask" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={afterKind === "mask"}
                  onClick={() => setAfterKind("mask")}
                >
                  仅掩码
                </Button>
              </div>
            </div>

            <p className={status ? "text-muted-foreground text-xs" : "sr-only"} role="status" aria-atomic="true">
              {sourceKind === "binary-mask" && source ? "沿用输入掩码 · " : ""}
              {status}
            </p>
          </CardContent>
        </Card>

        <div className="visual-result-stack flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">对比预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualComparePreview
                before={source}
                after={after}
                canvasLabel="阈值与轮廓处理对比"
                mode={compareMode}
                onModeChange={setCompareMode}
                emptyText="加载图片后显示阈值轮廓对比"
                className="min-h-[18rem] flex-1"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">轮廓列表（按面积从大到小）</CardTitle>
            </CardHeader>
            <CardContent>
              {contours.length > topContours.length ? (
                <p className="text-muted-foreground mb-2 text-xs">
                  显示前 {topContours.length} 项，共 {contours.length} 项；导出 JSON 包含全部结果。
                </p>
              ) : null}
              {topContours.length === 0 ? (
                <p className="text-muted-foreground text-sm">无符合面积条件的轮廓</p>
              ) : (
                <DataGridScrollRegion label="轮廓面积排序结果，可横向滚动" axis="horizontal">
                  <DataGridRecords
                    aria-label="按面积从大到小排列的轮廓结果"
                    unwrapped
                    className="w-full text-left text-xs"
                    records={topContours.map((c, index) => {
                      return {
                        id: String(c.id),
                        cells: [
                          <DataGridHead scope="row" className="h-auto py-1.5 pr-2 font-normal tabular-nums">
                            {index + 1}
                          </DataGridHead>,
                          <DataGridCell className="py-1.5 pr-2 tabular-nums">{c.area}</DataGridCell>,
                          <DataGridCell className="py-1.5 pr-2 tabular-nums">
                            {c.centroid.x.toFixed(1)}, {c.centroid.y.toFixed(1)}
                          </DataGridCell>,
                          <DataGridCell className="py-1.5 tabular-nums">
                            {c.bbox.x},{c.bbox.y} {c.bbox.width}×{c.bbox.height}
                          </DataGridCell>,
                        ],
                        renderRow: (__gridCells: DataGridRowContent) => (
                          <DataGridRow className="border-border/40 border-b last:border-0">{__gridCells}</DataGridRow>
                        ),
                      };
                    })}
                    header={
                      <>
                        <DataGridHeader>
                          <DataGridRow className="text-muted-foreground border-b">
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              排名
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              面积（像素²）
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 pr-2 font-medium">
                              质心（像素）
                            </DataGridHead>
                            <DataGridHead scope="col" className="py-1.5 font-medium">
                              外接框（像素）
                            </DataGridHead>
                          </DataGridRow>
                        </DataGridHeader>
                      </>
                    }
                  />
                </DataGridScrollRegion>
              )}
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </div>
  );
}

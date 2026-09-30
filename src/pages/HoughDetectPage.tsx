import { pickSavePath } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { VisualRecipeActions } from "@/components/visual/VisualRecipeActions";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualJsonImport } from "@/hooks/useVisualJsonImport";
import { useVisualSource } from "@/hooks/useVisualSource";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  HOUGH_PARAM_LIMITS,
  buildHoughDetectOpenCvScript,
  buildHoughExport,
  defaultHoughParams,
  overlayHoughResult,
  parseHoughParamsJson,
  runHough,
  validateHoughParams,
  type HoughMode,
  type HoughParams,
} from "@/lib/hough-detect";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { savePngBytes } from "@/lib/visual/export-file";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { Download, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

export default function HoughDetectPage() {
  const [params, setParams] = useVisualState<HoughParams>("hough-detect", "params", defaultHoughParams);
  const { source, setSource, fileLabel, sourceKind, status, setStatus, input, dropzone } =
    useVisualSource("hough-detect");

  const [showOverlay, setShowOverlay] = useVisualState("hough-detect", "showOverlay", true);

  const result = useMemo(() => {
    if (!source) return null;
    if (validateHoughParams(params)) return null;
    return runHough(source, params);
  }, [source, params]);

  const overlayImage = useMemo(() => (source && result ? overlayHoughResult(source, result) : null), [source, result]);

  const preview = useMemo(() => {
    if (!source || !result) return null;
    return showOverlay ? overlayImage : source;
  }, [source, result, showOverlay, overlayImage]);

  useVisualWorkbench({
    toolId: "hough-detect",
    inputs: [input],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "Hough 检测叠加图", kind: "image", image: overlayImage },
    ],
    params: params,
  });

  useEffect(() => {
    const err = validateHoughParams(params);
    if (err) {
      setStatus(err);
      return;
    }
    if (!source) {
      setStatus("");
      return;
    }
    if (!result) {
      setStatus("无法检测");
      return;
    }
    const scaleNote = result.scale < 1 ? ` · 工作图 ${result.workingWidth}×${result.workingHeight}` : "";
    if (params.mode === "lines") {
      setStatus(`检测到 ${result.lines.length} 条直线${scaleNote}`);
    } else {
      setStatus(`检测到 ${result.circles.length} 个圆${scaleNote}`);
    }
  }, [params, source, result, setStatus]);

  const patch = (partial: Partial<HoughParams>) => setParams((p) => ({ ...p, ...partial }));

  const setMode = (mode: HoughMode) => patch({ mode });

  const exportOverlay = useCallback(async () => {
    if (!preview || !showOverlay) return;
    try {
      const bytes = await imageDataToPngBytes(preview);
      const name = `${(fileLabel || "hough").replace(/\.[^.]+$/, "")}-hough.png`;
      await savePngBytes(bytes, name);
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [preview, showOverlay, fileLabel]);

  const exportJson = useCallback(async () => {
    if (!result) {
      const text = JSON.stringify({ toolId: "hough-detect", version: 1, params }, null, 2);
      const name = "hough-params.json";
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
        notifyOperationError("保存失败", e);
      }
      return;
    }
    const payload = buildHoughExport(result);
    const text = JSON.stringify(payload, null, 2);
    const name = "hough-detections.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("已导出参数与检测结果");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [result, params]);

  const importJson = useVisualJsonImport(
    (raw) => {
      const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
      return parseHoughParamsJson(obj?.params ?? raw);
    },
    setParams,
    "需要 Hough 参数字段",
  );

  const L = HOUGH_PARAM_LIMITS;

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
          onExportScript={() => void exportOpenCvScript("hough-detect-opencv.py", buildHoughDetectOpenCvScript(params))}
        />
        <Button type="button" size="sm" disabled={!preview || !showOverlay} onClick={() => void exportOverlay()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出叠加图
        </Button>
      </VisualHubToolbar>

      <VisualWorkbench storageKey="HoughDetect">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <VisualImageDropzone {...dropzone} />

            <div role="group" aria-label="霍夫检测模式" className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">模式</Label>
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={params.mode === "lines" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={params.mode === "lines"}
                  onClick={() => setMode("lines")}
                >
                  直线
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={params.mode === "circles" ? "default" : "outline"}
                  className="h-8"
                  aria-pressed={params.mode === "circles"}
                  onClick={() => setMode("circles")}
                >
                  圆
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-xs font-medium">Canny</p>
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  [
                    "blurRadius",
                    "模糊",
                    L.blurRadius.min,
                    L.blurRadius.max,
                    "Hough 前的 Canny 降噪半径。调大→减少噪声边缘；调小→保留更多细节。",
                  ],
                ]}
              />
              <VisualParamRow
                label="t1"
                hint="Canny 低阈值。调大→弱边缘更少；调小→边缘更密集。"
                value={params.t1}
                min={L.t1.min}
                max={L.t1.max}
                onChange={(t1) => patch({ t1: Math.min(t1, params.t2) })}
              />
              <VisualParamRow
                label="t2"
                hint="Canny 高阈值。调大→只用更强边缘投票；调小→更多边缘参与。"
                value={params.t2}
                min={L.t2.min}
                max={L.t2.max}
                onChange={(t2) => patch({ t2: Math.max(t2, params.t1) })}
              />
            </div>

            {params.mode === "lines" ? (
              <div className="flex flex-col gap-2">
                <p className="text-muted-foreground text-xs font-medium">直线 Hough</p>
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    ["rho", "rho", L.rho.min, L.rho.max, "直线 Hough 距离分辨率。调大→累加器更粗更快；调小→定位更细。"],
                    [
                      "theta",
                      "theta°",
                      L.theta.min,
                      L.theta.max,
                      "直线角度分辨率。调大→角度搜索更粗；调小→角度更精细但更慢。",
                      0.5,
                    ],
                    [
                      "threshold",
                      "阈值",
                      L.threshold.min,
                      L.threshold.max,
                      "直线投票阈值。调大→只保留更显著直线；调小→检测更多候选线。",
                    ],
                    [
                      "maxLines",
                      "最多",
                      L.maxLines.min,
                      L.maxLines.max,
                      "导出/显示直线数量上限。调大→保留更多线；调小→只看最强线。",
                    ],
                  ]}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-muted-foreground text-xs font-medium">圆 Hough</p>
                <NumericFields
                  value={params}
                  onPatch={patch}
                  fields={[
                    ["dp", "dp", L.dp.min, L.dp.max, "圆 Hough 累加器缩放。调大→更快但更粗；调小→定位更精细。", 0.5],
                    [
                      "minDist",
                      "minDist",
                      L.minDist.min,
                      L.minDist.max,
                      "圆心最小间距。调大→抑制相近重复圆；调小→允许密集圆。",
                    ],
                    [
                      "param1",
                      "param1",
                      L.param1.min,
                      L.param1.max,
                      "圆检测内部 Canny 高阈值。调大→边缘更严格；调小→更多边缘参与。",
                    ],
                    [
                      "param2",
                      "param2",
                      L.param2.min,
                      L.param2.max,
                      "圆心投票阈值。调大→圆更少更可靠；调小→圆更多但误检增加。",
                    ],
                    [
                      "minRadius",
                      "minR",
                      L.minRadius.min,
                      L.minRadius.max,
                      "最小圆半径。调大→排除小圆；调小→允许更小目标。",
                    ],
                    [
                      "maxRadius",
                      "maxR",
                      L.maxRadius.min,
                      L.maxRadius.max,
                      "最大圆半径（源图像素）；0 自动取工作图短边的一半。调大→允许大圆；调小→排除大圆。",
                    ],
                    [
                      "maxCircles",
                      "最多",
                      L.maxCircles.min,
                      L.maxCircles.max,
                      "导出/显示圆数量上限。调大→保留更多圆；调小→只看最强圆。",
                    ],
                  ]}
                />
              </div>
            )}

            <NumericFields
              value={params}
              onPatch={patch}
              fields={[
                [
                  "maxSide",
                  "maxSide",
                  L.maxSide.min,
                  L.maxSide.max,
                  "检测工作图最长边。调大→细节更多但更慢；调小→更快但小目标可能丢失。",
                  64,
                ],
              ]}
            />

            <div role="group" aria-label="结果显示" className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">叠加检测结果</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                aria-label="显示叠加检测结果"
                aria-pressed={showOverlay}
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? "叠加中" : "原图"}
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
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview imageData={preview} canvasLabel="霍夫检测结果" />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </div>
  );
}

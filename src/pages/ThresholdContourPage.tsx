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
import { morphClose, morphOpen } from "@/lib/cv-bench";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  applyThreshold,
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
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { useDebouncedValue } from "@/lib/visual/use-debounced-value";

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

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

function applyMorph(mask: ImageData, params: ThresholdContourParams): ImageData {
  if (params.morph === "none") return mask;
  const kernel = params.morphKernel % 2 === 0 ? params.morphKernel + 1 : params.morphKernel;
  if (params.morph === "open") return morphOpen(mask, kernel, params.morphIterations);
  return morphClose(mask, kernel, params.morphIterations);
}

export default function ThresholdContourPage() {
  const [params, setParams] = useState<ThresholdContourParams>(defaultThresholdContourParams);
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [status, setStatus] = useState("选择图片开始");

  const previewSource = useMemo(() => (source ? downscaleImageData(source, 960).image : null), [source]);
  const debouncedParams = useDebouncedValue(params, 80);

  const mask = useMemo(() => {
    if (!previewSource) return null;
    if (validateThresholdContourParams(debouncedParams)) return null;
    const raw = applyThreshold(previewSource, debouncedParams);
    return applyMorph(raw, debouncedParams);
  }, [previewSource, debouncedParams]);

  const contours = useMemo(() => {
    if (!mask) return [];
    return findContours(mask, debouncedParams.minArea, debouncedParams.maxArea);
  }, [mask, debouncedParams.minArea, debouncedParams.maxArea]);

  const preview = useMemo(() => {
    if (!previewSource || !mask) return null;
    if (!showOverlay) return mask;
    return drawContours(previewSource, contours);
  }, [previewSource, mask, contours, showOverlay]);

  useEffect(() => {
    const err = validateThresholdContourParams(params);
    if (err) setStatus(err);
    else if (source) {
      setStatus(
        showOverlay ? `轮廓叠加 · ${contours.length} 个区域` : `掩码预览 · 白=前景 · ${contours.length} 个区域`,
      );
    }
  }, [params, source, showOverlay, contours.length]);

  const patch = (partial: Partial<ThresholdContourParams>) =>
    setParams((p) => serializeThresholdContourParams({ ...p, ...partial }));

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

  const exportMask = useCallback(async () => {
    if (!source) return;
    if (validateThresholdContourParams(params)) {
      notifyOperationError("参数无效", validateThresholdContourParams(params) ?? "");
      return;
    }
    try {
      const fullMask = applyMorph(applyThreshold(source, params), params);
      const bytes = await imageDataToPngBytes(fullMask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-threshold-mask.png`;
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
  }, [source, params, fileLabel]);

  const exportContoursJson = useCallback(async () => {
    if (!source || validateThresholdContourParams(params)) {
      notifyOperationError("参数无效", "无法导出轮廓");
      return;
    }
    const fullMask = applyMorph(applyThreshold(source, params), params);
    const fullContours = findContours(fullMask, params.minArea, params.maxArea);
    const payload = {
      params: serializeThresholdContourParams(params),
      contours: contoursToExport(fullContours),
    };
    const text = JSON.stringify(payload, null, 2);
    const name = `${(fileLabel || "contours").replace(/\.[^.]+$/, "")}-contours.json`;
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("轮廓已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出轮廓失败", e);
    }
  }, [source, fileLabel, params]);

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
        const raw = JSON.parse(text) as unknown;
        const fromRoot =
          raw && typeof raw === "object" && "params" in (raw as object)
            ? parseThresholdContourParamsJson((raw as { params: unknown }).params)
            : parseThresholdContourParamsJson(raw);
        if (!fromRoot) {
          notifyOperationError("JSON 无效", "需要阈值参数对象");
          return;
        }
        setParams(fromRoot);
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
          const raw = JSON.parse(await file.text()) as unknown;
          const fromRoot =
            raw && typeof raw === "object" && "params" in (raw as object)
              ? parseThresholdContourParamsJson((raw as { params: unknown }).params)
              : parseThresholdContourParamsJson(raw);
          if (!fromRoot) {
            notifyOperationError("JSON 无效", "需要阈值参数对象");
            return;
          }
          setParams(fromRoot);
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

  const topContours = contours.slice(0, 20);
  const adaptive = params.mode === "adaptive-mean" || params.mode === "adaptive-gaussian";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="自适应阈值与轮廓"
        lead="全局 / Otsu / 自适应阈值二值化，连通域轮廓分析与叠加预览。来自 OpenCV Debug 工具箱。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
              导入 JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!contours.length}
              onClick={() => void exportContoursJson()}
            >
              导出轮廓 JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void exportOpenCvScript("threshold-contour.py", buildThresholdContourOpenCvScript(params))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!source || !!validateThresholdContourParams(params)}
              onClick={() => void exportMask()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出掩码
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

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">阈值模式</span>
              <select
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.mode}
                onChange={(e) => patch({ mode: e.target.value as ThresholdMode })}
              >
                {MODE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            {params.mode === "global" ? (
              <VisualParamRow
                label="阈值"
                hint="全局二值化阈值。调大→前景更少；调小→前景更多"
                value={params.thresh}
                min={0}
                max={255}
                onChange={(thresh) => patch({ thresh })}
              />
            ) : null}

            {adaptive ? (
              <>
                <VisualParamRow
                  label="blockSize"
                  hint="自适应邻域块大小（奇数）。调大→更平滑的大区域效果；调小→更局部的对比"
                  value={params.blockSize}
                  min={3}
                  max={99}
                  step={2}
                  onChange={(blockSize) => patch({ blockSize })}
                />
                <VisualParamRow
                  label="C"
                  hint="自适应偏移常数。调大→更容易被判为背景；调小→更容易被判为前景"
                  value={params.C}
                  min={-20}
                  max={20}
                  onChange={(C) => patch({ C })}
                />
              </>
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">反色</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => patch({ invert: !params.invert })}
              >
                {params.invert ? "已反色" : "正常"}
              </Button>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">形态学（可选）</span>
              <select
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.morph}
                onChange={(e) => patch({ morph: e.target.value as MorphMode })}
              >
                {MORPH_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            {params.morph !== "none" ? (
              <>
                <VisualParamRow
                  label="形态核"
                  hint="形态学结构元素大小。调大→开/闭运算影响范围更大；调小→更精细"
                  value={params.morphKernel}
                  min={1}
                  max={9}
                  step={2}
                  onChange={(morphKernel) => patch({ morphKernel })}
                />
                <VisualParamRow
                  label="迭代"
                  hint="形态学迭代次数。调大→开/闭效果更强；调小→效果更轻"
                  value={params.morphIterations}
                  min={1}
                  max={5}
                  onChange={(morphIterations) => patch({ morphIterations })}
                />
              </>
            ) : null}

            <VisualParamRow
              label="minArea"
              hint="轮廓最小面积过滤。调大→忽略更小区域；调小→保留更多小轮廓"
              value={params.minArea}
              min={0}
              max={5000}
              onChange={(minArea) => patch({ minArea })}
            />
            <VisualParamRow
              label="maxArea"
              hint="轮廓最大面积过滤。调大→允许更大轮廓；调小→过滤掉大区域"
              value={params.maxArea}
              min={0}
              max={500000}
              onChange={(maxArea) => patch({ maxArea })}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">预览</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? "轮廓叠加" : "仅掩码"}
              </Button>
            </div>

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <div className="flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={preview} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">轮廓列表（前 {topContours.length} 个）</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {topContours.length === 0 ? (
                <p className="text-muted-foreground text-sm">无符合面积条件的轮廓</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-muted-foreground border-b">
                      <th className="py-1.5 pr-2 font-medium">#</th>
                      <th className="py-1.5 pr-2 font-medium">面积</th>
                      <th className="py-1.5 pr-2 font-medium">质心</th>
                      <th className="py-1.5 font-medium">外接框</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topContours.map((c) => (
                      <tr key={c.id} className="border-border/40 border-b last:border-0">
                        <td className="py-1.5 pr-2 tabular-nums">{c.id}</td>
                        <td className="py-1.5 pr-2 tabular-nums">{c.area}</td>
                        <td className="py-1.5 pr-2 tabular-nums">
                          {c.centroid.x.toFixed(1)}, {c.centroid.y.toFixed(1)}
                        </td>
                        <td className="py-1.5 tabular-nums">
                          {c.bbox.x},{c.bbox.y} {c.bbox.width}×{c.bbox.height}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}

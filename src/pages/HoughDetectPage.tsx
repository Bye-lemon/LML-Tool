import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  HOUGH_PARAM_LIMITS,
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
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";

function RangeRow({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="grid grid-cols-[5rem_1fr_2.5rem] items-center gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <span className="text-muted-foreground text-right text-xs tabular-nums">{value}</span>
    </label>
  );
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function HoughDetectPage() {
  const [params, setParams] = useState<HoughParams>(defaultHoughParams);
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [status, setStatus] = useState("选择图片开始");

  const result = useMemo(() => {
    if (!source) return null;
    if (validateHoughParams(params)) return null;
    return runHough(source, params);
  }, [source, params]);

  const preview = useMemo(() => {
    if (!source || !result) return null;
    return showOverlay ? overlayHoughResult(source, result) : source;
  }, [source, result, showOverlay]);

  useEffect(() => {
    const err = validateHoughParams(params);
    if (err) {
      setStatus(err);
      return;
    }
    if (!source) {
      setStatus("选择图片开始");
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
  }, [params, source, result]);

  const patch = (partial: Partial<HoughParams>) => setParams((p) => ({ ...p, ...partial }));

  const setMode = (mode: HoughMode) => patch({ mode });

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

  const exportOverlay = useCallback(async () => {
    if (!preview || !showOverlay) return;
    try {
      const bytes = await imageDataToPngBytes(preview);
      const name = `${(fileLabel || "hough").replace(/\.[^.]+$/, "")}-hough.png`;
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
          downloadBytes(new TextEncoder().encode(text), "application/json", name);
          notifyOperationSuccess("已下载", name);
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
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [result, params]);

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
        const json = JSON.parse(text) as unknown;
        const obj = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
        const parsed = parseHoughParamsJson(obj?.params ?? json);
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 Hough 参数字段");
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
          const json = JSON.parse(await file.text()) as unknown;
          const obj = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
          const parsed = parseHoughParamsJson(obj?.params ?? json);
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 Hough 参数字段");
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
  }, []);

  const L = HOUGH_PARAM_LIMITS;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="Hough 直线 / 圆"
        lead="Canny 边缘后做简化 Hough 直线或梯度圆检测；大图自动降采样；叠加预览并导出参数与检测 JSON。"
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
            <Button type="button" size="sm" disabled={!preview || !showOverlay} onClick={() => void exportOverlay()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出叠加图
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

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">模式</Label>
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={params.mode === "lines" ? "default" : "outline"}
                  className="h-7"
                  onClick={() => setMode("lines")}
                >
                  直线
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={params.mode === "circles" ? "default" : "outline"}
                  className="h-7"
                  onClick={() => setMode("circles")}
                >
                  圆
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground text-xs font-medium">Canny</p>
              <RangeRow
                label="模糊"
                value={params.blurRadius}
                min={L.blurRadius.min}
                max={L.blurRadius.max}
                onChange={(blurRadius) => patch({ blurRadius })}
              />
              <RangeRow
                label="t1"
                value={params.t1}
                min={L.t1.min}
                max={L.t1.max}
                onChange={(t1) => patch({ t1: Math.min(t1, params.t2) })}
              />
              <RangeRow
                label="t2"
                value={params.t2}
                min={L.t2.min}
                max={L.t2.max}
                onChange={(t2) => patch({ t2: Math.max(t2, params.t1) })}
              />
            </div>

            {params.mode === "lines" ? (
              <div className="flex flex-col gap-2">
                <p className="text-muted-foreground text-xs font-medium">直线 Hough</p>
                <RangeRow
                  label="rho"
                  value={params.rho}
                  min={L.rho.min}
                  max={L.rho.max}
                  onChange={(rho) => patch({ rho })}
                />
                <RangeRow
                  label="theta°"
                  value={params.theta}
                  min={L.theta.min}
                  max={L.theta.max}
                  step={0.5}
                  onChange={(theta) => patch({ theta })}
                />
                <RangeRow
                  label="阈值"
                  value={params.threshold}
                  min={L.threshold.min}
                  max={L.threshold.max}
                  onChange={(threshold) => patch({ threshold })}
                />
                <RangeRow
                  label="最多"
                  value={params.maxLines}
                  min={L.maxLines.min}
                  max={L.maxLines.max}
                  onChange={(maxLines) => patch({ maxLines })}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-muted-foreground text-xs font-medium">圆 Hough</p>
                <RangeRow
                  label="dp"
                  value={params.dp}
                  min={L.dp.min}
                  max={L.dp.max}
                  step={0.5}
                  onChange={(dp) => patch({ dp })}
                />
                <RangeRow
                  label="minDist"
                  value={params.minDist}
                  min={L.minDist.min}
                  max={L.minDist.max}
                  onChange={(minDist) => patch({ minDist })}
                />
                <RangeRow
                  label="param1"
                  value={params.param1}
                  min={L.param1.min}
                  max={L.param1.max}
                  onChange={(param1) => patch({ param1 })}
                />
                <RangeRow
                  label="param2"
                  value={params.param2}
                  min={L.param2.min}
                  max={L.param2.max}
                  onChange={(param2) => patch({ param2 })}
                />
                <RangeRow
                  label="minR"
                  value={params.minRadius}
                  min={L.minRadius.min}
                  max={L.minRadius.max}
                  onChange={(minRadius) => patch({ minRadius })}
                />
                <RangeRow
                  label="maxR"
                  value={params.maxRadius}
                  min={L.maxRadius.min}
                  max={L.maxRadius.max}
                  onChange={(maxRadius) => patch({ maxRadius })}
                />
                <RangeRow
                  label="最多"
                  value={params.maxCircles}
                  min={L.maxCircles.min}
                  max={L.maxCircles.max}
                  onChange={(maxCircles) => patch({ maxCircles })}
                />
              </div>
            )}

            <RangeRow
              label="maxSide"
              value={params.maxSide}
              min={L.maxSide.min}
              max={L.maxSide.max}
              step={64}
              onChange={(maxSide) => patch({ maxSide })}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">叠加检测结果</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? "叠加中" : "原图"}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview imageData={preview} />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

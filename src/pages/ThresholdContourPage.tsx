import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { morphClose, morphOpen } from "@/lib/cv-bench";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  applyThreshold,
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
import { base64ToUint8Array } from "@/lib/base64";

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
  const [compareMode, setCompareMode] = useState<VisualCompareMode>("wipe");
  const [afterKind, setAfterKind] = useState<"contours" | "mask">("contours");
  const [status, setStatus] = useState("选择图片开始");

  const mask = useMemo(() => {
    if (!source) return null;
    if (validateThresholdContourParams(params)) return null;
    const raw = applyThreshold(source, params);
    return applyMorph(raw, params);
  }, [source, params]);

  const contours = useMemo(() => {
    if (!mask) return [];
    return findContours(mask, params.minArea, params.maxArea);
  }, [mask, params.minArea, params.maxArea]);

  const after = useMemo(() => {
    if (!source || !mask) return null;
    if (afterKind === "mask") return mask;
    return drawContours(source, contours);
  }, [source, mask, contours, afterKind]);

  useEffect(() => {
    const err = validateThresholdContourParams(params);
    if (err) setStatus(err);
    else if (source) {
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      const afterLabel = afterKind === "contours" ? "轮廓" : "掩码";
      setStatus(`对比预览 · ${modeLabel} · ${afterLabel} · ${contours.length} 个区域`);
    }
  }, [params, source, compareMode, afterKind, contours.length]);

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
    if (!mask) return;
    try {
      const bytes = await imageDataToPngBytes(mask);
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
  }, [mask, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(THRESHOLD_CONTOUR_TOOL_ID, serializeThresholdContourParams(params));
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
        notifyOperationSuccess("已下载", "threshold-contour-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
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
        downloadEnvelopeJson(envelope, name);
        notifyOperationSuccess("已下载", name);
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
        const fromRoot = parseImportedThresholdJson(JSON.parse(text));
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
          const fromRoot = parseImportedThresholdJson(JSON.parse(await file.text()));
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
  }, [parseImportedThresholdJson]);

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
            <Button type="button" variant="outline" size="sm" onClick={() => void exportJson()}>
              导出 JSON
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
            <Button type="button" size="sm" disabled={!mask} onClick={() => void exportMask()}>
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
              <RangeRow label="阈值" value={params.thresh} min={0} max={255} onChange={(thresh) => patch({ thresh })} />
            ) : null}

            {adaptive ? (
              <>
                <RangeRow
                  label="blockSize"
                  value={params.blockSize}
                  min={3}
                  max={99}
                  step={2}
                  onChange={(blockSize) => patch({ blockSize })}
                />
                <RangeRow label="C" value={params.C} min={-20} max={20} onChange={(C) => patch({ C })} />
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
                <RangeRow
                  label="形态核"
                  value={params.morphKernel}
                  min={1}
                  max={9}
                  step={2}
                  onChange={(morphKernel) => patch({ morphKernel })}
                />
                <RangeRow
                  label="迭代"
                  value={params.morphIterations}
                  min={1}
                  max={5}
                  onChange={(morphIterations) => patch({ morphIterations })}
                />
              </>
            ) : null}

            <RangeRow
              label="minArea"
              value={params.minArea}
              min={0}
              max={5000}
              onChange={(minArea) => patch({ minArea })}
            />
            <RangeRow
              label="maxArea"
              value={params.maxArea}
              min={0}
              max={500000}
              onChange={(maxArea) => patch({ maxArea })}
            />

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">结果层</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setAfterKind((v) => (v === "contours" ? "mask" : "contours"))}
              >
                {afterKind === "contours" ? "轮廓叠加" : "仅掩码"}
              </Button>
            </div>

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <div className="flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">对比预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualComparePreview
                before={source}
                after={after}
                mode={compareMode}
                onModeChange={setCompareMode}
                emptyText="加载图片后显示阈值轮廓对比"
                className="min-h-[18rem] flex-1"
              />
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

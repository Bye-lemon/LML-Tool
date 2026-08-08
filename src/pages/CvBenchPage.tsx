import { useCallback, useEffect, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ChevronLeft, ChevronRight, Download, FileCode, Plus, RotateCcw, Trash2 } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import {
  buildCvBenchOpenCvScript,
  createDefaultPipeline,
  createDistTransformPreset,
  newOpId,
  parsePipelineJson,
  runPipeline,
  serializePipeline,
  type CvOp,
  type CvOpType,
  type CvPipeline,
} from "@/lib/cv-bench";
import { defaultHsvRange, type HsvRange } from "@/lib/hsv-threshold";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { useAsyncPreview } from "@/lib/visual/use-async-preview";
import { loadVisualImage } from "@/lib/visual/visual-worker-client";
import { yieldToMain } from "@/lib/visual/yield-main";
import { exportOpenCvScript } from "@/lib/visual/export-script";

interface LoadedImage {
  label: string;
  imageData: ImageData;
  preview: ImageData;
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

function createOp(type: CvOpType): CvOp {
  const id = newOpId();
  switch (type) {
    case "crop":
      return { id, type, enabled: true, x: 0, y: 0, width: 400, height: 400 };
    case "grayscale":
      return { id, type, enabled: true };
    case "equalize":
      return { id, type, enabled: true };
    case "blur":
      return { id, type, enabled: true, radius: 2 };
    case "hsvInRange":
      return { id, type, enabled: true, range: defaultHsvRange() };
    case "morphOpen":
      return { id, type, enabled: true, kernel: 3, iterations: 1 };
    case "morphClose":
      return { id, type, enabled: true, kernel: 3, iterations: 1 };
    case "distanceTransform":
      return { id, type, enabled: true };
    case "clahe":
      return { id, type, enabled: true, clipLimit: 40, tilesX: 8, tilesY: 8 };
    case "gamma":
      return { id, type, enabled: true, gamma: 1 };
    case "canny":
      return { id, type, enabled: true, blurRadius: 1, t1: 50, t2: 150, l2gradient: false };
    case "threshold":
      return {
        id,
        type,
        enabled: true,
        mode: "otsu",
        thresh: 128,
        blockSize: 11,
        C: 2,
        invert: false,
      };
    case "perspectiveWarp":
      return {
        id,
        type,
        enabled: true,
        points: [
          { x: 40, y: 40 },
          { x: 360, y: 40 },
          { x: 360, y: 520 },
          { x: 40, y: 520 },
        ],
        outW: 400,
        outH: 560,
      };
  }
}

const OP_LABELS: Record<CvOpType, string> = {
  crop: "裁剪 ROI",
  grayscale: "灰度",
  equalize: "直方图均衡",
  blur: "模糊/去噪近似",
  hsvInRange: "HSV inRange",
  morphOpen: "形态学开",
  morphClose: "形态学闭",
  distanceTransform: "距离变换",
  clahe: "CLAHE",
  gamma: "Gamma",
  canny: "Canny 边缘",
  threshold: "自适应/Otsu 阈值",
  perspectiveWarp: "透视矫正",
};

function OpEditor({ op, onChange, onRemove }: { op: CvOp; onChange: (op: CvOp) => void; onRemove: () => void }) {
  const patchRange = (partial: Partial<HsvRange>) => {
    if (op.type !== "hsvInRange") return;
    onChange({ ...op, range: { ...op.range, ...partial } });
  };

  return (
    <div className="border-border/60 rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Switch checked={op.enabled} onCheckedChange={(enabled) => onChange({ ...op, enabled })} />
          <span className="text-sm font-medium">{OP_LABELS[op.type]}</span>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={onRemove} aria-label="删除">
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      {op.type === "crop" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="x"
            hint="ROI 左上角 X。调大→裁剪区域右移；调小→更靠左"
            value={op.x}
            min={0}
            max={4000}
            onChange={(x) => onChange({ ...op, x })}
          />
          <VisualParamRow
            label="y"
            hint="ROI 左上角 Y。调大→裁剪区域下移；调小→更靠上"
            value={op.y}
            min={0}
            max={4000}
            onChange={(y) => onChange({ ...op, y })}
          />
          <VisualParamRow
            label="宽"
            hint="ROI 宽度。调大→保留更宽区域；调小→更窄裁剪"
            value={op.width}
            min={1}
            max={4000}
            onChange={(width) => onChange({ ...op, width })}
          />
          <VisualParamRow
            label="高"
            hint="ROI 高度。调大→保留更高区域；调小→更矮裁剪"
            value={op.height}
            min={1}
            max={4000}
            onChange={(height) => onChange({ ...op, height })}
          />
        </div>
      ) : null}
      {op.type === "blur" ? (
        <VisualParamRow
          label="半径"
          hint="模糊半径。调大→更平滑更糊；调小→更锐利"
          value={op.radius}
          min={0}
          max={12}
          onChange={(radius) => onChange({ ...op, radius })}
        />
      ) : null}
      {op.type === "hsvInRange" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="H min"
            hint="色相下限。提高下限→命中更少更严格；降低下限→命中更多更宽松"
            value={op.range.hmin}
            min={0}
            max={180}
            onChange={(hmin) => patchRange({ hmin })}
          />
          <VisualParamRow
            label="H max"
            hint="色相上限。降低上限→命中更少更严格；提高上限→命中更多更宽松"
            value={op.range.hmax}
            min={0}
            max={180}
            onChange={(hmax) => patchRange({ hmax })}
          />
          <VisualParamRow
            label="S min"
            hint="饱和度下限。提高下限→命中更少更严格；降低下限→命中更多更宽松"
            value={op.range.smin}
            min={0}
            max={255}
            onChange={(smin) => patchRange({ smin })}
          />
          <VisualParamRow
            label="S max"
            hint="饱和度上限。降低上限→命中更少更严格；提高上限→命中更多更宽松"
            value={op.range.smax}
            min={0}
            max={255}
            onChange={(smax) => patchRange({ smax })}
          />
          <VisualParamRow
            label="V min"
            hint="明度下限。提高下限→命中更少更严格；降低下限→命中更多更宽松"
            value={op.range.vmin}
            min={0}
            max={255}
            onChange={(vmin) => patchRange({ vmin })}
          />
          <VisualParamRow
            label="V max"
            hint="明度上限。降低上限→命中更少更严格；提高上限→命中更多更宽松"
            value={op.range.vmax}
            min={0}
            max={255}
            onChange={(vmax) => patchRange({ vmax })}
          />
        </div>
      ) : null}
      {op.type === "morphOpen" || op.type === "morphClose" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="核"
            hint="形态学核大小。调大→结构影响范围更大；调小→更精细"
            value={op.kernel}
            min={1}
            max={9}
            step={2}
            onChange={(kernel) => onChange({ ...op, kernel })}
          />
          <VisualParamRow
            label="迭代"
            hint="形态学迭代次数。调大→开/闭运算效果更强；调小→效果更轻"
            value={op.iterations}
            min={1}
            max={5}
            onChange={(iterations) => onChange({ ...op, iterations })}
          />
        </div>
      ) : null}
      {op.type === "clahe" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="clipLimit"
            hint="CLAHE 对比度限制。调大→局部对比更强；调小→更柔和"
            value={op.clipLimit}
            min={1}
            max={100}
            onChange={(clipLimit) => onChange({ ...op, clipLimit })}
          />
          <VisualParamRow
            label="tilesX"
            hint="水平分块数。调大→更细粒度局部均衡；调小→块更大更平滑"
            value={op.tilesX}
            min={1}
            max={16}
            onChange={(tilesX) => onChange({ ...op, tilesX })}
          />
          <VisualParamRow
            label="tilesY"
            hint="垂直分块数。调大→更细粒度局部均衡；调小→块更大更平滑"
            value={op.tilesY}
            min={1}
            max={16}
            onChange={(tilesY) => onChange({ ...op, tilesY })}
          />
        </div>
      ) : null}
      {op.type === "gamma" ? (
        <VisualParamRow
          label="gamma"
          hint="Gamma 校正。调大→中间调更亮；调小→中间调更暗"
          value={op.gamma}
          min={0.1}
          max={3}
          step={0.05}
          onChange={(gamma) => onChange({ ...op, gamma })}
        />
      ) : null}
      {op.type === "canny" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="模糊"
            hint="预模糊。调大→抑制噪声但边缘变钝；调小→更锐更噪"
            value={op.blurRadius}
            min={0}
            max={8}
            onChange={(blurRadius) => onChange({ ...op, blurRadius })}
          />
          <VisualParamRow
            label="t1"
            hint="低阈值。调大→边缘更少更干净；调小→细节更多但噪边增加"
            value={op.t1}
            min={0}
            max={255}
            onChange={(t1) => onChange({ ...op, t1 })}
          />
          <VisualParamRow
            label="t2"
            hint="高阈值。调大→只保留强边缘；调小→更多弱边缘被连接"
            value={op.t2}
            min={0}
            max={255}
            onChange={(t2) => onChange({ ...op, t2 })}
          />
        </div>
      ) : null}
      {op.type === "threshold" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) =>
                onChange({
                  ...op,
                  mode: e.target.value as typeof op.mode,
                })
              }
            >
              <option value="global">全局</option>
              <option value="otsu">Otsu</option>
              <option value="adaptive-mean">自适应均值</option>
              <option value="adaptive-gaussian">自适应高斯</option>
            </select>
          </label>
          <VisualParamRow
            label="thresh"
            hint="全局二值化阈值。调大→前景更少；调小→前景更多"
            value={op.thresh}
            min={0}
            max={255}
            onChange={(thresh) => onChange({ ...op, thresh })}
          />
          <VisualParamRow
            label="block"
            hint="自适应邻域块大小。调大→更平滑的大区域效果；调小→更局部的对比"
            value={op.blockSize}
            min={3}
            max={51}
            step={2}
            onChange={(blockSize) => onChange({ ...op, blockSize })}
          />
          <VisualParamRow
            label="C"
            hint="自适应偏移常数。调大→更容易被判为背景；调小→更容易被判为前景"
            value={op.C}
            min={-20}
            max={20}
            onChange={(C) => onChange({ ...op, C })}
          />
        </div>
      ) : null}
      {op.type === "perspectiveWarp" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="出宽"
            hint="矫正输出宽度。调大→更宽更清晰；调小→更紧凑"
            value={op.outW}
            min={64}
            max={2000}
            onChange={(outW) => onChange({ ...op, outW })}
          />
          <VisualParamRow
            label="出高"
            hint="矫正输出高度。调大→更高更清晰；调小→更紧凑"
            value={op.outH}
            min={64}
            max={2000}
            onChange={(outH) => onChange({ ...op, outH })}
          />
          <p className="text-muted-foreground text-[11px]">四点请在「透视矫正」页标定后粘贴进管线 JSON</p>
        </div>
      ) : null}
    </div>
  );
}

export default function CvBenchPage() {
  const [images, setImages] = useState<LoadedImage[]>([]);
  const [index, setIndex] = useState(0);
  const [pipeline, setPipeline] = useState<CvPipeline>(createDefaultPipeline);
  const [dropActive, setDropActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("加载一张或多张图片");
  const [addType, setAddType] = useState<CvOpType>("hsvInRange");

  const current = images[index] ?? null;

  const { result: output, loading: previewLoading } = useAsyncPreview(
    () => {
      if (!current?.preview) return null;
      try {
        return runPipeline(current.preview, pipeline);
      } catch {
        return null;
      }
    },
    [current?.preview, pipeline],
    { delayMs: 100 },
  );

  useEffect(() => {
    if (!current) {
      setStatus("加载一张或多张图片");
      return;
    }
    setStatus(
      `${index + 1}/${images.length} · ${current.label} · ${pipeline.ops.filter((o) => o.enabled).length} 步启用`,
    );
  }, [current, index, images.length, pipeline.ops]);

  const appendImages = useCallback(
    async (items: Array<{ bytes: Uint8Array; name: string }>) => {
      setBusy(true);
      try {
        const loaded: LoadedImage[] = [];
        for (const item of items) {
          if (!classifyImageName(item.name)) continue;
          await yieldToMain();
          const decoded = await loadVisualImage(item.bytes, item.name, 960);
          loaded.push({ label: item.name, imageData: decoded.full, preview: decoded.preview });
        }
        if (loaded.length === 0) {
          notifyOperationError("无有效图片", "请选择 png / jpg / webp / bmp");
          return;
        }
        setImages((prev) => [...prev, ...loaded]);
        setIndex((i) => (images.length === 0 ? 0 : i));
        setStatus(`已加入 ${loaded.length} 张`);
      } catch (e) {
        notifyOperationError("加载失败", e);
      } finally {
        setBusy(false);
      }
    },
    [images.length],
  );

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const items = await Promise.all(
        files.map(async (f) => ({ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name })),
      );
      await appendImages(items);
    },
    [appendImages],
  );

  const pickNative = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: true,
        filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
      });
      if (!picked) return;
      const paths = (Array.isArray(picked) ? picked : [picked]).map((p) => resolvePath(p)).filter(Boolean);
      const items = await Promise.all(
        paths.map(async (path) => ({ bytes: await readPathBytes(path), name: basenameFromPath(path) })),
      );
      await appendImages(items);
    } catch (e) {
      notifyOperationError("打开失败", e);
    }
  }, [appendImages]);

  const updateOp = (id: string, next: CvOp) => {
    setPipeline((p) => ({ ...p, ops: p.ops.map((o) => (o.id === id ? next : o)) }));
  };

  const removeOp = (id: string) => {
    setPipeline((p) => ({ ...p, ops: p.ops.filter((o) => o.id !== id) }));
  };

  const exportResult = useCallback(async () => {
    if (!current) return;
    try {
      const full = runPipeline(current.imageData, pipeline);
      const bytes = await imageDataToPngBytes(full);
      const name = `result_${current.label.replace(/\.[^.]+$/, "")}.png`;
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.png`;
        if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
        await api.writeBase64ToFile(bytesToBase64(bytes), finalPath);
        notifyOperationSuccess("已保存", name);
      } else {
        downloadBytes(bytes, "image/png", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [current, pipeline]);

  const exportPipeline = useCallback(async () => {
    const text = serializePipeline(pipeline);
    const name = "cv-pipeline.json";
    try {
      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = await saveDialog({ defaultPath: name, filters: [{ name: "JSON", extensions: ["json"] }] });
        } catch {
          savePath = null;
        }
        if (!savePath) savePath = await api.pickSaveFileForDecode(name);
        if (!savePath) return;
        await api.syncFileSaveAllowlist(savePath);
        await api.writeTextToFile(text, savePath);
        notifyOperationSuccess("管线已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("保存管线失败", e);
    }
  }, [pipeline]);

  const importPipeline = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        const picked = await openDialog({ multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
        if (!picked) return;
        const path = resolvePath(picked);
        await api.syncFileReadAllowlist(path);
        const parsed = parsePipelineJson(JSON.parse(await api.readFileAsText(path)));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 version:1 与 ops[]");
          return;
        }
        setPipeline(parsed);
        notifyOperationSuccess("已载入管线");
        return;
      }
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        const parsed = parsePipelineJson(JSON.parse(await file.text()));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 version:1 与 ops[]");
          return;
        }
        setPipeline(parsed);
        notifyOperationSuccess("已载入管线");
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, []);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="图像调试台"
        lead="多图浏览 + 白名单算子管线（HSV / 形态学 / 距离变换等）。用 JSON 保存管线，替代原 .ocs 脚本执行。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={images.length === 0}
              onClick={() => {
                setImages([]);
                setIndex(0);
              }}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除图片
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void importPipeline()}>
              导入管线
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void exportPipeline()}>
              导出管线
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void exportOpenCvScript("cv-bench.py", buildCvBenchOpenCvScript(pipeline))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!output} onClick={() => void exportResult()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出结果
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(20rem,24rem)_1fr]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">图片</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <VisualImageDropzone
                active={dropActive}
                hasImage={images.length > 0}
                label={current ? `${index + 1}/${images.length} · ${current.label}` : null}
                multiple
                hint="可多选；支持 png / jpg / webp / bmp"
                disabled={busy}
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative()}
                onDragState={setDropActive}
                onFiles={(f) => void loadFiles(f)}
              />
              {images.length > 1 ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 w-7 p-0"
                      disabled={index <= 0}
                      onClick={() => setIndex((i) => i - 1)}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 w-7 p-0"
                      disabled={index >= images.length - 1}
                      onClick={() => setIndex((i) => i + 1)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                  <VisualParamRow
                    label="图片索引"
                    hint={"当前浏览的图片序号（从 0 起）。\n调大→查看后一张；调小→查看前一张。"}
                    value={index}
                    min={0}
                    max={images.length - 1}
                    step={1}
                    onChange={setIndex}
                  />
                </div>
              ) : null}
              <p className="text-muted-foreground text-xs">{status}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">算子管线</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setPipeline(createDefaultPipeline())}
                >
                  HSV 预设
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  onClick={() => setPipeline(createDistTransformPreset())}
                >
                  距离变换预设
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <select
                  className="border-input bg-background h-8 flex-1 rounded-md border px-2 text-sm"
                  value={addType}
                  onChange={(e) => setAddType(e.target.value as CvOpType)}
                >
                  {(Object.keys(OP_LABELS) as CvOpType[]).map((t) => (
                    <option key={t} value={t}>
                      {OP_LABELS[t]}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  className="h-8"
                  onClick={() => setPipeline((p) => ({ ...p, ops: [...p.ops, createOp(addType)] }))}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  添加
                </Button>
              </div>
              <div className="flex max-h-[28rem] flex-col gap-2 overflow-auto">
                {pipeline.ops.map((op) => (
                  <OpEditor
                    key={op.id}
                    op={op}
                    onChange={(next) => updateOp(op.id, next)}
                    onRemove={() => removeOp(op.id)}
                  />
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid min-h-0 gap-4 lg:grid-cols-2">
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">输入</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview
                imageData={current?.preview ?? null}
                loading={busy}
                loadingText="解码中…"
              />
            </CardContent>
          </Card>
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">输出</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview
                imageData={output}
                loading={busy || previewLoading}
                loadingText={busy ? "解码中…" : "计算预览…"}
                emptyText="配置管线后显示结果"
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}

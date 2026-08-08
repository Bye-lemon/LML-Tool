import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ChevronLeft, ChevronRight, Download, Plus, RotateCcw, Trash2 } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { useDeferredImagePreview } from "@/hooks/useDeferredImagePreview";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import {
  createDefaultPipeline,
  createDistTransformPreset,
  newOpId,
  parsePipelineJson,
  resultExportFilename,
  runPipeline,
  runPipelineOnAll,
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
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { downsampleForPreview } from "@/lib/visual/preview";

interface LoadedImage {
  label: string;
  imageData: ImageData;
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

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
      />
      <span className="text-muted-foreground text-right text-xs tabular-nums">{value}</span>
    </label>
  );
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
    case "morphology":
      return {
        id,
        type,
        enabled: true,
        morph: "open",
        kernelSize: 3,
        shape: "rect",
        iterations: 1,
        binary: true,
        binaryThreshold: 127,
      };
    case "filter":
      return {
        id,
        type,
        enabled: true,
        kind: "gaussian",
        radius: 2,
        bilateralRadius: 3,
        sigmaColor: 40,
        sigmaSpace: 5,
        amount: 1.5,
        threshold: 0,
      };
    case "affineWarp":
      return {
        id,
        type,
        enabled: true,
        rotationDeg: 0,
        scale: 1,
        translateX: 0,
        translateY: 0,
        flipH: false,
        flipV: false,
        shearX: 0,
        outputMode: "fit",
        outW: 640,
        outH: 480,
      };
    case "resize":
      return {
        id,
        type,
        enabled: true,
        mode: "absolute",
        width: 640,
        height: 480,
        scale: 0.5,
        interp: "bilinear",
        keepAspect: true,
      };
    case "reshape":
      return {
        id,
        type,
        enabled: true,
        mode: "pad",
        width: 640,
        height: 480,
        fillR: 0,
        fillG: 0,
        fillB: 0,
      };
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
  morphOpen: "形态学开（兼容）",
  morphClose: "形态学闭（兼容）",
  morphology: "形态学（全套）",
  filter: "滤波实验室",
  affineWarp: "仿射变换",
  resize: "Resize 缩放",
  reshape: "Reshape 画布",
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
          <RangeRow label="x" value={op.x} min={0} max={4000} onChange={(x) => onChange({ ...op, x })} />
          <RangeRow label="y" value={op.y} min={0} max={4000} onChange={(y) => onChange({ ...op, y })} />
          <RangeRow label="宽" value={op.width} min={1} max={4000} onChange={(width) => onChange({ ...op, width })} />
          <RangeRow
            label="高"
            value={op.height}
            min={1}
            max={4000}
            onChange={(height) => onChange({ ...op, height })}
          />
        </div>
      ) : null}
      {op.type === "blur" ? (
        <RangeRow label="半径" value={op.radius} min={0} max={12} onChange={(radius) => onChange({ ...op, radius })} />
      ) : null}
      {op.type === "hsvInRange" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow label="H min" value={op.range.hmin} min={0} max={180} onChange={(hmin) => patchRange({ hmin })} />
          <RangeRow label="H max" value={op.range.hmax} min={0} max={180} onChange={(hmax) => patchRange({ hmax })} />
          <RangeRow label="S min" value={op.range.smin} min={0} max={255} onChange={(smin) => patchRange({ smin })} />
          <RangeRow label="S max" value={op.range.smax} min={0} max={255} onChange={(smax) => patchRange({ smax })} />
          <RangeRow label="V min" value={op.range.vmin} min={0} max={255} onChange={(vmin) => patchRange({ vmin })} />
          <RangeRow label="V max" value={op.range.vmax} min={0} max={255} onChange={(vmax) => patchRange({ vmax })} />
        </div>
      ) : null}
      {op.type === "morphOpen" || op.type === "morphClose" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow
            label="核"
            value={op.kernel}
            min={1}
            max={9}
            step={2}
            onChange={(kernel) => onChange({ ...op, kernel })}
          />
          <RangeRow
            label="迭代"
            value={op.iterations}
            min={1}
            max={5}
            onChange={(iterations) => onChange({ ...op, iterations })}
          />
        </div>
      ) : null}
      {op.type === "morphology" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">运算</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.morph}
              onChange={(e) => onChange({ ...op, morph: e.target.value as typeof op.morph })}
            >
              <option value="erode">腐蚀</option>
              <option value="dilate">膨胀</option>
              <option value="open">开</option>
              <option value="close">闭</option>
              <option value="gradient">梯度</option>
              <option value="tophat">顶帽</option>
              <option value="blackhat">黑帽</option>
            </select>
          </label>
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">核形</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.shape}
              onChange={(e) => onChange({ ...op, shape: e.target.value as typeof op.shape })}
            >
              <option value="rect">矩形</option>
              <option value="ellipse">椭圆</option>
              <option value="cross">十字</option>
            </select>
          </label>
          <RangeRow
            label="核"
            value={op.kernelSize}
            min={1}
            max={31}
            step={2}
            onChange={(kernelSize) => onChange({ ...op, kernelSize })}
          />
          <RangeRow
            label="迭代"
            value={op.iterations}
            min={1}
            max={10}
            onChange={(iterations) => onChange({ ...op, iterations })}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={op.binary}
              onChange={(e) => onChange({ ...op, binary: e.target.checked })}
            />
            二值化输入
          </label>
          {op.binary ? (
            <RangeRow
              label="阈值"
              value={op.binaryThreshold}
              min={0}
              max={255}
              onChange={(binaryThreshold) => onChange({ ...op, binaryThreshold })}
            />
          ) : null}
        </div>
      ) : null}
      {op.type === "filter" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">类型</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.kind}
              onChange={(e) => onChange({ ...op, kind: e.target.value as typeof op.kind })}
            >
              <option value="box">盒式</option>
              <option value="gaussian">高斯</option>
              <option value="median">中值</option>
              <option value="bilateral">双边</option>
              <option value="unsharp">锐化</option>
            </select>
          </label>
          <RangeRow
            label="半径"
            value={op.radius}
            min={0}
            max={12}
            onChange={(radius) => onChange({ ...op, radius })}
          />
          {op.kind === "bilateral" ? (
            <>
              <RangeRow
                label="d"
                value={op.bilateralRadius}
                min={1}
                max={8}
                onChange={(bilateralRadius) => onChange({ ...op, bilateralRadius })}
              />
              <RangeRow
                label="σ色"
                value={op.sigmaColor}
                min={1}
                max={150}
                onChange={(sigmaColor) => onChange({ ...op, sigmaColor })}
              />
              <RangeRow
                label="σ空"
                value={op.sigmaSpace}
                min={1}
                max={50}
                onChange={(sigmaSpace) => onChange({ ...op, sigmaSpace })}
              />
            </>
          ) : null}
          {op.kind === "unsharp" ? (
            <>
              <RangeRow
                label="amount"
                value={op.amount}
                min={0}
                max={5}
                step={0.05}
                onChange={(amount) => onChange({ ...op, amount })}
              />
              <RangeRow
                label="thresh"
                value={op.threshold}
                min={0}
                max={64}
                onChange={(threshold) => onChange({ ...op, threshold })}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {op.type === "affineWarp" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow
            label="旋转"
            value={op.rotationDeg}
            min={-180}
            max={180}
            onChange={(rotationDeg) => onChange({ ...op, rotationDeg })}
          />
          <RangeRow
            label="缩放"
            value={op.scale}
            min={0.05}
            max={8}
            step={0.05}
            onChange={(scale) => onChange({ ...op, scale })}
          />
          <RangeRow
            label="tx"
            value={op.translateX}
            min={-1024}
            max={1024}
            onChange={(translateX) => onChange({ ...op, translateX })}
          />
          <RangeRow
            label="ty"
            value={op.translateY}
            min={-1024}
            max={1024}
            onChange={(translateY) => onChange({ ...op, translateY })}
          />
          <RangeRow
            label="shear"
            value={op.shearX}
            min={-2}
            max={2}
            step={0.05}
            onChange={(shearX) => onChange({ ...op, shearX })}
          />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={op.flipH} onChange={(e) => onChange({ ...op, flipH: e.target.checked })} />
            水平翻转
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={op.flipV} onChange={(e) => onChange({ ...op, flipV: e.target.checked })} />
            垂直翻转
          </label>
        </div>
      ) : null}
      {op.type === "resize" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <option value="absolute">绝对尺寸</option>
              <option value="scale">比例</option>
            </select>
          </label>
          {op.mode === "absolute" ? (
            <>
              <RangeRow
                label="宽"
                value={op.width}
                min={1}
                max={4096}
                onChange={(width) => onChange({ ...op, width })}
              />
              <RangeRow
                label="高"
                value={op.height}
                min={1}
                max={4096}
                onChange={(height) => onChange({ ...op, height })}
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={op.keepAspect}
                  onChange={(e) => onChange({ ...op, keepAspect: e.target.checked })}
                />
                保持比例（letterbox）
              </label>
            </>
          ) : (
            <RangeRow
              label="scale"
              value={op.scale}
              min={0.05}
              max={8}
              step={0.05}
              onChange={(scale) => onChange({ ...op, scale })}
            />
          )}
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">插值</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.interp}
              onChange={(e) => onChange({ ...op, interp: e.target.value as typeof op.interp })}
            >
              <option value="nearest">最近邻</option>
              <option value="bilinear">双线性</option>
            </select>
          </label>
        </div>
      ) : null}
      {op.type === "reshape" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <select
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <option value="pad">填充 pad</option>
              <option value="crop">裁剪 crop</option>
              <option value="reinterpret">重排 reinterpret</option>
            </select>
          </label>
          <RangeRow label="宽" value={op.width} min={1} max={4096} onChange={(width) => onChange({ ...op, width })} />
          <RangeRow
            label="高"
            value={op.height}
            min={1}
            max={4096}
            onChange={(height) => onChange({ ...op, height })}
          />
          {op.mode === "pad" ? (
            <>
              <RangeRow label="R" value={op.fillR} min={0} max={255} onChange={(fillR) => onChange({ ...op, fillR })} />
              <RangeRow label="G" value={op.fillG} min={0} max={255} onChange={(fillG) => onChange({ ...op, fillG })} />
              <RangeRow label="B" value={op.fillB} min={0} max={255} onChange={(fillB) => onChange({ ...op, fillB })} />
            </>
          ) : null}
        </div>
      ) : null}
      {op.type === "clahe" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow
            label="clipLimit"
            value={op.clipLimit}
            min={1}
            max={100}
            onChange={(clipLimit) => onChange({ ...op, clipLimit })}
          />
          <RangeRow
            label="tilesX"
            value={op.tilesX}
            min={1}
            max={16}
            onChange={(tilesX) => onChange({ ...op, tilesX })}
          />
          <RangeRow
            label="tilesY"
            value={op.tilesY}
            min={1}
            max={16}
            onChange={(tilesY) => onChange({ ...op, tilesY })}
          />
        </div>
      ) : null}
      {op.type === "gamma" ? (
        <RangeRow
          label="gamma"
          value={op.gamma}
          min={0.1}
          max={3}
          step={0.05}
          onChange={(gamma) => onChange({ ...op, gamma })}
        />
      ) : null}
      {op.type === "canny" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow
            label="模糊"
            value={op.blurRadius}
            min={0}
            max={8}
            onChange={(blurRadius) => onChange({ ...op, blurRadius })}
          />
          <RangeRow label="t1" value={op.t1} min={0} max={255} onChange={(t1) => onChange({ ...op, t1 })} />
          <RangeRow label="t2" value={op.t2} min={0} max={255} onChange={(t2) => onChange({ ...op, t2 })} />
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
          <RangeRow
            label="thresh"
            value={op.thresh}
            min={0}
            max={255}
            onChange={(thresh) => onChange({ ...op, thresh })}
          />
          <RangeRow
            label="block"
            value={op.blockSize}
            min={3}
            max={51}
            step={2}
            onChange={(blockSize) => onChange({ ...op, blockSize })}
          />
          <RangeRow label="C" value={op.C} min={-20} max={20} onChange={(C) => onChange({ ...op, C })} />
        </div>
      ) : null}
      {op.type === "perspectiveWarp" ? (
        <div className="flex flex-col gap-1.5">
          <RangeRow label="出宽" value={op.outW} min={64} max={2000} onChange={(outW) => onChange({ ...op, outW })} />
          <RangeRow label="出高" value={op.outH} min={64} max={2000} onChange={(outH) => onChange({ ...op, outH })} />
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
  const [compareMode, setCompareMode] = useState<VisualCompareMode>("wipe");

  const current = images[index] ?? null;
  const previewSource = useMemo(() => (current ? downsampleForPreview(current.imageData).image : null), [current]);
  const { result: output, computing } = useDeferredImagePreview(() => {
    if (!previewSource) return null;
    try {
      return runPipeline(previewSource, pipeline);
    } catch {
      return null;
    }
  }, [previewSource, pipeline]);

  useEffect(() => {
    if (busy) return;
    if (!current) {
      setStatus("加载一张或多张图片");
      return;
    }
    const base = `${index + 1}/${images.length} · ${current.label} · ${pipeline.ops.filter((o) => o.enabled).length} 步启用`;
    setStatus(computing ? `${base} · 计算中…` : `${base} · 预览≤1024`);
  }, [busy, current, index, images.length, pipeline.ops, computing]);

  const appendImages = useCallback(
    async (items: Array<{ bytes: Uint8Array; name: string }>) => {
      setBusy(true);
      try {
        const loaded: LoadedImage[] = [];
        for (const item of items) {
          if (!classifyImageName(item.name)) continue;
          const decoded = await decodeImageBytes(item.bytes, item.name);
          loaded.push({ label: item.name, imageData: decoded.imageData });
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
      const name = resultExportFilename(current.label);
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

  const exportAllResults = useCallback(async () => {
    if (images.length === 0) return;
    setBusy(true);
    try {
      const total = images.length;
      setStatus(`导出中 0/${total}`);
      const results = runPipelineOnAll(images, pipeline);
      for (let i = 0; i < results.length; i++) {
        const item = results[i]!;
        setStatus(`导出中 ${i + 1}/${total}`);
        // Yield so progress text can paint between downloads.
        await new Promise<void>((r) => setTimeout(r, 0));
        const bytes = await imageDataToPngBytes(item.imageData);
        downloadBytes(bytes, "image/png", item.filename);
      }
      notifyOperationSuccess("已导出全部", `${total} 张`);
    } catch (e) {
      notifyOperationError("批量导出失败", e);
    } finally {
      setBusy(false);
    }
  }, [images, pipeline]);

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
            <Button type="button" size="sm" disabled={!current || busy} onClick={() => void exportResult()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出结果
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={images.length === 0 || busy}
              onClick={() => void exportAllResults()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出全部结果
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
                  <input
                    type="range"
                    min={0}
                    max={images.length - 1}
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                    className="accent-primary h-1.5 flex-1"
                  />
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

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              before={previewSource}
              after={output}
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={busy || (computing && !!previewSource)}
              emptyText="配置管线后显示输入/输出对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

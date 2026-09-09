import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ChevronLeft, ChevronRight, Download, FileCode, Plus, RotateCcw, Trash2 } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { OPENCV_ENGINE } from "@/lib/visual/opencv-runtime";
import { processVisualImage } from "@/lib/visual/processing";
import { getVisualAsset, type VisualResourceKind } from "@/lib/visual/workspace";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import {
  buildCvBenchOpenCvScript,
  createDefaultPipeline,
  createDistTransformPreset,
  newOpId,
  validatePipeline,
  resultExportFilename,
  runPipelineBatch,
  serializePipeline,
  type CvOp,
  type CvOpType,
  type CvPipeline,
} from "@/lib/cv-bench";
import { defaultHsvRange, type HsvRange } from "@/lib/hsv-threshold";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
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
  kind: VisualResourceKind;
  file?: File;
  path?: string;
  assetId?: string;
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

async function loadBenchImage(item: LoadedImage): Promise<ImageData> {
  if (item.assetId) {
    const asset = getVisualAsset(item.assetId);
    if (!asset) throw new Error("共享图像已不可用");
    return asset.image;
  }
  const bytes = item.file
    ? new Uint8Array(await item.file.arrayBuffer())
    : item.path
      ? await readPathBytes(item.path)
      : null;
  if (!bytes) throw new Error("图片来源无效");
  return (await decodeImageBytes(bytes, item.label)).imageData;
}

function pipelineOutputKind(pipeline: CvPipeline, inputKind: VisualResourceKind): VisualResourceKind {
  let kind = inputKind;
  for (const op of pipeline.ops) {
    if (!op.enabled) continue;
    if (["hsvInRange", "threshold", "canny", "morphOpen", "morphClose"].includes(op.type)) kind = "binary-mask";
    else if (op.type === "morphology") kind = op.binary || kind === "binary-mask" ? "binary-mask" : "image";
    else if (
      op.type === "crop" ||
      op.type === "gamma" ||
      (op.type === "resize" && op.interp === "nearest") ||
      (op.type === "reshape" && op.mode !== "pad")
    )
      continue;
    else kind = "image";
  }
  return kind;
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
  blur: "均值模糊",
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
          <VisualParamRow
            label="x"
            hint="裁剪区域左上角 X 坐标。调大→裁剪框向右；调小→裁剪框向左。"
            value={op.x}
            min={0}
            max={4000}
            onChange={(x) => onChange({ ...op, x })}
          />
          <VisualParamRow
            label="y"
            hint="裁剪区域左上角 Y 坐标。调大→裁剪框向下；调小→裁剪框向上。"
            value={op.y}
            min={0}
            max={4000}
            onChange={(y) => onChange({ ...op, y })}
          />
          <VisualParamRow
            label="宽"
            hint="裁剪区域宽度。调大→保留更宽区域；调小→裁剪更窄。"
            value={op.width}
            min={1}
            max={4000}
            onChange={(width) => onChange({ ...op, width })}
          />
          <VisualParamRow
            label="高"
            hint="裁剪区域高度。调大→保留更高区域；调小→裁剪更矮。"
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
          hint="模糊核半径。调大→去噪更强但细节更糊；调小→保留更多细节。"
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
            hint="HSV 色相下界。调大→排除更低色相；调小→包含更多低色相。"
            value={op.range.hmin}
            min={0}
            max={180}
            onChange={(hmin) => patchRange({ hmin })}
          />
          <VisualParamRow
            label="H max"
            hint="HSV 色相上界。调大→包含更多高色相；调小→更早截断高色相。"
            value={op.range.hmax}
            min={0}
            max={180}
            onChange={(hmax) => patchRange({ hmax })}
          />
          <VisualParamRow
            label="S min"
            hint="饱和度下界。调大→过滤灰淡区域；调小→允许更低饱和度。"
            value={op.range.smin}
            min={0}
            max={255}
            onChange={(smin) => patchRange({ smin })}
          />
          <VisualParamRow
            label="S max"
            hint="饱和度上界。调大→允许更鲜艳颜色；调小→排除过饱和区域。"
            value={op.range.smax}
            min={0}
            max={255}
            onChange={(smax) => patchRange({ smax })}
          />
          <VisualParamRow
            label="V min"
            hint="明度下界。调大→过滤暗部；调小→保留更暗区域。"
            value={op.range.vmin}
            min={0}
            max={255}
            onChange={(vmin) => patchRange({ vmin })}
          />
          <VisualParamRow
            label="V max"
            hint="明度上界。调大→保留更亮区域；调小→排除高亮区域。"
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
            hint="兼容开/闭运算核尺寸。调大→去噪/补洞更强；调小→更保留细节。"
            value={op.kernel}
            min={1}
            max={9}
            step={2}
            onChange={(kernel) => onChange({ ...op, kernel })}
          />
          <VisualParamRow
            label="迭代"
            hint="兼容开/闭运算重复次数。调大→效果更强；调小→变化更轻。"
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
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.morph}
              onChange={(e) => onChange({ ...op, morph: e.target.value as typeof op.morph })}
            >
              <NativeSelectOption value="erode">腐蚀</NativeSelectOption>
              <NativeSelectOption value="dilate">膨胀</NativeSelectOption>
              <NativeSelectOption value="open">开</NativeSelectOption>
              <NativeSelectOption value="close">闭</NativeSelectOption>
              <NativeSelectOption value="gradient">梯度</NativeSelectOption>
              <NativeSelectOption value="tophat">顶帽</NativeSelectOption>
              <NativeSelectOption value="blackhat">黑帽</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">核形</span>
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.shape}
              onChange={(e) => onChange({ ...op, shape: e.target.value as typeof op.shape })}
            >
              <NativeSelectOption value="rect">矩形</NativeSelectOption>
              <NativeSelectOption value="ellipse">椭圆</NativeSelectOption>
              <NativeSelectOption value="cross">十字</NativeSelectOption>
            </NativeSelect>
          </label>
          <VisualParamRow
            label="核"
            hint="形态学结构元素尺寸。调大→影响范围更大；调小→更保留细小结构。"
            value={op.kernelSize}
            min={1}
            max={31}
            step={2}
            onChange={(kernelSize) => onChange({ ...op, kernelSize })}
          />
          <VisualParamRow
            label="迭代"
            hint="形态学重复次数。调大→腐蚀/膨胀效果叠加更强；调小→变化更轻。"
            value={op.iterations}
            min={1}
            max={10}
            onChange={(iterations) => onChange({ ...op, iterations })}
          />
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={op.binary} onCheckedChange={(e) => onChange({ ...op, binary: e === true })} />
            二值化输入
          </label>
          {op.binary ? (
            <VisualParamRow
              label="阈值"
              hint="形态学前二值化阈值。调大→更亮才进入前景；调小→前景更多。"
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
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.kind}
              onChange={(e) => onChange({ ...op, kind: e.target.value as typeof op.kind })}
            >
              <NativeSelectOption value="box">盒式</NativeSelectOption>
              <NativeSelectOption value="gaussian">高斯</NativeSelectOption>
              <NativeSelectOption value="median">中值</NativeSelectOption>
              <NativeSelectOption value="bilateral">双边</NativeSelectOption>
              <NativeSelectOption value="unsharp">锐化</NativeSelectOption>
            </NativeSelect>
          </label>
          <VisualParamRow
            label="半径"
            hint="滤波核半径。调大→平滑更强；调小→细节保留更多。"
            value={op.radius}
            min={0}
            max={12}
            onChange={(radius) => onChange({ ...op, radius })}
          />
          {op.kind === "bilateral" ? (
            <>
              <VisualParamRow
                label="d"
                hint="双边滤波邻域直径。调大→参考范围更广、速度更慢；调小→只平滑近邻。"
                value={op.bilateralRadius}
                min={1}
                max={8}
                onChange={(bilateralRadius) => onChange({ ...op, bilateralRadius })}
              />
              <VisualParamRow
                label="σ色"
                hint="颜色相似度容忍。调大→跨颜色平滑更强；调小→更保护边缘。"
                value={op.sigmaColor}
                min={1}
                max={150}
                onChange={(sigmaColor) => onChange({ ...op, sigmaColor })}
              />
              <VisualParamRow
                label="σ空"
                hint="空间距离权重。调大→更远像素参与平滑；调小→影响更局部。"
                value={op.sigmaSpace}
                min={1}
                max={50}
                onChange={(sigmaSpace) => onChange({ ...op, sigmaSpace })}
              />
            </>
          ) : null}
          {op.kind === "unsharp" ? (
            <>
              <VisualParamRow
                label="amount"
                hint="反锐化强度。调大→边缘更锐但易有光晕；调小→锐化更弱。"
                value={op.amount}
                min={0}
                max={5}
                step={0.05}
                onChange={(amount) => onChange({ ...op, amount })}
              />
              <VisualParamRow
                label="thresh"
                hint="反锐化差异阈值。调大→只增强明显边缘；调小→细纹理也被增强。"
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
          <VisualParamRow
            label="旋转"
            hint="仿射旋转角度。调大→顺时针旋转更多；调小→逆时针方向更多。"
            value={op.rotationDeg}
            min={-180}
            max={180}
            onChange={(rotationDeg) => onChange({ ...op, rotationDeg })}
          />
          <VisualParamRow
            label="缩放"
            hint="仿射缩放倍率。调大→放大图像；调小→缩小图像。"
            value={op.scale}
            min={0.05}
            max={8}
            step={0.05}
            onChange={(scale) => onChange({ ...op, scale })}
          />
          <VisualParamRow
            label="tx"
            hint="水平平移像素。调大→向右移动；调小→向左移动。"
            value={op.translateX}
            min={-1024}
            max={1024}
            onChange={(translateX) => onChange({ ...op, translateX })}
          />
          <VisualParamRow
            label="ty"
            hint="垂直平移像素。调大→向下移动；调小→向上移动。"
            value={op.translateY}
            min={-1024}
            max={1024}
            onChange={(translateY) => onChange({ ...op, translateY })}
          />
          <VisualParamRow
            label="shear"
            hint="水平错切系数。调大→正向错切更明显；调小→反向错切。"
            value={op.shearX}
            min={-2}
            max={2}
            step={0.05}
            onChange={(shearX) => onChange({ ...op, shearX })}
          />
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={op.flipH} onCheckedChange={(e) => onChange({ ...op, flipH: e === true })} />
            水平翻转
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={op.flipV} onCheckedChange={(e) => onChange({ ...op, flipV: e === true })} />
            垂直翻转
          </label>
        </div>
      ) : null}
      {op.type === "resize" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <NativeSelectOption value="absolute">绝对尺寸</NativeSelectOption>
              <NativeSelectOption value="scale">比例</NativeSelectOption>
            </NativeSelect>
          </label>
          {op.mode === "absolute" ? (
            <>
              <VisualParamRow
                label="宽"
                hint="Resize 绝对宽度。调大→输出更宽；调小→输出更窄。"
                value={op.width}
                min={1}
                max={4096}
                onChange={(width) => onChange({ ...op, width })}
              />
              <VisualParamRow
                label="高"
                hint="Resize 绝对高度。调大→输出更高；调小→输出更矮。"
                value={op.height}
                min={1}
                max={4096}
                onChange={(height) => onChange({ ...op, height })}
              />
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={op.keepAspect}
                  onCheckedChange={(e) => onChange({ ...op, keepAspect: e === true })}
                />
                保持比例（letterbox）
              </label>
            </>
          ) : (
            <VisualParamRow
              label="scale"
              hint="Resize 比例倍率。调大→放大输出；调小→缩小输出。"
              value={op.scale}
              min={0.05}
              max={8}
              step={0.05}
              onChange={(scale) => onChange({ ...op, scale })}
            />
          )}
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">插值</span>
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.interp}
              onChange={(e) => onChange({ ...op, interp: e.target.value as typeof op.interp })}
            >
              <NativeSelectOption value="nearest">最近邻</NativeSelectOption>
              <NativeSelectOption value="bilinear">双线性</NativeSelectOption>
            </NativeSelect>
          </label>
        </div>
      ) : null}
      {op.type === "reshape" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <NativeSelectOption value="pad">填充 pad</NativeSelectOption>
              <NativeSelectOption value="crop">裁剪 crop</NativeSelectOption>
              <NativeSelectOption value="reinterpret">重排 reinterpret</NativeSelectOption>
            </NativeSelect>
          </label>
          <VisualParamRow
            label="宽"
            hint="Reshape 目标画布宽度。调大→画布更宽；调小→画布更窄或裁剪更多。"
            value={op.width}
            min={1}
            max={4096}
            onChange={(width) => onChange({ ...op, width })}
          />
          <VisualParamRow
            label="高"
            hint="Reshape 目标画布高度。调大→画布更高；调小→画布更矮或裁剪更多。"
            value={op.height}
            min={1}
            max={4096}
            onChange={(height) => onChange({ ...op, height })}
          />
          {op.mode === "pad" ? (
            <>
              <VisualParamRow
                label="R"
                hint="填充背景红色通道。调大→背景红色更强；调小→红色更少。"
                value={op.fillR}
                min={0}
                max={255}
                onChange={(fillR) => onChange({ ...op, fillR })}
              />
              <VisualParamRow
                label="G"
                hint="填充背景绿色通道。调大→背景绿色更强；调小→绿色更少。"
                value={op.fillG}
                min={0}
                max={255}
                onChange={(fillG) => onChange({ ...op, fillG })}
              />
              <VisualParamRow
                label="B"
                hint="填充背景蓝色通道。调大→背景蓝色更强；调小→蓝色更少。"
                value={op.fillB}
                min={0}
                max={255}
                onChange={(fillB) => onChange({ ...op, fillB })}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {op.type === "clahe" ? (
        <div className="flex flex-col gap-1.5">
          <VisualParamRow
            label="clipLimit"
            hint="CLAHE 对比度裁剪上限。调大→局部对比更强但噪声更明显；调小→增强更温和。"
            value={op.clipLimit}
            min={1}
            max={100}
            onChange={(clipLimit) => onChange({ ...op, clipLimit })}
          />
          <VisualParamRow
            label="tilesX"
            hint="CLAHE 横向网格数。调大→局部适应更细；调小→增强更平滑。"
            value={op.tilesX}
            min={1}
            max={16}
            onChange={(tilesX) => onChange({ ...op, tilesX })}
          />
          <VisualParamRow
            label="tilesY"
            hint="CLAHE 纵向网格数。调大→局部适应更细；调小→增强更平滑。"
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
          hint="Gamma 非线性亮度校正。调大→暗部更压暗；调小→暗部提亮。"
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
            hint="Canny 前的降噪模糊半径。调大→噪声更少但边缘更钝；调小→细节更多。"
            value={op.blurRadius}
            min={0}
            max={8}
            onChange={(blurRadius) => onChange({ ...op, blurRadius })}
          />
          <VisualParamRow
            label="t1"
            hint="Canny 低阈值。调大→弱边缘更少；调小→更多弱边缘和噪声进入。"
            value={op.t1}
            min={0}
            max={255}
            onChange={(t1) => onChange({ ...op, t1 })}
          />
          <VisualParamRow
            label="t2"
            hint="Canny 高阈值。调大→只保留更强边；调小→边缘更密集。"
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
            <NativeSelect
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) =>
                onChange({
                  ...op,
                  mode: e.target.value as typeof op.mode,
                })
              }
            >
              <NativeSelectOption value="global">全局</NativeSelectOption>
              <NativeSelectOption value="otsu">Otsu</NativeSelectOption>
              <NativeSelectOption value="adaptive-mean">自适应均值</NativeSelectOption>
              <NativeSelectOption value="adaptive-gaussian">自适应高斯</NativeSelectOption>
            </NativeSelect>
          </label>
          <VisualParamRow
            label="thresh"
            hint="全局阈值模式的二值化阈值。调大→更亮才变白；调小→前景更多。"
            value={op.thresh}
            min={0}
            max={255}
            onChange={(thresh) => onChange({ ...op, thresh })}
          />
          <VisualParamRow
            label="block"
            hint="自适应阈值局部窗口大小。调大→参考范围更广更平滑；调小→更贴近局部细节。"
            value={op.blockSize}
            min={3}
            max={51}
            step={2}
            onChange={(blockSize) => onChange({ ...op, blockSize })}
          />
          <VisualParamRow
            label="C"
            hint="自适应阈值常数偏移。调大→阈值更低、前景更多；调小→阈值更高、前景更少。"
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
            hint="透视矫正输出宽度。调大→横向像素更多；调小→输出更窄。"
            value={op.outW}
            min={64}
            max={2000}
            onChange={(outW) => onChange({ ...op, outW })}
          />
          <VisualParamRow
            label="出高"
            hint="透视矫正输出高度。调大→纵向像素更多；调小→输出更矮。"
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
  const [images, setImages] = useVisualState<LoadedImage[]>("cv-bench", "images", []);
  const [index, setIndex] = useVisualState("cv-bench", "index", 0);
  const [pipeline, setPipeline] = useVisualState<CvPipeline>("cv-bench", "pipeline", createDefaultPipeline);
  const [dropActive, setDropActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("加载一张或多张图片");
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [addType, setAddType] = useState<CvOpType>("hsvInRange");
  const [compareMode, setCompareMode] = useState<VisualCompareMode>("wipe");
  const [loaded, setLoaded] = useState<{ item: LoadedImage; image: ImageData } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  const current = images[index] ?? null;
  const source = loaded?.item === current ? loaded.image : null;
  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const {
    result: fullOutput,
    preview: output,
    computing,
    error: processingError,
    progress,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !busy });

  useEffect(() => {
    let active = true;
    setLoaded(null);
    setLoadError(null);
    if (current)
      void loadBenchImage(current)
        .then((image) => {
          if (active) setLoaded({ item: current, image });
        })
        .catch((error: unknown) => {
          if (active) setLoadError(error instanceof Error ? error.message : String(error));
        });
    return () => {
      active = false;
    };
  }, [current]);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );

  useVisualWorkbench({
    toolId: "cv-bench",
    inputs: [
      {
        id: "source",
        label: "加入图片队列",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          setImages((previous) => [...previous, { label: asset.label, assetId: asset.id, kind: asset.kind }]);
          setIndex(images.length);
        },
      },
    ],
    resources: [
      { id: "source", label: current?.label ?? "输入图像", kind: current?.kind ?? "image", image: source },
      {
        id: "result",
        label: "管线结果",
        kind: pipelineOutputKind(pipeline, current?.kind ?? "image"),
        preview: output,
        image: fullOutput,
        prepare: async (signal) =>
          source ? (fullOutput ?? (await processVisualImage(source, pipeline, { signal }))) : null,
      },
    ],
    params: { engine: OPENCV_ENGINE, pipeline },
  });

  useEffect(() => {
    if (busy) return;
    if (!current) {
      setStatus("加载一张或多张图片");
      return;
    }
    if (loadError || processingError) {
      setStatus(loadError ?? processingError!);
      return;
    }
    const base = `${index + 1}/${images.length} · ${current.label} · ${pipeline.ops.filter((o) => o.enabled).length} 步启用`;
    setStatus(
      !source
        ? `${base} · 解码中…`
        : computing
          ? `${base} · ${progress ? "第 " + (progress.index + 1) + " 步 " + progress.type : "计算中…"}`
          : `${base} · 原图处理，预览≤1024`,
    );
  }, [busy, current, index, images.length, pipeline.ops, source, computing, loadError, processingError, progress]);

  const appendImages = useCallback(
    (items: LoadedImage[]) => {
      const valid = items.filter((item) => item.assetId || classifyImageName(item.label));
      if (!valid.length) {
        notifyOperationError("无有效图片", "请选择 png / jpg / webp / bmp");
        return;
      }
      setImages((previous) => [...previous, ...valid]);
      setBatchStatus(null);
    },
    [setImages],
  );

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      appendImages(Array.from(fileList, (file) => ({ label: file.name, file, kind: "image" as const })));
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
      appendImages(paths.map((path) => ({ label: basenameFromPath(path), path, kind: "image" })));
    } catch (error) {
      notifyOperationError("打开失败", error);
    }
  }, [appendImages]);

  const updateOp = (id: string, next: CvOp) => {
    setPipeline((p) => ({ ...p, ops: p.ops.map((o) => (o.id === id ? next : o)) }));
  };

  const removeOp = (id: string) => {
    setPipeline((p) => ({ ...p, ops: p.ops.filter((o) => o.id !== id) }));
  };

  const exportResult = useCallback(async () => {
    if (!source || !current) return;
    const controller = new AbortController();
    job.current = controller;
    const cached = fullOutput;
    setBusy(true);
    try {
      const full = cached ?? (await processVisualImage(source, pipeline, { signal: controller.signal }));
      controller.signal.throwIfAborted();
      const bytes = await imageDataToPngBytes(full);
      controller.signal.throwIfAborted();
      const name = resultExportFilename(current.label);
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        controller.signal.throwIfAborted();
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.png`;
        if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
        await api.writeBase64ToFile(bytesToBase64(bytes), finalPath);
        notifyOperationSuccess("已保存", name);
      } else {
        downloadBytes(bytes, "image/png", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (error) {
      if (!controller.signal.aborted) notifyOperationError("导出失败", error);
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(false);
    }
  }, [source, current, fullOutput, pipeline]);

  const exportAllResults = useCallback(async () => {
    if (!images.length) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setBatchStatus(null);
    try {
      setStatus(`导出中 0/${images.length}`);
      const summary = await runPipelineBatch(
        images.map((item) => ({ label: item.label, load: () => loadBenchImage(item) })),
        pipeline,
        {
          signal: controller.signal,
          onProgress: (completed, total) => setStatus(`导出中 ${completed}/${total}`),
          onResult: async (item) => {
            const bytes = await imageDataToPngBytes(item.imageData);
            controller.signal.throwIfAborted();
            downloadBytes(bytes, "image/png", item.filename);
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          },
        },
      );
      const failures = summary.failures.map((item) => `${item.label}：${item.error}`).join("；");
      setBatchStatus(`已导出 ${summary.succeeded}/${images.length} 张${failures ? "；失败：" + failures : ""}`);
      if (!summary.failures.length) notifyOperationSuccess("已导出全部", `${summary.succeeded} 张`);
    } catch (error) {
      if (controller.signal.aborted) setBatchStatus("已取消批量导出，已完成的文件保留");
      else {
        setBatchStatus(error instanceof Error ? error.message : String(error));
        notifyOperationError("批量导出失败", error);
      }
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(false);
    }
  }, [images, pipeline]);

  const exportPipeline = useCallback(async () => {
    const name = "cv-pipeline.json";
    try {
      const text = serializePipeline(validatePipeline(pipeline));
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
        const parsed = validatePipeline(JSON.parse(await api.readFileAsText(path)));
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
        try {
          const parsed = validatePipeline(JSON.parse(await file.text()));
          setPipeline(parsed);
          notifyOperationSuccess("已载入管线");
        } catch (error) {
          notifyOperationError("导入失败", error);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, [setPipeline]);

  const exportScript = useCallback(async () => {
    try {
      await exportOpenCvScript("cv-bench-opencv.py", buildCvBenchOpenCvScript(pipeline));
    } catch (error) {
      notifyOperationError("脚本导出失败", error);
    }
  }, [pipeline]);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="图像调试台"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={images.length === 0 || busy}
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
            <Button type="button" variant="outline" size="sm" onClick={() => void exportScript()}>
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!source || busy || !!processingError}
              onClick={() => void exportResult()}
            >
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
            {busy ? (
              <Button type="button" variant="outline" size="sm" onClick={() => job.current?.abort()}>
                取消处理
              </Button>
            ) : null}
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
                    disabled={index <= 0 || busy}
                    aria-label="上一张图片"
                    onClick={() => setIndex((i) => i - 1)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Slider
                    aria-label="当前图片"
                    disabled={busy}
                    min={0}
                    max={images.length - 1}
                    value={[index]}
                    onValueChange={(e) => setIndex(Number(e[0]))}
                    className="accent-primary h-1.5 flex-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0"
                    disabled={index >= images.length - 1 || busy}
                    aria-label="下一张图片"
                    onClick={() => setIndex((i) => i + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
              <p className="text-muted-foreground text-xs" role="status">
                {status}
              </p>
              {batchStatus ? (
                <p className="text-muted-foreground text-xs" role="status">
                  {batchStatus}
                </p>
              ) : null}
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
                <NativeSelect
                  className="border-input bg-background h-8 flex-1 rounded-md border px-2 text-sm"
                  value={addType}
                  onChange={(e) => setAddType(e.target.value as CvOpType)}
                >
                  {(Object.keys(OP_LABELS) as CvOpType[]).map((t) => (
                    <NativeSelectOption key={t} value={t}>
                      {OP_LABELS[t]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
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
              loading={busy || (!source && !!current && !loadError) || (computing && !!previewSource)}
              emptyText="配置管线后显示输入/输出对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

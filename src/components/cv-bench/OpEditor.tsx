import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import type { CvOp } from "@/lib/cv-bench";
import { OP_LABELS } from "@/lib/cv-bench/editor-model";
import type { HsvRange } from "@/lib/hsv-threshold";
import { ArrowDown, ArrowUp, Trash2 } from "@/components/ui/fluent-icons";
import { useEffect, useRef, type ReactNode } from "react";

export function OpEditor({
  op,
  onChange,
  onRemove,
  onMoveUp,
  onMoveDown,
  moveUpDisabled,
  moveDownDisabled,
  dragHandle,
}: {
  op: CvOp;
  onChange: (op: CvOp) => void;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  moveUpDisabled: boolean;
  moveDownDisabled: boolean;
  dragHandle?: ReactNode;
}) {
  const moveUpRef = useRef<HTMLButtonElement>(null);
  const moveDownRef = useRef<HTMLButtonElement>(null);
  const enableRef = useRef<HTMLButtonElement>(null);
  const focusFrame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    [],
  );
  const moveWithFocus = (direction: "up" | "down", trigger: HTMLButtonElement) => {
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    if (direction === "up") onMoveUp();
    else onMoveDown();
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      if (!trigger.isConnected || trigger.closest("[inert]")) return;
      if (document.activeElement !== trigger && document.activeElement !== document.body) return;
      const opposite = direction === "up" ? moveDownRef.current : moveUpRef.current;
      const target = !trigger.disabled ? trigger : opposite && !opposite.disabled ? opposite : enableRef.current;
      if (!target || target.disabled) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
    });
  };
  const patchRange = (partial: Partial<HsvRange>) => {
    if (op.type !== "hsvInRange") return;
    onChange({ ...op, range: { ...op.range, ...partial } });
  };

  return (
    <div role="group" aria-label={`算子 ${OP_LABELS[op.type]}`} className="border-border/60 rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {dragHandle}
          <Switch
            ref={enableRef}
            aria-label={`启用 ${OP_LABELS[op.type]}`}
            checked={op.enabled}
            onCheckedChange={(enabled) => onChange({ ...op, enabled })}
          />
          <span className="text-sm font-medium">{OP_LABELS[op.type]}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            ref={moveUpRef}
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={(event) => moveWithFocus("up", event.currentTarget)}
            disabled={moveUpDisabled}
            aria-label={`上移 ${OP_LABELS[op.type]}`}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            ref={moveDownRef}
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={(event) => moveWithFocus("down", event.currentTarget)}
            disabled={moveDownDisabled}
            aria-label={`下移 ${OP_LABELS[op.type]}`}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0"
            onClick={onRemove}
            aria-label={`删除 ${OP_LABELS[op.type]}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {op.type === "crop" ? (
        <div className="flex flex-col gap-1.5">
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["x", "x", 0, 4000, "裁剪区域左上角 X 坐标。调大→裁剪框向右；调小→裁剪框向左。"],
              ["y", "y", 0, 4000, "裁剪区域左上角 Y 坐标。调大→裁剪框向下；调小→裁剪框向上。"],

              ["width", "宽", 1, 4000, "裁剪区域宽度。调大→保留更宽区域；调小→裁剪更窄。"],
              ["height", "高", 1, 4000, "裁剪区域高度。调大→保留更高区域；调小→裁剪更矮。"],
            ]}
          />
        </div>
      ) : null}
      {op.type === "blur" ? (
        <NumericFields
          value={op}
          onPatch={(partial) => onChange({ ...op, ...partial })}
          fields={[["radius", "半径", 0, 12, "模糊核半径。调大→去噪更强但细节更糊；调小→保留更多细节。"]]}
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
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["kernel", "核", 1, 9, "兼容开/闭运算核尺寸。调大→去噪/补洞更强；调小→更保留细节。", 2.0],
              ["iterations", "迭代", 1, 5, "兼容开/闭运算重复次数。调大→效果更强；调小→变化更轻。"],
            ]}
          />
        </div>
      ) : null}
      {op.type === "morphology" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">运算</span>
            <NativeSelect
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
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
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
              value={op.shape}
              onChange={(e) => onChange({ ...op, shape: e.target.value as typeof op.shape })}
            >
              <NativeSelectOption value="rect">矩形</NativeSelectOption>
              <NativeSelectOption value="ellipse">椭圆</NativeSelectOption>
              <NativeSelectOption value="cross">十字</NativeSelectOption>
            </NativeSelect>
          </label>
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["kernelSize", "核", 1, 31, "形态学结构元素尺寸。调大→影响范围更大；调小→更保留细小结构。", 2.0],
              ["iterations", "迭代", 1, 10, "形态学重复次数。调大→腐蚀/膨胀效果叠加更强；调小→变化更轻。"],
            ]}
          />
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={op.binary} onCheckedChange={(e) => onChange({ ...op, binary: e === true })} />
            二值化输入
          </label>
          {op.binary ? (
            <NumericFields
              value={op}
              onPatch={(partial) => onChange({ ...op, ...partial })}
              fields={[["binaryThreshold", "阈值", 0, 255, "形态学前二值化阈值。调大→更亮才进入前景；调小→前景更多。"]]}
            />
          ) : null}
        </div>
      ) : null}
      {op.type === "filter" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">类型</span>
            <NativeSelect
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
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
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[["radius", "半径", 0, 12, "滤波核半径。调大→平滑更强；调小→细节保留更多。"]]}
          />
          {op.kind === "bilateral" ? (
            <>
              <NumericFields
                value={op}
                onPatch={(partial) => onChange({ ...op, ...partial })}
                fields={[
                  ["bilateralRadius", "d", 1, 8, "双边滤波邻域直径。调大→参考范围更广、速度更慢；调小→只平滑近邻。"],
                  ["sigmaColor", "σ色", 1, 150, "颜色相似度容忍。调大→跨颜色平滑更强；调小→更保护边缘。"],
                  ["sigmaSpace", "σ空", 1, 50, "空间距离权重。调大→更远像素参与平滑；调小→影响更局部。"],
                ]}
              />
            </>
          ) : null}
          {op.kind === "unsharp" ? (
            <>
              <NumericFields
                value={op}
                onPatch={(partial) => onChange({ ...op, ...partial })}
                fields={[
                  ["amount", "amount", 0, 5, "反锐化强度。调大→边缘更锐但易有光晕；调小→锐化更弱。", 0.05],
                  ["threshold", "thresh", 0, 64, "反锐化差异阈值。调大→只增强明显边缘；调小→细纹理也被增强。"],
                ]}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {op.type === "affineWarp" ? (
        <div className="flex flex-col gap-1.5">
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["rotationDeg", "旋转", -180, 180, "仿射旋转角度。调大→顺时针旋转更多；调小→逆时针方向更多。"],
              ["scale", "缩放", 0.05, 8, "仿射缩放倍率。调大→放大图像；调小→缩小图像。", 0.05],

              ["translateX", "tx", -1024, 1024, "水平平移像素。调大→向右移动；调小→向左移动。"],
              ["translateY", "ty", -1024, 1024, "垂直平移像素。调大→向下移动；调小→向上移动。"],
              ["shearX", "shear", -2, 2, "水平错切系数。调大→正向错切更明显；调小→反向错切。", 0.05],
            ]}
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
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <NativeSelectOption value="absolute">绝对尺寸</NativeSelectOption>
              <NativeSelectOption value="scale">比例</NativeSelectOption>
            </NativeSelect>
          </label>
          {op.mode === "absolute" ? (
            <>
              <NumericFields
                value={op}
                onPatch={(partial) => onChange({ ...op, ...partial })}
                fields={[
                  ["width", "宽", 1, 4096, "Resize 绝对宽度。调大→输出更宽；调小→输出更窄。"],
                  ["height", "高", 1, 4096, "Resize 绝对高度。调大→输出更高；调小→输出更矮。"],
                ]}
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
            <NumericFields
              value={op}
              onPatch={(partial) => onChange({ ...op, ...partial })}
              fields={[["scale", "scale", 0.05, 8, "Resize 比例倍率。调大→放大输出；调小→缩小输出。", 0.05]]}
            />
          )}
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">插值</span>
            <NativeSelect
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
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
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
              value={op.mode}
              onChange={(e) => onChange({ ...op, mode: e.target.value as typeof op.mode })}
            >
              <NativeSelectOption value="pad">填充 pad</NativeSelectOption>
              <NativeSelectOption value="crop">裁剪 crop</NativeSelectOption>
              <NativeSelectOption value="reinterpret">重排 reinterpret</NativeSelectOption>
            </NativeSelect>
          </label>
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["width", "宽", 1, 4096, "Reshape 目标画布宽度。调大→画布更宽；调小→画布更窄或裁剪更多。"],
              ["height", "高", 1, 4096, "Reshape 目标画布高度。调大→画布更高；调小→画布更矮或裁剪更多。"],
            ]}
          />
          {op.mode === "pad" ? (
            <>
              <NumericFields
                value={op}
                onPatch={(partial) => onChange({ ...op, ...partial })}
                fields={[
                  ["fillR", "R", 0, 255, "填充背景红色通道。调大→背景红色更强；调小→红色更少。"],
                  ["fillG", "G", 0, 255, "填充背景绿色通道。调大→背景绿色更强；调小→绿色更少。"],
                  ["fillB", "B", 0, 255, "填充背景蓝色通道。调大→背景蓝色更强；调小→蓝色更少。"],
                ]}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {op.type === "clahe" ? (
        <div className="flex flex-col gap-1.5">
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              [
                "clipLimit",
                "clipLimit",
                1,
                100,
                "CLAHE 对比度裁剪上限。调大→局部对比更强但噪声更明显；调小→增强更温和。",
              ],
              ["tilesX", "tilesX", 1, 16, "CLAHE 横向网格数。调大→局部适应更细；调小→增强更平滑。"],
              ["tilesY", "tilesY", 1, 16, "CLAHE 纵向网格数。调大→局部适应更细；调小→增强更平滑。"],
            ]}
          />
        </div>
      ) : null}
      {op.type === "gamma" ? (
        <NumericFields
          value={op}
          onPatch={(partial) => onChange({ ...op, ...partial })}
          fields={[["gamma", "gamma", 0.1, 3, "Gamma 非线性亮度校正。调大→暗部更压暗；调小→暗部提亮。", 0.05]]}
        />
      ) : null}
      {op.type === "canny" ? (
        <div className="flex flex-col gap-1.5">
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["blurRadius", "模糊", 0, 8, "Canny 前的降噪模糊半径。调大→噪声更少但边缘更钝；调小→细节更多。"],
              ["t1", "t1", 0, 255, "Canny 低阈值。调大→弱边缘更少；调小→更多弱边缘和噪声进入。"],
              ["t2", "t2", 0, 255, "Canny 高阈值。调大→只保留更强边；调小→边缘更密集。"],
            ]}
          />
        </div>
      ) : null}
      {op.type === "threshold" ? (
        <div className="flex flex-col gap-1.5">
          <label className="grid grid-cols-[5rem_1fr] items-center gap-2">
            <span className="text-muted-foreground text-xs">模式</span>
            <NativeSelect
              className="border-input bg-background h-8 rounded-md border px-2 text-xs"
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
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["thresh", "thresh", 0, 255, "全局阈值模式的二值化阈值。调大→更亮才变白；调小→前景更多。"],
              [
                "blockSize",
                "block",
                3,
                51,
                "自适应阈值局部窗口大小。调大→参考范围更广更平滑；调小→更贴近局部细节。",
                2.0,
              ],
              ["C", "C", -20, 20, "自适应阈值常数偏移。调大→阈值更低、前景更多；调小→阈值更高、前景更少。"],
            ]}
          />
        </div>
      ) : null}
      {op.type === "perspectiveWarp" ? (
        <div className="flex flex-col gap-1.5">
          <NumericFields
            value={op}
            onPatch={(partial) => onChange({ ...op, ...partial })}
            fields={[
              ["outW", "出宽", 64, 2000, "透视矫正输出宽度。调大→横向像素更多；调小→输出更窄。"],
              ["outH", "出高", 64, 2000, "透视矫正输出高度。调大→纵向像素更多；调小→输出更矮。"],
            ]}
          />
          <p className="text-muted-foreground text-[11px]">四点请在「透视矫正」页标定后粘贴进管线 JSON</p>
        </div>
      ) : null}
    </div>
  );
}

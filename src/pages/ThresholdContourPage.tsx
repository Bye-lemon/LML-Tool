import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import type { CvOp } from "@/lib/cv-bench";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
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

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function ThresholdContourPage() {
  const [params, setParams] = useVisualState<ThresholdContourParams>(
    "threshold-contour",
    "params",
    defaultThresholdContourParams,
  );
  const [source, setSource] = useVisualState<ImageData | null>("threshold-contour", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("threshold-contour", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("threshold-contour", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("threshold-contour", "compareMode", "wipe");
  const [afterKind, setAfterKind] = useVisualState<"contours" | "mask">("threshold-contour", "afterKind", "contours");
  const [status, setStatus] = useVisualState("threshold-contour", "status", "选择图片开始");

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
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
        },
      },
    ],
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

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setSource, setSourceKind, setStatus],
  );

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
  }, [parseImportedThresholdJson, setParams]);

  const topContours = contours.slice(0, 20);
  const adaptive = params.mode === "adaptive-mean" || params.mode === "adaptive-gaussian";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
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
          onClick={() =>
            void exportOpenCvScript(
              "threshold-contour-opencv.py",
              buildThresholdContourOpenCvScript(
                sourceKind === "binary-mask" ? { ...params, mode: "global", thresh: 0, invert: false } : params,
              ),
            )
          }
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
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
      </VisualHubToolbar>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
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
              <VisualParamRow
                label="阈值"
                hint="全局二值化阈值。调大→需要更亮才变白；调小→更多区域进入前景。"
                value={params.thresh}
                min={0}
                max={255}
                onChange={(thresh) => patch({ thresh })}
              />
            ) : null}

            {sourceKind !== "binary-mask" && adaptive ? (
              <>
                <VisualParamRow
                  label="blockSize"
                  hint="自适应阈值的局部窗口大小。调大→参考范围更广更平滑；调小→更贴近局部细节。"
                  value={params.blockSize}
                  min={3}
                  max={99}
                  step={2}
                  onChange={(blockSize) => patch({ blockSize })}
                />
                <VisualParamRow
                  label="C"
                  hint="自适应阈值常数偏移。调大→阈值更低、前景更多；调小→阈值更高、前景更少。"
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
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ invert: !params.invert })}
              >
                {params.invert ? "已反色" : "正常"}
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
                <VisualParamRow
                  label="形态核"
                  hint="开/闭运算核尺寸。调大→去噪或补洞更强；调小→更保留细小结构。"
                  value={params.morphKernel}
                  min={1}
                  max={9}
                  step={2}
                  onChange={(morphKernel) => patch({ morphKernel })}
                />
                <VisualParamRow
                  label="迭代"
                  hint="形态学重复次数。调大→开/闭效果更强；调小→只做轻微修正。"
                  value={params.morphIterations}
                  min={1}
                  max={5}
                  onChange={(morphIterations) => patch({ morphIterations })}
                />
              </>
            ) : null}

            <VisualParamRow
              label="minArea"
              hint="轮廓最小面积过滤。调大→剔除更多小区域；调小→保留更小轮廓。"
              value={params.minArea}
              min={0}
              max={5000}
              onChange={(minArea) => patch({ minArea })}
            />
            <VisualParamRow
              label="maxArea"
              hint="轮廓最大面积过滤。调大→允许更大区域；调小→排除大块连通域。"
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

            <p className="text-muted-foreground text-xs">
              {sourceKind === "binary-mask" && source ? "沿用输入掩码 · " : ""}
              {status}
            </p>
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
                <Table unwrapped className="w-full text-left text-xs">
                  <TableHeader>
                    <TableRow className="text-muted-foreground border-b">
                      <TableHead className="py-1.5 pr-2 font-medium">#</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">面积</TableHead>
                      <TableHead className="py-1.5 pr-2 font-medium">质心</TableHead>
                      <TableHead className="py-1.5 font-medium">外接框</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {topContours.map((c) => (
                      <TableRow key={c.id} className="border-border/40 border-b last:border-0">
                        <TableCell className="py-1.5 pr-2 tabular-nums">{c.id}</TableCell>
                        <TableCell className="py-1.5 pr-2 tabular-nums">{c.area}</TableCell>
                        <TableCell className="py-1.5 pr-2 tabular-nums">
                          {c.centroid.x.toFixed(1)}, {c.centroid.y.toFixed(1)}
                        </TableCell>
                        <TableCell className="py-1.5 tabular-nums">
                          {c.bbox.x},{c.bbox.y} {c.bbox.width}×{c.bbox.height}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
